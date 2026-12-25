'use strict';
// AbortController and AbortSignal. A signal made by any() is tied to its sources by weak
// references both ways, so that neither a source that lives long nor a forgotten composite keeps
// the other alive; a signal that can still abort and has a listener is kept in `observed`.
const { codes: { ERR_ILLEGAL_CONSTRUCTOR, ERR_INVALID_ARG_TYPE, ERR_INVALID_THIS } } = require('internal/errors');
const { validateUint32, validateObject } = require('internal/validators');
const { Event, EventTarget, defineEventHandler, kTrustEvent, kNewListener, kRemoveListener, kResistStop, kWeakHandler, hasListeners } = require('internal/event_target');
const { customInspectSymbol, kEnumerableProperty } = require('internal/util');
const { markTransferMode, kTransfer, kTransferList, kDeserialize } = require('internal/worker/js_transferable');
const DOMException = require('internal/domexception');

const kCreate = Symbol('kDontThrowSymbol');
const kAborted = Symbol('kAborted'), kReason = Symbol('kReason'), kTimeout = Symbol('kTimeout'), kComposite = Symbol('kComposite'), kFollowing = Symbol('kFollowing');
const kWeakRef = Symbol('kWeakRef'), kSourceSignals = Symbol('kSourceSignals'), kDependantSignals = Symbol('kDependantSignals'), kCloneData = Symbol('kCloneData');
const kMakeTransferable = Symbol('kMakeTransferable');

const show = (self, obj, depth, options) => {
  if (depth < 0) return self;
  const { inspect } = require('internal/inspect');
  return `${self.constructor.name} ${inspect(obj, { ...options, depth: options.depth == null ? null : options.depth - 1 })}`;
};
const check = (signal) => { if (signal?.[kAborted] === undefined) throw new ERR_INVALID_THIS('AbortSignal'); return signal; };
const refOf = (signal) => (signal[kWeakRef] ??= new WeakRef(signal));

/** The default reason: it carries no frames, which would keep the work that was aborted alive. */
function abortReason() {
  const d = Object.getOwnPropertyDescriptor(Error, 'stackTraceLimit');
  if (d?.writable !== true) return new DOMException('This operation was aborted', 'AbortError');
  Error.stackTraceLimit = 0;
  try { return new DOMException('This operation was aborted', 'AbortError'); } finally { Error.stackTraceLimit = d.value; }
}

const observed = new Set();
const mayAbort = (signal) => signal[kTimeout] || (signal[kComposite] && signal[kSourceSignals]?.size > 0);
const timers = new FinalizationRegistry((holder) => { if (holder.timer !== undefined) require('internal/timers').clearTimeout(holder.timer); });
/** A composite is gone: its sources forget it. */
const composites = new FinalizationRegistry(({ sources, ref }) => { for (const s of sources) s.deref()?.[kDependantSignals]?.delete(ref); });
/** A source is gone: what follows it has one reason less to be kept. */
const origins = new FinalizationRegistry(({ ref, dependants }) => {
  for (const d of dependants) {
    const composite = d.deref();
    if (composite === undefined) continue;
    composite[kSourceSignals].delete(ref);
    if (composite[kSourceSignals].size === 0) observed.delete(composite);
  }
});

function follow(signal) {
  const sources = signal[kSourceSignals];
  if (signal[kFollowing] || signal[kAborted] || !sources?.size) return;
  signal[kFollowing] = true;
  const ref = refOf(signal);
  composites.register(signal, { sources, ref });
  for (const sourceRef of sources) {
    const source = sourceRef.deref();
    if (source === undefined) { sources.delete(sourceRef); continue; }
    if (source[kDependantSignals] === undefined) {
      source[kDependantSignals] = new Set();
      origins.register(source, { ref: sourceRef, dependants: source[kDependantSignals] });
    }
    source[kDependantSignals].add(ref);
  }
}

/** The signals of a WebIDL sequence<AbortSignal>. */
function toSignals(value) {
  const fail = (message) => Object.assign(new TypeError(message), { code: 'ERR_INVALID_ARG_TYPE' });
  if (value === null || (typeof value !== 'object' && typeof value !== 'function')) throw fail('signals cannot be converted to sequence.');
  if (typeof value[Symbol.iterator] !== 'function') throw fail('signals cannot be converted to sequence.');
  const out = [];
  for (const signal of value) {
    if (!isAbortSignal(signal)) throw fail(`signals[${out.length}] is not of type AbortSignal.`);
    out.push(signal);
  }
  return out;
}

let isSignal;
class AbortSignal extends EventTarget {
  #brand;
  constructor(key = undefined) {
    if (key !== kCreate) throw new ERR_ILLEGAL_CONSTRUCTOR();
    super();
    this[require('events').kMaxEventTargetListeners] = 0;
    this[kAborted] = this[kComposite] = this[kTimeout] = this[kFollowing] = false;
    this[kReason] = this[kWeakRef] = this[kSourceSignals] = undefined;
  }
  get aborted() { return check(this)[kAborted]; }
  get reason() { return check(this)[kReason]; }
  throwIfAborted() { if (check(this)[kAborted]) throw this[kReason]; }
  [customInspectSymbol](depth, options) { return show(this, { aborted: this.aborted }, depth, options); }
  static abort(reason = abortReason()) {
    const s = new AbortSignal(kCreate);
    s[kAborted] = true;
    s[kReason] = reason;
    return s;
  }
  static timeout(delay) {
    validateUint32(delay, 'delay', false);
    const s = new AbortSignal(kCreate), ref = refOf(s), holder = { timer: undefined };
    s[kTimeout] = true;
    holder.timer = require('internal/timers').setUnrefTimeout(() => {
      holder.timer = undefined;
      const signal = ref.deref();
      if (signal !== undefined) abortSignal(signal, new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
    }, delay);
    timers.register(s, holder);
    return s;
  }
  static any(signals) {
    const list = toSignals(signals), s = new AbortSignal(kCreate);
    s[kComposite] = true;
    if (list.length === 0) return s;
    const sources = s[kSourceSignals] = new Set();
    let timed = false;
    for (const signal of list) {
      if (signal[kTimeout]) { timed = true; observed.add(signal); }
      if (signal[kAborted]) { abortSignal(s, signal[kReason]); return s; }
      if (!signal[kComposite]) { sources.add(refOf(signal)); continue; }
      // the sources of a composite are followed instead of itself
      for (const ref of signal[kSourceSignals] ?? []) if (ref.deref() !== undefined) sources.add(ref);
    }
    if (timed && sources.size > 0) s[kTimeout] = true;
    follow(s);
    return s;
  }
  static { isSignal = (v) => #brand in v; }
  [kNewListener](size, type, listener, once, capture, passive, weak) {
    super[kNewListener](size, type, listener, once, capture, passive, weak);
    if (type === 'abort' && !weak && !this[kAborted] && size === 1 && mayAbort(this)) observed.add(this);
  }
  [kRemoveListener](size, type) { if (type === 'abort' && size === 0 && mayAbort(this)) observed.delete(this); }

  // Moving to another thread leaves this signal usable: a port carries the news.
  [kTransferList]() {
    if (this[kAborted]) return [];
    const { port1, port2 } = new (require('internal/worker/messaging').MessageChannel)();
    port1.unref();
    port2.unref();
    this[kCloneData] = { port1, port2 };
    return [port2];
  }
  [kTransfer]() {
    const deserializeInfo = 'internal/abort_controller:ClonedAbortSignal';
    if (this[kAborted]) return { data: { aborted: true, reason: this[kReason] }, deserializeInfo };
    const { port1, port2 } = this[kCloneData];
    this[kCloneData] = undefined;
    this.addEventListener('abort', () => { port1.postMessage(this[kReason]); port1.close(); }, { once: true });
    return { data: { port: port2 }, deserializeInfo };
  }
  [kDeserialize]({ aborted: isAborted, reason, port }) {
    if (isAborted) { this[kAborted] = true; this[kReason] = reason; return; }
    port.onmessage = ({ data }) => { abortSignal(this, data); port.close(); port.onmessage = null; };
    port.unref(); // the port alone does not keep the process alive
  }
}
function ClonedAbortSignal() { return transferableAbortSignal(new AbortSignal(kCreate)); }
ClonedAbortSignal.prototype[kDeserialize] = () => {};
Object.defineProperties(AbortSignal.prototype, {
  aborted: kEnumerableProperty, reason: kEnumerableProperty, throwIfAborted: kEnumerableProperty,
  [Symbol.toStringTag]: { __proto__: null, writable: false, enumerable: false, configurable: true, value: 'AbortSignal' },
});
defineEventHandler(AbortSignal.prototype, 'abort');

function abortSignal(signal, reason) {
  if (signal[kAborted]) return;
  signal[kAborted] = true;
  signal[kReason] = reason;
  // all of them are aborted before the first listener runs
  const all = [signal];
  for (const ref of signal[kDependantSignals] ?? []) {
    const d = ref.deref();
    if (d === undefined || d[kAborted]) continue;
    d[kAborted] = true;
    d[kReason] = reason;
    all.push(d);
  }
  for (const s of all) {
    if (hasListeners(s, 'abort')) s.dispatchEvent(new Event('abort', { __proto__: null, [kTrustEvent]: true }));
    observed.delete(s);
  }
  if (signal[kComposite]) for (const ref of signal[kSourceSignals] ?? []) { const source = ref.deref(); if (source !== undefined) observed.delete(source); }
}

class AbortController {
  #signal;
  get signal() { if (!(#signal in this)) throw new ERR_INVALID_THIS('AbortController'); return (this.#signal ??= new AbortSignal(kCreate)); }
  abort(reason = abortReason()) { abortSignal(this.signal, reason); }
  [customInspectSymbol](depth, options) { return show(this, { signal: this.signal }, depth, options); }
  static [kMakeTransferable]() { const c = new AbortController(); transferableAbortSignal(c.signal); return c; }
}
Object.defineProperties(AbortController.prototype, {
  signal: kEnumerableProperty, abort: kEnumerableProperty,
  [Symbol.toStringTag]: { __proto__: null, writable: false, enumerable: false, configurable: true, value: 'AbortController' },
});

function transferableAbortSignal(signal) {
  if (signal?.[kAborted] === undefined) throw new ERR_INVALID_ARG_TYPE('signal', 'AbortSignal', signal);
  markTransferMode(signal, false, true);
  return signal;
}
const transferableAbortController = () => AbortController[kMakeTransferable]();
/** Settles when the signal aborts, unless `resource` is collected first. */
async function aborted(signal, resource) {
  if (!isAbortSignal(signal)) throw new ERR_INVALID_ARG_TYPE('signal', 'AbortSignal', signal);
  validateObject(resource, 'resource', 6);
  if (signal.aborted) return undefined;
  const { promise, resolve } = Promise.withResolvers();
  signal.addEventListener('abort', resolve, { __proto__: null, [kWeakHandler]: resource, once: true, [kResistStop]: true });
  return promise;
}
const isAbortSignal = (v) => v !== null && typeof v === 'object' && isSignal(v);
module.exports = { isAbortSignal, AbortController, AbortSignal, ClonedAbortSignal, aborted, abortSignal, transferableAbortSignal, transferableAbortController };
