'use strict';
const { codes: { ERR_EVENT_RECURSION, ERR_INVALID_ARG_TYPE, ERR_INVALID_THIS, ERR_MISSING_ARGS }, genericNodeError } = require('internal/errors');
const { validateObject, validateAbortSignal, validateString } = require('internal/validators');
const { customInspectSymbol, kEnumerableProperty } = require('internal/util');

const lazyInspect = (...a) => require('internal/inspect').inspect(...a);
const kTrustEvent = Symbol('kTrustEvent');
const kResistStop = Symbol('kResistStopPropagation'); // listener option: still called after stopImmediatePropagation()
const kCreateEvent = Symbol('kCreateEvent'), kHybridDispatch = Symbol('kHybridDispatch');
const kNodeStyle = Symbol('kIsNodeStyleListener'); // listener option: called with the value itself, not an event
const kNewListener = Symbol('kNewListener'), kRemoveListener = Symbol('kRemoveListener');
const kMax = Symbol('events.maxEventTargetListeners'), kMaxWarned = Symbol('events.maxEventTargetListenersWarned');
void kMax; void kMaxWarned;
const trustedGet = Object.getOwnPropertyDescriptor({ get isTrusted() { return stateOf(this)?.trusted ?? false; } }, 'isTrusted').get;
let stateOf; // what is known of an event; undefined for anything else
const state = (e) => { const s = stateOf(e); if (s === undefined) throw new ERR_INVALID_THIS('Event'); return s; };

class Event {
  #state;
  static { stateOf = (e) => (typeof e === 'object' && e !== null && #state in e ? e.#state : undefined); }
  constructor(type, options = undefined) {
    if (arguments.length === 0) throw new ERR_MISSING_ARGS('type');
    if (options != null) validateObject(options, 'options', 6);
    this.#state = {
      type: `${type}`, bubbles: !!options?.bubbles, cancelable: !!options?.cancelable, composed: !!options?.composed, trusted: Boolean(options?.[kTrustEvent]),
      defaultPrevented: false, timestamp: sys.hrtime(), propagation: false, stop: false, target: null, currentTarget: null, dispatching: false, passive: false,
    };
  }
  initEvent(type, bubbles = false, cancelable = false) {
    if (arguments.length === 0) throw new ERR_MISSING_ARGS('type');
    const s = state(this);
    if (s.dispatching) return;
    s.type = `${type}`; s.bubbles = !!bubbles; s.cancelable = !!cancelable;
  }
  [customInspectSymbol](depth, options) {
    const name = this.constructor.name;
    if (depth < 0) return name;
    const s = state(this);
    return `${name} ${lazyInspect({ type: s.type, defaultPrevented: s.defaultPrevented, cancelable: s.cancelable, timeStamp: this.timeStamp }, { ...options, depth: Number.isInteger(options.depth) ? options.depth - 1 : options.depth })}`;
  }
  stopImmediatePropagation() { const s = state(this); s.stop = true; s.propagation = true; }
  preventDefault() { const s = state(this); if (s.cancelable && !s.passive) s.defaultPrevented = true; }
  get target() { return state(this).target; }
  get currentTarget() { return state(this).currentTarget; }
  get srcElement() { return state(this).target; }
  get type() { return state(this).type; }
  get cancelable() { return state(this).cancelable; }
  get defaultPrevented() { const s = state(this); return s.cancelable && s.defaultPrevented; }
  get timeStamp() { return (state(this).timestamp - require('internal/loop').metrics.origin) / 1e6; }
  composedPath() { const s = state(this); return s.dispatching ? [s.target] : []; }
  get returnValue() { const s = state(this); return !(s.cancelable && s.defaultPrevented); }
  set returnValue(v) { state(this); if (!v) this.preventDefault(); }
  get bubbles() { return state(this).bubbles; }
  get composed() { return state(this).composed; }
  get eventPhase() { return state(this).dispatching ? Event.AT_TARGET : Event.NONE; }
  get cancelBubble() { return state(this).propagation; }
  set cancelBubble(v) { if (v) state(this).propagation = true; }
  stopPropagation() { state(this).propagation = true; }
}
for (const [i, n] of ['NONE', 'CAPTURING_PHASE', 'AT_TARGET', 'BUBBLING_PHASE'].entries()) {
  Object.defineProperty(Event, n, { __proto__: null, writable: false, enumerable: true, value: i });
}
Object.defineProperties(Event.prototype, {
  isTrusted: { __proto__: null, get: trustedGet, enumerable: true, configurable: false }, // on the prototype, unlike in browsers
  [Symbol.toStringTag]: { __proto__: null, writable: false, enumerable: false, configurable: true, value: 'Event' },
  ...Object.fromEntries(['initEvent', 'stopImmediatePropagation', 'preventDefault', 'target', 'currentTarget', 'srcElement', 'type', 'cancelable', 'defaultPrevented', 'timeStamp', 'composedPath', 'returnValue', 'bubbles', 'composed', 'eventPhase', 'cancelBubble', 'stopPropagation'].map((k) => [k, kEnumerableProperty])),
});

class CustomEvent extends Event {
  #detail;
  constructor(type, options = undefined) { if (arguments.length === 0) throw new ERR_MISSING_ARGS('type'); super(type, options); this.#detail = options?.detail ?? null; }
  get detail() { if (!(#detail in this)) throw new ERR_INVALID_THIS('CustomEvent'); return this.#detail; }
}
Object.defineProperties(CustomEvent.prototype, { [Symbol.toStringTag]: { __proto__: null, configurable: true, value: 'CustomEvent' }, detail: kEnumerableProperty });

// The listeners of an EventTarget: a Map(type -> listener[]), made when the first one comes; null before that, undefined for what is none.
let listsIn, makeLists;
const others = new WeakMap(); // those of objects that no constructor made
const listOf = (t, type) => listsIn(t)?.get(type);
const isEventTarget = (o) => listsIn(o) !== undefined;
const nodeStyle = new WeakSet();

// A weak listener lives only as long as an object it belongs to.
const kIdle = Symbol('kIdle'); // listener option: it does not listen yet
const kWeakHandler = Symbol('kWeak'); // listener option: that object
const held = new WeakMap(); // the object -> entries with its listeners
const cleanUp = new FinalizationRegistry(({ target, type, entry }) => { const t = target.deref(); if (t !== undefined && !entry.removed) removeEntry(t, type, entry); });
/** How many of them listen: an attribute like `onabort` keeps its place in the list while it is not a function. */
const countOf = (list) => { let n = 0; for (const l of list) if (!l.idle) n++; return n; };
const listenerOf = (l) => (l.ref === undefined ? l.listener : l.ref.deref());
const placeOf = (list, listener, capture) => { for (let i = 0; i < list.length; i++) if (list[i].capture === capture && listenerOf(list[i]) === listener) return i; return -1; };
const kNoOptions = Object.freeze({ __proto__: null });
let EE; // events
function removeEntry(target, type, entry) {
  const map = listsIn(target), list = map?.get(type), i = list?.indexOf(entry) ?? -1;
  if (i === -1) return;
  entry.removed = true;
  if (entry.owner !== undefined) held.get(entry.owner.deref())?.delete(entry);
  list.splice(i, 1);
  if (list.length === 0) map.delete(type);
  if (!entry.idle) target[kRemoveListener]?.(countOf(list), type, listenerOf(entry), entry.capture);
}
class EventTarget {
  static [Symbol.for('nodejs.event_target')] = true;
  static [kNewListener] = true;
  #lists = null;
  static {
    listsIn = (t) => ((typeof t === 'object' && t !== null) || typeof t === 'function' ? (#lists in t ? t.#lists : others.get(t)) : undefined);
    makeLists = (t) => (t.#lists = new Map());
  }
  addEventListener(type, listener, options = undefined) {
    let map = listsIn(this);
    if (map === undefined) throw new ERR_INVALID_THIS('EventTarget');
    if (arguments.length < 2) throw new ERR_MISSING_ARGS('type', 'listener');
    const o = typeof options === 'boolean' ? { capture: options } : options === null || options === undefined ? kNoOptions : options;
    if (typeof o !== 'object' && typeof o !== 'function') throw new ERR_INVALID_ARG_TYPE('options', 'object', options);
    const once = !!o.once, capture = !!o.capture, passive = !!o.passive, { signal } = o;
    if (signal !== undefined) validateAbortSignal(signal, 'options.signal');
    if (listener == null) {
      const w = genericNodeError(`addEventListener called with ${listener} which has no effect.`, { name: 'AddEventListenerArgumentTypeWarning', target: this, type });
      process.emitWarning(w);
      return;
    }
    if (signal?.aborted) return;
    if (typeof listener !== 'function' && typeof listener !== 'object') throw new ERR_INVALID_ARG_TYPE('listener', 'EventListener', listener);
    type = `${type}`;
    map ??= makeLists(this);
    let list = map.get(type);
    if (list === undefined) map.set(type, list = []);
    if (placeOf(list, listener, capture) !== -1) return;
    if (signal) signal.addEventListener('abort', () => this.removeEventListener(type, listener, options), { __proto__: null, once: true, [kWeakHandler]: this, [kResistStop]: true });
    const weak = o[kWeakHandler], entry = { once, capture, passive, removed: false, idle: !!o[kIdle], nodeStyle: !!o[kNodeStyle], resist: !!o[kResistStop] };
    if (weak !== undefined) {
      entry.ref = new WeakRef(listener);
      entry.owner = new WeakRef(weak);
      const mine = held.get(weak);
      if (mine === undefined) held.set(weak, new Map([[entry, listener]])); else mine.set(entry, listener);
      cleanUp.register(listener, { target: new WeakRef(this), type, entry });
    } else entry.listener = listener;
    list.push(entry);
    if (!entry.idle) this[kNewListener]?.(countOf(list), type, listener, once, capture, passive, weak !== undefined);
  }
  [kNewListener](size, type) {
    EE ??= require('events');
    const max = this[EE.kMaxEventTargetListeners] ?? EE.defaultMaxListeners;
    if (max > 0 && size > max && !this[EE.kMaxEventTargetListenersWarned]) {
      this[EE.kMaxEventTargetListenersWarned] = true;
      process.emitWarning(genericNodeError(`Possible EventTarget memory leak detected. ${size} ${type} listeners added to ${lazyInspect(this, { depth: -1 })}. MaxListeners is ${max}. Use events.setMaxListeners() to increase limit`, { name: 'MaxListenersExceededWarning', target: this, type, count: size }));
    }
  }
  removeEventListener(type, listener, options = undefined) {
    const map = listsIn(this);
    if (map === undefined) throw new ERR_INVALID_THIS('EventTarget');
    if (arguments.length < 2) throw new ERR_MISSING_ARGS('type', 'listener');
    if (listener == null) return;
    if (typeof listener !== 'function' && typeof listener !== 'object') throw new ERR_INVALID_ARG_TYPE('listener', 'EventListener', listener);
    const capture = typeof options === 'boolean' ? options : options?.capture === true;
    type = `${type}`;
    const list = map?.get(type);
    const i = list === undefined ? -1 : placeOf(list, listener, capture);
    if (i !== -1) removeEntry(this, type, list[i]);
  }
  dispatchEvent(event) {
    if (!isEventTarget(this)) throw new ERR_INVALID_THIS('EventTarget');
    if (arguments.length < 1) throw new ERR_MISSING_ARGS('event');
    const s = stateOf(event);
    if (s === undefined) throw new ERR_INVALID_ARG_TYPE('event', 'Event', event);
    if (s.dispatching) throw new ERR_EVENT_RECURSION(event.type);
    dispatch(this, event);
    return !event.defaultPrevented;
  }
  [customInspectSymbol](depth, options) {
    const name = this.constructor.name;
    if (depth < 0) return name;
    return `${name} ${lazyInspect({}, { ...options, depth: Number.isInteger(options.depth) ? options.depth - 1 : options.depth })}`;
  }
}
delete EventTarget[kNewListener];
function call(target, listener, arg) {
  try {
    const r = typeof listener === 'function' ? Reflect.apply(listener, target, [arg]) : Reflect.apply(listener.handleEvent, listener, [arg]);
    if (r !== undefined && r !== null && typeof r.then === 'function') r.then(undefined, (err) => process.nextTick(() => { throw err; }));
  } catch (err) { process.nextTick(() => { throw err; }); }
}
function begin(event, target) {
  const s = state(event);
  s.target = s.currentTarget = target;
  s.dispatching = true;
  return s;
}
function dispatch(target, event, type = state(event).type, value = event) {
  const list = listOf(target, type);
  if (event === undefined) {
    if (list === undefined) return;
    // the usual case: one listener that on() added
    if (list.length === 1 && list[0].nodeStyle && !list[0].once && !list[0].removed && list[0].ref === undefined) { call(target, list[0].listener, value); return; }
  }
  let s = event === undefined ? undefined : begin(event, target);
  // those that listen now, whatever is added meanwhile
  const count = list === undefined ? 0 : list.length, all = count > 1 ? list.slice() : list;
  for (let i = 0; i < count; i++) {
    const l = all[i];
    if (l.removed || l.idle || (s?.stop && !l.resist)) continue;
    const listener = listenerOf(l);
    if (l.once || listener === undefined) removeEntry(target, type, l);
    if (listener === undefined) continue;
    let arg = value;
    if (!l.nodeStyle) { if (event === undefined) { event = target[kCreateEvent](type, value); s = begin(event, target); } arg = event; }
    if (s) s.passive = l.passive;
    call(target, listener, arg);
  }
  if (s === undefined) return;
  s.passive = false; s.dispatching = false; s.currentTarget = null;
}
/** Gives one listener the trusted event it was too late for. */
function callWithEvent(target, type, listener) {
  const event = new Event(type, { [kTrustEvent]: true }), s = state(event);
  s.target = s.currentTarget = target;
  try { Reflect.apply(listener, target, [event]); } finally { s.currentTarget = null; }
}
Object.defineProperties(EventTarget.prototype, {
  addEventListener: kEnumerableProperty, removeEventListener: kEnumerableProperty, dispatchEvent: kEnumerableProperty,
  [Symbol.toStringTag]: { __proto__: null, writable: false, enumerable: false, configurable: true, value: 'EventTarget' },
});

/** Defines an `on<name>` handler attribute. What is assigned later is called where the first one was, as in Node: browsers put it behind the other listeners after a `null`. */
function defineEventHandler(proto, name, event = name) {
  const handlers = new WeakMap();
  Object.defineProperty(proto, `on${name}`, {
    __proto__: null, configurable: true, enumerable: true,
    get: Object.defineProperty(function() { if (!isEventTarget(this)) throw new ERR_INVALID_THIS('EventTarget'); return handlers.get(this)?.handler ?? null; }, 'name', { value: `get on${name}` }),
    set: Object.defineProperty(function(value) {
      if (!isEventTarget(this)) throw new ERR_INVALID_THIS('EventTarget');
      let h = handlers.get(this);
      const ok = typeof value === 'function' || (typeof value === 'object' && value !== null);
      if (h === undefined) handlers.set(this, h = { handler: null, wrapper(...args) { return Reflect.apply(h.handler, this, args); } });
      h.handler = ok ? value : null;
      const idle = typeof value !== 'function', list = listOf(this, event), entry = list?.find((l) => l.listener === h.wrapper);
      if (entry === undefined) { this.addEventListener(event, h.wrapper, { [kIdle]: idle }); return; }
      if (!entry.idle) { entry.idle = true; this[kRemoveListener]?.(countOf(list), event, h.wrapper, false); }
      if (!idle) { entry.idle = false; this[kNewListener]?.(countOf(list), event, value, false, false, false, false); }
    }, 'name', { value: `set on${name}` }),
  });
}

function listsOf(target) {
  const lists = listsIn(target);
  if (lists === undefined) throw new ERR_INVALID_THIS('NodeEventTarget');
  return lists ?? makeLists(target);
}
/** EventTarget with the emitter methods Node adds to its own targets, such as MessagePort. */
class NodeEventTarget extends EventTarget {
  static defaultMaxListeners = 10;
  constructor() { super(); nodeStyle.add(this); }
  setMaxListeners(n) { listsOf(this); require('events').setMaxListeners(n, this); }
  getMaxListeners() { listsOf(this); EE ??= require('events'); return this[EE.kMaxEventTargetListeners] ?? EE.defaultMaxListeners; }
  eventNames() { return [...listsOf(this).keys()]; }
  listenerCount(type) { return countOf(listsOf(this).get(`${type}`) ?? []); }
  off(type, listener, options) { listsOf(this); return this.removeListener(type, listener, options); }
  removeListener(type, listener, options) { listsOf(this); this.removeEventListener(type, listener, options); return this; }
  on(type, listener) { listsOf(this); return this.addListener(type, listener); }
  addListener(type, listener) { listsOf(this); this.addEventListener(type, listener, { [kNodeStyle]: true }); return this; }
  emit(type, arg) {
    const lists = listsOf(this);
    validateString(type, 'type');
    const had = lists.has(type);
    this[kHybridDispatch](arg, type);
    return had;
  }
  [kCreateEvent](type, value) { return new CustomEvent(type, { detail: value }); }
  /** Emits a value: listeners added with on() get it as it is, others get an event that holds it. */
  [kHybridDispatch](value, type, event) { dispatch(this, event, type, value); }
  once(type, listener) { listsOf(this); this.addEventListener(type, listener, { once: true, [kNodeStyle]: true }); return this; }
  removeAllListeners(type) {
    const m = listsOf(this);
    for (const t of type !== undefined ? [`${type}`] : [...m.keys()]) { if (m.delete(t)) this[kRemoveListener]?.(0, t, undefined, undefined); }
    return this;
  }
}
for (const k of ['setMaxListeners', 'getMaxListeners', 'eventNames', 'listenerCount', 'off', 'removeListener', 'on', 'addListener', 'emit', 'once', 'removeAllListeners']) Object.defineProperty(NodeEventTarget.prototype, k, kEnumerableProperty);
module.exports = {
  callWithEvent, kWeakHandler, hasListeners: (t, type) => listOf(t, type) !== undefined,
  Event, CustomEvent, EventTarget, NodeEventTarget, defineEventHandler, kResistStop, initEventTarget: (o, node = false) => { others.set(o, new Map()); if (node) nodeStyle.add(o); }, kCreateEvent, kHybridDispatch, kTrustEvent, isEventTarget, kNewListener, kRemoveListener,
  listenersOf: (t, type) => (listOf(t, type) ?? []).map(listenerOf).filter((l) => l !== undefined),
};
