'use strict';
const { listOf } = require('internal/queue');
const { inspect } = require('internal/inspect');
const { codes: { ERR_INVALID_ARG_TYPE, ERR_UNHANDLED_ERROR, ERR_INVALID_THIS }, AbortError, genericNodeError } = require('internal/errors');
const { validateAbortSignal, validateBoolean, validateFunction, validateNumber, validateObject, validateString, validateInteger } = require('internal/validators');

const kCapture = Symbol('kCapture');
/** What `EventEmitter.prototype[kCapture]` is: each new emitter asks. */
let capturesByDefault = false;
/** Set while `_events` has a place for each of the usual events from the start: one without listeners is then undefined rather than gone. */
const kShapeMode = Symbol('shapeMode');
const kErrorMonitor = Symbol('events.errorMonitor');
const kRejection = Symbol.for('nodejs.rejection');
const kMaxEventTargetListeners = Symbol('events.maxEventTargetListeners');
const kMaxEventTargetListenersWarned = Symbol('events.maxEventTargetListenersWarned');
const { kResistStop } = require('internal/event_target');
let defaultMaxListeners = 10;

function EventEmitter(opts) { EventEmitter.init.call(this, opts); }
module.exports = EventEmitter;
// (in Node's order)
for (const name of ('addAbortListener once on getEventListeners getMaxListeners listenerCount EventEmitter usingDomains captureRejectionSymbol captureRejections EventEmitterAsyncResource ' +
  'errorMonitor defaultMaxListeners kMaxEventTargetListeners kMaxEventTargetListenersWarned setMaxListeners init').split(' ')) EventEmitter[name] = undefined;
EventEmitter.EventEmitter = EventEmitter;
EventEmitter.usingDomains = false;
EventEmitter.captureRejectionSymbol = kRejection;
Object.defineProperty(EventEmitter, 'captureRejections', {
  __proto__: null,
  get() { return EventEmitter.prototype[kCapture]; },
  set(value) { validateBoolean(value, 'EventEmitter.captureRejections'); EventEmitter.prototype[kCapture] = capturesByDefault = value; },
  enumerable: true, configurable: false,
});
EventEmitter.errorMonitor = kErrorMonitor;
Object.defineProperty(EventEmitter.prototype, kCapture, { __proto__: null, value: false, writable: true, enumerable: false });
EventEmitter.prototype._events = undefined;
EventEmitter.prototype._eventsCount = 0;
EventEmitter.prototype._maxListeners = undefined;

Object.defineProperty(EventEmitter, 'defaultMaxListeners', {
  __proto__: null, enumerable: true, configurable: false,
  get() { return defaultMaxListeners; },
  set(arg) { validateNumber(arg, 'defaultMaxListeners', 0); defaultMaxListeners = arg; },
});
Object.defineProperties(EventEmitter, {
  kMaxEventTargetListeners: { __proto__: null, value: kMaxEventTargetListeners, enumerable: false, configurable: false, writable: false },
  kMaxEventTargetListenersWarned: { __proto__: null, value: kMaxEventTargetListenersWarned, enumerable: false, configurable: false, writable: false },
});

EventEmitter.setMaxListeners = function(n = defaultMaxListeners, ...eventTargets) {
  validateNumber(n, 'setMaxListeners', 0);
  if (eventTargets.length === 0) { defaultMaxListeners = n; return; }
  for (const target of eventTargets) {
    if (target instanceof EventTarget) { target[kMaxEventTargetListeners] = n; target[kMaxEventTargetListenersWarned] = false; }
    else if (typeof target.setMaxListeners === 'function') target.setMaxListeners(n);
    else throw new ERR_INVALID_ARG_TYPE('eventTargets', ['EventEmitter', 'EventTarget'], target);
  }
};

EventEmitter.init = function(opts) {
  if (this._events === undefined || this._events === Object.getPrototypeOf(this)._events) {
    this._events = { __proto__: null };
    this._eventsCount = 0;
    this[kShapeMode] = false;
  } else this[kShapeMode] = true;
  this._maxListeners ||= undefined;
  if (opts?.captureRejections) {
    validateBoolean(opts.captureRejections, 'options.captureRejections');
    this[kCapture] = Boolean(opts.captureRejections);
  } else this[kCapture] = capturesByDefault;
};

function addCatch(that, promise, type, args) {
  if (!that[kCapture]) return;
  try {
    const then = promise.then;
    if (typeof then === 'function') then.call(promise, undefined, (err) => process.nextTick(emitUnhandledRejectionOrErr, that, err, type, args));
  } catch (err) { that.emit('error', err); }
}
function emitUnhandledRejectionOrErr(ee, err, type, args) {
  if (typeof ee[kRejection] === 'function') ee[kRejection](err, type, ...(args ?? []));
  else {
    const prev = ee[kCapture];
    try { ee[kCapture] = false; ee.emit('error', err); } finally { ee[kCapture] = prev; }
  }
}

EventEmitter.prototype.setMaxListeners = function setMaxListeners(n) {
  validateNumber(n, 'setMaxListeners', 0);
  this._maxListeners = n;
  return this;
};
const getMax = (that) => (that._maxListeners === undefined ? EventEmitter.defaultMaxListeners : that._maxListeners);
EventEmitter.prototype.getMaxListeners = function getMaxListeners() { return getMax(this); };

/** What is thrown when nobody listens to an 'error' that is not an Error. */
function unhandledError(value) {
  let shown;
  try { shown = inspect(value); } catch { shown = value; }
  const err = new ERR_UNHANDLED_ERROR(shown);
  err.context = value;
  return err;
}

/** Notes where an 'error' without a listener was emitted. */
function noteEmitted(er, that) {
  try {
    const capture = {};
    Error.captureStackTrace(capture, EventEmitter.prototype.emit);
    Object.defineProperty(er, Symbol.for('nodejs.unhandledErrorStack'), { __proto__: null, value: { capture, name: that.constructor.name }, configurable: true });
  } catch { /* ignored */ }
  return er;
}

/** The line of the `throw` is what a user sees above the error, and tools look for it: it reads as Node's. */
function throwUnhandled(er) {
  if (er !== undefined) {
    throw er; // Unhandled 'error' event
  }
}

// This runs many times for each request of a server and each chunk of a stream. So the arguments become a list only where one is needed (`arguments` itself must not be
// handed on: it would be made an object in each call), and it is short enough to become a part of the code that calls it.
EventEmitter.prototype.emit = function emit(type) {
  const events = this._events, n = arguments.length;
  let args;
  if (n > 3 || type === 'error') {
    args = listOf(n, arguments[1], arguments[2], arguments[3]);
    for (let i = 4; i < n; i++) args = [...args, arguments[i]];
    if (type === 'error') {
      if (events !== undefined && events[kErrorMonitor] !== undefined) this.emit(kErrorMonitor, ...args);
      if (events === undefined || events.error === undefined) {
        throwUnhandled(args[0] instanceof Error ? noteEmitted(args[0], this) : unhandledError(args[0]));
      }
    }
  }
  if (events === undefined) return false;
  const handler = events[type];
  if (handler === undefined) return false;
  if (typeof handler === 'function') {
    const result = n === 1 ? handler.call(this) : n === 2 ? handler.call(this, arguments[1]) : n === 3 ? handler.call(this, arguments[1], arguments[2]) : handler.apply(this, args);
    if (result !== undefined && result !== null && this[kCapture]) addCatch(this, result, type, args ?? listOf(n, arguments[1], arguments[2]));
    return true;
  }
  const listeners = copyOf(handler);
  for (let i = 0; i < listeners.length; ++i) {
    const listener = listeners[i];
    const result = n === 1 ? listener.call(this) : n === 2 ? listener.call(this, arguments[1]) : n === 3 ? listener.call(this, arguments[1], arguments[2]) : listener.apply(this, args);
    if (result !== undefined && result !== null && this[kCapture]) addCatch(this, result, type, args ?? listOf(n, arguments[1], arguments[2]));
  }
  return true;
};
/** Those that are told, whoever comes and goes meanwhile. */
function copyOf(list) {
  switch (list.length) {
    case 2: return [list[0], list[1]];
    case 3: return [list[0], list[1], list[2]];
    case 4: return [list[0], list[1], list[2], list[3]];
    case 5: return [list[0], list[1], list[2], list[3], list[4]];
    default: return list.slice();
  }
}

function addListener(target, type, listener, prepend) {
  validateFunction(listener, 'listener');
  let events = target._events, existing;
  if (events === undefined) { events = target._events = { __proto__: null }; target._eventsCount = 0; } else {
    if (events.newListener !== undefined) {
      target.emit('newListener', type, listener.listener ?? listener);
      events = target._events;
    }
    existing = events[type];
  }
  if (existing === undefined) { events[type] = listener; ++target._eventsCount; return target; }
  if (typeof existing === 'function') existing = events[type] = prepend ? [listener, existing] : [existing, listener];
  else if (prepend) existing.unshift(listener);
  else existing.push(listener);
  const m = getMax(target);
  if (m > 0 && existing.length > m && !existing.warned) {
    existing.warned = true;
    const w = genericNodeError(`Possible EventEmitter memory leak detected. ${existing.length} ${String(type)} listeners added to ${inspect(target, { depth: -1 })}. MaxListeners is ${m}. Use emitter.setMaxListeners() to increase limit`,
                               { name: 'MaxListenersExceededWarning', emitter: target, type, count: existing.length });
    process.emitWarning(w);
  }
  return target;
}
EventEmitter.prototype.addListener = function addListener_(type, listener) { return addListener(this, type, listener, false); };
Object.defineProperty(EventEmitter.prototype.addListener, 'name', { value: 'addListener' });
EventEmitter.prototype.on = EventEmitter.prototype.addListener;
EventEmitter.prototype.prependListener = function prependListener(type, listener) { return addListener(this, type, listener, true); };

function onceWrap(target, type, listener) {
  let fired = false;
  function wrapper() {
    if (fired) return;
    fired = true;
    target.removeListener(type, wrapper);
    switch (arguments.length) {
      case 0: return listener.call(target);
      case 1: return listener.call(target, arguments[0]);
      case 2: return listener.call(target, arguments[0], arguments[1]);
      default: {
        const args = [];
        for (let i = 0; i < arguments.length; i++) args.push(arguments[i]);
        return listener.apply(target, args);
      }
    }
  }
  wrapper.listener = listener;
  return wrapper;
}
EventEmitter.prototype.once = function once(type, listener) {
  validateFunction(listener, 'listener');
  this.on(type, onceWrap(this, type, listener));
  return this;
};
EventEmitter.prototype.prependOnceListener = function prependOnceListener(type, listener) {
  validateFunction(listener, 'listener');
  this.prependListener(type, onceWrap(this, type, listener));
  return this;
};

EventEmitter.prototype.removeListener = function removeListener(type, listener) {
  validateFunction(listener, 'listener');
  const events = this._events;
  if (events === undefined) return this;
  const list = events[type];
  if (list === undefined) return this;
  if (list === listener || list.listener === listener) {
    this._eventsCount -= 1;
    if (this[kShapeMode]) events[type] = undefined; else if (this._eventsCount === 0) this._events = { __proto__: null }; else delete events[type];
    if (events.removeListener !== undefined) this.emit('removeListener', type, list.listener || listener);
  } else if (typeof list !== 'function') {
    let position = -1;
    for (let i = list.length - 1; i >= 0; i--) if (list[i] === listener || list[i].listener === listener) { position = i; break; }
    if (position < 0) return this;
    const removed = list[position].listener || listener;
    if (position === 0) list.shift(); else {
      for (; position < list.length - 1; position++) list[position] = list[position + 1];
      list.pop();
    }
    if (list.length === 1) events[type] = list[0];
    if (events.removeListener !== undefined) this.emit('removeListener', type, removed);
  }
  return this;
};
EventEmitter.prototype.off = EventEmitter.prototype.removeListener;

EventEmitter.prototype.removeAllListeners = function removeAllListeners(type) {
  const events = this._events;
  if (events === undefined) return this;
  if (events.removeListener === undefined) {
    if (arguments.length === 0) { this._events = { __proto__: null }; this._eventsCount = 0; }
    else if (events[type] !== undefined) {
      if (--this._eventsCount === 0) this._events = { __proto__: null }; else delete events[type];
    }
    this[kShapeMode] = false;
    return this;
  }
  if (arguments.length === 0) {
    for (const key of Reflect.ownKeys(events)) if (key !== 'removeListener') this.removeAllListeners(key);
    this.removeAllListeners('removeListener');
    this._events = { __proto__: null };
    this._eventsCount = 0;
    this[kShapeMode] = false;
    return this;
  }
  const listeners = events[type];
  if (typeof listeners === 'function') this.removeListener(type, listeners);
  else if (listeners !== undefined) for (let i = listeners.length - 1; i >= 0; i--) this.removeListener(type, listeners[i]);
  return this;
};

function listenersOf(target, type, unwrap) {
  const l = target._events?.[type];
  if (l === undefined) return [];
  if (typeof l === 'function') return unwrap ? [l.listener || l] : [l];
  return unwrap ? l.map((f) => (typeof f.listener === 'function' ? f.listener : f)) : l.slice();
}
EventEmitter.prototype.listeners = function listeners(type) { return listenersOf(this, type, true); };
EventEmitter.prototype.rawListeners = function rawListeners(type) { return listenersOf(this, type, false); };
EventEmitter.prototype.listenerCount = function listenerCount(type, listener) {
  const l = this._events?.[type];
  if (l === undefined) return 0;
  if (typeof l === 'function') return listener != null ? (listener === l || listener === l.listener ? 1 : 0) : 1;
  return listener != null ? l.filter((f) => f === listener || f.listener === listener).length : l.length;
};
EventEmitter.prototype.eventNames = function eventNames() { return this._eventsCount > 0 ? Reflect.ownKeys(this._events).filter((name) => this._events[name] !== undefined) : []; };

EventEmitter.listenerCount = function listenerCount(emitter, type) {
  if (typeof emitter.listenerCount === 'function') return emitter.listenerCount(type);
  if (emitter instanceof EventTarget) return EventEmitter.getEventListeners(emitter, type).length;
  throw new ERR_INVALID_ARG_TYPE('emitter', ['EventEmitter', 'EventTarget'], emitter);
};
EventEmitter.getEventListeners = function getEventListeners(emitterOrTarget, type) {
  if (typeof emitterOrTarget.listeners === 'function') return emitterOrTarget.listeners(type);
  if (emitterOrTarget instanceof EventTarget) return require('internal/event_target').listenersOf(emitterOrTarget, type);
  throw new ERR_INVALID_ARG_TYPE('emitter', ['EventEmitter', 'EventTarget'], emitterOrTarget);
};
EventEmitter.getMaxListeners = function getMaxListeners(emitterOrTarget) {
  if (typeof emitterOrTarget?.getMaxListeners === 'function') return getMax(emitterOrTarget);
  if (emitterOrTarget instanceof EventTarget) return emitterOrTarget[kMaxEventTargetListeners] ?? defaultMaxListeners;
  throw new ERR_INVALID_ARG_TYPE('emitter', ['EventEmitter', 'EventTarget'], emitterOrTarget);
};

function targetOn(emitter, name, listener, flags) {
  if (typeof emitter.on === 'function') { if (flags?.once) emitter.once(name, listener); else emitter.on(name, listener); }
  else if (typeof emitter.addEventListener === 'function') emitter.addEventListener(name, listener, flags);
  else throw new ERR_INVALID_ARG_TYPE('emitter', 'EventEmitter', emitter);
}
function targetOff(emitter, name, listener, flags) {
  if (typeof emitter.removeListener === 'function') emitter.removeListener(name, listener);
  else if (typeof emitter.removeEventListener === 'function') emitter.removeEventListener(name, listener, flags);
  else throw new ERR_INVALID_ARG_TYPE('emitter', 'EventEmitter', emitter);
}

EventEmitter.once = async function once(emitter, name, options = {}) {
  validateObject(options, 'options');
  const { signal } = options;
  validateAbortSignal(signal, 'options.signal');
  if (signal?.aborted) throw new AbortError(undefined, { cause: signal.reason });
  return new Promise((resolve, reject) => {
    const errorListener = (err) => {
      emitter.removeListener(name, resolver);
      if (signal != null) targetOff(signal, 'abort', abortListener);
      reject(err);
    };
    const resolver = (...args) => {
      if (typeof emitter.removeListener === 'function') emitter.removeListener('error', errorListener);
      if (signal != null) targetOff(signal, 'abort', abortListener);
      resolve(args);
    };
    targetOn(emitter, name, resolver, { once: true, [kResistStop]: true });
    if (name !== 'error' && typeof emitter.once === 'function') emitter.once('error', errorListener);
    function abortListener() {
      targetOff(emitter, name, resolver);
      targetOff(emitter, 'error', errorListener);
      reject(new AbortError(undefined, { cause: signal?.reason }));
    }
    if (signal != null) targetOn(signal, 'abort', abortListener, { once: true, [kResistStop]: true });
  });
};

const AsyncIteratorPrototype = Object.getPrototypeOf(Object.getPrototypeOf(async function* () {}).prototype);
const kWatermarkData = Symbol.for('nodejs.watermarkData');
EventEmitter.on = function on(emitter, event, options = {}) {
  validateObject(options, 'options');
  const { signal } = options;
  validateAbortSignal(signal, 'options.signal');
  if (signal?.aborted) throw new AbortError(undefined, { cause: signal.reason });
  const high = options.highWaterMark ?? options.highWatermark ?? Number.MAX_SAFE_INTEGER;
  const low = options.lowWaterMark ?? options.lowWatermark ?? 1;
  validateInteger(high, 'options.highWaterMark', 1);
  validateInteger(low, 'options.lowWaterMark', 1);
  const { List } = require('internal/queue'), unconsumedEvents = new List(), unconsumedPromises = new List();
  let error = null, finished = false, paused = false, size = 0;
  const listeners = [];
  const listen = (em, ev, h, flags) => { targetOn(em, ev, h, flags); listeners.push([em, ev, h, flags]); };
  const doneResult = () => ({ value: undefined, done: true });
  const closeAll = () => { while (listeners.length > 0) targetOff(...listeners.pop()); };
  function closeHandler() {
    closeAll();
    finished = true;
    paused = false; // nothing left to resume
    while (unconsumedPromises.length > 0) unconsumedPromises.shift().resolve(doneResult());
    return Promise.resolve(doneResult());
  }
  function errorHandler(err) {
    if (unconsumedPromises.length === 0) error = err; else unconsumedPromises.shift().reject(err);
    closeHandler();
  }
  function eventHandler(value) {
    if (unconsumedPromises.length === 0) {
      size++;
      if (!paused && size > high) { paused = true; emitter.pause(); }
      unconsumedEvents.push(value);
    } else unconsumedPromises.shift().resolve({ value, done: false });
  }
  const iterator = Object.setPrototypeOf({
    next() {
      if (size) {
        const value = unconsumedEvents.shift();
        size--;
        if (paused && size < low) { emitter.resume(); paused = false; }
        return Promise.resolve({ value, done: false });
      }
      if (error) { const p = Promise.reject(error); error = null; return p; }
      if (finished) return closeHandler();
      return new Promise((resolve, reject) => unconsumedPromises.push({ resolve, reject }));
    },
    return() { return closeHandler(); },
    throw(err) {
      if (!err || !(err instanceof Error)) throw new ERR_INVALID_ARG_TYPE('EventEmitter.AsyncIterator', 'Error', err);
      errorHandler(err);
    },
    [Symbol.asyncIterator]() { return this; },
    [kWatermarkData]: { get size() { return size; }, get low() { return low; }, get high() { return high; }, get isPaused() { return paused; } },
  }, AsyncIteratorPrototype);
  listen(emitter, event, options[Symbol.for('nodejs.firstEventParam')] ? eventHandler : (...args) => eventHandler(args));
  if (event !== 'error' && typeof emitter.on === 'function') listen(emitter, 'error', errorHandler);
  if (options.close?.length) for (const name of options.close) listen(emitter, name, closeHandler);
  if (signal) listen(signal, 'abort', () => errorHandler(new AbortError(undefined, { cause: signal.reason })), { once: true, [kResistStop]: true });
  return iterator;
};

EventEmitter.addAbortListener = function addAbortListener(signal, listener) {
  if (signal === undefined) throw new ERR_INVALID_ARG_TYPE('signal', 'AbortSignal', signal);
  validateAbortSignal(signal, 'signal');
  validateFunction(listener, 'listener');
  let remove;
  if (signal.aborted) {
    let disposed = false;
    queueMicrotask(() => {
      if (disposed) return;
      require('internal/event_target').callWithEvent(signal, 'abort', listener);
    });
    remove = () => { disposed = true; };
  }
  else {
    signal.addEventListener('abort', listener, { __proto__: null, once: true, [kResistStop]: true });
    remove = () => signal.removeEventListener('abort', listener);
  }
  return { __proto__: null, [Symbol.dispose]() { remove?.(); } };
};

require('internal/util').defineLazyGetter(EventEmitter, 'EventEmitterAsyncResource', () => {
  const { AsyncResource } = require('async_hooks');
  class EventEmitterReferencingAsyncResource extends AsyncResource {
    #ee;
    constructor(ee, type, options) { super(type, options); this.#ee = ee; }
    get eventEmitter() { return this.#ee; }
  }
  return class EventEmitterAsyncResource extends EventEmitter {
    #res;
    constructor(options = undefined) {
      let name;
      if (typeof options === 'string') { name = options; options = undefined; } else {
        if (new.target === EventEmitterAsyncResource) validateString(options?.name, 'options.name');
        name = options?.name || new.target.name;
      }
      super(options);
      this.#res = new EventEmitterReferencingAsyncResource(this, name, options);
    }
    emit(event, ...args) { return this.#res.runInAsyncScope(super.emit, this, event, ...args); }
    emitDestroy() { this.#res.emitDestroy(); }
    get asyncId() { return this.#res.asyncId(); }
    get triggerAsyncId() { return this.#res.triggerAsyncId(); }
    get asyncResource() { return this.#res; }
  };
}, 'lazyEventEmitterAsyncResource');
