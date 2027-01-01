'use strict';
const { codes: { ERR_INVALID_ARG_TYPE } } = require('internal/errors');
const { validateFunction } = require('internal/validators');
const { AsyncContextFrame } = require('internal/async_context');
const { triggerUncaughtException } = require('internal/process/task_queues');

const report = (err) => process.nextTick(() => triggerUncaughtException(err, false));
const identity = (data) => data;
const noScope = { [Symbol.dispose]() {} };

// A channel with subscribers or stores is kept alive by `active`; an idle one only weakly by `names`.
const names = new Map();
const active = new Set();

class StoreScope {
  #prior; #done = false; #entered;
  constructor(channel, data) {
    this.#prior = AsyncContextFrame.current();
    this.#entered = true;
    for (const { 0: store, 1: transform } of channel._stores ?? []) {
      let value;
      try { value = transform(data); } catch (err) { report(err); continue; }
      store.enterWith(value);
    }
    channel.publish(data);
  }
  [Symbol.dispose]() {
    if (this.#done) return;
    this.#done = true;
    if (this.#entered) AsyncContextFrame.enter(this.#prior);
  }
}

class Channel {
  constructor(name) {
    this._subscribers = undefined;
    this._stores = undefined;
    this.name = name;
    this._index = undefined; // of a channel native code publishes to: none here
    names.set(name, new WeakRef(this));
  }
  subscribe(subscription) {
    validateFunction(subscription, 'subscription');
    // Copied on write, so a subscriber may unsubscribe while a message is being delivered.
    this._subscribers = [...(this._subscribers ?? []), subscription];
    active.add(this);
  }
  unsubscribe(subscription) {
    const index = this._subscribers === undefined ? -1 : this._subscribers.indexOf(subscription);
    if (index === -1) return false;
    this._subscribers = this._subscribers.toSpliced(index, 1);
    this.#rest();
    return true;
  }
  bindStore(store, transform) {
    this._stores ??= new Map();
    this._stores.set(store, transform ?? identity);
    active.add(this);
  }
  unbindStore(store) {
    if (!this._stores?.delete(store)) return false;
    this.#rest();
    return true;
  }
  #rest() {
    if (this._subscribers?.length === 0) this._subscribers = undefined;
    if (this._stores?.size === 0) this._stores = undefined;
    if (!this.hasSubscribers) active.delete(this);
  }
  get hasSubscribers() { return this._subscribers !== undefined || this._stores !== undefined; }
  publish(data) {
    const list = this._subscribers;
    if (list === undefined) return;
    for (let i = 0; i < list.length; i++) {
      try { const fn = list[i]; fn(data, this.name); } catch (err) { report(err); }
    }
  }
  runStores(data, fn, thisArg, ...args) {
    const scope = this.withStoreScope(data);
    try { return Reflect.apply(fn, thisArg, args); } finally { scope[Symbol.dispose](); }
  }
  withStoreScope(data) { return this.hasSubscribers ? new StoreScope(this, data) : noScope; }
}
// (as in Node, where these do nothing until someone listens)
for (const name of ['publish', 'unsubscribe', 'unbindStore', 'withStoreScope']) Object.defineProperty(Channel.prototype[name], 'length', { __proto__: null, value: 0 });

function channel(name) {
  const existing = names.get(name)?.deref();
  if (existing) return existing;
  if (typeof name !== 'string' && typeof name !== 'symbol') throw new ERR_INVALID_ARG_TYPE('channel', ['string', 'symbol'], name);
  return new Channel(name);
}
const subscribe = (name, subscription) => channel(name).subscribe(subscription);
const unsubscribe = (name, subscription) => channel(name).unsubscribe(subscription);
function hasSubscribers(name) { return names.get(name)?.deref()?.hasSubscribers ?? false; }

function member(source, name, Kind) {
  if (typeof source === 'string') return channel(`tracing:${source}:${name}`);
  if (typeof source !== 'object') throw new ERR_INVALID_ARG_TYPE('nameOrChannels', ['string', 'object', Kind], source);
  const c = source[name];
  Object.getPrototypeOf(c); // (which throws for undefined and null, as Node's `instanceof` does here)
  if (!(c instanceof Channel)) throw new ERR_INVALID_ARG_TYPE(`nameOrChannels.${name}`, ['Channel'], c);
  return c;
}
function define(self, source, events, Kind) {
  if (typeof source === 'object' && source !== null && events.every((e) => source[e] === undefined)) Object.getPrototypeOf(undefined);
  for (const e of events) Object.defineProperty(self, e, { __proto__: null, value: member(source, e, Kind), writable: false, enumerable: false, configurable: false });
}
function subscribeAll(self, events, handlers) { for (const e of events) if (handlers[e]) self[e].subscribe(handlers[e]); }
function unsubscribeAll(self, events, handlers) {
  let done = true;
  for (const e of events) if (handlers[e] && !self[e].unsubscribe(handlers[e])) done = false;
  return done;
}

const boundedEvents = ['start', 'end'];
class BoundedChannelScope {
  #channel; #context; #scope;
  constructor(channel, context) {
    this.#channel = channel;
    this.#context = context;
    this.#scope = channel.start.withStoreScope(context);
  }
  [Symbol.dispose]() {
    if (this.#channel === undefined) return;
    const c = this.#channel;
    this.#channel = undefined;
    try { c.end.publish(this.#context); } finally { this.#scope[Symbol.dispose](); }
  }
}
class BoundedChannel {
  constructor(nameOrChannels) { define(this, nameOrChannels, boundedEvents, 'BoundedChannel'); }
  get hasSubscribers() { return this.start.hasSubscribers || this.end.hasSubscribers; }
  subscribe(handlers) { subscribeAll(this, boundedEvents, handlers); }
  unsubscribe(handlers) { return unsubscribeAll(this, boundedEvents, handlers); }
  withScope(context = { __proto__: null }) { return this.hasSubscribers ? new BoundedChannelScope(this, context) : noScope; }
  run(context, fn, thisArg, ...args) {
    context ??= { __proto__: null };
    const scope = this.withScope(context);
    try { return Reflect.apply(fn, thisArg, args); } finally { scope[Symbol.dispose](); }
  }
}

const traceEvents = ['start', 'end', 'asyncStart', 'asyncEnd', 'error'];
class TracingChannel {
  constructor(nameOrChannels) { define(this, nameOrChannels, traceEvents, 'TracingChannel'); }
  get hasSubscribers() { return this.start.hasSubscribers || this.end.hasSubscribers || this.asyncStart.hasSubscribers || this.asyncEnd.hasSubscribers || this.error.hasSubscribers; }
  subscribe(handlers) { subscribeAll(this, traceEvents, handlers); }
  unsubscribe(handlers) { return unsubscribeAll(this, traceEvents, handlers); }

  // (each calls the function itself, so that one frame of ours is in the stack traces of programs)
  #failed(context, err) { context.error = err; this.error.publish(context); }
  traceSync(fn, context = { __proto__: null }, thisArg, ...args) {
    if (!this.hasSubscribers) return Reflect.apply(fn, thisArg, args);
    const scope = new BoundedChannelScope(this, context);
    try { return context.result = Reflect.apply(fn, thisArg, args); } catch (err) { this.#failed(context, err); throw err; } finally { scope[Symbol.dispose](); }
  }
  tracePromise(fn, context = { __proto__: null }, thisArg, ...args) {
    if (!this.hasSubscribers) {
      const result = Reflect.apply(fn, thisArg, args);
      if (typeof result?.then !== 'function') warnNonThenable(fn);
      return result;
    }
    const settle = () => { const scope = this.asyncStart.withStoreScope(context); try { this.asyncEnd.publish(context); } finally { scope[Symbol.dispose](); } };
    const onResolve = (result) => { context.result = result; settle(); return result; };
    const onError = (err) => { this.#failed(context, err); settle(); };
    const scope = new BoundedChannelScope(this, context);
    try {
      const result = Reflect.apply(fn, thisArg, args);
      if (typeof result?.then !== 'function') {
        warnNonThenable(fn);
        context.result = result;
        return result;
      }
      // A plain promise can be replaced by a derived one, which keeps an unhandled rejection
      // unhandled. Anything else is returned as it is, so its own methods stay reachable.
      if (Object.getPrototypeOf(result) === Promise.prototype) return Promise.prototype.then.call(result, onResolve, (err) => { onError(err); throw err; });
      result.then(onResolve, onError);
      return result;
    } catch (err) { this.#failed(context, err); throw err; } finally { scope[Symbol.dispose](); }
  }
  traceCallback(fn, position = -1, context = { __proto__: null }, thisArg, ...args) {
    if (!this.hasSubscribers) return Reflect.apply(fn, thisArg, args);
    const self = this;
    const callback = args.at(position);
    validateFunction(callback, 'callback');
    args.splice(position, 1, function wrappedCallback(err, result) {
      if (err) self.#failed(context, err); else context.result = result;
      const scope = self.asyncStart.withStoreScope(context);
      try { return Reflect.apply(callback, this, arguments); } finally { try { self.asyncEnd.publish(context); } finally { scope[Symbol.dispose](); } }
    });
    const scope = new BoundedChannelScope(this, context);
    try { return Reflect.apply(fn, thisArg, args); } catch (err) { this.#failed(context, err); throw err; } finally { scope[Symbol.dispose](); }
  }
}
function warnNonThenable(fn) {
  process.emitWarning(`tracePromise was called with the function '${fn.name || '<anonymous>'}', which returned a non-thenable.`);
}

module.exports = {
  channel, hasSubscribers, subscribe,
  tracingChannel: function tracingChannel(nameOrChannels) { return new TracingChannel(nameOrChannels); },
  unsubscribe,
  boundedChannel: function boundedChannel(nameOrChannels) { return new BoundedChannel(nameOrChannels); },
  Channel, BoundedChannel,
};
