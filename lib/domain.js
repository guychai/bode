'use strict';
// Domains: error handling that follows asynchronous work. Deprecated, but part of Node's API.
// Async hooks carry the active domain along; the capture callback for uncaught exceptions hands
// errors to the innermost domain with an 'error' listener.
const EventEmitter = require('events');
const { codes: { ERR_UNHANDLED_ERROR } } = require('internal/errors');
const { createHook } = require('async_hooks');
const { setUncaughtExceptionCaptureCallback } = require('internal/process/task_queues');

const mark = (o, domain) => Object.defineProperty(o, 'domain', { __proto__: null, configurable: true, enumerable: false, value: domain, writable: true });

let current = null;
Object.defineProperty(process, 'domain', { __proto__: null, enumerable: true, get: () => current, set(d) { return (current = d); } });

const entered = new Map(); // async id -> WeakRef of the domain it was created in
const foreign = new WeakMap(); // promises of other contexts, which must not show a domain
const strong = new Map(); // domains of callbacks now running
const asyncHook = createHook({
  init(id, type, trigger, resource) {
    if (current == null) return;
    entered.set(id, current[kSelf]);
    // a domain property on another context's promise would be a way out of the sandbox
    if (type !== 'PROMISE' || resource instanceof Promise) mark(resource, current); else foreign.set(resource, current);
  },
  before(id) { const d = entered.get(id)?.deref(); if (d !== undefined) { strong.set(id, d); d.enter(); } },
  after(id) { const d = strong.get(id); if (d !== undefined) { strong.delete(id); d.exit(); } },
  destroy(id) { entered.delete(id); },
});

let stack = []; // the domains entered, innermost last
function activate(domain) { exports.active = current = domain; }
const top = () => stack[stack.length - 1];

function updateCapture() {
  setUncaughtExceptionCaptureCallback(null);
  if (stack.some((d) => d.listenerCount('error') > 0)) setUncaughtExceptionCaptureCallback((er) => current._errorHandler(er));
}
/** The first 'uncaughtException' listener always, so that the others run outside every domain. */
function leaveAll() {
  stack.length = 0;
  activate(null);
  updateCapture();
}
process.on('newListener', (name, listener) => {
  if (name !== 'uncaughtException' || listener === leaveAll) return;
  process.removeListener(name, leaveAll);
  process.prependListener(name, leaveAll);
});
process.on('removeListener', (name, listener) => {
  if (name !== 'uncaughtException' || listener === leaveAll) return;
  const all = process.listeners(name);
  if (all.length === 1 && all[0] === leaveAll) process.removeListener(name, leaveAll);
});

const kSelf = Symbol('self');
class Domain extends EventEmitter {
  constructor() {
    super();
    this.members = [];
    Object.defineProperty(this, kSelf, { __proto__: null, value: new WeakRef(this), enumerable: false });
    asyncHook.enable();
    this.on('removeListener', updateCapture);
    this.on('newListener', updateCapture);
  }
}
Domain.prototype.members = undefined;
/** Handles an uncaught exception; false when nobody does. */
Domain.prototype._errorHandler = function(er) {
  let caught = false;
  if ((typeof er === 'object' && er !== null) || typeof er === 'function') { mark(er, this); er.domainThrown = true; }
  // its own handler runs outside the domain, or an error in there would come back to it for ever
  while (exports.active === this) this.exit();
  if (stack.length === 0) {
    // An error the outermost handler throws is uncaught for good.
    if (this.listenerCount('error') > 0) {
      setUncaughtExceptionCaptureCallback(null);
      try { caught = this.emit('error', er); } finally { updateCapture(); }
    }
  } else {
    try { caught = this.emit('error', er); } catch (er2) {
      updateCapture();
      if (stack.length === 0) throw er2;
      activate(top());
      caught = current._errorHandler(er2);
    }
  }
  leaveAll();
  return caught;
};
Domain.prototype.enter = function() { activate(this); stack.push(this); updateCapture(); };
Domain.prototype.exit = function() {
  const i = stack.lastIndexOf(this);
  if (i === -1) return;
  stack.splice(i); // and those entered since
  activate(top());
  updateCapture();
};
Domain.prototype.add = function(ee) {
  if (ee.domain === this) return;
  if (ee.domain) ee.domain.remove(ee);
  // no circles of domains
  if (this.domain && ee instanceof Domain) for (let d = this.domain; d; d = d.domain) if (ee === d) return;
  mark(ee, this);
  this.members.push(ee);
};
Domain.prototype.remove = function(ee) {
  ee.domain = null;
  const i = this.members.indexOf(ee);
  if (i !== -1) this.members.splice(i, 1);
};
Domain.prototype.run = function(fn, ...args) { this.enter(); const r = Reflect.apply(fn, this, args); this.exit(); return r; };
Domain.prototype.intercept = function(cb) {
  const self = this;
  return function runIntercepted(...args) {
    const er = args[0];
    if (er && er instanceof Error) { er.domainBound = cb; er.domainThrown = false; mark(er, self); self.emit('error', er); return undefined; }
    self.enter();
    const r = Reflect.apply(cb, this, args.slice(1));
    self.exit();
    return r;
  };
};
Domain.prototype.bind = function(cb) {
  const self = this;
  function runBound(...args) { self.enter(); const r = Reflect.apply(cb, this, args); self.exit(); return r; }
  mark(runBound, this);
  return runBound;
};

Object.assign(exports, { Domain, _stack: stack, active: null, createDomain: () => new Domain(), create: undefined });
exports.create = exports.createDomain;

// ---- native addons

let warned = false;
/** Runs a callback that an addon makes without an async context: the domain is a property of its receiver. */
require('internal/loop').withoutContext = (fn, self, args) => {
  const { domain } = self;
  if (!domain) return Reflect.apply(fn, self, args);
  if (exports.active && !warned) {
    warned = true;
    process.emitWarning('Using a domain property in MakeCallback is deprecated. Use the async_context variant of MakeCallback or the AsyncResource class instead. ' +
      `(Triggered by calling ${fn.name || '<anonymous>'} on ${self.constructor?.name}.)`, 'DeprecationWarning', 'DEP0097');
  }
  domain.enter();
  const r = Reflect.apply(fn, self, args);
  domain.exit();
  return r;
};

// ---- event emitters

EventEmitter.usingDomains = true;
const init = EventEmitter.init;
EventEmitter.init = function(opts) {
  mark(this, null);
  if (exports.active && !(this instanceof Domain)) this.domain = exports.active;
  return Reflect.apply(init, this, [opts]);
};
const plainEmit = EventEmitter.prototype.emit;
EventEmitter.prototype.emit = function emit(...args) {
  const { domain } = this, [type] = args;
  if (domain === null || domain === undefined || this === process || (type === 'error' && this.listenerCount(type) > 0)) return Reflect.apply(plainEmit, this, args);
  if (type !== 'error') {
    domain.enter();
    const r = Reflect.apply(plainEmit, this, args);
    domain.exit();
    return r;
  }
  const er = args.length > 1 && args[1] ? args[1] : new ERR_UNHANDLED_ERROR();
  if (typeof er === 'object') { er.domainEmitter = this; mark(er, domain); er.domainThrown = false; }
  // The domain's handler runs in the parent of the active domain (duplicates of it left out).
  const wasStack = stack.slice(), wasActive = current;
  let n = stack.length;
  while (n > 0 && stack[n - 1] === current) n--;
  stack.length = n;
  activate(n > 0 ? top() : null);
  updateCapture();
  domain.emit('error', er);
  exports._stack = stack = wasStack;
  activate(wasActive);
  updateCapture();
  return false;
};
