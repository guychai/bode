'use strict';
// Mock functions, methods, accessors and properties of node:test, and assertions about them.
const { codes: { ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE } } = require('internal/errors');
const { validateBoolean, validateFunction, validateInteger, validateObject } = require('internal/validators');

const { kEmptyObject } = require('internal/util');

const kContext = Symbol('kMockContext');

class MockFunctionContext {
  #calls = []; #implementation; #restore; #once = new Map(); #times;
  constructor(implementation, restore, times) { this.#implementation = implementation; this.#restore = restore; this.#times = times; }
  get calls() { return this.#calls.slice(); }
  callCount() { return this.#calls.length; }
  mockImplementation(implementation) { validateFunction(implementation, 'implementation'); this.#implementation = implementation; }
  mockImplementationOnce(implementation, onCall) {
    validateFunction(implementation, 'implementation');
    const next = this.#calls.length, call = onCall ?? next;
    validateInteger(call, 'onCall', next);
    this.#once.set(call, implementation);
  }
  mockReturnValue(value) { this.#implementation = () => value; }
  mockResolvedValue(value) { this.#implementation = () => Promise.resolve(value); }
  mockRejectedValue(reason) { this.#implementation = () => Promise.reject(reason); }
  mockThrownValue(value) { this.#implementation = () => { throw value; }; }
  restore() {
    if (this.#restore === undefined) return;
    const { descriptor, object, original, methodName } = this.#restore;
    if (typeof methodName === 'string' || typeof methodName === 'symbol') Object.defineProperty(object, methodName, { __proto__: null, ...descriptor });
    else this.#restore = { ...this.#restore };
    this.#implementation = original;
    this.#times = Infinity;
    this.#once.clear();
  }
  resetCalls() { this.#calls = []; }
  static next(ctx) {
    const n = ctx.#calls.length;
    if (n + 1 === ctx.#times) ctx.restoreAfter = true;
    const once = ctx.#once.get(n);
    if (once !== undefined) { ctx.#once.delete(n); return once; }
    if (n >= ctx.#times) return ctx.#restore.original;
    return ctx.#implementation;
  }
  static track(ctx, call) { ctx.#calls.push(call); }
}
const { next, track } = MockFunctionContext;
delete MockFunctionContext.next;
delete MockFunctionContext.track;

class MockPropertyContext {
  #object; #name; #value; #original; #descriptor; #accesses = []; #once = new Map();
  constructor(object, name, value) {
    this.#object = object; this.#name = name; this.#original = object[name]; this.#value = arguments.length > 2 ? value : object[name];
    this.#descriptor = Object.getOwnPropertyDescriptor(object, name);
    if (!this.#descriptor) throw new ERR_INVALID_ARG_VALUE('propertyName', name, 'is not a property of the object');
    const { configurable, enumerable } = this.#descriptor;
    Object.defineProperty(object, name, {
      __proto__: null, configurable, enumerable,
      get: () => { const v = this.#take(this.#value); this.#accesses.push({ __proto__: null, type: 'get', value: v, stack: new Error() }); return v; },
      set: this.mockImplementation.bind(this),
    });
  }
  get accesses() { return this.#accesses.slice(); }
  accessCount() { return this.#accesses.length; }
  mockImplementation(value) {
    if (!this.#descriptor.writable) throw new ERR_INVALID_ARG_VALUE('propertyName', this.#name, 'cannot be set');
    const v = this.#take(value);
    this.#accesses.push({ __proto__: null, type: 'set', value: v, stack: new Error() });
    this.#value = v;
  }
  #take(value) { const n = this.#accesses.length; if (this.#once.has(n)) { value = this.#once.get(n); this.#once.delete(n); } return value; }
  mockImplementationOnce(value, onAccess) {
    const n = this.#accesses.length, at = onAccess ?? n;
    validateInteger(at, 'onAccess', n);
    this.#once.set(at, value);
  }
  resetAccesses() { this.#accesses = []; }
  restore() { Object.defineProperty(this.#object, this.#name, { __proto__: null, ...this.#descriptor, value: this.#original }); }
}

function makeMock(original, implementation, restore, times) {
  const ctx = new MockFunctionContext(implementation, restore, times);
  return new Proxy(original, {
    __proto__: null,
    apply(fn, thisArg, args) {
      const impl = next(ctx);
      let result, error;
      try { result = Reflect.apply(impl, thisArg, args); return result; } catch (err) { error = err; throw err; } finally {
        track(ctx, { __proto__: null, arguments: args, error, result, stack: new Error(), target: undefined, this: thisArg });
      }
    },
    construct(target, args, newTarget) {
      const realTarget = newTarget?.[kContext] === ctx ? target : newTarget;
      const impl = next(ctx);
      let result, error;
      try { result = Reflect.construct(impl, args, realTarget); return result; } catch (err) { error = err; throw err; } finally {
        track(ctx, { __proto__: null, arguments: args, error, result, stack: new Error(), target, this: result });
      }
    },
    get(target, key, receiver) { return key === 'mock' || key === kContext ? ctx : Reflect.get(target, key, receiver); },
  });
}
function checkTimes(value, name) { if (value === Infinity || value === undefined) return; validateInteger(value, name, 1); }
function findDescriptor(object, name) {
  for (let o = object; o !== null; o = Object.getPrototypeOf(o)) { const d = Object.getOwnPropertyDescriptor(o, name); if (d) return d; }
  return undefined;
}

class MockTracker {
  #mocks = []; #timers;
  get timers() { return (this.#timers ??= new (require('internal/test_runner/mock_timers').MockTimers)()); }
  fn(original = function() {}, implementation = original, options = {}) {
    if (original !== null && typeof original === 'object') { options = original; original = function() {}; implementation = original; } else if (implementation !== null && typeof implementation === 'object') { options = implementation; implementation = original; }
    validateFunction(original, 'original');
    validateFunction(implementation, 'implementation');
    validateObject(options, 'options');
    const { times = Infinity } = options;
    checkTimes(times, 'options.times');
    const mock = makeMock(original, implementation, { original }, times);
    this.#mocks.push({ ctx: mock.mock });
    return mock;
  }
  method(target, methodName, implementation = undefined, options = {}) {
    if (typeof methodName !== 'string' && typeof methodName !== 'symbol') throw new ERR_INVALID_ARG_TYPE('methodName', ['string', 'symbol'], methodName);
    if (typeof target !== 'function') validateObject(target, 'object');
    if (implementation !== null && typeof implementation === 'object') { options = implementation; implementation = undefined; }
    if (implementation !== undefined) validateFunction(implementation, 'implementation');
    validateObject(options, 'options');
    const { getter = false, setter = false, times = Infinity } = options;
    validateBoolean(getter, 'options.getter');
    validateBoolean(setter, 'options.setter');
    checkTimes(times, 'options.times');
    if (setter && getter) throw new ERR_INVALID_ARG_VALUE('options.setter', setter, "cannot be used with 'options.getter'");
    const descriptor = findDescriptor(target, methodName);
    const original = getter ? descriptor?.get : setter ? descriptor?.set : descriptor?.value;
    if (typeof original !== 'function') throw new ERR_INVALID_ARG_VALUE('methodName', original, 'must be a method');
    const mock = makeMock(original, implementation === undefined ? original : implementation, { descriptor, object: target, original, methodName }, times);
    const d = { __proto__: null, configurable: descriptor.configurable, enumerable: descriptor.enumerable };
    if (getter) { d.get = mock; d.set = descriptor.set; } else if (setter) { d.get = descriptor.get; d.set = mock; } else { d.writable = descriptor.writable; d.value = mock; }
    Object.defineProperty(target, methodName, d);
    this.#mocks.push({ ctx: mock.mock });
    return mock;
  }
  getter(object, methodName, implementation = undefined, options = {}) {
    if (implementation !== null && typeof implementation === 'object') { options = implementation; implementation = undefined; } else validateObject(options, 'options');
    if (options.getter === false) throw new ERR_INVALID_ARG_VALUE('options.getter', options.getter, 'cannot be false');
    return this.method(object, methodName, implementation, { ...options, getter: true });
  }
  setter(object, methodName, implementation = undefined, options = {}) {
    if (implementation !== null && typeof implementation === 'object') { options = implementation; implementation = undefined; } else validateObject(options, 'options');
    if (options.setter === false) throw new ERR_INVALID_ARG_VALUE('options.setter', options.setter, 'cannot be false');
    return this.method(object, methodName, implementation, { ...options, setter: true });
  }
  property(object, propertyName, ...value) {
    if (typeof object !== 'function') validateObject(object, 'object');
    if (typeof propertyName !== 'string' && typeof propertyName !== 'symbol') throw new ERR_INVALID_ARG_TYPE('propertyName', ['string', 'symbol'], propertyName);
    const ctx = new MockPropertyContext(object, propertyName, ...value);
    this.#mocks.push({ ctx });
    return new Proxy(object, { __proto__: null, get(target, key, receiver) { return key === 'mock' ? ctx : Reflect.get(target, key, receiver); } });
  }
  module(specifier, options = kEmptyObject) {
    const ctx = require('internal/test_runner/mock_module').mockModule(specifier, options, sys.callSites(1, this.module)[3]);
    this.#mocks.push({ ctx });
    return ctx;
  }
  reset() { this.restoreAll(); this.#timers?.reset(); this.#mocks = []; }
  restoreAll() { for (const { ctx } of this.#mocks) ctx.restore(); }
}
if (!require('internal/options').getOption('--experimental-test-module-mocks')) delete MockTracker.prototype.module;

const mockOf = (fn) => {
  const ctx = typeof fn === 'function' ? fn[kContext] : undefined;
  if (!(ctx instanceof MockFunctionContext)) throw new ERR_INVALID_ARG_TYPE('mockFn', 'a mock function', fn);
  return ctx;
};
function failure(message, actual, expected, operator, stackStartFn) {
  const { AssertionError } = require('assert');
  return new AssertionError({ message, actual, expected, operator, stackStartFn });
}
function called(fn) { if (mockOf(fn).callCount() === 0) throw failure('Expected mock function to have been called', 0, 1, 'called', called); }
function callCount(fn, count) {
  const ctx = mockOf(fn);
  validateInteger(count, 'expected', 0);
  if (ctx.callCount() !== count) throw failure(`Expected mock function to have been called ${count} times, but it was called ${ctx.callCount()} times`, ctx.callCount(), count, 'callCount', callCount);
}
function compareArgs(actual, expected, title, operator, from) {
  const { isDeepStrictEqual } = require('internal/comparisons');
  if (isDeepStrictEqual(actual, expected)) return;
  let diff = '';
  try { require('assert').deepStrictEqual(actual, expected); } catch (e) { diff = e.message.split('\n').slice(1).join('\n'); }
  throw failure(`${title}\n${diff}`, actual, expected, operator, from);
}
function lastCalledWith(fn, ...expected) {
  const { calls } = mockOf(fn);
  if (calls.length === 0) throw failure('Expected mock function to have been called', 0, 1, 'lastCalledWith', lastCalledWith);
  compareArgs(calls.at(-1).arguments, expected, 'Expected last call of mock function to have been called with:', 'lastCalledWith', lastCalledWith);
}
function nthCalledWith(fn, n, ...expected) {
  const { calls } = mockOf(fn);
  validateInteger(n, 'n', 1);
  if (calls.length < n) throw failure(`Expected mock function to have been called at least ${n} times, but it was called ${calls.length} times`, calls.length, n, 'nthCalledWith', nthCalledWith);
  compareArgs(calls[n - 1].arguments, expected, `Expected call ${n} of mock function to have been called with:`, 'nthCalledWith', nthCalledWith);
}
module.exports = { MockTracker, MockFunctionContext, called, callCount, lastCalledWith, nthCalledWith };
