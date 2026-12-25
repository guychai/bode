'use strict';
// util.throttle() and util.debounce(): functions that limit how often another one runs. Calls that wait are
// { args, promise, resolve, reject }.
const { AbortError, codes: { ERR_THROTTLED } } = require('internal/errors');
const { validateAbortSignal, validateBoolean, validateFunction, validateInteger, validateObject, validateOneOf } = require('internal/validators');
const { kEmptyObject } = require('internal/util');
const { TIMEOUT_MAX } = require('internal/timers');
const clock = require('internal/bindings').internalBinding('timers');
const now = () => clock.getLibuvNow();
const { setTimeout, clearTimeout } = require('timers');
const { addAbortListener } = require('events');

const abortError = (reason) => new AbortError(undefined, reason === undefined ? undefined : { __proto__: null, cause: reason });
const handled = (promise) => { promise.then(undefined, () => {}); return promise; };
const newCall = (args) => Object.assign(Promise.withResolvers(), { args });

/** The signal of a limiter: listened to only while calls wait, and final once aborted. */
class Stop {
  #signal; #listener; #cancel; error;
  constructor(signal, cancel) {
    validateAbortSignal(signal, 'options.signal');
    this.#signal = signal; this.#cancel = cancel;
  }
  refuseAborted() { if (this.#signal?.aborted) throw abortError(this.#signal.reason); }
  /** The error of the abort, if there was one; the first to notice it cancels what waits. */
  check() {
    if (!this.#signal?.aborted) return undefined;
    this.error ??= abortError(this.#signal.reason);
    this.#cancel(this.error);
    return this.error;
  }
  get aborted() { return Boolean(this.#signal?.aborted); }
  listen() { if (this.#signal !== undefined) this.#listener ??= addAbortListener(this.#signal, () => this.check()); }
  release() { this.#listener?.[Symbol.dispose](); this.#listener = undefined; }
}
/** The one timer of a limiter. */
class Alarm {
  #timer; #refed = true;
  get on() { return this.#timer !== undefined; }
  set(callback, delay) {
    this.#timer = setTimeout(() => { this.#timer = undefined; callback(); }, delay);
    if (!this.#refed) this.#timer.unref();
  }
  again() { this.#timer.refresh(); }
  clear() { clearTimeout(this.#timer); this.#timer = undefined; }
  hold(refed) { this.#refed = refed; if (refed) this.#timer?.ref(); else this.#timer?.unref(); }
}
/** Gives a limiter the name and length of its function, its methods and its counters. */
function dress(limited, fn, alarm, methods, getters) {
  Object.assign(methods, { ref() { alarm.hold(true); return limited; }, unref() { alarm.hold(false); return limited; } });
  for (const key of ['length', 'name']) Object.defineProperty(limited, key, { __proto__: null, configurable: true, value: fn[key] });
  Object.assign(limited, methods);
  for (const key of Object.keys(getters)) Object.defineProperty(limited, key, { __proto__: null, enumerable: false, get: getters[key] });
  return limited;
}

/** Runs `fn` at most `limit` times in `interval` ms, and queues or drops the calls beyond that. */
function throttle(fn, limit, interval, options = kEmptyObject) {
  validateFunction(fn, 'fn');
  validateInteger(limit, 'limit', 1);
  validateInteger(interval, 'interval', 0, TIMEOUT_MAX);
  validateObject(options, 'options');
  const { concurrency = Infinity, maxPending = Infinity, overflow = 'queue', signal, strict = false } = options;
  if (concurrency !== Infinity) validateInteger(concurrency, 'options.concurrency', 1);
  if (maxPending !== Infinity) validateInteger(maxPending, 'options.maxPending', 0);
  validateOneOf(overflow, 'options.overflow', ['queue', 'drop']);

  const alarm = new Alarm();
  let queue = [], head = 0, active = 0;
  // when the calls that count started: all of the last interval if strict, else of the window since `opened`
  let started = [], first = 0, opened, used = 0;
  const stop = new Stop(signal, cancelAll);
  validateBoolean(strict, 'options.strict');
  stop.refuseAborted();
  const waiting = () => queue.length - head;

  function cancelAll(error) {
    alarm.clear();
    started = []; first = 0; opened = undefined; used = 0;
    const calls = queue.slice(head);
    queue = []; head = 0;
    stop.release();
    for (const call of calls) call.reject(error);
  }
  function next() {
    const call = queue[head];
    queue[head++] = undefined;
    if (head === queue.length) { queue = []; head = 0; stop.release(); } else if (head > 1024 && head * 2 >= queue.length) { queue = queue.slice(head); head = 0; }
    return call;
  }
  function hasRoom(time) {
    if (!strict) {
      if (opened === undefined || time - opened >= interval) { used = 0; opened = time; }
      return used < limit;
    }
    while (first < started.length && time - started[first] >= interval) first++;
    if (first === started.length || (first > 1024 && first * 2 >= started.length)) { started = started.slice(first); first = 0; }
    return started.length - first < limit;
  }
  function run(call, time) {
    if (strict) started.push(time); else used++;
    active++;
    let result;
    try { result = Promise.resolve(Reflect.apply(fn, throttled, call.args)); } catch (err) { result = Promise.reject(err); }
    call.resolve(result);
    const settled = () => { active--; drain(); };
    result.then(settled, settled);
  }
  function drain() {
    if (stop.check() !== undefined) return;
    while (waiting() > 0 && active < concurrency) {
      const time = now();
      if (!hasRoom(time)) break;
      run(next(), time);
    }
    schedule();
  }
  function schedule() {
    if (alarm.on || waiting() === 0 || active >= concurrency) return;
    const time = now();
    if (hasRoom(time)) drain(); else alarm.set(drain, (strict ? started[first] : opened) + interval - time);
  }
  function throttled(...args) {
    const error = stop.check() ?? stop.error;
    if (error !== undefined) return Promise.reject(error);
    const time = now(), room = waiting() === 0 && active < concurrency && hasRoom(time);
    if (!room && (overflow === 'drop' || waiting() >= maxPending)) return handled(Promise.reject(new ERR_THROTTLED()));
    const call = newCall(args);
    if (room) run(call, time); else { queue.push(call); stop.listen(); schedule(); }
    return call.promise;
  }
  return dress(throttled, fn, alarm, {
    cancel(reason) { cancelAll(abortError(reason)); },
    hasImmediateCapacity() {
      if (stop.aborted || waiting() > 0 || active >= concurrency) return false;
      const time = now();
      if (!strict) return opened === undefined || time - opened >= interval || used < limit;
      return started.reduce((n, t, i) => n + (i >= first && time - t < interval ? 1 : 0), 0) < limit;
    },
  }, {
    pending: () => (waiting() === 0 ? null : queue[queue.length - 1].promise),
    pendingCount: waiting,
    activeCount: () => active,
  });
}

/** Runs `fn` with the last arguments once no call came for `wait` ms. */
function debounce(fn, wait, options = kEmptyObject) {
  validateFunction(fn, 'fn');
  validateInteger(wait, 'wait', 0, TIMEOUT_MAX);
  validateObject(options, 'options');
  const { leading = false, rejectOnCancel = false, signal } = options;
  validateBoolean(leading, 'options.leading');
  validateBoolean(rejectOnCancel, 'options.rejectOnCancel');
  const alarm = new Alarm();
  let calls = [];
  const stop = new Stop(signal, cancelAll);
  stop.refuseAborted();

  const takeCalls = () => { const taken = calls; calls = []; return taken; };
  function cancelAll(error) {
    if (!alarm.on) return;
    alarm.clear();
    stop.release();
    for (const call of takeCalls()) call.reject(error);
  }
  /** Settles all of `list` with one run, for the arguments of the last. */
  function run(list) {
    const error = stop.check();
    if (error !== undefined) { for (const call of list) call.reject(error); return; }
    let result;
    try { result = Reflect.apply(fn, debounced, list[list.length - 1].args); } catch (err) { for (const call of list) call.reject(err); return; }
    for (const call of list) call.resolve(result);
  }
  function finish() { stop.release(); if (calls.length > 0) run(takeCalls()); }
  function debounced(...args) {
    let error = stop.check() ?? stop.error;
    if (error !== undefined) return Promise.reject(error);
    const atOnce = leading && !alarm.on;
    if (alarm.on) {
      if (calls.length > 0) {
        handled(calls[calls.length - 1].promise);
        if (rejectOnCancel) { const superseded = new AbortError('The debounced call was superseded'); for (const call of takeCalls()) call.reject(superseded); }
      }
      alarm.again();
    } else { alarm.set(finish, wait); stop.listen(); }
    error = stop.check();
    if (error !== undefined) return Promise.reject(error);
    const call = newCall(args);
    if (atOnce) run([call]); else calls.push(call);
    return call.promise;
  }
  return dress(debounced, fn, alarm, {
    cancel(reason) { if (alarm.on) cancelAll(abortError(reason)); },
    flush() { if (calls.length > 0) { alarm.clear(); finish(); } },
  }, {
    pending: () => (calls.length === 0 ? null : calls[calls.length - 1].promise),
    pendingCount: () => calls.length,
  });
}

module.exports = { throttle, debounce };
