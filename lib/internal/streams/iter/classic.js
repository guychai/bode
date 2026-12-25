'use strict';
// Between node:stream and node:stream/iter: a Readable as a source and back, a Writable as a writer and back.
const { AbortError, aggregateTwoErrors, codes: { ERR_FALSY_VALUE_REJECTION, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_INVALID_STATE, ERR_OPERATION_FAILED, ERR_STREAM_WRITE_AFTER_END } } = require('internal/errors');
const { validateAbortSignal, validateInteger, validateObject, validateOneOf } = require('internal/validators');
const { toAsyncStreamable, drainableProtocol, kNormal, noop, Entry, sizeOf, writerChunk, writerChunks, writerSignal, withSignal } = require('internal/streams/iter/common');
const { normalizeAll } = require('internal/streams/iter/from');
const { Waiters, PendingWrites } = require('internal/streams/iter/push');
const { isNativeError } = require('util/types');

const has = (o, ...methods) => methods.every((name) => typeof o[name] === 'function');
const isError = (v) => { try { return isNativeError(v) || v instanceof Error; } catch { return false; } };

/** `reason` as an error a classic stream can be destroyed with; `reasons` remembers what it stands for. */
function toError(reason, reasons) {
  if (isError(reason)) return reason;
  let err;
  if (!reason) err = new ERR_FALSY_VALUE_REJECTION(reason);
  else { err = new ERR_OPERATION_FAILED('Non-Error value'); err.reason = reason; }
  reasons?.set(err, { reason });
  return err;
}

// ---- Readable -> source ----

const maxBatch = 128;
/** The iterator over what `stream` has buffered, a batch at a time. */
function batches(stream) {
  const state = stream._readableState;
  const normalize = state?.objectMode || state?.encoding;
  let wake = noop; let stopped = false; let started = false;
  const poke = () => { wake(); wake = noop; };
  async function* generate() {
    const { eos } = require('internal/streams/end-of-stream');
    stream.on('readable', poke);
    let error; // null once the stream ended
    const cleanup = eos(stream, { writable: false }, (err) => {
      error = err ? aggregateTwoErrors(error, err) : null;
      stream.removeListener('readable', poke);
      poke();
    });
    const cleanupAll = () => { stream.removeListener('close', cleanupAll); cleanup(); };
    stream.on('close', cleanupAll);
    try {
      while (!stopped) {
        const batch = [];
        for (let chunk; batch.length < maxBatch && !stream.destroyed && (batch.length === 0 || state?.length > 0) && (chunk = stream.read()) !== null;) batch.push(chunk);
        if (batch.length > 0) {
          const out = normalize ? await normalizeAll(batch) : batch;
          if (out !== null) yield out;
        } else if (error) throw error;
        else if (error === null) return;
        else await new Promise((resolve) => { wake = resolve; });
      }
    } catch (err) {
      error = aggregateTwoErrors(error, err);
      throw error;
    } finally {
      stream.removeListener('readable', poke);
      if (error === undefined || state?.autoDestroy) {
        require('internal/streams/destroy').destroyer(stream, null);
        if (state?.closeEmitted) cleanupAll();
      } else cleanupAll();
    }
  }
  const it = generate();
  const { next, return: finish, throw: fail } = it;
  const stop = () => { stopped = true; poke(); if (!started) stream.destroy(); };
  it.next = (value) => { started = true; return Reflect.apply(next, it, [value]); };
  it.return = (value) => { stop(); return Reflect.apply(finish, it, [value]); };
  it.throw = (reason) => { stop(); return Reflect.apply(fail, it, [reason]); };
  it[kNormal] = true;
  it.stream = stream;
  return it;
}

const sources = new WeakMap();
function fromReadable(readable) {
  if (readable === null || typeof readable !== 'object') throw new ERR_INVALID_ARG_TYPE('readable', 'Readable', readable);
  let source = sources.get(readable);
  if (source !== undefined) return source;
  if (typeof readable[toAsyncStreamable] === 'function') source = readable[toAsyncStreamable]();
  else if (!has(readable, 'read', 'pipe', 'destroy', 'on', 'removeListener')) throw new ERR_INVALID_ARG_TYPE('readable', 'Readable', readable);
  else source = batches(readable);
  sources.set(readable, source);
  return source;
}

// ---- source -> Readable ----

function highWaterMarkOf(options) {
  validateObject(options, 'options');
  const { highWaterMark = 64 * 1024 } = options;
  validateInteger(highWaterMark, 'options.highWaterMark', 0);
  return highWaterMark;
}

function toReadable(source, options = {}) {
  if (typeof source?.[Symbol.asyncIterator] !== 'function') throw new ERR_INVALID_ARG_TYPE('source', 'AsyncIterable', source);
  const highWaterMark = highWaterMarkOf(options);
  const { signal } = options;
  validateAbortSignal(signal, 'options.signal');
  const Readable = require('internal/streams/readable');
  const it = source[Symbol.asyncIterator]();
  let resume = null; let started = false; let done = false;
  const go = () => { const f = resume; resume = null; f?.(); };
  const pump = async () => {
    try {
      while (!done) {
        const { value: batch, done: ended } = await it.next();
        if (ended) { done = true; readable.push(null); return; }
        for (const chunk of batch) {
          if (readable.push(chunk)) continue;
          await new Promise((resolve) => { resume = resolve; });
          if (done) return;
        }
      }
    } catch (err) { done = true; readable.destroy(toError(err)); }
  };
  const readable = new Readable({
    __proto__: null, highWaterMark,
    read() { if (resume !== null) go(); else if (!started && !done) { started = true; pump(); } },
    destroy(err, callback) {
      done = true;
      go();
      const failed = (error) => callback(err || toError(error));
      try {
        const finish = it.return;
        if (typeof finish !== 'function') callback(err);
        else Promise.resolve(Reflect.apply(finish, it, [])).then(() => callback(err), failed);
      } catch (error) { failed(error); }
    },
  });
  if (signal) require('internal/streams/add-abort-signal').addAbortSignal(signal, readable);
  return readable;
}

function toReadableSync(source, options = {}) {
  if (typeof source?.[Symbol.iterator] !== 'function') throw new ERR_INVALID_ARG_TYPE('source', 'Iterable', source);
  const highWaterMark = highWaterMarkOf(options);
  const Readable = require('internal/streams/readable');
  const it = source[Symbol.iterator]();
  let batch = null; let i = 0;
  return new Readable({
    __proto__: null, highWaterMark,
    read() {
      try {
        for (;;) {
          while (batch !== null && i < batch.length) if (!this.push(batch[i++])) return;
          const { done, value } = it.next();
          if (done) { batch = null; this.push(null); return; }
          batch = value; i = 0;
        }
      } catch (err) { throw toError(err); }
    },
    destroy(err, callback) {
      batch = null;
      try { it.return?.(); } catch (error) { callback(err || toError(error)); return; }
      callback(err);
    },
  });
}

// ---- Writable -> writer ----

const writers = new WeakMap(); // Writable -> policy -> writer

/** A writer on a Writable: write() waits while that wants to be drained. */
class ClassicWriter {
  #stream; #policy; #highWaterMark; #written = 0;
  #failed = false; #error = undefined; #finished = false; #needDrain = false;
  #ending = null; #endStarted = false; // the promise of end(), and whether the stream was told
  #writes = new PendingWrites(); #drains = new Waiters(); #draining = false; #listening = true;
  constructor(stream, policy) {
    this.#stream = stream;
    this.#policy = policy;
    this.#highWaterMark = stream.writableHighWaterMark ?? 16384;
    stream.on('error', this.#onError);
    stream.on('finish', this.#onFinish);
    stream.on('close', this.#onClose);
    this.#sync();
    if (this.#failed) return;
    if (stream.writableFinished) this.#onFinish(); else if (stream.destroyed) this.#onClose();
  }

  // what happens to the stream
  #onError = (err) => { if (this.#failed) this.#unlisten(); else this.#stop(err); };
  #onFinish = () => {
    if (this.#failed || this.#finished) return;
    this.#finished = true;
    this.#drains.resolve(false);
    this.#writes.reject(new AbortError());
    this.#quiet();
    this.#unlisten();
    this.#settleEnd('resolve', this.#written);
  };
  #onClose = () => {
    this.#sync();
    if (this.#failed) this.#unlisten();
    else if (this.#stream.writableFinished) { this.#onFinish(); this.#unlisten(); } else if (!this.#finished) {
      this.#finished = true;
      this.#giveUp(new AbortError());
      this.#unlisten();
    }
  };
  #onDrain = () => { this.#needDrain = false; this.#flush(); };
  #unlisten() {
    if (!this.#listening) return;
    this.#listening = false;
    this.#stream.removeListener('error', this.#onError);
    this.#stream.removeListener('finish', this.#onFinish);
    this.#stream.removeListener('close', this.#onClose);
  }
  /** Listens for 'drain' while somebody waits for it. */
  #awaitDrain() { if (!this.#draining) { this.#draining = true; this.#stream.on('drain', this.#onDrain); } }
  #quiet(force = true) {
    if (!this.#draining || (!force && (this.#needDrain || this.#writes.length > 0 || this.#drains.length > 0))) return;
    this.#draining = false;
    this.#stream.removeListener('drain', this.#onDrain);
  }
  /** Fails what waits with `reason`. */
  #giveUp(reason) {
    this.#drains.reject(reason);
    this.#writes.reject(reason);
    this.#quiet();
    this.#settleEnd('reject', reason);
  }
  #settleEnd(how, value) { const ending = this.#ending; this.#ending = null; ending?.[how](value); }
  #stop(reason, listen = false) {
    if (this.#failed) return;
    this.#failed = true;
    this.#error = reason;
    this.#giveUp(reason);
    if (!listen) this.#unlisten();
  }
  /** Notices an error of which there was no event yet. */
  #sync() { const { errored } = this.#stream; if (!this.#failed && errored !== undefined && errored !== null) this.#stop(errored, true); }

  // writing
  #open() { this.#sync(); const s = this.#stream; return !this.#failed && !this.#finished && !s.destroyed && !s.writableFinished && !s.writableEnded; }
  get #full() { const s = this.#stream; return this.#needDrain || !!s.writableNeedDrain || (this.#highWaterMark > 0 && (s.writableLength ?? 0) >= this.#highWaterMark); }
  #put(chunks) {
    const s = this.#stream;
    const cork = chunks.length > 1 && has(s, 'cork', 'uncork');
    if (cork) s.cork();
    try {
      for (const chunk of chunks) {
        if (!s.write(chunk)) { this.#needDrain = true; this.#awaitDrain(); }
        this.#written += sizeOf(chunk);
      }
    } finally { if (cork) s.uncork(); }
    if (this.#failed) throw this.#error;
  }
  #flush() {
    this.#writes.flush(() => this.#open() && !this.#full, (entry) => this.#put(entry.chunks));
    if (this.#writes.length > 0) this.#awaitDrain();
    else if (this.#ending !== null) this.#drains.resolve(false);
    else if (this.#open() && !this.#full) this.#drains.resolve(true);
    this.#quiet(false);
    this.#startEnd();
  }
  #write(chunks, options) {
    const signal = writerSignal(options);
    this.#sync();
    if (this.#failed) return Promise.reject(this.#error);
    if (this.#ending !== null || !this.#open()) return Promise.reject(new ERR_STREAM_WRITE_AFTER_END.TypeError());
    if (signal?.aborted) return Promise.reject(signal.reason);
    if (chunks.length === 0) return Promise.resolve();
    try {
      if (this.#writes.length === 0 && !this.#full) { this.#put(chunks); return Promise.resolve(); }
      const entry = new Entry(chunks);
      if (this.#policy === 'drop-newest') { this.#written += entry.byteLength; return Promise.resolve(); }
      const written = this.#writes.queue(entry, signal, this.#policy, () => { this.#quiet(false); this.#flush(); });
      this.#awaitDrain();
      return written;
    } catch (err) { return Promise.reject(err); }
  }
  get canWrite() { return this.#ending !== null || !this.#open() ? null : this.#writes.length === 0 && !this.#full; }
  write(chunk, options) { return this.#write([writerChunk(chunk)], options); }
  writev(chunks, options) { return this.#write(writerChunks(chunks), options); }
  // A Writable cannot promise to take anything at once.
  writeSync(chunk) { writerChunk(chunk); return false; }
  writevSync(chunks) { writerChunks(chunks); return false; }
  endSync() { return -1; }
  end(options) {
    const signal = writerSignal(options);
    this.#sync();
    if (this.#failed) return Promise.reject(this.#error);
    if (signal?.aborted) return Promise.reject(signal.reason);
    if (this.#ending === null) {
      if (this.#stream.writableFinished || this.#stream.destroyed) return withSignal(Promise.resolve(this.#written), signal);
      this.#ending = Promise.withResolvers();
      const { promise } = this.#ending;
      this.#startEnd();
      return withSignal(promise, signal);
    }
    return withSignal(this.#ending.promise, signal);
  }
  #startEnd() {
    if (this.#ending === null || this.#endStarted || this.#writes.length > 0) return;
    this.#endStarted = true;
    try {
      if (!this.#stream.writableEnded) this.#stream.end();
      this.#sync();
      if (!this.#failed && this.#stream.writableFinished) this.#onFinish();
    } catch (err) {
      this.#stop(err, true);
      try { this.#stream.destroy(toError(err)); } catch { this.#unlisten(); }
    }
  }
  fail(reason) {
    this.#sync();
    if (this.#failed || this.#stream.writableFinished || this.#stream.destroyed) return;
    this.#stop(reason, true);
    try { this.#stream.destroy(toError(reason)); } catch (err) { this.#unlisten(); throw err; }
  }
  [Symbol.asyncDispose]() {
    if (this.#ending !== null) return this.#ending.promise;
    if (this.#open()) this.fail();
    return Promise.resolve();
  }
  [Symbol.dispose]() { this.fail(); }
  [drainableProtocol]() {
    const can = this.canWrite;
    if (can === null) return null;
    if (can) return Promise.resolve(true);
    this.#awaitDrain();
    return this.#drains.wait();
  }
}

function fromWritable(writable, options = {}) {
  if (writable === null || writable === undefined || !has(writable, 'write', 'end', 'destroy', 'on', 'removeListener')) throw new ERR_INVALID_ARG_TYPE('writable', 'Writable', writable);
  validateObject(options, 'options');
  const { backpressure = 'strict' } = options;
  validateOneOf(backpressure, 'options.backpressure', ['strict', 'unbounded', 'drop-oldest', 'drop-newest']);
  if (writable.writableObjectMode) throw new ERR_INVALID_STATE('Cannot create a stream/iter Writer from an object-mode Writable');
  if (backpressure === 'drop-oldest') throw new ERR_INVALID_ARG_VALUE('options.backpressure', backpressure, 'drop-oldest is not supported for classic stream.Writable');
  let made = writers.get(writable);
  if (made === undefined) writers.set(writable, made = new Map());
  let writer = made.get(backpressure);
  if (writer === undefined) made.set(backpressure, writer = new ClassicWriter(writable, backpressure));
  return writer;
}

// ---- writer -> Writable ----

function toWritable(writer) {
  if (typeof writer?.write !== 'function') throw new ERR_INVALID_ARG_TYPE('writer', 'Writer', writer);
  const Writable = require('internal/streams/writable');
  const batches = has(writer, 'writev');
  const reasons = new WeakMap();
  let ended = false;
  const bytesOf = (chunk, encoding) => (typeof chunk === 'string' ? Buffer.from(chunk, encoding) : chunk);
  /** Tries `now(...)`, then waits for `later(...)` if that is false. */
  const attempt = (now, later, callback) => {
    const failed = (err) => callback(toError(err, reasons));
    try {
      if (now?.()) { queueMicrotask(callback); return; }
      later().then(() => callback(), failed);
    } catch (err) { failed(err); }
  };
  return new Writable({
    __proto__: null,
    write(chunk, encoding, callback) {
      const bytes = bytesOf(chunk, encoding);
      attempt(has(writer, 'writeSync') ? () => writer.writeSync(bytes) : undefined, () => writer.write(bytes), callback);
    },
    writev: !batches ? undefined : (entries, callback) => {
      const chunks = entries.map(({ chunk, encoding }) => bytesOf(chunk, encoding));
      attempt(has(writer, 'writevSync') ? () => writer.writevSync(chunks) : undefined, () => writer.writev(chunks), callback);
    },
    final(callback) {
      const finished = (err) => { if (!err) ended = true; callback(err); };
      if (!has(writer, 'end')) attempt(() => true, undefined, finished);
      else attempt(has(writer, 'endSync') ? () => writer.endSync() >= 0 : undefined, () => writer.end(), finished);
    },
    destroy(err, callback) {
      if (!err && ended) { callback(); return; }
      const failed = (error) => callback(err || toError(error, reasons));
      try {
        let result;
        if (has(writer, 'fail')) { if (err) writer.fail(reasons.has(err) ? reasons.get(err).reason : err); else writer.fail(); } else if (has(writer, Symbol.dispose)) writer[Symbol.dispose]();
        else if (has(writer, Symbol.asyncDispose)) result = writer[Symbol.asyncDispose]();
        if (result === undefined) callback(err); else Promise.resolve(result).then(() => callback(err), failed);
      } catch (error) { failed(error); }
    },
  });
}

module.exports = { batches, fromReadable, fromWritable, toReadable, toReadableSync, toWritable };
