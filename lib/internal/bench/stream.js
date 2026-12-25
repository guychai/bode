'use strict';
// The records of a run as an object stream. Every reader and every listener gets a copy of its own.
const { Readable } = require('stream');
const { serializeError, deserializeError } = require('internal/error_serdes');
const { codes: { ERR_INVALID_STATE } } = require('internal/errors');
const { structuredClone } = require('internal/structured_clone');
const attempt = (fn) => { try { return fn(); } catch { return undefined; } };
const isError = (v) => sys.kindOf(v) === 'Error' || v instanceof Error;

/** A copy of an error: of the same kind where that is known, with its own data properties. */
function copyError(source, seen) {
  const clone = attempt(() => structuredClone(source)), restored = attempt(() => deserializeError(serializeError(source)));
  const name = attempt(() => source.name);
  const out = clone !== undefined && isError(clone) && (name === undefined || clone.name === name) ? clone : restored;
  if (out === null || typeof out !== 'object') return out;
  seen.set(source, out);
  if (restored !== null && typeof restored === 'object') {
    for (const key of Object.getOwnPropertyNames(restored)) if (!Object.hasOwn(out, key)) Object.defineProperty(out, key, { __proto__: null, ...Object.getOwnPropertyDescriptor(restored, key) });
  }
  copyProperties(source, out, Object.getOwnPropertyNames(source).filter((key) => {
    const { value } = Object.getOwnPropertyDescriptor(source, key);
    return typeof value !== 'function' && typeof value !== 'symbol';
  }), seen);
  return out;
}
/** Copies data properties; accessors are left out. */
function copyProperties(source, out, keys, seen) {
  for (const key of keys) {
    const d = Object.getOwnPropertyDescriptor(source, key);
    if (d === undefined || !('value' in d) || Object.getOwnPropertyDescriptor(out, key)?.configurable === false) continue;
    const value = attempt(() => copy(d.value, seen));
    Object.defineProperty(out, key, { __proto__: null, value, configurable: true, enumerable: d.enumerable, writable: true });
  }
}
/** A deep copy; what cannot be copied becomes undefined. */
function copy(source, seen) {
  if (typeof source === 'function' || typeof source === 'symbol') return undefined;
  if (source === null || typeof source !== 'object') return source;
  if (seen.has(source)) return seen.get(source);
  if (isError(source)) return copyError(source, seen);
  const keep = (out) => { seen.set(source, out); return out; };
  switch (sys.kindOf(source)) {
    case 'Map': { const out = keep(new Map()); for (const [k, v] of Map.prototype.entries.call(source)) out.set(copy(k, seen), copy(v, seen)); return out; }
    case 'Set': { const out = keep(new Set()); for (const v of Set.prototype.values.call(source)) out.add(copy(v, seen)); return out; }
    case 'Array': { const out = keep([]); copyProperties(source, out, Object.keys(source), seen); out.length = source.length; return out; }
    default: {
      const proto = Object.getPrototypeOf(source);
      if (proto !== null && proto !== Object.prototype) return keep(attempt(() => structuredClone(source)));
      const out = keep({ __proto__: proto });
      copyProperties(source, out, Object.keys(source), seen);
      return out;
    }
  }
}

class BenchmarksStream extends Readable {
  #blocked = false; #waiters = []; #hasReader = false;
  constructor() { super({ __proto__: null, objectMode: true }); }
  _read() {
    if (!this.#blocked) return;
    this.#blocked = false;
    for (const w of this.#waiters.splice(0)) w.resolve();
  }
  // Until somebody reads, records pile up instead of holding the run.
  read(size) { if (size !== 0) this.#hasReader = true; return super.read(size); }
  _destroy(error, callback) {
    for (const w of this.#waiters.splice(0)) w.reject(error ?? new ERR_INVALID_STATE('benchmark stream is closed'));
    callback(error);
  }
  waitForDrain() {
    if (this.destroyed) return Promise.reject(this.errored ?? new ERR_INVALID_STATE('benchmark stream is closed'));
    if (!this.#blocked) return Promise.resolve();
    const waiter = Promise.withResolvers();
    this.#waiters.push(waiter);
    return waiter.promise;
  }
  /** Sends a record; false when the caller should waitForDrain() before the next. */
  send(type, data) {
    data = copy(data, new Map());
    if (this.listenerCount(type) > 0) this.emit(type, copy(data, new Map()));
    return this.#put({ __proto__: null, type, data });
  }
  end() { return this.#put(null); }
  #put(record) {
    if (this.destroyed) return false;
    if (this.push(record) || record === null || !this.#hasReader) return true;
    this.#blocked = true;
    return false;
  }
}

module.exports = { BenchmarksStream };
