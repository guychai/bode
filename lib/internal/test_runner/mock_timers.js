'use strict';
// Fake timers and Date for node:test: time moves only through tick(), runAll() and setTime().
const { codes: { ERR_INVALID_ARG_VALUE, ERR_INVALID_STATE }, AbortError } = require('internal/errors');
const { validateAbortSignal, validateNumber, validateStringArray, validateArray } = require('internal/validators');
const { isDate } = require('util/types');

const SUPPORTED = ['setTimeout', 'setInterval', 'setImmediate', 'Date', 'scheduler.wait', 'AbortSignal.timeout'];
const TIMEOUT_MAX = 2 ** 31 - 1;
let lastId = 1e12;

class Timeout {
  constructor(clock, entry) { this.id = entry.id; this.clock = clock; }
  hasRef() { return true; }
  ref() { return this; }
  unref() { return this; }
  refresh() { return this; }
  close() { this.clock.clear(this); return this; }
  [Symbol.dispose]() { this.clock.clear(this); }
  [Symbol.toPrimitive]() { return this.id; }
}

const before = (a, b) => (a.at - b.at || a.id - b.id) < 0;
/** The timers, the next one first: a binary heap, in which each knows its place. */
class Heap {
  constructor() { this.items = []; this.byId = new Map(); }
  first() { return this.items[0]; }
  get(id) { return this.byId.get(id); }
  add(e) { this.byId.set(e.id, e); this.items.push(e); this.#up(e, this.items.length - 1); }
  remove(e) {
    this.byId.delete(e.id);
    const last = this.items.pop();
    if (last !== e) this.#settle(last, e.place);
  }
  /** `e` is due at another time. */
  moved(e) { this.#settle(e, e.place); }
  #settle(e, i) { if (i > 0 && before(e, this.items[(i - 1) >> 1])) this.#up(e, i); else this.#down(e, i); }
  #put(e, i) { this.items[i] = e; e.place = i; }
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
  #enabled = false; #queue = new Heap(); #now = 0; #apis = []; #saved = [];

  enable(options = { __proto__: null, apis: SUPPORTED }) {
    const o = { __proto__: null, ...options };
    if (this.#enabled) throw new ERR_INVALID_STATE('MockTimers is already enabled!');
    if (o.now !== undefined && !isDate(o.now)) validateNumber(o.now, 'initialTime');
    if (typeof o.now === 'number' && o.now < 0) throw new ERR_INVALID_ARG_VALUE('time', 'positive integer', o.now);
    if (Number.isNaN(o.now)) throw new ERR_INVALID_ARG_VALUE('now', o.now, `epoch must be a positive integer received ${o.now}`);
    o.apis ??= SUPPORTED;
    validateArray(o.apis, 'options.apis');
    validateStringArray(o.apis, 'options.apis');
    for (const api of o.apis) if (!SUPPORTED.includes(api)) throw new ERR_INVALID_ARG_VALUE('options.apis', api, `option ${api} is not supported`);
    if (o.apis.includes('Date') && globalThis.Date.isMock) throw new ERR_INVALID_STATE('Date is already being mocked!');
    this.#apis = o.apis;
    this.#now = isDate(o.now) ? o.now.getTime() : o.now ?? 0;
    this.#enabled = true;
    for (const api of this.#apis) this.#install(api);
  }
  #swap(object, key, value) {
    const d = Object.getOwnPropertyDescriptor(object, key);
    this.#saved.push([object, key, d]);
    Object.defineProperty(object, key, { __proto__: null, configurable: true, enumerable: d?.enumerable ?? true, writable: true, value });
  }
  #install(api) {
    const timers = require('timers'), promises = require('timers/promises');
    const both = (name, fn) => { this.#swap(globalThis, name, fn); this.#swap(timers, name, fn); };
    const clear = (t) => this.clear(t);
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
        this.#swap(AbortSignal, 'timeout', (delay) => {
          require('internal/validators').validateInteger(delay, 'delay', 0);
          const ac = new AbortController();
          this.#add(() => ac.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError')), delay, false, []);
          return ac.signal;
        });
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
  #add(fn, delay, interval, args) {
    if (delay > TIMEOUT_MAX) delay = 1;
    delay = Number(delay);
    // (an interval below 1 would never let tick() come to an end)
    const entry = { id: ++lastId, fn, at: this.#now + delay, delay: Math.max(delay, 1), interval: interval && !Number.isNaN(delay), args, place: 0 };
    this.#queue.add(entry);
    return new Timeout(this, entry);
  }
  clear(timer) {
    if (timer === undefined || timer === null) return;
    const id = typeof timer === 'object' ? timer.id : Number(timer);
    const entry = this.#queue.get(id);
    if (entry !== undefined) this.#queue.remove(entry);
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
        onAbort = () => { this.clear(timer); reject(new AbortError(undefined, { cause: signal.reason })); };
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
    const onAbort = () => { this.clear(timer); wake?.(); };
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
    } finally { this.clear(timer); signal?.removeEventListener('abort', onAbort); }
  }
  #check() { if (!this.#enabled) throw new ERR_INVALID_STATE('You should enable MockTimers first by calling the .enable function'); }
  tick(time = 1) {
    this.#check();
    if (time < 0) throw new ERR_INVALID_ARG_VALUE('time', 'positive integer', time);
    validateNumber(time, 'time');
    this.#advance(this.#now + time);
  }
  /** The clock moves first: callbacks see the time at the end, and what they start counts from there. */
  #advance(target) {
    this.#now = target;
    for (let e; (e = this.#queue.first()) !== undefined && !(e.at > this.#now);) {
      Reflect.apply(e.fn, undefined, e.args);
      if (this.#queue.get(e.id) !== e) continue; // it was cleared, or the clock was reset
      if (e.interval) { e.at += e.delay; this.#queue.moved(e); } else this.#queue.remove(e);
    }
  }
  runAll() {
    this.#check();
    let last;
    for (const e of this.#queue.items) if (last === undefined || e.at > last.at) last = e;
    if (last !== undefined) this.#advance(last.at);
  }
  setTime(time = 0) { validateNumber(time, 'time'); if (time < 0) throw new ERR_INVALID_ARG_VALUE('time', 'positive integer', time); this.#check(); this.#now = time; }
  reset() {
    if (!this.#enabled) return;
    for (const [o, k, d] of this.#saved.reverse()) { if (d) Object.defineProperty(o, k, d); else delete o[k]; }
    this.#saved = [];
    this.#queue = new Heap();
    this.#enabled = false;
    this.#now = 0;
  }
  [Symbol.dispose]() { this.reset(); }
}
module.exports = { MockTimers };
