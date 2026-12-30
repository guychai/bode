'use strict';
// Fake timers and Date for node:test: time moves only through tick(), runAll() and setTime().
const { codes: { ERR_INVALID_ARG_VALUE, ERR_INVALID_STATE }, AbortError } = require('internal/errors');
const { validateAbortSignal, validateNumber, validateStringArray, validateArray } = require('internal/validators');
const { emitExperimentalWarning } = require('internal/util');
const { isDate } = require('util/types');

const SUPPORTED = ['setTimeout', 'setInterval', 'setImmediate', 'Date', 'scheduler.wait', 'AbortSignal.timeout'];
const TIMEOUT_MAX = 2 ** 31 - 1;
let lastId = 1e12;

class Timeout {
  constructor(clock, entry) { this.id = entry.id; this.clock = clock; this.entry = entry; }
  hasRef() { return true; }
  ref() { return this; }
  unref() { return this; }
  refresh() { this.clock.refresh(this.entry); return this; }
  close() { this.clock.clear(this); return this; }
  [Symbol.dispose]() { this.clock.clear(this); }
  [Symbol.toPrimitive]() { return this.id; }
}
class Immediate {
  constructor(clock, entry) { this.id = entry.id; this.clock = clock; }
  hasRef() { return true; }
  ref() { return this; }
  unref() { return this; }
  [Symbol.dispose]() { this.clock.clear(this); }
  [Symbol.toPrimitive]() { return this.id; }
}

class MockTimers {
  #enabled = false; #queue = []; #now = 0; #apis = []; #saved = []; #seq = 0;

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
        both('setImmediate', (fn, ...args) => this.#add(fn, 0, false, args, true));
        both('clearImmediate', clear);
        this.#swap(promises, 'setImmediate', (value, options) => this.#promise(value, options, (cb) => this.#add(cb, 0, false, [], true)));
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
  #add(fn, delay, interval, args, immediate = false) {
    delay = Number(delay);
    if (!immediate && !(delay >= 1 && delay <= TIMEOUT_MAX)) delay = 1;
    const entry = { id: ++lastId, fn, at: this.#now + delay, delay: interval ? Math.max(delay, 1) : delay, interval, args, seq: ++this.#seq, active: true };
    this.#queue.push(entry);
    return immediate ? new Immediate(this, entry) : new Timeout(this, entry);
  }
  refresh(entry) {
    entry.at = this.#now + entry.delay;
    entry.seq = ++this.#seq;
    if (!this.#queue.includes(entry)) this.#queue.push(entry);
  }
  clear(timer) {
    if (timer === undefined || timer === null) return;
    const id = typeof timer === 'object' ? timer.id : Number(timer);
    const i = this.#queue.findIndex((e) => e.id === id);
    if (i !== -1) this.#queue.splice(i, 1);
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
  #first() { let best; for (const e of this.#queue) if (best === undefined || e.at < best.at || (e.at === best.at && e.seq < best.seq)) best = e; return best; }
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
    for (let e = this.#first(); e !== undefined && e.at <= this.#now; e = this.#first()) {
      if (e.interval) { e.at += e.delay; e.seq = ++this.#seq; } else this.clear(e);
      Reflect.apply(e.fn, undefined, e.args);
    }
  }
  runAll() {
    this.#check();
    let last;
    for (const e of this.#queue) if (last === undefined || e.at > last.at) last = e;
    if (last !== undefined) this.#advance(last.at);
  }
  setTime(time = 0) { validateNumber(time, 'time'); if (time < 0) throw new ERR_INVALID_ARG_VALUE('time', 'positive integer', time); this.#check(); this.#now = time; }
  reset() {
    if (!this.#enabled) return;
    for (const [o, k, d] of this.#saved.reverse()) { if (d) Object.defineProperty(o, k, d); else delete o[k]; }
    this.#saved = [];
    this.#queue = [];
    this.#enabled = false;
    this.#now = 0;
  }
  [Symbol.dispose]() { this.reset(); }
}
module.exports = { MockTimers };
