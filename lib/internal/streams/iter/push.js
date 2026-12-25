'use strict';
// push(): a writer and the readable at its other end, with a budget of bytes in between. duplex(): two of them, crossed.
const { codes: { ERR_INVALID_STATE } } = require('internal/errors');
const { drainableProtocol, kNormal, nullOnce, end, item, Deque, convert, readOptions, signalField, bufferFields, checkBudget, writerChunk, writerChunks, writerSignal, Entry, splitArgs, onAborted, withSignal } = require('internal/streams/iter/common');
const { pullConsumer } = require('internal/streams/iter/pull');

/** Promises handed out to be settled together or in turn. */
class Waiters {
  #list = new Deque();
  get length() { return this.#list.length; }
  wait(extra) { return new Promise((resolve, reject) => this.#list.push({ __proto__: null, resolve, reject, ...extra })); }
  shift() { return this.#list.shift(); }
  resolve(value) { const list = this.#list; this.#list = new Deque(); while (list.length > 0) list.shift().resolve(value); }
  reject(reason) { const list = this.#list; this.#list = new Deque(); while (list.length > 0) list.shift().reject(reason); }
}

/** Writes that wait for room, each with the signal that can take it back. */
class PendingWrites {
  #list = new Deque();
  get length() { return this.#list.length; }
  /** `removed` is called after a write was taken back. */
  add(entry, signal, removed) {
    return new Promise((resolve, reject) => {
      const write = { __proto__: null, entry, resolve, reject };
      if (signal !== undefined) {
        const abort = () => { const was = this.#list.remove(write); reject(signal.reason); if (was) removed?.(); };
        write.resolve = () => { signal.removeEventListener('abort', abort); resolve(); };
        write.reject = (err) => { signal.removeEventListener('abort', abort); reject(err); };
        signal.addEventListener('abort', abort, nullOnce);
      }
      this.#list.push(write);
    });
  }
  /** Hands writes to `put(entry)` while `room()` says so. */
  flush(room, put) {
    while (this.#list.length > 0 && room()) {
      const write = this.#list.shift();
      try { write.entry.read(); put(write.entry); } catch (err) { write.reject(err); continue; }
      write.resolve();
    }
  }
  reject(reason) { while (this.#list.length > 0) this.#list.shift().reject(reason); }
  /** What a write that finds no room does under `policy`. */
  queue(entry, signal, policy, removed) {
    if (policy === 'strict' && this.#list.length > 0) throw new ERR_INVALID_STATE.RangeError('Backpressure violation: too many pending writes. Await each write() call to respect backpressure.');
    return this.add(entry, signal, removed);
  }
}

/** The errors writers get because the reader stopped; duplex() does not report them. */
const consumerGone = new WeakSet();

/** Writer: open -> closing -> closed, or errored. Reader: active -> returned or thrown. */
class Pushed {
  writer = 'open'; reader = 'active'; error = undefined; readerError = undefined; written = 0;
  #entries = new Deque(); #bytes = 0; #budget; #policy; #signal; #onAbort;
  #writes = new PendingWrites(); #reads = new Waiters(); #drains = new Waiters(); #ended = null;
  constructor(options) {
    const { budget = 16384, backpressure, signal } = readOptions(options, [...bufferFields, signalField]);
    this.#budget = checkBudget(budget);
    this.#policy = backpressure;
    this.signal = this.#signal = signal;
    if (signal !== undefined) { this.#onAbort = () => this.fail(signal.reason); onAborted(signal, this.#onAbort); }
  }
  get canWrite() { return this.writer !== 'open' || this.reader !== 'active' ? null : this.#bytes < this.#budget; }
  /** Takes `entry` if there is room, or if the policy is to drop something. */
  put(entry) {
    if (this.canWrite === null) return false;
    if (entry.byteLength === 0) return true;
    if (this.#bytes >= this.#budget) {
      if (this.#policy === 'drop-newest') { this.written += entry.byteLength; return true; }
      if (this.#policy !== 'drop-oldest') return false;
      while (this.#bytes >= this.#budget && this.#entries.length > 0) this.#bytes -= this.#entries.shift().byteLength;
    }
    this.#add(entry);
    this.#serve();
    if (this.#bytes < this.#budget) this.#drains.resolve(true);
    return true;
  }
  #add(entry) { this.#entries.push(entry); this.#bytes += entry.byteLength; this.written += entry.byteLength; }
  async write(entry, signal) {
    if (this.writer === 'errored') throw this.error;
    if (this.writer !== 'open') throw new ERR_INVALID_STATE.TypeError(`Writer is ${this.writer}`);
    signal?.throwIfAborted();
    if (!this.put(entry)) await this.#writes.queue(entry, signal, this.#policy, () => this.#serve());
  }
  /** Starts the end; says whether that is all. */
  end() {
    if (this.writer === 'open') {
      this.#drains.resolve(false);
      this.writer = 'closing';
      this.#finish();
      if (this.writer === 'closed') this.#serve();
    }
    return this.writer === 'closed';
  }
  #finish() {
    if (this.writer !== 'closing' || this.#entries.length > 0 || this.#writes.length > 0) return;
    this.writer = 'closed';
    this.#cleanup();
    this.#ended?.resolve(this.written);
  }
  whenEnded() { this.#ended ??= Promise.withResolvers(); return this.#ended.promise; }
  fail(reason) {
    if (this.writer === 'errored' || this.writer === 'closed') return;
    this.writer = 'errored';
    this.error = reason;
    this.#cleanup();
    this.#reads.reject(reason);
    this.#drains.reject(reason);
    this.#writes.reject(reason);
    this.#ended?.reject(reason);
  }
  waitForDrain() { return this.#drains.wait(); }
  /** The next result, or undefined when there is none yet. */
  #result() {
    if (this.reader === 'returned') return end();
    if (this.reader === 'thrown') throw this.readerError;
    if (this.#entries.length > 0) {
      const batch = [];
      try { while (this.#entries.length > 0) for (const chunk of this.#entries.shift().read()) batch.push(chunk); } catch (err) { this.#entries.clear(); this.#bytes = 0; this.fail(err); throw err; }
      this.#bytes = 0;
      this.#writes.flush(() => this.#bytes < this.#budget, (entry) => this.#add(entry));
      if (this.#bytes < this.#budget) this.#drains.resolve(true);
      return item(batch);
    }
    this.#finish();
    if (this.writer === 'closed') return end();
    if (this.writer === 'errored') throw this.error;
    return undefined;
  }
  async read() { return this.#result() ?? this.#reads.wait(); }
  /** Answers reads that wait. */
  #serve() {
    while (this.#reads.length > 0) {
      let result;
      try { result = this.#result(); } catch (err) { this.#reads.shift()?.reject(err); continue; }
      if (result === undefined) return;
      this.#reads.shift().resolve(result);
    }
  }
  /** The reader is gone: by return(), or by throw(error). */
  stop(state, error) {
    if (this.reader !== 'active') return;
    this.reader = state;
    if (state === 'returned') { error = new ERR_INVALID_STATE.TypeError('Stream closed by consumer'); consumerGone.add(error); }
    this.readerError = error;
    this.#entries.clear();
    this.#bytes = 0;
    if (this.writer === 'open' || this.writer === 'closing') { this.writer = 'errored'; this.error = error; }
    this.#cleanup();
    this.#writes.reject(error);
    this.#ended?.reject(error);
    if (state === 'returned') { this.#reads.resolve(end()); this.#drains.resolve(false); } else { this.#reads.reject(error); this.#drains.reject(error); }
  }
  #cleanup() { if (this.#onAbort !== undefined) { this.#signal.removeEventListener('abort', this.#onAbort); this.#onAbort = undefined; } }
}

const done = Promise.resolve();
class PushWriter {
  #queue;
  constructor(queue) { this.#queue = queue; }
  [drainableProtocol]() { const can = this.canWrite; return can === null ? null : can ? Promise.resolve(true) : this.#queue.waitForDrain(); }
  get canWrite() { return this.#queue.canWrite; }
  #write(entry, options) {
    const signal = writerSignal(options);
    return signal === undefined && this.#queue.put(entry) ? done : this.#queue.write(entry, signal);
  }
  write(chunk, options) { return this.#write(new Entry([writerChunk(chunk)]), options); }
  writev(chunks, options) { return this.#write(new Entry(writerChunks(chunks)), options); }
  writeSync(chunk) { return this.#queue.put(new Entry([writerChunk(chunk)])); }
  writevSync(chunks) { return this.#queue.put(new Entry(writerChunks(chunks))); }
  end(options) {
    const signal = writerSignal(options);
    const queue = this.#queue;
    if (queue.writer === 'errored') return Promise.reject(queue.error);
    if (queue.writer === 'closed') return Promise.resolve(queue.written);
    if (signal?.aborted) return Promise.reject(signal.reason);
    return queue.end() ? Promise.resolve(queue.written) : withSignal(queue.whenEnded(), signal);
  }
  endSync() { return this.#queue.end() ? this.#queue.written : -1; }
  fail(reason) { this.#queue.fail(reason); }
  [Symbol.asyncDispose]() {
    if (this.#queue.writer === 'closing') return this.#queue.whenEnded();
    this.fail();
    return Promise.resolve();
  }
  [Symbol.dispose]() { this.fail(); }
}

function push(...args) {
  const { transforms, options } = splitArgs(args);
  const queue = new Pushed(options);
  const raw = {
    __proto__: null,
    [kNormal]: true,
    [Symbol.asyncIterator]: () => ({
      __proto__: null,
      next: () => queue.read(),
      async return(value) { queue.stop('returned'); return end(value); },
      async throw(error) { queue.stop('thrown', error); throw error; },
    }),
  };
  return { __proto__: null, writer: new PushWriter(queue), readable: transforms.length > 0 ? pullConsumer(raw, transforms, queue.signal) : raw };
}

const direction = convert.dictionary([['backpressure', convert.policy], ['budget', convert.budget]]);
function duplex(options) {
  const { a, b, budget, backpressure, signal } = readOptions(options, [['a', direction], ['b', direction], ...bufferFields, signalField]);
  const one = push({ budget: a?.budget ?? budget, backpressure: a?.backpressure ?? backpressure });
  const two = push({ budget: b?.budget ?? budget, backpressure: b?.backpressure ?? backpressure });
  const abort = () => { one.writer.fail(signal.reason); two.writer.fail(signal.reason); };
  if (signal !== undefined) onAborted(signal, abort);
  const channel = (writer, readable) => {
    const reader = readable[Symbol.asyncIterator]();
    let closing;
    const close = async () => {
      try {
        const ended = writer.endSync() < 0 ? writer.end() : undefined;
        const returned = reader.return();
        try { await Promise.all([ended, returned]); } catch (err) { if (ended === undefined || !consumerGone.has(err)) throw err; }
      } finally { signal?.removeEventListener('abort', abort); }
    };
    return { __proto__: null, get writer() { return writer; }, get readable() { return readable; }, close: () => (closing ??= close()), [Symbol.asyncDispose]() { return this.close(); } };
  };
  return [channel(one.writer, two.readable), channel(two.writer, one.readable)];
}

module.exports = { push, duplex, Waiters, PendingWrites };
