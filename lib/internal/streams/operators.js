'use strict';
// Readable.prototype helpers: map, filter, take, reduce and friends.
const { AbortError, codes: { ERR_MISSING_ARGS, ERR_OUT_OF_RANGE } } = require('internal/errors');
const { validateAbortSignal, validateFunction, validateInteger, validateObject } = require('internal/validators');
const { finished } = require('internal/streams/end-of-stream');
const kEmpty = Symbol('kEmpty'), kEof = Symbol('kEof');

const checkOptions = (options) => { if (options != null) validateObject(options, 'options'); if (options?.signal != null) validateAbortSignal(options.signal, 'options.signal'); };
const checkFn = (fn) => validateFunction(fn, 'fn');
const stopIfAborted = (options) => { if (options?.signal?.aborted) throw new AbortError(); }; // without a cause, in drop and take
const throwIfAborted = (options) => { if (options?.signal?.aborted) throw new AbortError(undefined, { cause: options.signal.reason }); };

function map(fn, options) {
  checkFn(fn); checkOptions(options);
  let concurrency = 1;
  if (options?.concurrency != null) concurrency = Math.floor(options.concurrency);
  let highWaterMark = concurrency - 1;
  if (options?.highWaterMark != null) highWaterMark = Math.floor(options.highWaterMark);
  validateInteger(concurrency, 'options.concurrency', 1);
  validateInteger(highWaterMark, 'options.highWaterMark', 0);
  highWaterMark += concurrency;
  return async function* map() {
    const signal = AbortSignal.any([options?.signal].filter(Boolean));
    const stream = this, queue = [], signalOpt = { signal };
    let next, resume, done = false, count = 0;
    const onCatch = () => { done = true; afterItem(); };
    const afterItem = () => { count -= 1; maybeResume(); };
    const maybeResume = () => { if (resume && !done && count < concurrency && queue.length < highWaterMark) { resume(); resume = null; } };
    async function pump() {
      try {
        for await (let val of stream) {
          if (done) return;
          if (signal.aborted) throw new AbortError();
          try { val = fn(val, signalOpt); if (val === kEmpty) continue; val = Promise.resolve(val); } catch (err) { val = Promise.reject(err); }
          count += 1;
          val.then(afterItem, onCatch);
          queue.push(val);
          if (next) { next(); next = null; }
          if (!done && (queue.length >= highWaterMark || count >= concurrency)) await new Promise((resolve) => { resume = resolve; });
        }
        queue.push(kEof);
      } catch (err) { const val = Promise.reject(err); val.then(afterItem, onCatch); queue.push(val); } finally { done = true; if (next) { next(); next = null; } }
    }
    pump();
    try {
      if (signal.aborted) throw new AbortError();
      while (true) {
        while (queue.length > 0) {
          const val = await queue[0];
          if (val === kEof) return;
          if (signal.aborted) throw new AbortError();
          if (val !== kEmpty) yield val;
          queue.shift();
          maybeResume();
        }
        await new Promise((resolve) => { next = resolve; });
      }
    } finally { done = true; if (resume) { resume(); resume = null; } }
  }.call(this);
}
async function forEach(fn, options) { checkFn(fn); for await (const _ of map.call(this, async (v, o) => { await fn(v, o); return kEmpty; }, options)); }
function filter(fn, options) { checkFn(fn); return map.call(this, async (v, o) => (await fn(v, o) ? v : kEmpty), options); }
async function some(fn, options = undefined) { for await (const _ of filter.call(this, fn, options)) return true; return false; }
async function every(fn, options = undefined) { checkFn(fn); return !(await some.call(this, async (...a) => !(await fn(...a)), options)); }
async function find(fn, options) { for await (const r of filter.call(this, fn, options)) return r; return undefined; }
class ReduceAwareErrMissingArgs extends ERR_MISSING_ARGS { constructor() { super('reduce'); this.message = 'Reduce of an empty stream requires an initial value'; } }
/** Destroys the stream: the operation was aborted before it started. (Who calls this looks for that itself: else the stream has to be read from at once.) */
async function stop(stream, options) {
  const err = new AbortError(undefined, { cause: options.signal.reason });
  stream.once('error', () => {}); // reported by the throw
  await finished(stream.destroy(err));
  throw err;
}
async function reduce(reducer, initialValue, options) {
  validateFunction(reducer, 'reducer'); checkOptions(options);
  let has = arguments.length > 1;
  if (options?.signal?.aborted) await stop(this, options);
  const ac = new AbortController();
  const { signal } = ac;
  if (options?.signal) options.signal.addEventListener('abort', () => ac.abort(), { once: true });
  let any = false;
  try {
    for await (const value of this) {
      any = true;
      if (options?.signal?.aborted) throw new AbortError();
      if (!has) { initialValue = value; has = true; } else initialValue = await reducer(initialValue, value, { signal });
    }
    if (!any && !has) throw new ReduceAwareErrMissingArgs();
  } finally { ac.abort(); }
  return initialValue;
}
async function toArray(options) {
  checkOptions(options);
  if (options?.signal?.aborted) await stop(this, options);
  const out = [];
  for await (const v of this) { throwIfAborted(options); out.push(v); }
  return out;
}
function flatMap(fn, options) { const values = map.call(this, fn, options); return async function* flatMap() { for await (const v of values) yield* v; }.call(this); }
function toCount(n) { n = Number(n); if (Number.isNaN(n)) return 0; if (n < 0) throw new ERR_OUT_OF_RANGE('number', '>= 0', n); return n; }
function drop(number, options = undefined) { checkOptions(options); number = toCount(number); return async function* drop() { stopIfAborted(options); for await (const v of this) { stopIfAborted(options); if (number-- <= 0) yield v; } }.call(this); }
function take(number, options = undefined) {
  checkOptions(options); number = toCount(number);
  return async function* take() { stopIfAborted(options); for await (const v of this) { stopIfAborted(options); if (number-- > 0) yield v; if (number <= 0) return; } }.call(this);
}
const streamReturning = { drop, filter, flatMap, map, take };
const promiseReturning = { every, forEach, reduce, toArray, some, find };
module.exports = {
  install(Readable) {
    for (const [name, op] of Object.entries(streamReturning)) {
      const fn = { [name](...args) { if (new.target) throw new (require('internal/errors').codes.ERR_ILLEGAL_CONSTRUCTOR)(); return Readable.from(Reflect.apply(op, this, args)); } }[name];
      Object.defineProperty(fn, 'length', { __proto__: null, value: op.length });
      Object.defineProperty(Readable.prototype, name, { __proto__: null, value: fn, enumerable: false, configurable: true, writable: true });
    }
    for (const [name, op] of Object.entries(promiseReturning)) {
      const fn = { [name](...args) { if (new.target) throw new (require('internal/errors').codes.ERR_ILLEGAL_CONSTRUCTOR)(); return Reflect.apply(op, this, args); } }[name];
      Object.defineProperty(fn, 'length', { __proto__: null, value: op.length });
      Object.defineProperty(Readable.prototype, name, { __proto__: null, value: fn, enumerable: false, configurable: true, writable: true });
    }
  },
};
