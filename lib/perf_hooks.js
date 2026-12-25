'use strict';
const { EventTarget, Event, initEventTarget } = require('internal/event_target');
const { codes: { ERR_ILLEGAL_CONSTRUCTOR, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_INVALID_THIS, ERR_MISSING_ARGS, ERR_PERFORMANCE_INVALID_TIMESTAMP, ERR_PERFORMANCE_MEASURE_INVALID_OPTIONS } } = require('internal/errors');
const { validateFunction, validateObject, validateString, validateNumber, validateInternalField } = require('internal/validators');
const { customInspectSymbol: custom, kEnumerableProperty } = require('internal/util');
const DOMException = require('internal/domexception');
const { observers } = require('internal/perf_observe');
void Event; void validateInternalField; void initEventTarget; void ERR_INVALID_THIS;
const t0 = sys.hrtime() - process.uptime() * 1e9;
const origin = sys.now() - process.uptime() * 1000;
const now = () => (sys.hrtime() - t0) / 1e6;
const kCreate = Symbol('kCreate');
const show = (self, obj, depth, options) => (depth < 0 ? self : `${self.constructor.name} ${require('internal/inspect').inspect(obj, { ...options, depth: options.depth == null ? null : options.depth - 1 })}`);

class PerformanceEntry {
  #d;
  constructor(key, name, entryType, startTime, duration, detail) { if (key !== kCreate) throw new ERR_ILLEGAL_CONSTRUCTOR(); this.#d = { name, entryType, startTime, duration, detail }; }
  get name() { return this.#d.name; }
  get entryType() { return this.#d.entryType; }
  get startTime() { return this.#d.startTime; }
  get duration() { return this.#d.duration; }
  [custom](depth, options) { return show(this, this.toJSON(), depth, options); }
  toJSON() { const { name, entryType, startTime, duration, detail } = this.#d; return { name, entryType, startTime, duration, ...(detail !== undefined ? { detail } : {}) }; }
}
class PerformanceNodeEntry extends PerformanceEntry { get detail() { return this.toJSON().detail; } }
class PerformanceMark extends PerformanceEntry {
  #detail;
  constructor(name, options = undefined) {
    if (arguments.length === 0) throw new ERR_MISSING_ARGS('name');
    name = `${name}`;
    if (milestones[name] !== undefined) throw new ERR_INVALID_ARG_VALUE('name', name);
    if (options != null) validateObject(options, 'options');
    const startTime = options?.startTime ?? now();
    validateNumber(startTime, 'startTime');
    if (startTime < 0) throw new ERR_PERFORMANCE_INVALID_TIMESTAMP(startTime);
    const detail = options?.detail != null ? structuredClone(options.detail) : null;
    super(kCreate, name, 'mark', startTime, 0, detail);
    this.#detail = detail;
  }
  get detail() { return this.#detail; }
}
class PerformanceMeasure extends PerformanceEntry {
  #detail;
  constructor(key, name, start, duration, detail) { super(key, name, 'measure', start, duration, detail); this.#detail = detail; }
  get detail() { return this.#detail; }
}
for (const [C, tag] of [[PerformanceEntry, 'PerformanceEntry'], [PerformanceMark, 'PerformanceMark'], [PerformanceMeasure, 'PerformanceMeasure']]) Object.defineProperty(C.prototype, Symbol.toStringTag, { __proto__: null, configurable: true, value: tag });
Object.defineProperties(PerformanceEntry.prototype, { name: kEnumerableProperty, entryType: kEnumerableProperty, startTime: kEnumerableProperty, duration: kEnumerableProperty, toJSON: kEnumerableProperty });
const milestones = { nodeStart: 0, v8Start: 0, environment: 0, loopStart: -1, loopExit: -1, bootstrapComplete: 0 };

let marks = [], measures = [];
class PerformanceObserverEntryList {
  #entries;
  constructor(key, entries) { if (key !== kCreate) throw new ERR_ILLEGAL_CONSTRUCTOR(); this.#entries = entries.sort((a, b) => a.startTime - b.startTime); }
  getEntries() { return this.#entries.slice(); }
  getEntriesByType(type) { if (arguments.length === 0) throw new ERR_MISSING_ARGS('type'); type = `${type}`; return this.#entries.filter((e) => e.entryType === type); }
  getEntriesByName(name, type = undefined) { if (arguments.length === 0) throw new ERR_MISSING_ARGS('name'); name = `${name}`; return this.#entries.filter((e) => e.name === name && (type === undefined || e.entryType === `${type}`)); }
  [custom](depth, options) { return show(this, this.#entries, depth, options); }
}
class PerformanceObserver {
  #cb; #buffer = []; #types = new Set(); #mode; #scheduled = false;
  constructor(callback) { validateFunction(callback, 'callback'); this.#cb = callback; }
  static get supportedEntryTypes() { return Object.freeze(['function', 'gc', 'http', 'mark', 'measure', 'net']); }
  observe(options = {}) {
    validateObject(options, 'options');
    const { entryTypes, type, buffered } = options;
    if (entryTypes === undefined && type === undefined) throw new ERR_MISSING_ARGS('options.entryTypes', 'options.type');
    if (entryTypes != null && type != null) throw new ERR_INVALID_ARG_VALUE('options.entryTypes', entryTypes, 'options.entryTypes can not set with options.type together');
    const mode = entryTypes !== undefined ? 'multiple' : 'single';
    if (this.#mode !== undefined && this.#mode !== mode) throw new DOMException(`PerformanceObserver can not change to ${mode} observations`, 'InvalidModificationError');
    this.#mode = mode;
    if (mode === 'multiple') {
      if (!Array.isArray(entryTypes)) throw new ERR_INVALID_ARG_TYPE('options.entryTypes', 'string[]', entryTypes);
      this.#types = new Set(entryTypes.filter((x) => PerformanceObserver.supportedEntryTypes.includes(x)));
    } else {
      this.#types.add(type);
      if (buffered) for (const e of [...marks, ...measures]) if (e.entryType === type) this._add(e);
    }
    if (this.#types.size > 0) observers.add(this);
  }
  disconnect() { observers.delete(this); this.#buffer = []; this.#types.clear(); this.#mode = undefined; }
  takeRecords() { return this.#buffer.splice(0); }
  _wants(type) { return this.#types.has(type); }
  _add(entry) {
    if (!this.#types.has(entry.entryType)) return;
    this.#buffer.push(entry);
    if (this.#scheduled) return;
    this.#scheduled = true;
    setImmediate(() => { this.#scheduled = false; if (this.#buffer.length > 0) this.#cb.call(this, new PerformanceObserverEntryList(kCreate, this.takeRecords()), this); });
  }
  [custom](depth, options) { return show(this, { connected: observers.has(this), pending: this.#scheduled, entryTypes: [...this.#types], buffer: this.#buffer }, depth, options); }
}
for (const k of ['_add', '_wants']) Object.defineProperty(PerformanceObserver.prototype, k, { enumerable: false });
const enqueue = (e) => { for (const o of observers) o._add(e); };

function timeOf(v, name) {
  if (v === undefined) return undefined;
  if (typeof v === 'number') { if (v < 0) throw new ERR_PERFORMANCE_INVALID_TIMESTAMP(v); return v; }
  v = `${v}`;
  if (milestones[v] !== undefined) return milestones[v];
  const m = marks.findLast((x) => x.name === v);
  if (m === undefined) throw new DOMException(`The "${v}" performance mark has not been set`, 'SyntaxError');
  void name;
  return m.startTime;
}
class Performance extends EventTarget {
  constructor(key) { if (key !== kCreate) throw new ERR_ILLEGAL_CONSTRUCTOR(); super(); }
  now() { return now(); }
  get timeOrigin() { return origin; }
  mark(name, options = undefined) { const m = new PerformanceMark(...(options === undefined ? [name] : [name, options])); marks.push(m); enqueue(m); return m; }
  measure(name, startOrOptions = undefined, endMark = undefined) {
    if (arguments.length === 0) throw new ERR_MISSING_ARGS('name');
    validateString(name, 'name');
    let start, end, detail = null;
    if (startOrOptions !== null && typeof startOrOptions === 'object') {
      const o = startOrOptions;
      if (Object.keys(o).length > 0) {
        if (endMark !== undefined) throw new ERR_PERFORMANCE_MEASURE_INVALID_OPTIONS('endMark must not be specified');
        if (o.start === undefined && o.end === undefined) throw new ERR_PERFORMANCE_MEASURE_INVALID_OPTIONS('One of options.start or options.end is required');
        if (o.start !== undefined && o.end !== undefined && o.duration !== undefined) throw new ERR_PERFORMANCE_MEASURE_INVALID_OPTIONS('Must not have options.start, options.end, and options.duration specified');
      }
      end = o.end !== undefined ? timeOf(o.end) : o.start !== undefined && o.duration !== undefined ? timeOf(o.start) + timeOf(o.duration) : now();
      start = o.start !== undefined ? timeOf(o.start) : o.duration !== undefined ? end - timeOf(o.duration) : 0;
      detail = o.detail != null ? structuredClone(o.detail) : null;
    } else { end = endMark !== undefined ? timeOf(endMark) : now(); start = startOrOptions !== undefined ? timeOf(startOrOptions) : 0; }
    const m = new PerformanceMeasure(kCreate, name, start, end - start, detail);
    measures.push(m);
    enqueue(m);
    return m;
  }
  clearMarks(name) { marks = name === undefined ? [] : marks.filter((m) => m.name !== `${name}`); }
  clearMeasures(name) { measures = name === undefined ? [] : measures.filter((m) => m.name !== `${name}`); }
  clearResourceTimings() {}
  setResourceTimingBufferSize() {}
  getEntries() { return [...marks, ...measures].sort((a, b) => a.startTime - b.startTime); }
  getEntriesByName(name, type = undefined) { if (arguments.length === 0) throw new ERR_MISSING_ARGS('name'); return this.getEntries().filter((e) => e.name === `${name}` && (type === undefined || e.entryType === type)); }
  getEntriesByType(type) { if (arguments.length === 0) throw new ERR_MISSING_ARGS('type'); return this.getEntries().filter((e) => e.entryType === `${type}`); }
  eventLoopUtilization() { return { idle: 0, active: 0, utilization: 0 }; }
  timerify(fn, options) { return timerify(fn, options); }
  get nodeTiming() { return { name: 'node', entryType: 'node', startTime: 0, duration: now(), ...milestones }; }
  toJSON() { return { nodeTiming: this.nodeTiming, timeOrigin: origin, eventLoopUtilization: this.eventLoopUtilization() }; }
  [custom](depth, options) { return show(this, this.toJSON(), depth, options); }
}
Object.defineProperty(Performance.prototype, Symbol.toStringTag, { __proto__: null, configurable: true, value: 'Performance' });
Object.defineProperties(Performance.prototype, Object.fromEntries(['clearMarks', 'clearMeasures', 'getEntries', 'getEntriesByName', 'getEntriesByType', 'mark', 'measure', 'now', 'timeOrigin', 'toJSON'].map((k) => [k, kEnumerableProperty])));
function timerify(fn, options = {}) {
  validateFunction(fn, 'fn');
  validateObject(options, 'options');
  const record = (start, args) => { const e = new PerformanceNodeEntry(kCreate, fn.name, 'function', start, now() - start, args); enqueue(e); };
  const out = function(...args) {
    const start = now();
    const r = new.target ? Reflect.construct(fn, args, fn) : Reflect.apply(fn, this, args);
    if (!new.target && r && typeof r.finally === 'function') return r.finally(() => record(start, args));
    record(start, args);
    return r;
  };
  Object.defineProperties(out, { length: { __proto__: null, configurable: false, enumerable: true, value: fn.length }, name: { __proto__: null, configurable: false, enumerable: true, value: `timerified ${fn.name}` } });
  return out;
}
const performance = new Performance(kCreate);
module.exports = {
  Performance, PerformanceEntry, PerformanceMark, PerformanceMeasure, PerformanceObserver, PerformanceObserverEntryList, performance, timerify, eventLoopUtilization: performance.eventLoopUtilization,
  constants: Object.freeze({ NODE_PERFORMANCE_GC_MAJOR: 4, NODE_PERFORMANCE_GC_MINOR: 1, NODE_PERFORMANCE_GC_INCREMENTAL: 8, NODE_PERFORMANCE_GC_WEAKCB: 16, NODE_PERFORMANCE_GC_FLAGS_NO: 0, NODE_PERFORMANCE_GC_FLAGS_CONSTRUCT_RETAINED: 2, NODE_PERFORMANCE_GC_FLAGS_FORCED: 4, NODE_PERFORMANCE_GC_FLAGS_SYNCHRONOUS_PHANTOM_PROCESSING: 8, NODE_PERFORMANCE_GC_FLAGS_ALL_AVAILABLE_GARBAGE: 16, NODE_PERFORMANCE_GC_FLAGS_ALL_EXTERNAL_MEMORY: 32, NODE_PERFORMANCE_GC_FLAGS_SCHEDULE_IDLE: 64 }),
};
Object.defineProperty(module.exports, '_createEntry', { __proto__: null, enumerable: false, value: (...args) => new PerformanceNodeEntry(kCreate, ...args) });
