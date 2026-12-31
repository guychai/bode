'use strict';
// Fake timers and Date for node:test: time moves only through tick(), runAll() and setTime().
const { codes: { ERR_INVALID_ARG_VALUE, ERR_INVALID_STATE }, AbortError } = require('internal/errors');
const { validateAbortSignal, validateNumber, validateStringArray, validateUint32 } = require('internal/validators');
const { isDate } = require('util/types');

const SUPPORTED = ['setTimeout', 'setInterval', 'setImmediate', 'Date', 'scheduler.wait', 'AbortSignal.timeout'];
const TIMEOUT_MAX = 2 ** 31 - 1;
const checkTime = (time) => { if (time < 0) throw new ERR_INVALID_ARG_VALUE('time', 'positive integer', time); };

class Timeout {
  #clear;
  constructor(id, callback, runAt, interval, args, clear) { this.id = id; this.callback = callback; this.runAt = runAt; this.interval = interval; this.args = args; this.#clear = clear; }
  hasRef() { return true; }
  ref() { return this; }
  unref() { return this; }
  refresh() { return this; }
  close() { this.#clear(this); return this; }
  [Symbol.dispose]() { this.#clear(this); }
}

const before = (a, b) => (a.runAt - b.runAt || a.id - b.id) < 0;
/** The timers, the next one first: a binary heap, in which each knows its place. */
class Heap {
  constructor() { this.items = []; }
  first() { return this.items[0]; }
  has(e) { return e?.priorityQueuePosition > 0 && this.items[e.priorityQueuePosition - 1] === e; }
  add(e) { this.items.push(e); this.#up(e, this.items.length - 1); }
  remove(e) {
    const last = this.items.pop();
    if (last !== e) this.#settle(last, e.priorityQueuePosition - 1);
    e.priorityQueuePosition = undefined;
  }
  /** `e` is due at another time. */
  moved(e) { this.#settle(e, e.priorityQueuePosition - 1); }
  #settle(e, i) { if (i > 0 && before(e, this.items[(i - 1) >> 1])) this.#up(e, i); else this.#down(e, i); }
  #put(e, i) { this.items[i] = e; e.priorityQueuePosition = i + 1; }
  #up(e, i) {
    for (; i > 0; i = (i - 1) >> 1) {
      const above = this.items[(i - 1) >> 1];
      if (!before(e, above)) break;
      this.#put(above, i);
    }
    this.#put(e, i);
  }
  #down(e, i) {
    const { items } = this;
    for (let k; (k = 2 * i + 1) < items.length; i = k) {
      if (k + 1 < items.length && before(items[k + 1], items[k])) k++;
      if (!before(items[k], e)) break;
      this.#put(items[k], i);
    }
    this.#put(e, i);
  }
}

class MockTimers {
  #enabled = false; #queue = new Heap(); #now = 0; #apis = []; #saved = []; #lastId = 0;
  #clear = (timer) => { if (this.#queue.has(timer)) { this.#queue.remove(timer); timer.interval = undefined; } };

  tick(time = 1) {
    this.#check();
    checkTime(time);
    this.#now += time;
    // The clock moved first: callbacks see the time at the end, and what they start counts from there.
    for (let e; (e = this.#queue.first()) !== undefined && !(e.runAt > this.#now);) {
      Reflect.apply(e.callback, undefined, e.args);
      if (!this.#queue.has(e)) continue; // it was cleared, or the clock was reset
      // (an interval below 1 would never let this come to an end)
      if (e.interval === undefined || Number.isNaN(Number(e.interval))) this.#queue.remove(e); else { e.runAt += Math.max(e.interval, 1); this.#queue.moved(e); }
    }
  }
  enable(options = { __proto__: null, apis: SUPPORTED }) {
    const o = { __proto__: null, ...options };
    if (this.#enabled) throw new ERR_INVALID_STATE('MockTimers is already enabled!');
    if (Number.isNaN(o.now)) throw new ERR_INVALID_ARG_VALUE('now', o.now, `epoch must be a positive integer received ${o.now}`);
    o.apis ||= SUPPORTED;
    o.now ||= 0;
    validateStringArray(o.apis, 'options.apis');
    for (const api of o.apis) if (!SUPPORTED.includes(api)) throw new ERR_INVALID_ARG_VALUE('options.apis', api, `option ${api} is not supported`);
    if (isDate(o.now)) o.now = Date.prototype.getTime.call(o.now); else { validateNumber(o.now, 'initialTime'); checkTime(o.now); }
    if (o.apis.includes('Date') && globalThis.Date.isMock) throw new ERR_INVALID_STATE('Date is already being mocked!');
    this.#apis = o.apis;
    this.#now = o.now;
    this.#enabled = true;
    for (const api of this.#apis) this.#install(api);
  }
  setTime(time = 0) { validateNumber(time, 'time'); checkTime(time); this.#check(); this.#now = time; }
  [Symbol.dispose]() { this.reset(); }
  reset() {
    if (!this.#enabled) return;
    for (const [o, k, d] of this.#saved.reverse()) { if (d) Object.defineProperty(o, k, d); else delete o[k]; }
    this.#saved = [];
    this.#queue = new Heap();
    this.#enabled = false;
    this.#now = 0;
  }
  runAll() {
    this.#check();
    let last;
    for (const e of this.#queue.items) if (last === undefined || e.runAt > last.runAt) last = e;
    if (last !== undefined) this.tick(last.runAt - this.#now);
  }
  #swap(object, key, value) {
    const d = Object.getOwnPropertyDescriptor(object, key);
    this.#saved.push([object, key, d]);
    Object.defineProperty(object, key, { __proto__: null, configurable: true, enumerable: d?.enumerable ?? true, writable: true, value });
  }
  #install(api) {
    const timers = require('timers'), promises = require('timers/promises');
    const both = (name, fn) => { this.#swap(globalThis, name, fn); this.#swap(timers, name, fn); };
    const clear = this.#clear;
    switch (api) {
      case 'setTimeout':
        both('setTimeout', (fn, delay, ...args) => this.#add(fn, delay, false, args));
        both('clearTimeout', clear);
        this.#swap(promises, 'setTimeout', (ms, value, options) => this.#promise(value, options, (cb) => this.#add(cb, ms, false, [])));
        break;
      case 'setInterval':
        both('setInterval', (fn, delay, ...args) => this.#add(fn, delay, true, args));
        both('clearInterval', clear);
        this.#swap(promises, 'setInterval', (ms, value, options) => this.#interval(ms, value, options));
        break;
      case 'setImmediate':
        both('setImmediate', (fn, ...args) => this.#add(fn, -1, false, args));
        both('clearImmediate', clear);
        this.#swap(promises, 'setImmediate', (value, options) => this.#promise(value, options, (cb) => this.#add(cb, -1, false, [])));
        break;
      case 'scheduler.wait':
        this.#swap(promises.scheduler, 'wait', (ms, options) => this.#promise(undefined, options, (cb) => this.#add(cb, ms, false, [])));
        break;
      case 'AbortSignal.timeout':
        this.#swap(AbortSignal, 'timeout', { timeout: (delay) => {
          validateUint32(delay, 'delay', false);
          const ac = new AbortController();
          this.#add(() => ac.abort(), delay, false, []);
          return ac.signal;
        } }.timeout);
        break;
      case 'Date': this.#swap(globalThis, 'Date', this.#date()); break;
    }
  }
  #date() {
    const Real = globalThis.Date, clock = this;
    const kMock = Symbol('MockDate');
    function MockDate(year, month, date, hours, minutes, seconds, ms) {
      if (new.target === undefined) return new Real(clock.#now).toString();
      const target = new.target === MockDate ? Real : new.target;
      if (arguments.length === 0) return Reflect.construct(Real, [clock.#now], target);
      return Reflect.construct(Real, [year, month, date, hours, minutes, seconds, ms].slice(0, arguments.length), target);
    }
    Object.defineProperties(MockDate, Object.getOwnPropertyDescriptors(Real));
    Object.defineProperty(MockDate, 'now', { __proto__: null, value: function now() { return clock.#now; }, configurable: true, writable: true, enumerable: false });
    Object.defineProperty(MockDate, 'toString', { __proto__: null, value: function toString() { return Function.prototype.toString.call(Real); }, configurable: true, writable: true, enumerable: false });
    Object.defineProperty(MockDate, 'isMock', { __proto__: null, value: true, configurable: true, enumerable: false });
    Object.defineProperty(MockDate, 'name', { __proto__: null, value: 'Date', configurable: true });
    MockDate[kMock] = kMock;
    return MockDate;
  }
  /** Without a delay, or with one of 0 or less, a timer is due at once: at the next tick, even one of 0. */
  #add(callback, delay, interval, args) {
    if (delay > TIMEOUT_MAX) delay = 1;
    const timer = new Timeout(++this.#lastId, callback, this.#now + delay, interval ? delay : undefined, args, this.#clear);
    this.#queue.add(timer);
    return timer;
  }
  #promise(value, options, start) {
    return new Promise((resolve, reject) => {
      const signal = options?.signal;
      if (signal) {
        try { validateAbortSignal(signal, 'options.signal'); } catch (e) { reject(e); return; }
        if (signal.aborted) { reject(new AbortError(undefined, { cause: signal.reason })); return; }
      }
      let onAbort;
      const timer = start(() => { signal?.removeEventListener('abort', onAbort); resolve(value); });
      if (signal) {
        onAbort = () => { this.#clear(timer); reject(new AbortError(undefined, { cause: signal.reason })); };
        signal.addEventListener('abort', onAbort, { __proto__: null, once: true });
      }
    });
  }
  async *#interval(ms, result, options) {
    const signal = options?.signal;
    if (signal) validateAbortSignal(signal, 'options.signal');
    if (signal?.aborted) throw new AbortError(undefined, { cause: signal.reason });
    let ready = 0, wake;
    const timer = this.#add(() => { ready++; wake?.(); }, ms, true, []);
    const onAbort = () => { this.#clear(timer); wake?.(); };
    signal?.addEventListener('abort', onAbort, { __proto__: null, once: true });
    try {
      for (;;) {
        while (ready === 0) {
          if (signal?.aborted) throw new AbortError(undefined, { cause: signal.reason });
          await new Promise((resolve) => { wake = resolve; });
        }
        ready--;
        yield result;
      }
    } finally { this.#clear(timer); signal?.removeEventListener('abort', onAbort); }
  }
  #check() { if (!this.#enabled) throw new ERR_INVALID_STATE('You should enable MockTimers first by calling the .enable function'); }
}
module.exports = { MockTimers };
