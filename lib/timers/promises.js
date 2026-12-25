'use strict';
const { kResistStop } = require('internal/event_target');
const t = require('internal/timers');
const { validateAbortSignal, validateBoolean, validateObject, validateNumber } = require('internal/validators');
const { AbortError, codes: { ERR_ILLEGAL_CONSTRUCTOR, ERR_INVALID_THIS } } = require('internal/errors');

function checkOptions(options) {
  validateObject(options, 'options');
  if (typeof options?.signal !== 'undefined') validateAbortSignal(options.signal, 'options.signal');
  if (typeof options?.ref !== 'undefined') validateBoolean(options.ref, 'options.ref');
}
/** A promise for a timer-like handle that an AbortSignal can cancel. */
function cancellable(create, clear, value, options) {
  try { checkOptions(options); } catch (err) { return Promise.reject(err); }
  const { signal, ref = true } = options;
  if (signal?.aborted) return Promise.reject(new AbortError(undefined, { cause: signal.reason }));
  let onCancel;
  const promise = new Promise((resolve, reject) => {
    const handle = create(() => resolve(value));
    if (!ref) handle.unref();
    if (signal) {
      onCancel = () => { clear(handle); reject(new AbortError(undefined, { cause: signal.reason })); };
      signal.addEventListener('abort', onCancel, { __proto__: null, [kResistStop]: true });
    }
  });
  return onCancel === undefined ? promise : promise.finally(() => signal.removeEventListener('abort', onCancel));
}
function setTimeout(after, value, options = {}) {
  try { if (typeof after !== 'undefined') validateNumber(after, 'delay'); } catch (err) { return Promise.reject(err); }
  return cancellable((fn) => t.setTimeout(fn, after), t.clearTimeout, value, options);
}
function setImmediate(value, options = {}) { return cancellable((fn) => t.setImmediate(fn), t.clearImmediate, value, options); }

async function* setInterval(after, value, options = {}) {
  if (typeof after !== 'undefined') validateNumber(after, 'delay');
  checkOptions(options);
  const { signal, ref = true } = options;
  if (signal?.aborted) throw new AbortError(undefined, { cause: signal.reason });
  let onCancel, interval;
  try {
    let notYielded = 0, callback;
    interval = t.setInterval(() => { notYielded++; if (callback) { callback(); callback = undefined; } }, after);
    if (!ref) interval.unref();
    if (signal) {
      onCancel = () => { t.clearTimeout(interval); if (callback) { callback(Promise.reject(new AbortError(undefined, { cause: signal.reason }))); callback = undefined; } };
      signal.addEventListener('abort', onCancel, { __proto__: null, once: true, [kResistStop]: true });
    }
    while (!signal?.aborted) {
      if (notYielded === 0) await new Promise((resolve) => (callback = resolve));
      for (; notYielded > 0; notYielded--) yield value;
    }
    throw new AbortError(undefined, { cause: signal?.reason });
  } finally {
    t.clearTimeout(interval);
    signal?.removeEventListener('abort', onCancel);
  }
}
const kScheduler = Symbol('kScheduler');
class Scheduler {
  constructor() { throw new ERR_ILLEGAL_CONSTRUCTOR(); }
  yield() { if (!this[kScheduler]) throw new ERR_INVALID_THIS('Scheduler'); return setImmediate(); }
  wait(delay, options) { if (!this[kScheduler]) throw new ERR_INVALID_THIS('Scheduler'); return setTimeout(delay, undefined, options); }
}
module.exports = { setTimeout, setImmediate, setInterval, scheduler: Reflect.construct(function() { this[kScheduler] = true; }, [], Scheduler) };
