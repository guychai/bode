'use strict';
// Timer lists keyed by duration, as Node keeps them, and the immediate queue.
const { validateFunction, validateNumber } = require('internal/validators');
const { inspect } = require('internal/inspect');
const { AsyncContextFrame, cell } = require('internal/async_context');
const { runTicks, triggerUncaughtException } = require('internal/process/task_queues');
const { Queue } = require('internal/queue');
const loop = require('internal/loop');

let debug; // for NODE_DEBUG=timer
require('internal/util').whenDebugged('timer', (log) => { debug = log; });

const TIMEOUT_MAX = 2 ** 31 - 1;
const lists = new Map(); // duration -> TimersList
const byId = new Map();
let refCount = 0;
const kRefed = Symbol('refed');
const kFrame = Symbol('kAsyncContextFrame');
const kId = Symbol('asyncId'), kTrigger = Symbol('triggerId');
const hooks = require('internal/async_hooks');
const kHasPrimitive = Symbol('kHasPrimitive');

/** The timers of one duration in a ring: the next one to expire is `_idlePrev` of the list, the last one its `_idleNext`. */
class TimersList {
  constructor(msecs, expiry) { this._idleNext = this; this._idlePrev = this; this.expiry = expiry; this.id = nextListId--; this.msecs = msecs; this.running = false; }
  [inspect.custom](_, options) { return inspect(this, { ...options, depth: 0, customInspect: false }); }
  get isEmpty() { return this._idleNext === this; }
}
let nextListId = -1;
let warnedNegative = false, warnedNaN = false; // said once in a process
class Timeout {
  constructor(callback, after, args, isRepeat, isRefed) {
    if (after === undefined) after = 1;
    else after *= 1;
    if (!(after >= 1 && after <= TIMEOUT_MAX)) {
      if (after > TIMEOUT_MAX) {
        process.emitWarning(`${after} does not fit into a 32-bit signed integer.\nTimeout duration was set to 1.`, 'TimeoutOverflowWarning');
      } else if (after < 0 && !Object.is(after, -0) && !warnedNegative) {
        warnedNegative = true;
        process.emitWarning(`${after} is a negative number.\nTimeout duration was set to 1.`, 'TimeoutNegativeWarning');
      } else if (Number.isNaN(after) && !warnedNaN) {
        warnedNaN = true;
        process.emitWarning(`${after} is not a number.\nTimeout duration was set to 1.`, 'TimeoutNaNWarning');
      }
      after = 1;
    }
    this._idleTimeout = after;
    this._idlePrev = this;
    this._idleNext = this;
    this._idleStart = null;
    this._onTimeout = null;
    this._onTimeout = callback;
    this._timerArgs = args;
    this._repeat = isRepeat ? after : null;
    this._destroyed = false;
    this[kRefed] = isRefed;
    this[kHasPrimitive] = false;
    this[kId] = 0;
    this[kTrigger] = 0;
    identify(this, 'Timeout');
    this[kFrame] = AsyncContextFrame.current();
  }
  [inspect.custom](_, options) { return inspect(this, { ...options, depth: 0, customInspect: false }); }
  refresh() { if (!this._destroyed || this[kRefed] !== null) start(this); return this; }
  unref() { if (this[kRefed]) { this[kRefed] = false; if (!this._destroyed) refCount--; } return this; }
  ref() { if (this[kRefed] === false) { this[kRefed] = true; if (!this._destroyed) refCount++; } return this; }
  hasRef() { return this[kRefed] === true; }
  close() { clearTimeout(this); return this; }
  [Symbol.dispose]() { clearTimeout(this); }
  [Symbol.toPrimitive]() {
    if (!this[kHasPrimitive]) { this[kHasPrimitive] = true; byId.set(this[kId], this); }
    return this[kId];
  }
}
let hidden = false; // timers of the runtime itself have no async id
function identify(o, type) {
  if (hidden) { o[kId] = o[kTrigger] = 0; return; }
  const id = o[kId] = hooks.newAsyncId(), trigger = o[kTrigger] = hooks.getDefaultTriggerAsyncId();
  hooks.emitInit(id, type, trigger, o);
}

function start(item, from) {
  detach(item);
  const msecs = Math.trunc(item._idleTimeout);
  if (msecs < 0) return;
  item._idleStart = from ?? loop.updateTime();
  let list = lists.get(msecs);
  if (list === undefined) {
    if (debug !== undefined) debug('no %d list was found in insert, creating a new one', msecs);
    lists.set(msecs, list = new TimersList(msecs, item._idleStart + msecs));
  }
  if (list._idleNext === list) list.expiry = item._idleStart + msecs;
  const last = list._idleNext;
  item._idleNext = last;
  item._idlePrev = list;
  last._idlePrev = item;
  list._idleNext = item;
  if (item._destroyed) { if (item[kRefed]) refCount++; identify(item, 'Timeout'); }
  item._destroyed = false;
}
/** Takes a timer out of its list, if it is in one; the list goes with its last timer. */
function detach(item) {
  const next = item._idleNext, prev = item._idlePrev;
  item._idleNext = item._idlePrev = null;
  if (!next || !prev || next === item) return;
  next._idlePrev = prev;
  prev._idleNext = next;
  if (next === prev && next instanceof TimersList && !next.running) lists.delete(next.msecs);
}
function insert(item) { start(item); if (item[kRefed]) refCount++; return item; }

function destroy(item) {
  if (item._destroyed) return;
  item._destroyed = true;
  detach(item);
  if (item[kHasPrimitive]) byId.delete(item[kId]);
  if (item[kRefed]) refCount--;
  hooks.emitDestroy(item[kId]);
}

/** For the runtime itself; programs get those of lib/timers.js. */
const setTimeout = (callback, after) => insert(new Timeout(callback, after, undefined, false, true));
const setInterval = (callback, repeat) => insert(new Timeout(callback, repeat, undefined, true, true));
const setImmediate = (callback) => new Immediate(callback, undefined);
/** As `destroy`, for good: `refresh()` does not start it again. */
function cancel(timer) {
  const ended = timer._destroyed || timer._idleNext !== null; // or its callback is running, and it is let go after that
  timer._onTimeout = null;
  if (!timer._destroyed) {
    const list = debug !== undefined && timer[kRefed] ? lists.get(Math.trunc(timer._idleTimeout)) : undefined;
    destroy(timer);
    if (list?.isEmpty) debug('unenroll: list empty');
    timer._idleTimeout = -1;
  }
  if (ended) letGo(timer);
}
/** Whoever keeps a timer that was cleared does not keep what it would have called. */
function letGo(timer) { timer._onTimeout = timer._timerArgs = timer[kFrame] = undefined; }
function clearTimeout(timer) {
  if (timer?._onTimeout) {
    cancel(timer);
    return;
  }
  if (typeof timer === 'number' || typeof timer === 'string') {
    const t = byId.get(+timer);
    if (t !== undefined && String(+timer) === String(timer)) cancel(t); // '5', but not '5.0'
  }
}

function nextExpiry() {
  if (lists.size === 0) return undefined;
  let best;
  for (const list of lists.values()) if (!list.isEmpty && (best === undefined || list.expiry < best)) best = list.expiry;
  return best;
}

function processTimers(now) {
  let said = debug === undefined;
  while (lists.size > 0) {
    let list;
    for (const l of lists.values()) if (!l.isEmpty && l.expiry <= now && (list === undefined || l.expiry < list.expiry)) list = l;
    if (list === undefined) return;
    if (!said) { said = true; debug('process timer lists %d', now); }
    listOnTimeout(list, now);
  }
}
function listOnTimeout(list, now) {
  list.running = true;
  let early;
  if (debug !== undefined) debug('timeout callback %d', list.msecs);
  // those that callbacks add come later in the list, and wait at least for the next turn of the loop
  for (let timer; (timer = list._idlePrev) !== list;) {
    if (now - timer._idleStart < list.msecs) { early = Math.max(timer._idleStart + list.msecs, now + 1); if (debug !== undefined) debug('%d list wait because diff is %d', list.msecs, now - timer._idleStart); break; }
    detach(timer);
    const from = timer._repeat ? loop.updateTime() : 0; // an interval counts from before its callback
    const prior = AsyncContextFrame.exchange(timer[kFrame]);
    const id = timer[kId];
    if (id !== 0) hooks.emitBefore(id, timer[kTrigger], timer);
    let failed = true, error;
    try {
      const args = timer._timerArgs;
      if (typeof timer._onTimeout !== 'function') { /* taken away */ } else if (args === undefined) timer._onTimeout(); else Reflect.apply(timer._onTimeout, timer, args);
      failed = false;
    } catch (err) { error = err; } finally {
      if (timer._repeat && timer._idleTimeout !== -1 && !timer._destroyed) {
        timer._idleTimeout = timer._repeat;
        start(timer, from);
      } else if (timer._idleTimeout === -1) letGo(timer);
      else if (!timer._destroyed && timer._idleNext === null) destroy(timer);
    }
    if (failed) triggerUncaughtException(error, false); else if (id !== 0) hooks.emitAfter(id);
    AsyncContextFrame.exchange(prior);
    if (!failed) runTicks();
  }
  list.running = false;
  if (debug !== undefined && early === undefined) debug('%d list empty', list.msecs);
  if (list.isEmpty) lists.delete(list.msecs);
  else if (early !== undefined) list.expiry = early;
}

// ---- immediates

const immediates = new Queue();
let refImmediates = 0;
Object.defineProperty(Timeout.prototype, 'close', { __proto__: null, enumerable: true }); // (as in Node, where it is assigned)
class Immediate {
  constructor(callback, args) {
    this._idleNext = null;
    this._idlePrev = null;
    this._onImmediate = callback;
    this._argv = args;
    this._destroyed = false;
    this[kRefed] = true;
    this[kId] = this[kTrigger] = 0;
    identify(this, 'Immediate');
    this[kFrame] = AsyncContextFrame.current();
    refImmediates++;
    immediates.add(this);
  }
  ref() { if (this[kRefed] === false) { this[kRefed] = true; if (!this._destroyed) refImmediates++; } return this; }
  unref() { if (this[kRefed] === true) { this[kRefed] = false; if (!this._destroyed) refImmediates--; } return this; }
  hasRef() { return !!this[kRefed]; }
  [Symbol.dispose]() { clearImmediate(this); }
}
function clearImmediate(immediate) {
  if (!immediate || immediate._destroyed || !(immediate instanceof Immediate)) return;
  immediate._destroyed = true;
  if (immediate[kRefed]) refImmediates--;
  immediate[kRefed] = null;
  hooks.emitDestroy(immediate[kId]);
  immediate._onImmediate = undefined;
}
let finalizers; // callbacks of FinalizationRegistries, run as V8's embedder tasks are: with the immediates
const collectFinalizers = () => { if (!cell.finalized) return; const due = sys.takeFinalized(); if (due !== undefined) finalizers = finalizers === undefined ? due : finalizers.concat(due); };
/** `entry` is [held value, token], with `false` for the token once it was unregistered. */
function callFinalizer(callback, entry) {
  const held = entry[0];
  if (entry[1] === false) return;
  entry[0] = undefined;
  entry[1] = true;
  Reflect.apply(callback, undefined, [held]);
}
/** Runs those of one callback at once. */
function takeFinalizersOf(callback) {
  collectFinalizers();
  const due = finalizers ?? [];
  let rest = [];
  for (let i = 0; i < due.length; i += 2) if (due[i] === callback) callFinalizer(callback, due[i + 1]); else rest = [...rest, due[i], due[i + 1]];
  finalizers = rest.length > 0 ? rest : undefined;
}
function runFinalizers() {
  const due = finalizers;
  finalizers = undefined;
  for (let i = 0; i < due.length; i += 2) {
    try { callFinalizer(due[i], due[i + 1]); } catch (err) { triggerUncaughtException(err, false); continue; }
    if (due[i + 2] !== due[i]) runTicks(); // those of a registry are one job
  }
}
function processImmediate() {
  if (finalizers !== undefined) runFinalizers();
  hooks.flushDestroys();
  for (let e = immediates.take(); e !== null; e = e.next) {
    const im = e.item;
    if (im._destroyed) continue;
    im._destroyed = true;
    if (im[kRefed]) refImmediates--;
    im[kRefed] = null;
    const prior = AsyncContextFrame.exchange(im[kFrame]);
    const id = im[kId];
    hooks.emitBefore(id, im[kTrigger], im);
    try {
      const args = im._argv;
      if (args === undefined) im._onImmediate(); else im._onImmediate(...args);
      hooks.emitDestroy(id);
      hooks.emitAfter(id);
    } catch (err) { hooks.emitDestroy(id); im._onImmediate = undefined; triggerUncaughtException(err, false); continue; } finally { im._onImmediate = undefined; AsyncContextFrame.exchange(prior); }
    runTicks();
  }
}

/** A timer that does not keep the process alive and calls `callback(arg)`: `timer` again, if it is an earlier one that is done with. */
function unrefTimeout(timer, callback, after, arg) {
  if (timer === null || !timer._destroyed || timer._repeat !== null || timer[kHasPrimitive]) return insert(new Timeout(callback, after, [arg], false, false));
  timer._idleTimeout = after;
  timer._onTimeout = callback;
  if (timer._timerArgs === undefined) timer._timerArgs = [arg]; else timer._timerArgs[0] = arg;
  timer[kRefed] = false;
  timer[kFrame] = AsyncContextFrame.current();
  start(timer); // with ids of its own, as a new one
  return timer;
}

function getTimerDuration(msecs, name) {
  validateNumber(msecs, name);
  if (msecs < 0 || !Number.isFinite(msecs)) throw new (require('internal/errors').codes.ERR_OUT_OF_RANGE)(name, 'a non-negative finite number', msecs);
  if (msecs > TIMEOUT_MAX) {
    process.emitWarning(`${msecs} does not fit into a 32-bit signed integer.\nTimer duration was truncated to ${TIMEOUT_MAX}.`, 'TimeoutOverflowWarning');
    return TIMEOUT_MAX;
  }
  return msecs;
}

module.exports = {
  reporters: [runFinalizers, processImmediate, listOnTimeout], // catch what a program throws only to report it: no handlers for a debugger
  activeCounts: () => ({ timeouts: refCount, immediates: refImmediates }),
  takeFinalizersOf, collectFinalizers, hasFinalizers: () => finalizers !== undefined,
  Timeout, Immediate, setTimeout, setInterval, clearTimeout, clearInterval: clearTimeout, setImmediate, clearImmediate, processTimers, processImmediate, nextExpiry,
  now: loop.getLoopTime, hasRefTimers: () => refCount > 0, hasImmediates: () => immediates.waiting, hasRefImmediates: () => refImmediates > 0, insert, TIMEOUT_MAX, getTimerDuration, unrefTimeout, kTimeout: Symbol('timeout'),
  internalInterval(cb, ms, refed) { hidden = true; try { return insert(new Timeout(cb, ms, undefined, true, refed)); } finally { hidden = false; } },
  setUnrefTimeout(callback, after) {
    validateFunction(callback, 'callback');
    return insert(new Timeout(callback, after, undefined, false, false));
  },
};
