'use strict';
const { codes: { ERR_ILLEGAL_CONSTRUCTOR, ERR_INVALID_ARG_TYPE, ERR_INVALID_THIS } } = require('internal/errors');
const { validateAbortSignalArray, validateUint32, validateAbortSignal, validateObject } = require('internal/validators');
const { Event, EventTarget, defineEventHandler, kTrustEvent, initEventTarget, kNewListener, kRemoveListener } = require('internal/event_target');
const { customInspectSymbol, kEnumerableProperty } = require('internal/util');
const DOMException = require('internal/domexception');

const kState = Symbol('kState'); // on an AbortSignal: { aborted, reason, sources, dependants }; a property, so that proxies work
const sig = (s) => { const r = s?.[kState]; if (r === undefined) throw new ERR_INVALID_THIS('AbortSignal'); return r; };
const show = (self, obj, depth, options) => {
  if (depth < 0) return self;
  const { inspect } = require('internal/inspect');
  return `${self.constructor.name} ${inspect(obj, { ...options, depth: options.depth == null ? null : options.depth - 1 })}`;
};

const kCreate = Symbol('kDontThrowSymbol');
/** The default reason: it carries no frames. */
function abortReason() {
  const { stackTraceLimit } = Error;
  Error.stackTraceLimit = 0;
  try { return new DOMException('This operation was aborted', 'AbortError'); } finally { Error.stackTraceLimit = stackTraceLimit; }
}

class AbortSignal extends EventTarget {
  constructor(key = undefined) {
    if (key !== kCreate) throw new ERR_ILLEGAL_CONSTRUCTOR();
    super();
    Object.defineProperty(this, require('events').kMaxEventTargetListeners, { __proto__: null, value: 0, writable: true, configurable: true, enumerable: false });
    Object.defineProperty(this, kState, { __proto__: null, writable: true, configurable: true, value: { aborted: false, reason: undefined, dependants: new Set(), composite: false, timer: undefined } });
  }
  get aborted() { return sig(this).aborted; }
  get reason() { return sig(this).reason; }
  throwIfAborted() { const s = sig(this); if (s.aborted) throw s.reason; }
  [customInspectSymbol](depth, options) { return show(this, { aborted: this.aborted }, depth, options); }
  static abort(reason = abortReason()) {
    const s = new AbortSignal(kCreate);
    Object.assign(sig(s), { aborted: true, reason });
    return s;
  }
  static timeout(delay) {
    validateUint32(delay, 'delay', false);
    const s = new AbortSignal(kCreate);
    sig(s).timer = require('internal/timers').setUnrefTimeout(() => abortSignal(s, new DOMException('The operation was aborted due to timeout', 'TimeoutError')), delay);
    return s;
  }
  static any(list) {
    validateAbortSignalArray(list, 'signals');
    const s = new AbortSignal(kCreate);
    sig(s).composite = true;
    for (const src of list) if (src.aborted) { abortSignal(s, src.reason); return s; }
    for (const src of new Set(list)) sig(src).dependants.add(s);
    return s;
  }
  [kNewListener](size, type, ...rest) {
    super[kNewListener](size, type, ...rest);
    // a pending timeout keeps the process alive once somebody waits for it
    void type;
  }
  [kRemoveListener]() {}
}
Object.defineProperties(AbortSignal.prototype, {
  aborted: kEnumerableProperty, reason: kEnumerableProperty, throwIfAborted: kEnumerableProperty,
  [Symbol.toStringTag]: { __proto__: null, writable: false, enumerable: false, configurable: true, value: 'AbortSignal' },
});
defineEventHandler(AbortSignal.prototype, 'abort');

function abortSignal(signal, reason) {
  const s = sig(signal);
  if (s.aborted) return;
  const all = [signal];
  s.aborted = true;
  s.reason = reason;
  for (let i = 0; i < all.length; i++) {
    for (const d of sig(all[i]).dependants) { const ds = sig(d); if (!ds.aborted) { ds.aborted = true; ds.reason = reason; all.push(d); } }
    sig(all[i]).dependants.clear();
  }
  for (const t of all) t.dispatchEvent(new Event('abort', { __proto__: null, [kTrustEvent]: true }));
}

class AbortController {
  #signal;
  get signal() { if (!(#signal in this)) throw new ERR_INVALID_THIS('AbortController'); return (this.#signal ??= new AbortSignal(kCreate)); }
  abort(reason = abortReason()) { abortSignal(this.signal, reason); }
  [customInspectSymbol](depth, options) { return show(this, { signal: this.signal }, depth, options); }
}
Object.defineProperties(AbortController.prototype, {
  signal: kEnumerableProperty, abort: kEnumerableProperty,
  [Symbol.toStringTag]: { __proto__: null, writable: false, enumerable: false, configurable: true, value: 'AbortController' },
});

async function aborted(signal, resource) {
  if (signal === undefined) throw new ERR_INVALID_ARG_TYPE('signal', 'AbortSignal', signal);
  validateAbortSignal(signal, 'signal');
  validateObject(resource, 'resource', 6);
  if (signal.aborted) return undefined;
  return new Promise((resolve) => signal.addEventListener('abort', () => resolve(), { __proto__: null, once: true }));
}
void initEventTarget;
module.exports = { AbortController, AbortSignal, aborted, abortSignal };
