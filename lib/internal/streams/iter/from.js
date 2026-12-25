'use strict';
// from() and fromSync(): anything that holds bytes, as an iterable of batches.
const { codes: { ERR_INVALID_ARG_TYPE } } = require('internal/errors');
const { isAnyArrayBuffer, isPromise, isUint8Array } = require('util/types');
const DOMException = require('internal/domexception');
const { toStreamable, toAsyncStreamable, kNormal, noop, IterResult, end, item, handled, isObject, Serial, encode, protocolOf, closeIterator, badResult } = require('internal/streams/iter/common');

const maxBatch = 128;
const aborted = () => new DOMException('Aborted', 'AbortError');

/** The bytes of a value that is a chunk by itself; undefined for anything else. */
function chunkOf(value) {
  if (isUint8Array(value)) return value;
  if (typeof value === 'string') return encode(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (isAnyArrayBuffer(value)) return new Uint8Array(value);
  return undefined;
}
const isSyncIterable = (v) => typeof v !== 'string' && typeof v?.[Symbol.iterator] === 'function';
const isAsyncIterable = (v) => typeof v?.[Symbol.asyncIterator] === 'function';
const isBatch = (v) => Array.isArray(v) && v.every(isUint8Array);

const syncKinds = ['string', 'ArrayBuffer', 'ArrayBufferView', 'Iterable', 'toStreamable'];
const asyncKinds = ['string', 'ArrayBuffer', 'ArrayBufferView', 'Iterable', 'AsyncIterable', 'toStreamable', 'toAsyncStreamable'];

/** A value from a source that is neither a chunk nor a batch, and has to be taken apart. */
class Raw { constructor(value) { this.value = value; } }

/** Reads a sync iterable. Chunks that come one by one are gathered into batches. */
class SyncReader {
  #source; #cancel; #iterator = null; #next; #state = 0; #batch = []; #held;
  constructor(source, cancel) { this.#source = source; this.#cancel = cancel; }
  /** A batch, a Raw value, or null at the end. An error of the source ends it without a call of return(). */
  read() {
    if (this.#state === 2) return null;
    if (this.#held !== undefined) { const held = this.#held; this.#held = undefined; return held; }
    try {
      if (this.#state === 0) {
        this.#state = 1;
        this.#cancel?.check();
        if (!isSyncIterable(this.#source)) throw new ERR_INVALID_ARG_TYPE('source', ['Iterable', 'AsyncIterable'], this.#source);
        this.#iterator = this.#source[Symbol.iterator]();
        this.#next = this.#iterator.next;
      }
      for (;;) {
        const result = Reflect.apply(this.#next, this.#iterator, []);
        if (!isObject(result)) throw badResult('next', result);
        if (result.done) { this.#state = 2; return this.#take(null); }
        const value = result.value;
        if (this.#cancel?.cancelled) { this.close(true); throw this.#cancel.reason; }
        if (isUint8Array(value)) {
          if (this.#batch.push(value) === maxBatch) return this.#take(null);
        } else if (!isBatch(value)) return this.#take(new Raw(value));
        else if (value.length > 0) return this.#take(value);
        else if (this.#batch.length > 0) return this.#take(null);
      }
    } catch (err) { this.#state = 2; throw err; }
  }
  /** The gathered batch if there is one, with `then` kept for the next read; otherwise `then`. */
  #take(then) {
    if (this.#batch.length === 0) return then;
    const batch = this.#batch;
    this.#batch = [];
    this.#held = then ?? undefined;
    return batch;
  }
  close(quiet) {
    if (this.#state !== 1) { this.#state = 2; return; }
    this.#state = 2;
    this.#held = undefined;
    try {
      const close = this.#iterator.return;
      if (close === undefined || close === null) return;
      const result = Reflect.apply(close, this.#iterator, []);
      if (!isObject(result)) throw badResult('return', result);
    } catch (err) { if (!quiet) throw err; }
  }
}

/** Lets return() and throw() of an iterator interrupt what it is waiting for. */
class Cancel {
  cancelled = false; reason = undefined; quiet = false; #wake = null;
  cancel(reason, quiet = false) {
    if (this.cancelled) return;
    this.cancelled = true;
    this.reason = reason;
    this.quiet = quiet;
    this.#wake?.();
  }
  check() { if (this.cancelled) throw this.reason; }
  /** `map(value)` once `value` is there. `failed` is called before a rejection, from wherever it comes. */
  wait(value, map = (v) => v, failed = noop) {
    return new Promise((resolve, reject) => {
      const wake = () => { this.#wake = null; failed(); reject(this.reason); };
      if (this.cancelled) { queueMicrotask(wake); return; }
      this.#wake = wake;
      const fail = (err) => { if (this.#wake !== wake) return; this.#wake = null; failed(); reject(err); };
      Promise.resolve(value).then((v) => {
        if (this.#wake !== wake) return;
        try {
          resolve(map(v));
          if (this.#wake === wake) this.#wake = null; // unless map() waits for something itself
        } catch (err) { fail(err); }
      }, fail);
    });
  }
}

/**
 * Reads an async iterable. An error of the source ends it without a call of return(); a read that is
 * cancelled closes the iterator without waiting for it.
 */
class AsyncReader {
  #source; #cancel; #iterator = null; #next; #open = true; #abandoned = false;
  constructor(source, cancel) { this.#source = source; this.#cancel = cancel; }
  /** What `map(done, value)` makes of the next result. */
  pull(map = (done, value) => new IterResult(done, value), failed = noop) {
    const lost = () => { if (this.#cancel.cancelled) { this.#abandoned = true; this.close(true); } else this.#open = false; failed(); };
    let next;
    try {
      if (this.#iterator === null) {
        this.#cancel.check();
        this.#iterator = this.#source[Symbol.asyncIterator]();
        this.#next = this.#iterator.next;
      }
      next = Reflect.apply(this.#next, this.#iterator, []);
    } catch (err) { lost(); return Promise.reject(err); }
    return this.#cancel.wait(next, (result) => {
      if (!isObject(result)) throw badResult('next', result);
      if (!result.done) return map(false, result.value);
      this.#open = false;
      return map(true);
    }, lost);
  }
  async close(quiet) {
    if (!this.#open || this.#iterator === null) { this.#open = false; return; }
    this.#open = false;
    const closing = closeIterator(this.#iterator, quiet || this.#cancel.quiet || this.#abandoned);
    if (!this.#abandoned && !this.#cancel.quiet) await closing;
  }
}

/** Yielded between values that arrived separately, so that gather() does not hold back what is there. */
const kFlush = Symbol('kFlush');

/** The chunks in `value`, however deep. `nested`: whether async iterables may be inside. */
async function* flatten(value, cancel, nested = true) {
  cancel.check();
  if (isPromise(value)) {
    yield kFlush;
    yield* flatten(await cancel.wait(value), cancel, nested);
    return;
  }
  const chunk = chunkOf(value);
  if (chunk !== undefined) { yield chunk; return; }
  const async = isAsyncIterable(value);
  const toAsync = async && !nested ? undefined : protocolOf(value, toAsyncStreamable);
  if (!nested && (async || toAsync !== undefined)) throw new ERR_INVALID_ARG_TYPE('value', syncKinds, value);
  const convert = toAsync ?? protocolOf(value, toStreamable);
  if (convert !== undefined) { yield* flatten(Reflect.apply(convert, value, []), cancel, nested); return; }
  if (async && !Array.isArray(value)) {
    const reader = new AsyncReader(value, cancel);
    yield kFlush;
    let failed = false;
    try {
      for (let r = await reader.pull(); !r.done; r = await reader.pull()) {
        yield* flatten(r.value, cancel, nested);
        yield kFlush;
      }
    } catch (err) { failed = true; throw err; } finally { await reader.close(failed); }
    return;
  }
  if (isSyncIterable(value)) { for (const v of value) yield* flatten(v, cancel, nested); return; }
  throw new ERR_INVALID_ARG_TYPE('value', asyncKinds, value);
}

async function* gather(chunks) {
  let batch = [];
  for await (const chunk of chunks) {
    if (chunk !== kFlush) batch.push(chunk);
    if (batch.length === maxBatch || (chunk === kFlush && batch.length > 0)) { yield batch; batch = []; }
  }
  if (batch.length > 0) yield batch;
}

/** Reads what is there without waiting: a batch, null at the end, undefined when only next() can tell. */
const kReadNow = Symbol('kReadNow');

/** The iterator from() returns for an iterable. */
function normalize(source) {
  const cancel = new Cancel();
  const serial = new Serial();
  const sync = !isAsyncIterable(source);
  const reader = sync ? new SyncReader(source, cancel) : new AsyncReader(source, cancel);
  let done = false;
  let large = null; let offset = 0; // a batch over the limit, given out in pieces
  let values = null;                // the batches of a Raw value
  const fail = async (err) => {
    done = true; values = large = null;
    await reader.close(true);
    throw err;
  };
  const sourceFailed = (err) => { done = true; throw err; };
  const slice = () => {
    const batch = large.slice(offset, offset += maxBatch);
    if (offset >= large.length) large = null;
    return item(batch);
  };
  const take = (value) => {
    if (value === null) { done = true; return end(); }
    if (value instanceof Raw) { values = gather(flatten(value.value, cancel, !sync)); return next(); }
    if (value.length === 0) return next();
    if (value.length <= maxBatch) return item(value);
    large = value; offset = 0;
    return slice();
  };
  const takeAsync = (ended, value) => take(ended ? null : isBatch(value) ? value : isUint8Array(value) ? [value] : new Raw(value));
  const next = () => {
    if (done) return end();
    if (large !== null) return slice();
    if (values !== null) return values.next().then((r) => { if (!r.done) return item(r.value); values = null; return next(); }, fail);
    if (!sync) return reader.pull(takeAsync, () => { done = true; });
    let value;
    try { value = reader.read(); } catch (err) { return sourceFailed(err); }
    return take(value);
  };
  /** Closes the value being taken apart, then the source. */
  const close = async (quiet) => {
    const pending = values;
    done = true; values = large = null;
    if (pending !== null) { try { await pending.return(); } catch (err) { await reader.close(true); if (!quiet) throw err; } }
    await reader.close(quiet);
  };
  const finish = (value) => { if (done) return end(value); return close(false).then(() => end(value)); };
  const abandon = async (err) => { if (!done) await close(true); throw err; };
  return {
    __proto__: null,
    next: () => serial.run(next),
    return(value) { cancel.cancel(aborted()); return serial.run(finish, value); },
    throw(err) { cancel.cancel(err, true); return serial.run(abandon, err); },
    [Symbol.asyncIterator]() { return this; },
    [kNormal]: true,
    [kReadNow]: !sync ? undefined : () => {
      if (!serial.idle || large !== null || values !== null) return undefined;
      if (done) return null;
      let value;
      try { value = reader.read(); } catch (err) { return sourceFailed(err); }
      if (value === null) done = true;
      else if (value instanceof Raw) { values = gather(flatten(value.value, cancel, false)); return undefined; } else if (value.length > maxBatch) { large = value; offset = 0; return slice().value; }
      return value;
    },
  };
}

/** What toAsyncStreamable gave, once that is known. */
function unfold(result) {
  const cancel = new Cancel();
  const it = (async function* () {
    const value = await cancel.wait(result);
    const reader = new AsyncReader(value?.[kNormal] ? value : from(value), cancel);
    let failed = false;
    try { for (let r = await reader.pull(); !r.done; r = await reader.pull()) yield r.value; } catch (err) { failed = true; throw err; } finally { await reader.close(failed); }
  })();
  const own = (r) => new IterResult(r.done, r.value);
  return {
    __proto__: null,
    next: () => it.next().then(own),
    return(value) { cancel.cancel(aborted()); return it.return(value).then(own); },
    throw(err) { cancel.cancel(err, true); return it.throw(err).then(own); },
    [Symbol.asyncIterator]() { return this; },
    [kNormal]: true,
  };
}

/** Batches that are there already. They can be read any number of times. */
class Batches {
  #batch;
  constructor(batch) { this.#batch = batch; }
  *#slices() {
    const batch = this.#batch;
    if (batch.length > 0 && batch.length <= maxBatch) yield batch;
    else for (let i = 0; i < batch.length; i += maxBatch) yield batch.slice(i, i + maxBatch);
  }
  [Symbol.iterator]() {
    const it = this.#slices();
    const own = (r) => new IterResult(r.done, r.value);
    return { __proto__: null, next: () => own(it.next()), return: (value) => own(it.return(value)), throw: (err) => own(it.throw(err)), [Symbol.iterator]() { return this; } };
  }
}
class AsyncBatches {
  #batches;
  constructor(batch) { this.#batches = new Batches(batch); }
  [Symbol.asyncIterator]() {
    const it = this.#batches[Symbol.iterator]();
    return { __proto__: null, next: async () => it.next(), return: async (value) => it.return(value), throw: async (err) => it.throw(err), [Symbol.asyncIterator]() { return this; } };
  }
}
AsyncBatches.prototype[kNormal] = true;
Object.setPrototypeOf(Batches.prototype, null);
Object.setPrototypeOf(AsyncBatches.prototype, null);

function from(input) {
  if (input === undefined || input === null) throw new ERR_INVALID_ARG_TYPE('input', 'a non-null value', input);
  const chunk = chunkOf(input);
  if (chunk !== undefined) return new AsyncBatches([chunk]);
  const toAsync = protocolOf(input, toAsyncStreamable);
  if (toAsync !== undefined) {
    const result = Reflect.apply(toAsync, input, []);
    if (isPromise(result)) handled(result);
    return result?.[kNormal] ? result : { __proto__: null, [Symbol.asyncIterator]: () => unfold(result), [kNormal]: true };
  }
  const toSync = protocolOf(input, toStreamable);
  if (toSync !== undefined) return from(Reflect.apply(toSync, input, []));
  if (input[kNormal]) return input;
  if (isBatch(input)) return new AsyncBatches(input);
  if (!isSyncIterable(input) && !isAsyncIterable(input)) throw new ERR_INVALID_ARG_TYPE('input', asyncKinds, input);
  return normalize(input);
}

/** The chunks in `value`, without waiting for any. */
function* flattenSync(value) {
  const chunk = chunkOf(value);
  if (chunk !== undefined) { yield chunk; return; }
  const convert = protocolOf(value, toStreamable);
  if (convert !== undefined) yield* flattenSync(Reflect.apply(convert, value, []));
  else if (isSyncIterable(value)) for (const v of value) yield* flattenSync(v);
  else throw new ERR_INVALID_ARG_TYPE('value', syncKinds, value);
}

/** The iterator fromSync() gives for an iterable. */
class SyncIterator {
  #reader; #values = null; #large = null; #offset = 0;
  constructor(source) { this.#reader = new SyncReader(source); }
  next() {
    for (;;) {
      if (this.#values !== null) {
        const batch = [];
        try {
          while (batch.length < maxBatch) {
            const r = this.#values.next();
            if (r.done) { this.#values = null; break; }
            batch.push(r.value);
          }
        } catch (err) { this.#values = null; this.#reader.close(true); throw err; }
        if (batch.length > 0) return item(batch);
      }
      let value = this.#large ?? this.#reader.read();
      if (value === null) return end();
      if (value instanceof Raw) { this.#values = flattenSync(value.value); continue; }
      if (value.length <= maxBatch) return item(value);
      this.#large = value;
      value = value.slice(this.#offset, this.#offset += maxBatch);
      if (this.#offset >= this.#large.length) { this.#large = null; this.#offset = 0; }
      return item(value);
    }
  }
  #close(quiet) {
    const values = this.#values;
    this.#values = this.#large = null;
    try { values?.return(); } catch (err) { this.#reader.close(true); if (!quiet) throw err; }
    this.#reader.close(quiet);
  }
  return(value) { this.#close(false); return end(value); }
  throw(err) { this.#close(true); throw err; }
  [Symbol.iterator]() { return this; }
}
Object.setPrototypeOf(SyncIterator.prototype, null);

function fromSync(input) {
  if (input === undefined || input === null) throw new ERR_INVALID_ARG_TYPE('input', 'a non-null value', input);
  const chunk = chunkOf(input);
  if (chunk !== undefined) return new Batches([chunk]);
  const convert = protocolOf(input, toStreamable);
  if (convert !== undefined) return fromSync(Reflect.apply(convert, input, []));
  if (isBatch(input)) return new Batches(input);
  if (!isSyncIterable(input)) {
    if (isAsyncIterable(input)) throw new ERR_INVALID_ARG_TYPE('input', 'a synchronous input, not an async iterable', input);
    if (typeof input === 'object' && typeof input.then === 'function') throw new ERR_INVALID_ARG_TYPE('input', 'a synchronous input, not a promise', input);
    throw new ERR_INVALID_ARG_TYPE('input', syncKinds, input);
  }
  return { __proto__: null, [Symbol.iterator]: () => new SyncIterator(input) };
}

/** What is in the array `values`, as chunks; null when that is nothing. */
async function normalizeAll(values) {
  const batch = [];
  const cancel = new Cancel();
  for (const value of values) {
    if (isUint8Array(value)) batch.push(value);
    else for await (const chunk of flatten(value, cancel)) if (chunk !== kFlush) batch.push(chunk);
  }
  return batch.length > 0 ? batch : null;
}

module.exports = { from, fromSync, chunkOf, isBatch, isSyncIterable, isAsyncIterable, normalizeAll, kReadNow };
