'use strict';
const { codes: { ERR_ASYNC_CALLBACK, ERR_ASYNC_TYPE, ERR_INVALID_ASYNC_ID } } = require('internal/errors');
const { validateFunction, validateString, validateObject } = require('internal/validators');
const { AsyncContextFrame } = require('internal/async_context');

// ---- AsyncLocalStorage

class AsyncLocalStorage {
  #default; #name = '';
  constructor(options = {}) {
    validateObject(options, 'options');
    this.#default = options.defaultValue;
    if (options.name !== undefined) this.#name = `${options.name}`;
  }
  get name() { return this.#name; }
  static bind(fn) { return AsyncResource.bind(fn); }
  static snapshot() { return AsyncResource.bind((cb, ...args) => cb(...args)); }
  disable() { AsyncContextFrame.exchange(AsyncContextFrame.without(this)); }
  enterWith(data) { AsyncContextFrame.exchange(AsyncContextFrame.with(this, data)); }
  run(data, fn, ...args) {
    const prior = AsyncContextFrame.exchange(AsyncContextFrame.with(this, data));
    try { return Reflect.apply(fn, null, args); } finally { AsyncContextFrame.exchange(prior); }
  }
  exit(fn, ...args) { return this.run(undefined, fn, ...args); }
  getStore() { const f = AsyncContextFrame.current(); return f?.has(this) ? f.get(this) : this.#default; }
  withScope(data) { const prior = AsyncContextFrame.exchange(AsyncContextFrame.with(this, data)); return { [Symbol.dispose]() { AsyncContextFrame.exchange(prior); } }; }
}

// ---- AsyncResource and hooks

let lastId = 1, executionId = 1, triggerId = 0, currentResource = {};
const hooks = new Set();
const emit = (name, ...args) => { for (const h of hooks) if (typeof h.fns[name] === 'function') Reflect.apply(h.fns[name], h, args); };
const watchesDestroy = () => { for (const h of hooks) if (typeof h.fns.destroy === 'function') return true; return false; };
const tracked = new Map(); // async id -> WeakRef of a resource whose 'destroy' follows its collection
let sweeper;
function trackCollection(resource, id) {
  tracked.set(id, new WeakRef(resource));
  sweeper ??= require('timers').setInterval(sweepCollected, 1000).unref();
}
/** Emits 'destroy' for the resources that are gone; now and then, and after global.gc(). */
function sweepCollected() {
  for (const [id, ref] of tracked) if (ref.deref() === undefined) { tracked.delete(id); emit('destroy', id); }
  if (tracked.size === 0 && sweeper !== undefined) { clearInterval(sweeper); sweeper = undefined; }
}
const newAsyncId = () => ++lastId;
const kFrame = Symbol('frame'), kId = Symbol('asyncId'), kTrigger = Symbol('triggerAsyncId'), kDestroyed = Symbol('destroyed');
const hide = (o, k, value) => Object.defineProperty(o, k, { __proto__: null, value, writable: true, enumerable: false, configurable: true });
class AsyncResource {
  constructor(type, opts = {}) {
    validateString(type, 'type');
    let trigger = opts;
    if (typeof opts !== 'number') trigger = opts.triggerAsyncId === undefined ? executionId : opts.triggerAsyncId;
    if (!Number.isSafeInteger(trigger) || trigger < -1) throw new ERR_INVALID_ASYNC_ID('triggerAsyncId', trigger);
    if (hooks.size > 0 && type.length === 0) throw new ERR_ASYNC_TYPE(type);
    hide(this, kFrame, AsyncContextFrame.current());
    hide(this, kId, newAsyncId());
    hide(this, kTrigger, trigger);
    emit('init', this[kId], type, trigger, this);
    // Without a manual emitDestroy(), 'destroy' follows the garbage collection of the resource.
    if (!opts.requireManualDestroy && watchesDestroy()) trackCollection(this, this[kId]);
  }
  runInAsyncScope(fn, thisArg, ...args) {
    const id = this[kId];
    const prior = AsyncContextFrame.exchange(this[kFrame]);
    const saved = [executionId, triggerId, currentResource];
    executionId = id; triggerId = this[kTrigger]; currentResource = this;
    emit('before', id);
    try { return Reflect.apply(fn, thisArg, args); } finally { emit('after', id); [executionId, triggerId, currentResource] = saved; AsyncContextFrame.exchange(prior); }
  }
  emitDestroy() { if (this[kDestroyed]) throw new Error('emitDestroy called twice'); hide(this, kDestroyed, true); const id = this[kId]; tracked.delete(id); setImmediate(emit, 'destroy', id); return this; }
  asyncId() { return this[kId]; }
  triggerAsyncId() { return this[kTrigger]; }
  bind(fn, thisArg) {
    validateFunction(fn, 'fn');
    let bound;
    if (thisArg === undefined) { const resource = this; bound = function(...args) { return resource.runInAsyncScope(fn, this, ...args); }; } else bound = this.runInAsyncScope.bind(this, fn, thisArg);
    Object.defineProperties(bound, { length: { __proto__: null, configurable: true, enumerable: false, value: fn.length, writable: false } });
    return bound;
  }
  static bind(fn, type, thisArg) { type ||= fn.name; return new AsyncResource(type || 'bound-anonymous-fn').bind(fn, thisArg); }
}
class AsyncHook {
  constructor(fns) { this.fns = fns; }
  enable() { hooks.add(this); return this; }
  disable() { hooks.delete(this); return this; }
}
function createHook(fns) {
  validateObject(fns, 'callbacks');
  for (const n of ['init', 'before', 'after', 'destroy', 'promiseResolve']) if (fns[n] !== undefined && typeof fns[n] !== 'function') throw new ERR_ASYNC_CALLBACK(`hook.${n}`);
  return new AsyncHook(fns);
}
module.exports = {
  AsyncLocalStorage, createHook, executionAsyncId: () => executionId, triggerAsyncId: () => triggerId, executionAsyncResource: () => currentResource,
  asyncWrapProviders: Object.freeze({ __proto__: null, NONE: 0 }), AsyncResource,
};
Object.defineProperties(module.exports, {
  _sweepCollected: { __proto__: null, enumerable: false, value: sweepCollected },
  _hasHooks: { __proto__: null, enumerable: false, value: () => hooks.size > 0 },
  _emitInit: { __proto__: null, enumerable: false, value: (type, resource) => { const id = newAsyncId(); emit('init', id, type, executionId, resource); return id; } },
  _emitDestroy: { __proto__: null, enumerable: false, value: (id) => { if (hooks.size > 0) setImmediate(emit, 'destroy', id); } },
});
