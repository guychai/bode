'use strict';
// Performance entries, the buffers that keep them, and the observers that are told about them.
const { codes: { ERR_ILLEGAL_CONSTRUCTOR, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_INVALID_THIS, ERR_MISSING_ARGS } } = require('internal/errors');
const { validateFunction, validateObject, validateThisInternalField } = require('internal/validators');
const { customInspectSymbol, kEnumerableProperty, tooDeep } = require('internal/util');
const DOMException = require('internal/domexception');
const { metrics } = require('internal/loop');

const kCreate = Symbol('kSkipThrow');
const kFields = Symbol('kFields');
/** Milliseconds since the process started. */
const now = () => (sys.hrtime() - metrics.origin) / 1e6;
const fields = (self, C) => { validateThisInternalField(self, kFields, C); return self[kFields]; };
const show = (name, value, depth, options) => `${name} ${require('internal/inspect').inspect(value, { ...options, depth: options.depth == null ? null : options.depth - 1 })}`;
/** Makes members enumerable, as Web IDL has them, and names the class. */
function idl(C, names, tag = true) {
  for (const name of names) Object.defineProperty(C.prototype, name, kEnumerableProperty);
  if (tag) Object.defineProperty(C.prototype, Symbol.toStringTag, { __proto__: null, configurable: true, value: C.name });
}

// Programs make millions of these, so the fields are private ones and not an object of their own.
let detailOf;
class PerformanceEntry {
  #name; #entryType; #startTime; #duration; #detail;
  constructor(key = undefined, name = undefined, entryType = undefined, startTime = undefined, duration = undefined, detail = undefined) {
    if (key !== kCreate) throw new ERR_ILLEGAL_CONSTRUCTOR();
    this.#name = name; this.#entryType = entryType; this.#startTime = startTime; this.#duration = duration; this.#detail = detail;
  }
  static #check(self, C = 'PerformanceEntry') { if (self === null || typeof self !== 'object' || !(#name in self)) throw new ERR_INVALID_THIS(C); return self; }
  static { detailOf = (self, C) => PerformanceEntry.#check(self, C).#detail; }
  get name() { return PerformanceEntry.#check(this).#name; }
  get entryType() { return PerformanceEntry.#check(this).#entryType; }
  get startTime() { return PerformanceEntry.#check(this).#startTime; }
  get duration() { return PerformanceEntry.#check(this).#duration; }
  [customInspectSymbol](depth, options) { return depth < 0 ? tooDeep(this, options) : show(this.constructor.name, this.toJSON(), depth, options); }
  toJSON() { PerformanceEntry.#check(this); return { name: this.#name, entryType: this.#entryType, startTime: this.#startTime, duration: this.#duration }; }
}
idl(PerformanceEntry, ['name', 'entryType', 'startTime', 'duration', 'toJSON'], false);
/** Entries that Node adds to the standard ones; `detail` says more about them. */
class PerformanceNodeEntry extends PerformanceEntry {
  get detail() { return detailOf(this, 'NodePerformanceEntry'); }
  toJSON() { return { ...super.toJSON(), detail: this.detail }; }
}

const byStart = (a, b) => a.startTime - b.startTime;
const buffers = { mark: [], measure: [], resource: [] };
let resourceLimit = 250;
let overflow = null; // resource entries waiting for room, while a 'resourcetimingbufferfull' event is due
const warned = new Set();

/** Hands an entry to the observers and keeps it for performance.getEntries(). */
function add(entry, whenFull) {
  for (const observer of observers) observer[kOffer](entry);
  const type = entry.entryType, buffer = buffers[type];
  if (buffer === undefined) return;
  if (type === 'resource') { addResource(entry, whenFull); return; }
  buffer.push(entry);
  if (buffer.length > 1e6 && !warned.has(type)) {
    warned.add(type);
    const clear = type === 'mark' ? 'performance.clearMarks' : 'performance.clearMeasures';
    process.emitWarning(Object.assign(new Error(`Possible perf_hooks memory leak detected. ${buffer.length} ${type} entries added to the global performance entry buffer. Use ${clear} to clear the buffer.`), { name: 'MaxPerformanceEntryBufferExceededWarning', entryType: type, count: buffer.length }));
  }
}
function addResource(entry, whenFull) {
  if (overflow !== null) { overflow.push(entry); return; }
  if (buffers.resource.length < resourceLimit) { buffers.resource.push(entry); return; }
  overflow = [entry];
  setImmediate(() => {
    while (overflow.length > 0) {
      whenFull(); // may clear the buffer or raise the limit
      const room = resourceLimit - buffers.resource.length;
      if (room <= 0) break; // the rest is lost
      buffers.resource.push(...overflow.splice(0, room));
    }
    overflow = null;
  });
}
function clear(type, name) { buffers[type] = name === undefined ? [] : buffers[type].filter((e) => e.name !== name); }
function entriesBy(name, type) {
  const list = type === undefined ? [...buffers.mark, ...buffers.measure, ...buffers.resource] : Object.hasOwn(buffers, type) ? buffers[type] : [];
  return list.filter((e) => name === undefined || e.name === name).sort(byStart);
}

class PerformanceObserverEntryList {
  constructor(key = undefined, entries = undefined) {
    if (key !== kCreate) throw new ERR_ILLEGAL_CONSTRUCTOR();
    Object.defineProperty(this, kFields, { __proto__: null, value: entries.sort(byStart) });
  }
  getEntries() { return fields(this, 'PerformanceObserverEntryList').slice(); }
  getEntriesByType(type) {
    const list = fields(this, 'PerformanceObserverEntryList');
    if (arguments.length === 0) throw new ERR_MISSING_ARGS('type');
    type = `${type}`;
    return list.filter((e) => e.entryType === type);
  }
  getEntriesByName(name, type = undefined) {
    const list = fields(this, 'PerformanceObserverEntryList');
    if (arguments.length === 0) throw new ERR_MISSING_ARGS('name');
    name = `${name}`;
    return list.filter((e) => e.name === name && (type == null || e.entryType === type));
  }
  [customInspectSymbol](depth, options) { return depth < 0 ? this : show('PerformanceObserverEntryList', this[kFields], depth, options); }
}
idl(PerformanceObserverEntryList, ['getEntries', 'getEntriesByType', 'getEntriesByName']);

const supportedTypes = Object.freeze(['dns', 'function', 'gc', 'http', 'http2', 'mark', 'measure', 'net', 'quic', 'resource']);
const observers = new Set();
let due = null; // observers to call in the next check phase
const kOffer = Symbol('kMaybeBuffer');
/** Whether anybody asks for entries of a type; modules check it before measuring anything. */
let hasObserver;
class PerformanceObserver {
  #buffer = []; #types = new Set(); #callback; #mode;
  constructor(callback) { validateFunction(callback, 'callback'); this.#callback = callback; }
  static get supportedEntryTypes() { return supportedTypes; }
  observe(options = {}) {
    validateObject(options, 'options');
    const { entryTypes, type, buffered } = { ...options }; // only its own
    if (entryTypes === undefined && type === undefined) throw new ERR_MISSING_ARGS('options.entryTypes', 'options.type');
    if (entryTypes != null && type != null) throw new ERR_INVALID_ARG_VALUE('options.entryTypes', entryTypes, 'options.entryTypes can not set with options.type together');
    if (this.#mode === 'single' && entryTypes !== undefined) throw new DOMException('PerformanceObserver can not change to multiple observations', 'InvalidModificationError');
    if (this.#mode === 'multiple' && type !== undefined) throw new DOMException('PerformanceObserver can not change to single observation', 'InvalidModificationError');
    this.#mode ??= type !== undefined ? 'single' : 'multiple';
    if (this.#mode === 'multiple') {
      if (!Array.isArray(entryTypes)) throw new ERR_INVALID_ARG_TYPE('options.entryTypes', 'string[]', entryTypes);
      this.#types = new Set(entryTypes.filter((t) => supportedTypes.includes(t)));
    } else {
      if (!supportedTypes.includes(type)) return;
      this.#types.add(type);
      if (buffered) { this.#buffer.push(...entriesBy(undefined, type)); this.#schedule(); }
    }
    if (this.#types.size > 0) { observers.add(this); followGc(); } else this.disconnect();
  }
  disconnect() { observers.delete(this); followGc(); due?.delete(this); this.#buffer = []; this.#types.clear(); this.#mode = undefined; }
  takeRecords() { return this.#buffer.splice(0); }
  static { hasObserver = (type) => { if (observers.size !== 0) for (const o of observers) if (o.#types.has(type)) return true; return false; }; }
  [kOffer](entry) { if (this.#types.has(entry.entryType)) { this.#buffer.push(entry); this.#schedule(); } }
  #schedule() {
    if (due === null) {
      due = new Set();
      setImmediate(() => { const now = due; due = null; for (const o of now) o.#callback(new PerformanceObserverEntryList(kCreate, o.takeRecords()), o); });
    }
    due.add(this);
  }
  [customInspectSymbol](depth, options) {
    return depth < 0 ? this : show('PerformanceObserver', { connected: observers.has(this), pending: due?.has(this) === true, entryTypes: [...this.#types], buffer: this.#buffer }, depth, options);
  }
}
idl(PerformanceObserver, ['observe', 'disconnect', 'takeRecords']);

metrics.hasObserver = hasObserver;

/** Adds an entry of one of Node's own types that started at `start`; copies of `args` go on the entry itself. */
function report(type, name, start, detail, args = undefined, duration = now() - start) {
  add(Object.assign(new PerformanceNodeEntry(kCreate, name, type, start, duration, detail), args));
}
const kinds = { __proto__: null, Scavenge: 1, MinorMarkSweep: 2, MarkSweepCompact: 4 }; // NODE_PERFORMANCE_GC_*
const onGc = ({ start, duration, type, forced }) => report('gc', 'gc', (start - metrics.origin) / 1e6, { kind: kinds[type], flags: forced ? 4 : 0 }, undefined, duration / 1e6);
/** Has collections reported while an observer asks for them. */
let following = false;
function followGc() {
  if (following === hasObserver('gc')) return;
  following = !following;
  require('internal/gc_events')[following ? 'listen' : 'unlisten'](onGc);
}
/** For the network modules: an entry { name, type, detail } that begins now, and its end. */
function startPerf(target, key, entry) { target[key] = { ...entry, start: now() }; }
function stopPerf(target, key, detail) {
  const entry = target[key];
  if (entry === undefined) return;
  target[key] = undefined;
  report(entry.type, entry.name, entry.start, { ...entry.detail, ...detail });
}
module.exports = {
  startPerf, stopPerf,
  PerformanceEntry, PerformanceNodeEntry, PerformanceObserver, PerformanceObserverEntryList,
  add, clear, detailOf, entriesBy, hasObserver, idl, kCreate, now, report, show, setResourceLimit(n) { resourceLimit = n; },
};
