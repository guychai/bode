'use strict';
// One source for many readers: broadcast(), which is written to, and share(), which pulls from its source
// when a reader asks. Both keep the batches that some reader has not had yet, within a budget of bytes.
const { codes: { ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_INVALID_RETURN_VALUE, ERR_INVALID_STATE, ERR_OUT_OF_RANGE } } = require('internal/errors');
const DOMException = require('internal/domexception');
const { abortSignal } = require('internal/abort_controller');
const { broadcastProtocol, shareProtocol, shareSyncProtocol, drainableProtocol, end, item, Serial, Deque, readOptions, signalField, bufferFields, checkBudget, writerChunk, writerChunks, writerSignal, Entry, protocolOf, splitArgs, onAborted, withSignal, closeIterator } = require('internal/streams/iter/common');
const { from, fromSync, isSyncIterable, isAsyncIterable, kReadNow } = require('internal/streams/iter/from');
const { pullConsumer, pullSync, consume } = require('internal/streams/iter/pull');
const { Waiters, PendingWrites } = require('internal/streams/iter/push');

const done = Promise.resolve();
const defaultBudget = 65536;
const rejecting = (signal) => ({ __proto__: null, async *[Symbol.asyncIterator]() { throw signal.reason; } });

/** The entries that readers still need. A reader is `{ cursor, gone, failed, error }`, its cursor counted from the first entry ever. */
class Window {
  #entries = new Deque(); #start = 0; #bytes = 0; #budget;
  readers = new Set();
  constructor(budget) { this.#budget = budget; }
  get full() { return this.#bytes >= this.#budget; }
  get bytes() { return this.#bytes; }
  join(more) { const reader = { __proto__: null, cursor: this.#start, gone: false, failed: false, error: undefined, ...more }; this.readers.add(reader); return reader; }
  add(entry) { this.#entries.push(entry); this.#bytes += entry.byteLength; }
  /** What `reader` reads next, if it is there. */
  peek(reader) { return this.#entries.get(reader.cursor - this.#start); }
  /** Moves `reader` on; says whether that made room. */
  advance(reader) { return reader.cursor++ === this.#start && this.#trim(); }
  /** Takes `reader` out; says whether that made room. */
  leave(reader) { reader.gone = true; return this.readers.delete(reader) && reader.cursor === this.#start && this.#trim(); }
  #trim() {
    if (this.readers.size === 0) return false; // the next reader starts with what is here
    let first = this.#start + this.#entries.length;
    for (const reader of this.readers) if (reader.cursor < first) first = reader.cursor;
    if (first === this.#start) return false;
    while (this.#start < first) this.#shift();
    return true;
  }
  #shift() { this.#bytes -= this.#entries.shift().byteLength; this.#start++; }
  /** Makes room by dropping the oldest entries, also for readers that have not had them. */
  dropOldest() {
    while (this.full && this.#entries.length > 0) this.#shift();
    for (const reader of this.readers) if (reader.cursor < this.#start) reader.cursor = this.#start;
  }
  clear() { this.#start += this.#entries.length; this.#entries.clear(); this.#bytes = 0; }
  /** Ends all readers, with an error if `failed`. */
  dismiss(failed, error) { for (const reader of this.readers) { reader.gone = true; reader.failed = failed; reader.error = error; } this.readers.clear(); }
}

// ---- broadcast ----

class Channel {
  #window; #policy; #signal; #onAbort; #onCancel;
  #writer = 'open'; #error = undefined; #ended = false; #failed = false; #cancelled = false; #written = 0;
  #writes = new PendingWrites(); #drains = new Waiters(); #end = null;
  constructor({ budget = defaultBudget, backpressure, signal }) {
    this.#window = new Window(checkBudget(budget));
    this.#policy = backpressure;
    if (signal !== undefined) { this.#signal = signal; this.#onAbort = () => this.cancel(true, signal.reason); onAborted(signal, this.#onAbort); }
  }
  get policy() { return this.#policy; }
  get readerCount() { return this.#window.readers.size; }
  set onCancel(f) { this.#onCancel = f; }

  // the readers' side
  join() {
    const reader = this.#window.join({ waits: new Waiters() });
    const leave = async () => { this.#leave(reader); return end(); };
    return { __proto__: null, [Symbol.asyncIterator]: () => ({ __proto__: null, next: async () => this.#read(reader) ?? reader.waits.wait(), return: leave, throw: leave }) };
  }
  #leave(reader) {
    const room = this.#window.leave(reader);
    reader.waits.resolve(end());
    if (room) this.#roomMade();
    this.#checkEnd();
  }
  /** The next result for `reader`, or undefined when there is none yet. */
  #read(reader) {
    if (reader.gone) { if (reader.failed) throw reader.error; return end(); }
    const entry = this.#window.peek(reader);
    if (entry !== undefined) {
      let batch;
      try { batch = entry.read(); } catch (err) { this.fail(err); if (!this.#failed) this.#abort(err); this.#window.clear(); throw err; }
      if (this.#window.advance(reader)) this.#roomMade();
      return item(batch);
    }
    if (this.#failed) { this.#window.leave(reader); reader.failed = true; reader.error = this.#error; throw reader.error; }
    if (this.#ended) { this.#leave(reader); return end(); }
    return undefined;
  }
  #serve() {
    for (const reader of this.#window.readers) {
      while (reader.waits.length > 0) {
        let result;
        try { result = this.#read(reader); } catch (err) { reader.waits.shift()?.reject(err); continue; }
        if (result === undefined) break;
        reader.waits.shift()?.resolve(result);
      }
    }
  }
  /** Ends all readers; those that wait are told now. */
  #dismiss(failed, error) {
    const readers = [...this.#window.readers];
    this.#window.dismiss(failed, error);
    for (const { waits } of readers) if (failed) waits.reject(error); else waits.resolve(end());
    this.#cleanup();
  }
  cancel(failed, reason) {
    if (this.#cancelled) return;
    this.#cancelled = this.#ended = true;
    if (failed) { this.#failed = true; this.#error = reason; }
    if (this.#writer === 'open' || this.#writer === 'closing') {
      this.#writer = 'closed';
      this.#writes.reject(new DOMException('Broadcast cancelled', 'AbortError'));
      this.#drains.resolve(false);
      this.#end?.resolve(this.#written);
    }
    this.#dismiss(failed, reason);
    const onCancel = this.#onCancel;
    this.#onCancel = undefined;
    onCancel?.(reason);
  }
  #cleanup() { if (this.#onAbort !== undefined) { this.#signal.removeEventListener('abort', this.#onAbort); this.#onAbort = undefined; } }

  // the writer's side
  get canWrite() { return this.#writer !== 'open' || this.#ended ? null : !this.#window.full; }
  #room() { return !this.#ended && !this.#window.full; }
  #roomMade() {
    if (!this.#room()) return;
    this.#writes.flush(() => this.#room(), (entry) => this.#add(entry));
    this.#finish();
    if (this.#writer === 'open' && this.#room()) this.#drains.resolve(true);
  }
  #add(entry) { if (entry.byteLength > 0) { this.#window.add(entry); this.#written += entry.byteLength; this.#serve(); } }
  put(entry) {
    if (this.#writer !== 'open' || this.#ended) return false;
    if (entry.byteLength > 0 && this.#window.full) {
      if (this.#policy === 'drop-newest') { this.#written += entry.byteLength; return true; }
      if (this.#policy !== 'drop-oldest') return false;
      this.#window.dropOldest();
      this.#add(entry);
      this.#roomMade();
    } else this.#add(entry);
    return true;
  }
  async write(entry, signal) {
    if (this.#writer === 'errored') throw this.#error;
    if (this.#writer !== 'open') throw new ERR_INVALID_STATE.TypeError('Writer is closed');
    signal?.throwIfAborted();
    if (!this.put(entry)) await this.#writes.queue(entry, signal, this.#policy, () => this.#finish());
  }
  /** Ends the readers' side once no write waits any more. */
  #finish() {
    if (this.#writer !== 'closing' || this.#writes.length > 0 || this.#ended) return;
    this.#ended = true;
    this.#serve();
    this.#checkEnd();
  }
  #checkEnd() {
    if (!this.#ended || this.#window.readers.size > 0) return;
    this.#cleanup();
    if (this.#writer === 'closing') { this.#writer = 'closed'; this.#end?.resolve(this.#written); }
  }
  get state() { return this.#writer; }
  get error() { return this.#error; }
  get written() { return this.#written; }
  startEnd() { if (this.#writer === 'open') { this.#writer = 'closing'; this.#drains.resolve(false); this.#finish(); } }
  whenEnded() { this.#end ??= Promise.withResolvers(); return this.#end.promise; }
  waitForDrain() { return this.#drains.wait(); }
  fail(reason) {
    if (this.#writer === 'errored' || this.#writer === 'closed') return;
    this.#writer = 'errored';
    this.#writes.reject(reason);
    this.#drains.reject(reason);
    this.#end?.reject(reason);
    this.#abort(reason);
  }
  #abort(reason) { this.#ended = this.#failed = true; this.#error = reason; this.#dismiss(true, reason); }
}

class BroadcastWriter {
  #channel;
  constructor(channel) { this.#channel = channel; }
  [drainableProtocol]() { const can = this.canWrite; return can === null ? null : can ? Promise.resolve(true) : this.#channel.waitForDrain(); }
  get canWrite() { return this.#channel.canWrite; }
  #write(entry, options) {
    const signal = writerSignal(options);
    return signal === undefined && this.#channel.put(entry) ? done : this.#channel.write(entry, signal);
  }
  write(chunk, options) { return this.#write(new Entry([writerChunk(chunk)]), options); }
  writev(chunks, options) { return this.#write(new Entry(writerChunks(chunks)), options); }
  writeSync(chunk) { return this.#channel.put(new Entry([writerChunk(chunk)])); }
  writevSync(chunks) { return this.#channel.put(new Entry(writerChunks(chunks))); }
  end(options) {
    const signal = writerSignal(options);
    const channel = this.#channel;
    if (channel.state === 'errored') return Promise.reject(channel.error);
    if (channel.state === 'closed') return Promise.resolve(channel.written);
    if (signal?.aborted) return Promise.reject(signal.reason);
    const ended = channel.whenEnded();
    channel.startEnd();
    return withSignal(ended, signal);
  }
  endSync() {
    if (this.#channel.state === 'closing') return -1;
    this.#channel.startEnd();
    return this.#channel.state === 'closed' ? this.#channel.written : -1;
  }
  fail(reason) { this.#channel.fail(reason); }
  [Symbol.asyncDispose]() {
    if (this.#channel.state === 'closing') return this.#channel.whenEnded();
    this.fail();
    return Promise.resolve();
  }
  [Symbol.dispose]() { this.fail(); }
}

class BroadcastReaders {
  #channel;
  constructor(channel) { this.#channel = channel; }
  get backpressurePolicy() { return this.#channel.policy; }
  get consumerCount() { return this.#channel.readerCount; }
  push(...args) {
    const { transforms, options } = splitArgs(args);
    const { signal } = readOptions(options, [signalField]);
    if (signal?.aborted) return rejecting(signal);
    const reader = this.#channel.join();
    return transforms.length > 0 || signal !== undefined ? pullConsumer(reader, transforms, signal) : reader;
  }
  cancel(reason) { this.#channel.cancel(arguments.length > 0, reason); }
  [Symbol.dispose]() { this.cancel(); }
}

const multiFields = [...bufferFields, signalField];
function open(options) {
  const channel = new Channel(options);
  return { channel, result: { __proto__: null, writer: new BroadcastWriter(channel), broadcast: new BroadcastReaders(channel) } };
}
const broadcast = (options) => open(readOptions(options, multiFields)).result;

/** Calls the protocol method of `input`, if it has one. */
function viaProtocol(input, symbol, name, options) {
  const method = protocolOf(input, symbol);
  if (method === undefined) return undefined;
  const result = Reflect.apply(method, input, [options]);
  if (result === null || typeof result !== 'object') throw new ERR_INVALID_RETURN_VALUE('an object', `[Symbol.for('Stream.${name}')]`, result);
  return result;
}

const Broadcast = {
  __proto__: null,
  from(input, options) {
    const own = viaProtocol(input, broadcastProtocol, 'broadcastProtocol', options);
    if (own !== undefined) return own;
    const source = from(input);
    options = readOptions(options, multiFields);
    const { signal } = options;
    const { channel, result } = open(options);
    // Cancelling the broadcast stops the reading of the source.
    const controller = new AbortController();
    if (signal?.aborted) abortSignal(controller.signal, signal.reason);
    channel.onCancel = (reason) => { if (!controller.signal.aborted) abortSignal(controller.signal, reason); };
    const write = (batch) => { const entry = new Entry(batch); return channel.put(entry) ? undefined : channel.write(entry, signal); };
    (async () => {
      try {
        controller.signal.throwIfAborted();
        await consume(source[Symbol.asyncIterator](), controller.signal, write, options.backpressure === 'strict' || options.backpressure === 'unbounded');
        if (result.writer.endSync() < 0) await result.writer.end(signal === undefined ? undefined : { __proto__: null, signal });
      } catch (err) { if (!controller.signal.aborted) channel.fail(err); } finally { channel.onCancel = undefined; }
    })();
    return result;
  },
};

// ---- share ----

/** The entries of a batch. With drop-oldest a batch over the budget is kept in parts, so that not all of it is dropped at once. */
function entriesOf(batch, policy, budget) {
  const whole = new Entry(batch);
  if (policy !== 'drop-oldest' || whole.byteLength < budget || batch.length < 2) return [whole];
  const parts = [[]];
  let size = 0;
  for (let i = 0; i < batch.length; i++) {
    if (size > 0 && size + whole.sizes[i] >= budget) { parts.push([]); size = 0; }
    parts.at(-1).push(batch[i]);
    size += whole.sizes[i];
  }
  return parts.map((part) => new Entry(part));
}

/** What share() and shareSync() have in common: the window, and how the source ended. */
class Source {
  window; budget; policy; source; iterator = null;
  ended = false; failed = false; error = undefined; cancelled = false;
  constructor(source, { budget = defaultBudget, backpressure }) { this.window = new Window(checkBudget(budget)); this.budget = budget; this.policy = backpressure; this.source = source; }
  add(batch) { for (const entry of entriesOf(batch, this.policy, this.budget)) this.window.add(entry); }
  fail(err) { this.ended = this.failed = true; this.error = err; }
  overBudget() { return new ERR_OUT_OF_RANGE('buffered bytes', `< ${this.budget}`, this.window.bytes); }
}

class Shared {
  #s; #signal; #onAbort; #pull = null; #changed = new Waiters();
  constructor(source, options) {
    this.#s = new Source(source, options);
    const { signal } = options;
    if (signal !== undefined) { this.#signal = signal; this.#onAbort = () => this.cancel(signal.reason); onAborted(signal, this.#onAbort); }
  }
  get consumerCount() { return this.#s.window.readers.size; }
  pull(...args) {
    const { transforms, options } = splitArgs(args);
    const { signal } = readOptions(options, [signalField]);
    if (signal?.aborted) return rejecting(signal);
    const reader = this.#join();
    return transforms.length > 0 || signal !== undefined ? pullConsumer(reader, transforms, signal) : reader;
  }
  #join() {
    const reader = this.#s.window.join();
    const serial = new Serial();
    const read = () => this.#read(reader);
    const leave = async () => { this.#leave(reader); return end(); };
    return { __proto__: null, [Symbol.asyncIterator]: () => ({ __proto__: null, next: () => serial.run(read), return: leave, throw: leave }) };
  }
  #leave(reader) {
    if (this.#s.window.leave(reader)) this.#changed.resolve();
    this.#cleanup();
  }
  /** The next result for `reader`, or undefined if the source has to be read for it. */
  #ready(reader) {
    const s = this.#s;
    if (reader.gone) { if (reader.failed) throw reader.error; return end(); }
    const entry = s.window.peek(reader);
    if (entry !== undefined && !s.cancelled) {
      let batch;
      try { batch = entry.read(); } catch (err) { this.cancel(err); throw err; }
      if (s.window.advance(reader)) this.#changed.resolve();
      return item(batch);
    }
    if (!s.ended && !s.cancelled) return undefined;
    this.#leave(reader);
    reader.failed = s.failed;
    reader.error = s.error;
    if (s.failed) throw s.error;
    return end();
  }
  /** Not an async function: what can be told at once keeps no promise. */
  #read(reader) {
    const s = this.#s;
    for (;;) {
      const result = this.#ready(reader);
      if (result !== undefined) return result;
      let wait;
      if (!s.window.full) {
        if (this.#pullNow()) continue;
        wait = this.#pullSource(false);
      } else if (s.policy === 'strict') {
        const err = s.overBudget();
        this.#leave(reader);
        throw err;
      } else if (s.policy === 'drop-oldest') { s.window.dropOldest(); continue; } else wait = s.policy === 'unbounded' ? this.#changed.wait() : this.#dropNext();
      return wait.then(() => this.#read(reader));
    }
  }
  /** Reads a batch for nobody, then waits for room. */
  async #dropNext() {
    const s = this.#s;
    await this.#pullSource(true);
    while (s.window.full && !s.ended && !s.cancelled) await this.#changed.wait();
  }
  #open() { return (this.#s.iterator ??= this.#s.source[Symbol.asyncIterator]()); }
  /** Reads a batch without waiting, if the source can do that. */
  #pullNow() {
    const s = this.#s;
    if (this.#pull !== null) return false;
    try {
      const batch = this.#open()[kReadNow]?.();
      if (batch === undefined) return false;
      if (batch === null) s.ended = true; else s.add(batch);
    } catch (err) { s.fail(err); }
    this.#changed.resolve();
    return true;
  }
  /** Reads a batch; readers that ask meanwhile wait for the same one. */
  #pullSource(drop) {
    const s = this.#s;
    if (this.#pull !== null) return this.#pull.promise;
    const pull = this.#pull = Promise.withResolvers();
    const settle = (f) => (value) => {
      if (this.#pull !== pull) return; // cancelled
      this.#pull = null;
      try { f(value); } catch (err) { s.fail(err); }
      this.#cleanup();
      this.#changed.resolve();
      pull.resolve();
    };
    const failed = settle((err) => s.fail(err));
    try { this.#open().next().then(settle((r) => { if (r.done) s.ended = true; else if (!drop) s.add(r.value); }), failed); } catch (err) { failed(err); }
    return pull.promise;
  }
  cancel(reason) {
    const s = this.#s;
    if (s.cancelled) return;
    s.cancelled = true;
    if (arguments.length > 0) { s.failed = true; s.error = reason; } else s.failed = false;
    if (s.iterator !== null) closeIterator(s.iterator, true);
    s.window.dismiss(s.failed, s.error);
    s.window.clear();
    this.#pull?.resolve();
    this.#pull = null;
    this.#changed.resolve();
    this.#cleanup(true);
  }
  #cleanup(now = this.#s.ended && this.#s.window.readers.size === 0) {
    if (now && this.#onAbort !== undefined) { this.#signal.removeEventListener('abort', this.#onAbort); this.#onAbort = undefined; }
  }
  [Symbol.dispose]() { this.cancel(); }
}

class SyncShared {
  #s; #reading = false;
  constructor(source, options) { this.#s = new Source(source, options); }
  get consumerCount() { return this.#s.window.readers.size; }
  pull(...transforms) {
    const { window } = this.#s;
    const reader = window.join();
    const leave = () => { window.leave(reader); return end(); };
    const raw = { __proto__: null, [Symbol.iterator]: () => ({ __proto__: null, next: () => this.#read(reader), return: leave, throw: leave }) };
    return transforms.length > 0 ? pullSync(raw, ...transforms) : raw;
  }
  #read(reader) {
    const s = this.#s;
    for (;;) {
      if (reader.gone) { if (reader.failed) throw reader.error; return end(); }
      if (s.failed) { s.window.leave(reader); reader.failed = true; reader.error = s.error; throw s.error; }
      const entry = s.window.peek(reader);
      if (entry !== undefined && !s.cancelled) {
        let batch;
        try { batch = entry.read(); } catch (err) { this.cancel(err); s.window.clear(); throw err; }
        s.window.advance(reader);
        return item(batch);
      }
      if (s.ended || s.cancelled) { s.window.leave(reader); return end(); }
      if (s.window.full) {
        if (s.policy === 'strict') { const err = s.overBudget(); s.window.leave(reader); throw err; }
        s.window.dropOldest();
      }
      this.#pullSource();
    }
  }
  #pullSource() {
    const s = this.#s;
    if (this.#reading) throw new ERR_INVALID_STATE('shareSync() source cannot be read while it is producing a value');
    this.#reading = true;
    try {
      s.iterator ??= s.source[Symbol.iterator]();
      const r = s.iterator.next();
      if (r.done) s.ended = true; else s.add(r.value);
    } catch (err) { s.fail(err); } finally { this.#reading = false; }
  }
  cancel(reason) {
    const s = this.#s;
    if (s.cancelled) return;
    s.cancelled = true;
    const failed = arguments.length > 0;
    if (failed) { s.failed = true; s.error = reason; }
    try { s.iterator?.return?.(); } catch { /* the source is given up anyway */ }
    s.window.dismiss(failed, reason);
  }
  [Symbol.dispose]() { this.cancel(); }
}

function share(source, options) {
  const normal = from(source);
  return new Shared(normal, readOptions(options, multiFields));
}
function shareSync(source, options) {
  const normal = fromSync(source);
  options = readOptions(options, bufferFields);
  if (options.budget !== undefined) checkBudget(options.budget);
  const { backpressure } = options;
  if (backpressure === 'unbounded' || backpressure === 'drop-newest') throw new ERR_INVALID_ARG_VALUE('options.backpressure', backpressure, `${backpressure} is not supported by shareSync()`);
  return new SyncShared(normal, options);
}

const Share = {
  __proto__: null,
  from(input, options) {
    const own = viaProtocol(input, shareProtocol, 'shareProtocol', options);
    if (own !== undefined) return own;
    if (isAsyncIterable(input) || isSyncIterable(input)) return share(input, options);
    throw new ERR_INVALID_ARG_TYPE('input', ['Shareable', 'AsyncIterable', 'Iterable'], input);
  },
};
const SyncShare = {
  __proto__: null,
  fromSync(input, options) {
    const own = viaProtocol(input, shareSyncProtocol, 'shareSyncProtocol', options);
    if (own !== undefined) return own;
    if (isSyncIterable(input)) return shareSync(input, options);
    throw new ERR_INVALID_ARG_TYPE('input', ['SyncShareable', 'Iterable'], input);
  },
};

module.exports = { broadcast, Broadcast, share, shareSync, Share, SyncShare };
