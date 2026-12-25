'use strict';
// Pieces shared by the modules of node:stream/iter: a stream there is an (async) iterable of batches, a
// batch is an array of Uint8Arrays, and a writer is an object with write(), end() and fail().
const { codes: { ERR_INVALID_ARG_TYPE, ERR_INVALID_STATE } } = require('internal/errors');
const { validateInteger } = require('internal/validators');
const { isUint8Array, isSharedArrayBuffer, isPromise } = require('util/types');

const protocols = {
  __proto__: null,
  toStreamable: Symbol.for('Stream.toStreamable'), toAsyncStreamable: Symbol.for('Stream.toAsyncStreamable'),
  broadcastProtocol: Symbol.for('Stream.broadcastProtocol'), shareProtocol: Symbol.for('Stream.shareProtocol'),
  shareSyncProtocol: Symbol.for('Stream.shareSyncProtocol'), drainableProtocol: Symbol.for('Stream.drainableProtocol'),
};
/** Marks a source that already yields batches, so that from() returns it as it is. */
const kNormal = Symbol('kValidatedSource');
/** Marks a transform (ours, of zlib/iter) that yields nothing but batches and flushes at the end by itself. */
const kTrusted = Symbol('kValidatedTransform');
const nullOnce = Object.freeze({ __proto__: null, once: true });
const noop = () => {};

/** What an iterator returns. It has no Object.prototype, so nothing on there can pass for a `then`. */
function IterResult(done, value) { this.done = done; this.value = value; }
IterResult.prototype = Object.freeze(Object.defineProperty({ __proto__: null }, 'constructor', { __proto__: null, value: IterResult }));
const end = (value) => new IterResult(true, value);
const item = (value) => new IterResult(false, value);

/** Marks a promise as one whose rejection is somebody else's business. */
const handled = (promise) => { promise.then(undefined, noop); return promise; };
const isObject = (v) => (typeof v === 'object' && v !== null) || typeof v === 'function';

/** Runs asynchronous operations one after another, the way an async generator treats calls that come in while it is busy. */
class Serial {
  #busy = false; #queue = new Deque();
  /** Calls `method(arg)` when its turn comes, which is at once when nothing is under way. */
  run(method, arg) {
    if (!this.#busy && this.#queue.length === 0) return this.#start(method, arg);
    return new Promise((resolve) => this.#queue.push(() => resolve(this.#start(method, arg))));
  }
  get idle() { return !this.#busy && this.#queue.length === 0; }
  #start(method, arg) {
    this.#busy = true;
    let result;
    try { result = method(arg); } catch (err) { this.#settled(); return Promise.reject(err); }
    if (!isPromise(result)) { this.#settled(); return Promise.resolve(result); }
    return result.then((r) => { this.#settled(); return r; }, (err) => { this.#settled(); throw err; });
  }
  #settled() {
    this.#busy = false;
    if (this.#queue.length > 0) queueMicrotask(() => { if (!this.#busy) this.#queue.shift()?.(); });
  }
}

/** A queue whose front can be taken cheaply, however long it is. */
class Deque {
  #items = []; #head = 0;
  get length() { return this.#items.length - this.#head; }
  push(value) { this.#items.push(value); }
  unshift(value) { if (this.#head > 0) this.#items[--this.#head] = value; else this.#items.unshift(value); }
  get(i) { return this.#items[this.#head + i]; }
  shift() {
    if (this.length === 0) return undefined;
    const value = this.#items[this.#head];
    this.#items[this.#head++] = undefined;
    if (this.#head >= 32 && this.#head * 2 >= this.#items.length) { this.#items = this.#items.slice(this.#head); this.#head = 0; }
    return value;
  }
  /** Removes `value`; says whether it was there. */
  remove(value) {
    const i = this.#items.indexOf(value, this.#head);
    if (i === -1) return false;
    this.#items.splice(i, 1);
    return true;
  }
  clear() { this.#items = []; this.#head = 0; }
}

// ---- web IDL conversions of arguments ----

const fail = (context, message, code = 'ERR_INVALID_ARG_TYPE') => { const err = new TypeError(`${context} ${message}`); err.code = code; return err; };
const convert = {
  __proto__: null,
  boolean: (v) => !!v,
  string(v, context) { if (typeof v === 'symbol') throw fail(context, 'is a Symbol and cannot be converted to a string.'); return String(v); },
  signal(v, context) {
    if (!(v instanceof AbortSignal)) throw fail(context, 'is not of type AbortSignal.');
    return v;
  },
  policy(v, context) {
    const s = convert.string(v, context);
    if (s !== 'strict' && s !== 'unbounded' && s !== 'drop-oldest' && s !== 'drop-newest') throw fail(context, `'${s}' is not a valid enum value of type BackpressurePolicy.`, 'ERR_INVALID_ARG_VALUE');
    return s;
  },
  number(v, context) {
    if (typeof v === 'bigint' || typeof v === 'symbol') throw fail(context, `is a ${typeof v === 'bigint' ? 'BigInt' : 'Symbol'} and cannot be converted to a number.`);
    return +v;
  },
  /** unsigned long long: out of range values wrap around, which checkBudget() then refuses. */
  budget(v, context) {
    const n = Math.trunc(convert.number(v, context));
    if (!Number.isFinite(n)) return 0;
    return n >= 0 && n <= Number.MAX_SAFE_INTEGER ? n + 0 : Number(BigInt.asUintN(64, BigInt(n)));
  },
  /** [EnforceRange] unsigned long long */
  limit(v, context) {
    const n = convert.number(v, context);
    if (!Number.isFinite(n)) throw fail(context, 'is not a finite number.');
    const i = Math.trunc(n) + 0;
    if (i < 0 || i > Number.MAX_SAFE_INTEGER) throw fail(context, `is outside the expected range of 0 to ${Number.MAX_SAFE_INTEGER}.`, 'ERR_OUT_OF_RANGE');
    return i;
  },
  dictionary: (fields) => (v, context) => readOptions(v, fields, context),
};
/** Reads the options named in `fields` (name, conversion and maybe default, in the order web IDL reads them). */
function readOptions(value, fields, context = 'options') {
  if (value !== undefined && value !== null && !isObject(value)) throw fail(context, 'cannot be converted to a dictionary');
  const out = { __proto__: null };
  for (const [name, conversion, initial] of fields) {
    const v = value?.[name];
    out[name] = v === undefined ? initial : conversion(v, `${name} in ${context}`);
  }
  return out;
}
const signalField = ['signal', convert.signal];
const bufferFields = [['backpressure', convert.policy, 'strict'], ['budget', convert.budget]];

function checkBudget(budget) { validateInteger(budget, 'options.budget', 1); return budget; }

// ---- bytes ----

const { markAsUntransferable } = require('internal/worker/js_transferable');
const encoder = new TextEncoder();
const byteLengthOf = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), 'byteLength').get;
const sizeOf = (view) => byteLengthOf.call(view);

/** Short strings share a buffer, as Buffer.from()'s do: one each costs more than its bytes. */
const poolBytes = 64 * 1024, longestPooled = 8 * 1024 / 3;
let pool = null, poolUsed = 0;
function encode(string) {
  if (string.length > longestPooled) return encoder.encode(string);
  if (pool === null || string.length * 3 > poolBytes - poolUsed) {
    pool = new Uint8Array(poolBytes);
    markAsUntransferable(pool.buffer);
    poolUsed = 0;
  }
  const { written } = encoder.encodeInto(string, new Uint8Array(pool.buffer, poolUsed));
  const bytes = new Uint8Array(pool.buffer, poolUsed, written);
  poolUsed = (poolUsed + written + 7) & ~7;
  return bytes;
}
function toChunk(value, context) {
  if (isUint8Array(value)) return value;
  return encode(convert.string(value, context).toWellFormed());
}
/** The argument of a writer's write(). */
const writerChunk = (chunk) => toChunk(chunk, 'chunk');
/** The argument of a writer's writev(): any iterable object of chunks. */
function writerChunks(chunks) {
  const iterate = isObject(chunks) ? chunks[Symbol.iterator] : undefined;
  if (typeof iterate !== 'function') throw fail('chunks', 'cannot be converted to sequence.');
  const out = [];
  for (const chunk of { __proto__: null, [Symbol.iterator]: () => Reflect.apply(iterate, chunks, []) }) out.push(isUint8Array(chunk) ? chunk : convert.string(chunk, `chunks[${out.length}]`).toWellFormed());
  return out.map((chunk) => (typeof chunk === 'string' ? encode(chunk) : chunk));
}
const writerSignal = (options) => (options === undefined || options === null ? undefined : readOptions(options, [signalField]).signal);

/** Chunks as they were when they were handed over. What was counted against a budget must still have that size when it is read. */
class Entry {
  constructor(chunks) {
    this.chunks = chunks.slice();
    this.sizes = this.chunks.map(sizeOf);
    this.byteLength = 0;
    for (const size of this.sizes) this.byteLength += size;
  }
  static changed() { throw new ERR_INVALID_STATE.TypeError('Byte view was resized or detached after being accepted'); }
  /** Chunk `i`, if its size has not changed. */
  at(i) {
    if (sizeOf(this.chunks[i]) !== this.sizes[i]) Entry.changed();
    return this.chunks[i];
  }
  /** All of them, as an array the caller may keep. */
  read() { return this.chunks.map((_, i) => this.at(i)); }
}

/** One Uint8Array with all bytes; a lone chunk that fills its buffer is returned as it is. */
function concat(chunks) {
  if (chunks.length === 1 && !isSharedArrayBuffer(chunks[0].buffer) && sizeOf(chunks[0]) === chunks[0].buffer.byteLength) return chunks[0];
  let total = 0;
  for (const chunk of chunks) total += sizeOf(chunk);
  const out = new Uint8Array(total);
  total = 0;
  for (const chunk of chunks) { out.set(chunk, total); total += sizeOf(chunk); }
  return out;
}

// ---- protocols, transforms and signals ----

/** The method `value` has under `symbol`, read once. */
function protocolOf(value, symbol) {
  if (!isObject(value) || !(symbol in value)) return undefined;
  const method = value[symbol];
  return typeof method === 'function' ? method : undefined;
}

/** A transform with its method read, so that it is read only once. */
class Stateful {
  constructor(receiver, transform) { this.receiver = receiver; this.transform = transform; this.trusted = receiver[kTrusted] === true; }
}
function asTransform(value) {
  if (typeof value === 'function' || value instanceof Stateful) return value;
  const transform = value?.transform;
  return typeof transform === 'function' ? new Stateful(value, transform) : undefined;
}
function checkTransforms(values) {
  return values.map((value, i) => {
    const t = asTransform(value);
    if (t === undefined) throw new ERR_INVALID_ARG_TYPE(`transforms[${i}]`, ['Function', 'Object with transform()'], value);
    return t;
  });
}
/** Splits `(...transforms, options?)`. */
function splitArgs(args) {
  if (args.length === 0) return { __proto__: null, transforms: [], options: undefined };
  const last = asTransform(args[args.length - 1]);
  const transforms = args.slice(0, -1);
  if (last !== undefined) transforms.push(last);
  return { __proto__: null, transforms: checkTransforms(transforms), options: last === undefined ? args[args.length - 1] : undefined };
}

/** Calls `handler` when `signal` aborts, at once if it has. */
function onAborted(signal, handler) { if (signal.aborted) handler(); else signal.addEventListener('abort', handler, nullOnce); }

/** `promise`, or a rejection as soon as `signal` aborts. */
function withSignal(promise, signal) {
  if (signal === undefined) return promise;
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, nullOnce);
    promise.then((v) => { signal.removeEventListener('abort', abort); resolve(v); }, (err) => { signal.removeEventListener('abort', abort); reject(err); });
  });
}

/** Closes an async iterator. Quietly: whatever goes wrong while doing so is dropped. */
async function closeIterator(iterator, quiet) {
  try {
    const close = iterator.return;
    if (close === undefined || close === null) return;
    const result = await Reflect.apply(close, iterator, []);
    if (!isObject(result)) throw badResult('return', result);
  } catch (err) { if (!quiet) throw err; }
}
function badResult(method, result) {
  const { ERR_INVALID_RETURN_VALUE } = require('internal/errors').codes;
  return new ERR_INVALID_RETURN_VALUE('an object', `iterator.${method}()`, result);
}

module.exports = {
  ...protocols, protocols, kNormal, kTrusted, nullOnce, noop, IterResult, end, item, handled, isObject, Serial, Deque, convert, readOptions, signalField, bufferFields, checkBudget,
  sizeOf, encode, writerChunk, writerChunks, writerSignal, Entry, concat, protocolOf, Stateful, splitArgs, checkTransforms, asTransform, onAborted, withSignal, closeIterator, badResult,
};
