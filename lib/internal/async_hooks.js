'use strict';
// Async ids, the stack of execution contexts and the lists of active hooks.
//
// Everything that runs a callback later has an AsyncWrap (or carries the same ids itself):
// `emitInit` when it is created, `emitBefore`/`emitAfter` around its callbacks, `emitDestroy`
// when it is gone. The hook callbacks only run when a hook of that kind is enabled.

const { AsyncContextFrame } = require('internal/async_context');
const { Queue } = require('internal/queue');

const kHooks = ['init', 'before', 'after', 'destroy', 'promiseResolve'];
const counts = { __proto__: null, init: 0, before: 0, after: 0, destroy: 0, promiseResolve: 0, total: 0 };
let active = [];
let depth = 0, pendingActive = null, pendingCounts = null; // changes made while hooks run

let lastId = 1;
let executionId = 1, triggerId = 0, defaultTrigger = -1;
// The contexts that the present one interrupts, in a chain that stays and is filled again: `ground` when there is none.
class Interrupted { constructor(below) { this.id = 0; this.trigger = 0; this.resource = null; this.below = below; this.above = null; } }
const ground = new Interrupted(null);
let below = ground;
const topLevelResource = {};
let currentResource = topLevelResource;
const kResource = Symbol('resource');
/** What an AsyncWrap shows to hooks, and whose handle a handle is: under symbols, or JSON would go round in circles. */
const kShown = Symbol('shown'), kOwner = Symbol('owner_symbol');

const newAsyncId = () => ++lastId;
const executionAsyncId = () => executionId;
const triggerAsyncId = () => triggerId;
const getDefaultTriggerAsyncId = () => (defaultTrigger < 0 ? executionId : defaultTrigger);
const publicResource = (r) => (r !== null && typeof r === 'object' && r[kResource] !== undefined ? r[kResource] : r);
const executionAsyncResource = () => publicResource(currentResource ??= {});

function defaultTriggerAsyncIdScope(id, block, ...args) {
  if (id === undefined) return Reflect.apply(block, null, args);
  const old = defaultTrigger;
  defaultTrigger = id;
  try { return Reflect.apply(block, null, args); } finally { defaultTrigger = old; }
}

// ---- hooks

function fatalError(e) {
  if (typeof e?.stack === 'string') process._rawDebug(e.stack);
  else {
    const o = { message: require('internal/inspect').inspect(e) };
    Error.captureStackTrace(o, fatalError);
    process._rawDebug(o.stack);
  }
  if (require('internal/options').getOption('--abort-on-uncaught-exception')) process.abort();
  process.exit(1);
}

function runHooks(name, isPromise, ...args) {
  depth++;
  try {
    for (let i = 0; i < active.length; i++) {
      const h = active[i], fn = h.fns[name];
      if (fn !== undefined && !(isPromise && h.noPromises)) Reflect.apply(fn, h, args);
    }
  } catch (e) {
    // A stack overflow belongs to the program. Promise hooks may pass over it: the next call fails too.
    if (!(e instanceof RangeError && e.message === 'Maximum call stack size exceeded')) fatalError(e);
    if (!isPromise) throw e;
  } finally { depth--; }
  if (depth === 0 && pendingActive !== null) {
    active = pendingActive;
    Object.assign(counts, pendingCounts);
    pendingActive = pendingCounts = null;
  }
}

/** The lists enable() and disable() change: copies while hooks are running. */
function lists() {
  if (depth === 0) return [active, counts];
  if (pendingActive === null) { pendingActive = active.slice(); pendingCounts = { ...counts }; }
  return [pendingActive, pendingCounts];
}
function change(count, hook, by) {
  for (const k of kHooks) if (hook.fns[k] !== undefined) { count[k] += by; count.total += by; }
}
function enableHook(hook) {
  const [list, count] = lists();
  if (list.includes(hook)) return;
  change(count, hook, 1);
  Object.defineProperty(list, list.length, { value: hook, writable: true, enumerable: true, configurable: true }); // see internal/queue
  if (!hook.noPromises) updatePromiseHooks(count);
}
function disableHook(hook) {
  const [list, count] = lists();
  const i = list.indexOf(hook);
  if (i === -1) return;
  const before = count.total;
  change(count, hook, -1);
  list.splice(i, 1);
  if (before > 0 && count.total === 0) {
    wantPromises = false;
    // not at once: this may run between `before` and `after` of a promise
    sys.enqueueMicrotask(() => { if (!wantPromises) stopPromises?.(); });
  }
}

function emitInit(id, type, trigger, resource, isPromise = false) {
  if (counts.init === 0) return;
  runHooks('init', isPromise, id, type, trigger ?? getDefaultTriggerAsyncId(), publicResource(resource));
}
function push(id, trigger, resource) {
  const c = below.above ??= new Interrupted(below);
  c.id = executionId; c.trigger = triggerId; c.resource = currentResource;
  below = c;
  executionId = id; triggerId = trigger; currentResource = resource;
}
function pop(id) {
  // the main script, whose id is 1, has nothing below it
  if (below === ground && executionId === 0) return false;
  if (counts.total > 0 && executionId !== id) {
    process._rawDebug(`Error: async hook stack has become corrupted (actual: ${executionId}, expected: ${id})`);
    process._rawDebug(new Error().stack.split('\n').slice(2).join('\n'));
    process.reallyExit(1);
  }
  if (below === ground) return false;
  executionId = below.id; triggerId = below.trigger; currentResource = below.resource;
  below.resource = null;
  below = below.below;
  return below !== ground;
}
function emitBefore(id, trigger, resource, isPromise = false) {
  push(id, trigger, resource);
  if (counts.before > 0) runHooks('before', isPromise, id);
}
function emitAfter(id) {
  if (counts.after > 0) runHooks('after', false, id);
  pop(id);
}
const hasAsyncIdStack = () => below !== ground;

/** Leaves every context: the main script is done, or an error was handled. */
function clearAsyncIdStack() {
  for (; below !== ground; below = below.below) below.resource = null;
  executionId = 0; triggerId = 0; currentResource = topLevelResource;
}
/** As the last thing of the main script: what was entered has to be left by now. */
function leaveMainScript() {
  if (below !== ground) pop(1);
  clearAsyncIdStack();
}
function unwindAfterError() {
  if (counts.after > 0) while (below !== ground) { if (executionId === 0) pop(0); else emitAfter(executionId); }
  clearAsyncIdStack();
}

const doomed = new Queue();
function emitDestroy(id) { if (counts.destroy > 0 && id > 0) doomed.add(id); }
/** Runs the destroy hooks collected since the last turn of the loop. */
function flushDestroys() {
  while (doomed.waiting) for (let e = doomed.take(); e !== null; e = e.next) runHooks('destroy', false, e.item);
}
let registry;
const onCollected = ({ id, flag }) => { if (!flag?.destroyed) emitDestroy(id); };
function registerDestroyHook(target, id, flag) {
  registry ??= new FinalizationRegistry(onCollected);
  registry.register(target, { id, flag });
}
const kMany = 16384;
let promisesMade = 0;
/** Promises that make promises may keep the event loop from its next turn for long: after many of them the destroy hooks run in between. */
function countPromise() {
  if (++promisesMade !== kMany) return;
  sys.enqueueMicrotask(function runDestroyHooks() {
    promisesMade = 0;
    require('internal/timers').takeFinalizersOf(onCollected);
    flushDestroys();
  });
}

// ---- promises

/** Ids live in private fields put on the promises, where programs cannot see them. */
class Tracked extends (function(o) { return o; }) {
  #id; #trigger;
  constructor(o, id, trigger) { super(o); this.#id = id; this.#trigger = trigger; }
  static has(o) { return #id in o; }
  static id(o) { return o.#id; }
  static trigger(o) { return o.#trigger; }
}
function track(promise, parent) {
  if (Tracked.has(promise)) return;
  if (parent !== undefined && !Tracked.has(parent)) new Tracked(parent, newAsyncId(), getDefaultTriggerAsyncId());
  const trigger = parent !== undefined ? Tracked.id(parent) : getDefaultTriggerAsyncId();
  new Tracked(promise, newAsyncId(), trigger);
}
const promiseInit = (promise, parent) => { track(promise, parent); emitInit(Tracked.id(promise), 'PROMISE', Tracked.trigger(promise), promise, true); };
const promiseDestroy = (promise, parent) => { track(promise, parent); registerDestroyHook(promise, Tracked.id(promise)); countPromise(); };
const promiseBefore = (promise) => { track(promise); emitBefore(Tracked.id(promise), Tracked.trigger(promise), promise, true); };
const promiseAfter = (promise) => {
  track(promise);
  const id = Tracked.id(promise);
  if (counts.after > 0) runHooks('after', true, id);
  // not so when hooks were enabled during the callback
  if (id === executionId) pop(id);
};
/** [asyncId, triggerAsyncId] of a promise the hooks have seen. */
const promiseIds = (promise) => (Tracked.has(promise) ? [Tracked.id(promise), Tracked.trigger(promise)] : undefined);
const promiseSettled = (promise) => { track(promise); runHooks('promiseResolve', true, Tracked.id(promise)); };

let wantPromises = false, stopPromises;
function updatePromiseHooks(count) {
  wantPromises = true;
  stopPromises?.();
  let init;
  if (count.init > 0) init = count.destroy > 0 ? (p, parent) => { promiseInit(p, parent); promiseDestroy(p, parent); } : promiseInit;
  else if (count.destroy > 0) init = promiseDestroy;
  stopPromises = require('internal/promise_hooks').createHook({ init, before: promiseBefore, after: promiseAfter, settled: count.promiseResolve > 0 ? promiseSettled : undefined });
}

// ---- resources of the runtime itself

/** The async identity and context of a handle or request; `resource` is what hooks are shown. */
class AsyncWrap {
  constructor(type, resource = this, trigger = getDefaultTriggerAsyncId()) {
    this.id = newAsyncId();
    this.type = type;
    this.trigger = trigger;
    this[kShown] = resource;
    this.frame = AsyncContextFrame.current();
    emitInit(this.id, type, trigger, resource);
  }
  /** Runs a callback of the resource. After an error the context stays, for the handler; whoever catches it restores the frame. */
  run(fn, self, args = []) {
    emitBefore(this.id, this.trigger, this[kShown]);
    const prior = AsyncContextFrame.exchange(this.frame);
    const r = Reflect.apply(fn, self, args);
    AsyncContextFrame.exchange(prior);
    emitAfter(this.id);
    return r;
  }
  /** The same with two arguments. */
  tell(fn, self, a, b) {
    emitBefore(this.id, this.trigger, this[kShown]);
    const prior = AsyncContextFrame.exchange(this.frame);
    fn.call(self, a, b);
    AsyncContextFrame.exchange(prior);
    emitAfter(this.id);
  }
  destroy() { if (this.id > 0) emitDestroy(this.id); }
  /** The resource serves another purpose from now on: a new id, and the context of the caller. */
  reset(resource) {
    this.destroy();
    this.id = newAsyncId();
    this.trigger = getDefaultTriggerAsyncId();
    this[kShown] = resource;
    this.frame = AsyncContextFrame.current();
    emitInit(this.id, this.type, this.trigger, resource);
  }
}
// Setters a program puts on Object.prototype stay out of it.
Object.assign(AsyncWrap.prototype, { id: 0, type: undefined, trigger: 0, [kShown]: undefined, frame: undefined });
/** Where a socket keeps the id of its handle; -1 while it is idle in the pool of an agent. */
const kAsyncId = Symbol('async_id_symbol');

const names = ['NONE', 'DIRHANDLE', 'DNSCHANNEL', 'ELDHISTOGRAM', 'FILEHANDLE', 'FILEHANDLECLOSEREQ', 'BLOBREADER', 'FSEVENTWRAP', 'FSREQCALLBACK', 'FSREQPROMISE',
  'GETADDRINFOREQWRAP', 'GETNAMEINFOREQWRAP', 'HEAPSNAPSHOT', 'HTTP2SESSION', 'HTTP2STREAM', 'HTTP2PING', 'HTTP2SETTINGS', 'HTTPINCOMINGMESSAGE', 'HTTPCLIENTREQUEST',
  'LOCKS', 'DTLS_ENDPOINT', 'DTLS_SESSION', 'JSSTREAM', 'MESSAGEPORT', 'PIPECONNECTWRAP', 'PIPESERVERWRAP', 'PIPEWRAP', 'PROCESSWRAP', 'PROMISE', 'QUERYWRAP',
  'QUIC_ENDPOINT', 'QUIC_LOGSTREAM', 'QUIC_SESSION', 'QUIC_STREAM', 'QUIC_UDP', 'SHUTDOWNWRAP', 'SIGNALWRAP', 'STATWATCHER', 'STREAMPIPE', 'TCPCONNECTWRAP',
  'TCPSERVERWRAP', 'TCPWRAP', 'TTYWRAP', 'UDPSENDWRAP', 'UDPWRAP', 'SIGINTWATCHDOG', 'WORKER', 'WORKERCPUPROFILE', 'WORKERCPUUSAGE', 'WORKERHEAPPROFILE',
  'WORKERHEAPSNAPSHOT', 'WORKERHEAPSTATISTICS', 'WRITEWRAP', 'ZLIB', 'CHECKPRIMEREQUEST', 'PBKDF2REQUEST', 'KEYPAIRGENREQUEST', 'KEYGENREQUEST', 'KEYEXPORTREQUEST',
  'ARGON2REQUEST', 'CIPHERREQUEST', 'DERIVEBITSREQUEST', 'HASHREQUEST', 'RANDOMBYTESREQUEST', 'RANDOMPRIMEREQUEST', 'SCRYPTREQUEST', 'SIGNREQUEST', 'TLSWRAP', 'VERIFYREQUEST'];
const Providers = { __proto__: null };
names.forEach((n, i) => { Providers[n] = i; });

module.exports = {
  kHooks, enableHook, disableHook, newAsyncId, executionAsyncId, triggerAsyncId, executionAsyncResource, getDefaultTriggerAsyncId, defaultTriggerAsyncIdScope,
  emitInit, emitBefore, emitAfter, emitDestroy, flushDestroys, hasDestroys: () => doomed.waiting, registerDestroyHook, hasAsyncIdStack, clearAsyncIdStack, leaveMainScript, unwindAfterError,
  initHooksExist: () => counts.init > 0, destroyHooksExist: () => counts.destroy > 0, enabledHooksExist: () => active.length > 0,
  AsyncWrap, Providers, symbols: { async_id_symbol: kAsyncId }, kResource, kShown, kOwner, promiseIds, pushAsyncContext: push, popAsyncContext: pop,
};
