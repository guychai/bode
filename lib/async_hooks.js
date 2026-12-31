'use strict';
const { codes: { ERR_ASYNC_CALLBACK, ERR_ASYNC_TYPE, ERR_INVALID_ARG_VALUE, ERR_INVALID_ASYNC_ID } } = require('internal/errors');
const { validateBoolean, validateFunction, validateString, validateObject } = require('internal/validators');
const { AsyncContextFrame } = require('internal/async_context');
const hooks = require('internal/async_hooks');
const { newAsyncId, getDefaultTriggerAsyncId, emitInit, emitBefore, emitAfter, emitDestroy, hasAsyncIdStack, registerDestroyHook } = hooks;

// ---- AsyncLocalStorage

class RunScope {
  #storage; #previous; #disposed = false;
  constructor(storage, store) { this.#storage = storage; this.#previous = storage.getStore(); storage.enterWith(store); }
  dispose() { if (this.#disposed) return; this.#disposed = true; this.#storage.enterWith(this.#previous); }
  [Symbol.dispose]() { this.dispose(); }
}

let disabled = 0; // how often one was: that takes it out of the present frame itself, and not out of those before
class AsyncLocalStorage {
  #default; #name;
  constructor(options = {}) {
    validateObject(options, 'options');
    this.#default = options.defaultValue;
    if (options.name !== undefined) this.#name = `${options.name}`;
  }
  get name() { return this.#name || ''; }
  static bind(fn) { return AsyncResource.bind(fn); }
  static snapshot() { return AsyncLocalStorage.bind((cb, ...args) => cb(...args)); }
  disable() { disabled++; AsyncContextFrame.current()?.delete(this); }
  enterWith(data) { AsyncContextFrame.enter(AsyncContextFrame.with(this, data)); }
  run(data, fn, ...args) {
    const prior = this.getStore();
    if (Object.is(prior, data)) return Reflect.apply(fn, null, args);
    const before = AsyncContextFrame.current(), mine = AsyncContextFrame.with(this, data), then = disabled;
    AsyncContextFrame.enter(mine);
    // (what others entered meanwhile stays, as in Node: then a frame is made of it)
    try { return Reflect.apply(fn, null, args); } finally { if (AsyncContextFrame.current() === mine && disabled === then) AsyncContextFrame.enter(before); else this.enterWith(prior); }
  }
  exit(fn, ...args) { return this.run(undefined, fn, ...args); }
  getStore() { const f = AsyncContextFrame.current(); return f?.has(this) ? f.get(this) : this.#default; }
  withScope(store) { return new RunScope(this, store); }
}

// ---- hooks

class AsyncHook {
  constructor(options) {
    const { init, before, after, destroy, promiseResolve, trackPromises } = options;
    const fns = { __proto__: null, init, before, after, destroy, promiseResolve };
    for (const k of hooks.kHooks) if (fns[k] !== undefined && typeof fns[k] !== 'function') throw new ERR_ASYNC_CALLBACK(`hook.${k}`);
    if (trackPromises !== undefined) validateBoolean(trackPromises, 'trackPromises');
    if (trackPromises === false && promiseResolve) throw new ERR_INVALID_ARG_VALUE('trackPromises', trackPromises, 'must not be false when promiseResolve is enabled');
    // `this` in the callbacks is the AsyncHook itself
    Object.defineProperty(this, 'fns', { __proto__: null, value: fns, enumerable: false });
    Object.defineProperty(this, 'noPromises', { __proto__: null, value: trackPromises === false, enumerable: false });
  }
  enable() { hooks.enableHook(this); return this; }
  disable() { hooks.disableHook(this); return this; }
}
const createHook = (fns) => new AsyncHook(fns);

// ---- AsyncResource

const kFrame = Symbol('context_frame'), kId = Symbol('async_id_symbol'), kTrigger = Symbol('trigger_async_id_symbol'), kDestroyed = Symbol('destroyed');
class AsyncResource {
  constructor(type, opts = {}) {
    validateString(type, 'type');
    let trigger = opts, manual = false;
    if (typeof opts !== 'number') {
      trigger = opts.triggerAsyncId === undefined ? getDefaultTriggerAsyncId() : opts.triggerAsyncId;
      manual = !!opts.requireManualDestroy;
    }
    if (!Number.isSafeInteger(trigger) || trigger < -1) throw new ERR_INVALID_ASYNC_ID('triggerAsyncId', trigger);
    this[kFrame] = AsyncContextFrame.current();
    const id = newAsyncId();
    this[kId] = id;
    this[kTrigger] = trigger;
    if (hooks.initHooksExist()) {
      if (type.length === 0) throw new ERR_ASYNC_TYPE(type);
      emitInit(id, type, trigger, this);
    }
    if (!manual && hooks.destroyHooksExist()) {
      this[kDestroyed] = { destroyed: false };
      registerDestroyHook(this, id, this[kDestroyed]);
    }
  }
  runInAsyncScope(fn, thisArg, ...args) {
    const id = this[kId];
    emitBefore(id, this[kTrigger], this);
    const prior = AsyncContextFrame.exchange(this[kFrame]);
    try { return Reflect.apply(fn, thisArg, args); } finally {
      AsyncContextFrame.exchange(prior);
      if (hasAsyncIdStack()) emitAfter(id);
    }
  }
  emitDestroy() { if (this[kDestroyed] !== undefined) this[kDestroyed].destroyed = true; emitDestroy(this[kId]); return this; }
  asyncId() { return this[kId]; }
  triggerAsyncId() { return this[kTrigger]; }
  bind(fn, thisArg) {
    validateFunction(fn, 'fn');
    let bound;
    if (thisArg === undefined) { const resource = this; bound = function(...args) { return resource.runInAsyncScope(fn, this, ...args); }; }
    else bound = Function.prototype.bind.call(this.runInAsyncScope, this, fn, thisArg);
    Object.defineProperties(bound, { length: { __proto__: null, configurable: true, enumerable: false, value: fn.length, writable: false } });
    return bound;
  }
  static bind(fn, type, thisArg) { type ||= fn.name; return new AsyncResource(type || 'bound-anonymous-fn').bind(fn, thisArg); }
}

module.exports = {
  get AsyncLocalStorage() { return AsyncLocalStorage; }, createHook, executionAsyncId: hooks.executionAsyncId, triggerAsyncId: hooks.triggerAsyncId, executionAsyncResource: hooks.executionAsyncResource,
  asyncWrapProviders: Object.freeze({ __proto__: null, ...hooks.Providers }), AsyncResource,
};
