'use strict';
// Shared by the web streams. Every public object keeps its state in a private slot; the algorithms
// work on those state records and never on the public objects.
const { codes: { ERR_INVALID_ARG_VALUE, ERR_INVALID_STATE, ERR_MISSING_OPTION, ERR_INVALID_THIS }, withoutStack } = require('internal/errors');
const { validateFunction, validateObject } = require('internal/validators');
const { customInspectSymbol } = require('internal/util');

const nop = () => {};
const isObject = (v) => v !== null && (typeof v === 'object' || typeof v === 'function');
const stateError = (msg) => new ERR_INVALID_STATE.TypeError(msg);

/** A first-in, first-out list that does not move its elements on every shift. */
class Queue {
  constructor() { this.items = []; this.head = 0; }
  get length() { return this.items.length - this.head; }
  push(v) { this.items.push(v); }
  peek() { return this.items[this.head]; }
  shift() {
    const v = this.items[this.head];
    this.items[this.head++] = undefined;
    if (this.head === this.items.length) { this.items = []; this.head = 0; } else if (this.head > 1024 && this.head * 2 > this.items.length) { this.items.splice(0, this.head); this.head = 0; }
    return v;
  }
}

const defaultSize = () => 1;
function extractSize(size) {
  if (size === undefined) return defaultSize;
  validateFunction(size, 'strategy.size');
  return size;
}
function extractHighWaterMark(value, fallback) {
  if (value === undefined) return fallback;
  const n = +value;
  if (Number.isNaN(n) || n < 0) throw new ERR_INVALID_ARG_VALUE.RangeError('strategy.highWaterMark', value);
  return n;
}
/** Queues a chunk of a given size in a controller. */
function enqueueSized(c, value, size) {
  const n = +size;
  if (Number.isNaN(n) || n < 0 || n === Infinity) throw new ERR_INVALID_ARG_VALUE.RangeError('size', size);
  c.queue.push({ value, size: n });
  c.total += n;
}
function dequeueSized(c) {
  const { value, size } = c.queue.shift();
  c.total = Math.max(0, c.total - size);
  return value;
}
function resetQueue(c) { c.queue = new Queue(); c.total = 0; }

// Programs may replace Promise.prototype.then(), or give their callbacks a call() of their own: neither is used.
const { then } = Promise.prototype, { bind } = Function.prototype;
const react = (promise, ok, fail) => then.call(promise, ok, fail);
const resolved = Object.defineProperty(Promise.resolve(), 'then', { __proto__: null, value: then });
/** Calls a function as `resolved.then(fn)` would, for those that do not want the promise which that gives. */
const soon = (fn) => sys.soon(resolved, fn);
const handled = (promise) => { react(promise, undefined, nop); return promise; };
const resolvedRecord = () => ({ promise: Promise.resolve(), resolve: nop, reject: nop });
const rejectedRecord = (e) => ({ promise: handled(Promise.reject(e)), resolve: nop, reject: nop });
/** A promise with resolve() and reject(), of which one is to be called, once. */
class Deferred {
  constructor() { this.promise = sys.newPromise(); }
  resolve(v) { sys.settlePromise(this.promise, v, false); }
  reject(e) { sys.settlePromise(this.promise, e, true); }
}
/** One that also knows whether it was settled, which may be more than once. */
class PromiseRecord {
  constructor() { this.promise = sys.newPromise(); this.pending = true; }
  resolve(v) { if (this.pending) { this.pending = false; sys.settlePromise(this.promise, v, false); } }
  reject(e) { if (this.pending) { this.pending = false; sys.settlePromise(this.promise, e, true); } }
}
const record = () => new PromiseRecord();

const PARKED = Symbol('parked'); // an algorithm that reports its end itself
const DEFERRED = Symbol('deferred'); // a start algorithm that reports its end itself
/** Runs one reaction after an algorithm's result, which need not be a promise. */
function settle(result, ok, fail) {
  if (result === PARKED) return;
  if (isObject(result)) react(Promise.resolve(result), ok, fail); else sys.soon(resolved, ok);
}
/** Calls a user callback that may return a promise; a throw becomes a rejection. */
function promiseCall(fn, self, ...args) {
  let r;
  try { r = Reflect.apply(fn, self, args); } catch (e) { return Promise.reject(e); }
  return isObject(r) ? new Promise((resolve) => resolve(r)) : Promise.resolve(r);
}
const callback = (name, fn, self) => { validateFunction(fn, name); return bind.call(fn, self); };

function showStream(self, depth, options, name, data) {
  if (depth < 0) return self;
  return `${name} ${require('internal/inspect').inspect(data, { ...options, depth: options.depth == null ? null : options.depth - 1 })}`;
}
/** Makes the named members enumerable and sets the class's string tag. */
function describe(C, names, tag = C.name) {
  for (const n of names) Object.defineProperty(C.prototype, n, { __proto__: null, enumerable: true });
  Object.defineProperty(C.prototype, Symbol.toStringTag, { __proto__: null, configurable: true, enumerable: false, writable: false, value: tag });
}
/** An error shared by everything it is reported to, without frames of the code that happened to be first. */
function sharedError(message) {
  let err;
  return () => {
    err ??= withoutStack(() => stateError(message));
    return err;
  };
}

const named = (fn) => Object.defineProperty(fn, 'name', { __proto__: null, value: 'size' });
const sizeOfBytes = named((chunk) => chunk.byteLength), sizeOfCount = named(() => 1);
function hwmOf(init) {
  validateObject(init, 'init');
  if (init.highWaterMark === undefined) throw new ERR_MISSING_OPTION('init.highWaterMark');
  return +init.highWaterMark;
}
class ByteLengthQueuingStrategy {
  #hwm;
  constructor(init) { this.#hwm = hwmOf(init); }
  get highWaterMark() { return this.#hwm; }
  get size() { void this.#hwm; return sizeOfBytes; }
  [customInspectSymbol](depth, options) { return showStream(this, depth, options, 'ByteLengthQueuingStrategy', { highWaterMark: this.highWaterMark }); }
}
class CountQueuingStrategy {
  #hwm;
  constructor(init) { this.#hwm = hwmOf(init); }
  get highWaterMark() { return this.#hwm; }
  get size() { void this.#hwm; return sizeOfCount; }
  [customInspectSymbol](depth, options) { return showStream(this, depth, options, 'CountQueuingStrategy', { highWaterMark: this.highWaterMark }); }
}
for (const C of [ByteLengthQueuingStrategy, CountQueuingStrategy]) describe(C, ['highWaterMark', 'size']);

module.exports = {
  nop, isObject, stateError, Queue, defaultSize, extractSize, extractHighWaterMark, enqueueSized, dequeueSized, resetQueue, resolved, soon, handled, Deferred, react, record, resolvedRecord,
  rejectedRecord, PARKED, DEFERRED, settle, promiseCall, callback, showStream, describe, sharedError, ByteLengthQueuingStrategy, CountQueuingStrategy,
  INTERNAL: Symbol('internal'), wrongThis: (name) => new ERR_INVALID_THIS(name),
};
