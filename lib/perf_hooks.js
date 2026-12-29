'use strict';
const { EventTarget, Event, defineEventHandler, kTrustEvent } = require('internal/event_target');
const { codes: { ERR_ILLEGAL_CONSTRUCTOR, ERR_INTERNAL_ASSERTION, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_MISSING_ARGS, ERR_PERFORMANCE_INVALID_TIMESTAMP, ERR_PERFORMANCE_MEASURE_INVALID_OPTIONS } } = require('internal/errors');
const { validateFunction, validateObject, validateString, validateNumber, validateThisInternalField } = require('internal/validators');
const { customInspectSymbol, tooDeep } = require('internal/util');
const DOMException = require('internal/domexception');
const { isHistogram, createHistogram, createSlidingWindowHistogram, importHistogram, monitorEventLoopDelay } = require('internal/histogram');
const { metrics } = require('internal/loop');
const { PerformanceEntry, PerformanceObserver, PerformanceObserverEntryList, add, clear, detailOf, entriesBy, idl, kCreate, now, report, show, setResourceLimit } = require('internal/perf_observe');


// ---- marks and measures
const markTimes = new Map();
const milestones = ['nodeStart', 'v8Start', 'environment', 'loopStart', 'loopExit', 'bootstrapComplete'];
class PerformanceMark extends PerformanceEntry {
  constructor(name, options = undefined) {
    if (arguments.length === 0) throw new ERR_MISSING_ARGS('name');
    name = `${name}`;
    if (milestones.includes(name)) throw new ERR_INVALID_ARG_VALUE('name', name);
    if (options != null) validateObject(options, 'options');
    const startTime = options?.startTime ?? now();
    validateNumber(startTime, 'startTime');
    if (startTime < 0) throw new ERR_PERFORMANCE_INVALID_TIMESTAMP(startTime);
    markTimes.set(name, startTime);
    const detail = options?.detail;
    super(kCreate, name, 'mark', startTime, 0, detail != null ? structuredClone(detail) : null);
  }
  get detail() { return detailOf(this, 'PerformanceMark'); }
  toJSON() { return { ...super.toJSON(), detail: this.detail }; }
}
class PerformanceMeasure extends PerformanceEntry {
  get detail() { return detailOf(this, 'PerformanceMeasure'); }
  toJSON() { return { ...super.toJSON(), detail: this.detail }; }
}
idl(PerformanceMark, ['detail']);
idl(PerformanceMeasure, ['detail']);

/** The time meant by a number or by the name of a mark or milestone. */
function timeOf(v) {
  if (v === undefined) return undefined;
  if (typeof v === 'number') { if (v < 0) throw new ERR_PERFORMANCE_INVALID_TIMESTAMP(v); return v; }
  v = `${v}`;
  if (milestones.includes(v)) return nodeTiming[v];
  if (!markTimes.has(v)) throw new DOMException(`The "${v}" performance mark has not been set`, 'SyntaxError');
  return markTimes.get(v);
}
function measureRange(options, endMark) {
  const { start, end, duration } = options !== null && typeof options === 'object' ? options : {};
  if (start !== undefined || end !== undefined) {
    if (endMark !== undefined) throw new ERR_PERFORMANCE_MEASURE_INVALID_OPTIONS('endMark must not be specified');
    if (start !== undefined && end !== undefined && duration !== undefined) throw new ERR_PERFORMANCE_MEASURE_INVALID_OPTIONS('Must not have options.start, options.end, and options.duration specified');
    const to = end !== undefined ? timeOf(end) : duration !== undefined ? timeOf(start) + timeOf(duration) : now();
    return [start !== undefined ? timeOf(start) : duration !== undefined ? to - timeOf(duration) : 0, to];
  }
  const to = endMark !== undefined ? timeOf(endMark) : now();
  return [typeof options === 'string' ? timeOf(options) : 0, to];
}

// ---- resource timing
/** Where each attribute of a resource entry is found in the timing info that fetch hands over. */
const resourceTimes = {
  initiatorType: (t, d) => d.initiatorType,
  workerStart: (t) => t.finalServiceWorkerStartTime, redirectStart: (t) => t.redirectStartTime, redirectEnd: (t) => t.redirectEndTime,
  fetchStart: (t) => t.postRedirectStartTime,
  domainLookupStart: (t) => t.finalConnectionTimingInfo?.domainLookupStartTime, domainLookupEnd: (t) => t.finalConnectionTimingInfo?.domainLookupEndTime,
  connectStart: (t) => t.finalConnectionTimingInfo?.connectionStartTime, connectEnd: (t) => t.finalConnectionTimingInfo?.connectionEndTime,
  secureConnectionStart: (t) => t.finalConnectionTimingInfo?.secureConnectionStartTime,
  nextHopProtocol: (t) => t.finalConnectionTimingInfo?.ALPNNegotiatedProtocol,
  requestStart: (t) => t.finalNetworkRequestStartTime, finalResponseHeadersStart: (t) => t.finalNetworkResponseStartTime,
  firstInterimResponseStart: (t) => t.firstInterimNetworkResponseStartTime ?? 0,
  responseStart: (t) => t.firstInterimNetworkResponseStartTime || t.finalNetworkResponseStartTime, responseEnd: (t) => t.endTime,
  encodedBodySize: (t) => t.encodedBodySize, decodedBodySize: (t) => t.decodedBodySize,
  transferSize: (t, d) => (d.cacheMode === 'local' ? 0 : d.cacheMode === 'validated' ? 300 : t.encodedBodySize + 300),
  deliveryType: (t, d) => d.deliveryType, responseStatus: (t, d) => d.responseStatus,
  renderBlockingStatus: (t) => (t.renderBlocking === true ? 'blocking' : 'non-blocking'),
  contentType: (t, d) => d.bodyInfo?.contentType ?? '', contentEncoding: (t, d) => d.bodyInfo?.contentEncoding ?? '',
};
const resourceNames = Object.keys(resourceTimes);
// JSON has them in another order
const namesInJson = new Set(['initiatorType', 'nextHopProtocol', ...resourceNames.slice(0, resourceNames.indexOf('encodedBodySize')), 'transferSize', ...resourceNames]);
class PerformanceResourceTiming extends PerformanceEntry {
  get name() { return super.name; }
  get startTime() { return super.startTime; }
  get duration() { return super.duration; }
}
for (const name of resourceNames) {
  const read = resourceTimes[name];
  const { get } = Object.getOwnPropertyDescriptor({ get [name]() { const detail = detailOf(this, 'PerformanceResourceTiming'); return read(detail.timing, detail); } }, name);
  Object.defineProperty(PerformanceResourceTiming.prototype, name, { __proto__: null, configurable: true, enumerable: true, get });
}
PerformanceResourceTiming.prototype.toJSON = function toJSON() {
  const out = PerformanceEntry.prototype.toJSON.call(this);
  for (const name of namesInJson) out[name] = this[name];
  return out;
};
idl(PerformanceResourceTiming, ['toJSON']);
function markResourceTiming(timing, requestedUrl, initiatorType, global, cacheMode = '', bodyInfo, responseStatus, deliveryType = '') {
  if (cacheMode !== '' && cacheMode !== 'local') throw new ERR_INTERNAL_ASSERTION("cache must be an empty string or 'local'");
  const entry = new PerformanceResourceTiming(kCreate, requestedUrl, 'resource', timing.startTime, timing.endTime - timing.startTime, { timing, initiatorType, cacheMode, bodyInfo, responseStatus, deliveryType });
  add(entry, () => performance.dispatchEvent(new Event('resourcetimingbufferfull', { [kTrustEvent]: true })));
  return entry;
}

// ---- the process and its event loop
class PerformanceNodeTiming {
  constructor() {
    // The engine is running before our first line, so these milestones lie closer together than Node's.
    const since = (key) => () => (metrics[key] === 0 ? -1 : metrics[key] / 1e6 - metrics.origin / 1e6);
    const loop = (convert) => () => ({ loopCount: convert(metrics.turns), events: convert(metrics.events), eventsWaiting: convert(metrics.waiting) });
    const getters = {
      duration: now, nodeStart: since('first'), v8Start: since('loaded'), environment: since('environment'), loopStart: since('start'), loopExit: since('exit'),
      bootstrapComplete: since('ready'), idleTime: () => metrics.idle / 1e6, uvMetricsInfo: loop(Number), uvMetricsInfoBigInt: loop(BigInt),
    };
    for (const [name, value] of [['name', 'node'], ['entryType', 'node'], ['startTime', 0]]) Object.defineProperty(this, name, { __proto__: null, enumerable: true, configurable: true, value });
    for (const name of Object.keys(getters)) Object.defineProperty(this, name, { __proto__: null, enumerable: name !== 'uvMetricsInfoBigInt', configurable: true, get: getters[name] });
  }
  [customInspectSymbol](depth, options) { return depth < 0 ? this : show('PerformanceNodeTiming', this.toJSON(), depth, options); }
  toJSON() {
    const { name, entryType, startTime, duration, nodeStart, v8Start, bootstrapComplete, environment, loopStart, loopExit, idleTime } = this;
    return { name, entryType, startTime, duration, nodeStart, v8Start, bootstrapComplete, environment, loopStart, loopExit, idleTime };
  }
}
Object.setPrototypeOf(PerformanceNodeTiming.prototype, PerformanceEntry.prototype);
const nodeTiming = new PerformanceNodeTiming();

function eventLoopUtilization(util1, util2) { return require('internal/loop').utilization(metrics.mirror, util1, util2); }

/** Wraps a function so that each call makes a 'function' entry, and a value in `histogram`. */
function timerify(fn, options = {}) {
  validateFunction(fn, 'fn');
  validateObject(options, 'options');
  const { histogram } = options;
  if (histogram !== undefined && (!isHistogram(histogram) || typeof histogram.record !== 'function')) throw new ERR_INVALID_ARG_TYPE('options.histogram', 'RecordableHistogram', histogram);
  const done = (start, args) => {
    const duration = now() - start;
    histogram?.record(Math.ceil(duration * 1e6));
    report('function', fn.name, start, args, args, duration);
  };
  function timerified(...args) {
    const start = now();
    const result = new.target ? Reflect.construct(fn, args, fn) : Reflect.apply(fn, this, args);
    if (!new.target && typeof result?.finally === 'function') return result.finally(() => done(start, args));
    done(start, args);
    return result;
  }
  const visible = (value) => ({ __proto__: null, configurable: false, enumerable: true, value });
  return Object.defineProperties(timerified, { length: visible(fn.length), name: visible(`timerified ${fn.name}`) });
}

// ---- performance itself
const kBrand = Symbol('performance');
const brand = (self) => validateThisInternalField(self, kBrand, 'Performance');
const text = (v) => (v === undefined ? undefined : `${v}`);
class Performance extends EventTarget {
  constructor(key = undefined) { if (key !== kCreate) throw new ERR_ILLEGAL_CONSTRUCTOR(); super(); Object.defineProperty(this, kBrand, { __proto__: null, value: true }); }
  clearMarks(name = undefined) {
    brand(this);
    name = text(name);
    if (milestones.includes(name)) throw new ERR_INVALID_ARG_VALUE('name', name);
    if (name === undefined) markTimes.clear(); else markTimes.delete(name);
    clear('mark', name);
  }
  clearMeasures(name = undefined) { brand(this); clear('measure', text(name)); }
  clearResourceTimings(name = undefined) { brand(this); clear('resource', text(name)); }
  getEntries() { brand(this); return entriesBy(); }
  getEntriesByName(name, type = undefined) { brand(this); if (arguments.length === 0) throw new ERR_MISSING_ARGS('name'); return entriesBy(`${name}`, text(type)); }
  getEntriesByType(type) { brand(this); if (arguments.length === 0) throw new ERR_MISSING_ARGS('type'); return entriesBy(undefined, `${type}`); }
  mark(name, options = {}) {
    brand(this);
    if (arguments.length === 0) throw new ERR_MISSING_ARGS('name');
    const mark = new PerformanceMark(name, options);
    add(mark);
    return mark;
  }
  measure(name, startOrMeasureOptions = {}, endMark = undefined) {
    brand(this);
    if (arguments.length === 0) throw new ERR_MISSING_ARGS('name');
    validateString(name, 'name');
    const [start, end] = measureRange(startOrMeasureOptions, endMark);
    const detail = startOrMeasureOptions?.detail;
    const measure = new PerformanceMeasure(kCreate, name, 'measure', start, end - start, detail != null ? structuredClone(detail) : null);
    add(measure);
    return measure;
  }
  now() { brand(this); return now(); }
  setResourceTimingBufferSize(maxSize) {
    brand(this);
    if (arguments.length === 0) throw new ERR_MISSING_ARGS('maxSize');
    if (typeof maxSize === 'bigint' || typeof maxSize === 'symbol') throw Object.assign(new TypeError(`maxSize is a ${typeof maxSize === 'bigint' ? 'BigInt' : 'Symbol'} and cannot be converted to a number.`), { code: 'ERR_INVALID_ARG_TYPE' });
    setResourceLimit(Number(maxSize) >>> 0);
  }
  get timeOrigin() { brand(this); return metrics.epoch; }
  toJSON() { brand(this); return { nodeTiming: this.nodeTiming, timeOrigin: this.timeOrigin, eventLoopUtilization: this.eventLoopUtilization() }; }
  [customInspectSymbol](depth, options) { return depth < 0 ? tooDeep(this, options) : show('Performance', { nodeTiming: this.nodeTiming, timeOrigin: this.timeOrigin }, depth, options); }
}
idl(Performance, ['clearMarks', 'clearMeasures', 'clearResourceTimings', 'getEntries', 'getEntriesByName', 'getEntriesByType', 'mark', 'measure', 'now', 'timeOrigin', 'toJSON', 'setResourceTimingBufferSize']);
for (const [name, value] of Object.entries({ eventLoopUtilization, nodeTiming, markResourceTiming, timerify })) Object.defineProperty(Performance.prototype, name, { __proto__: null, configurable: true, enumerable: false, writable: true, value });
defineEventHandler(Performance.prototype, 'resourcetimingbufferfull');

const performance = new Performance(kCreate);
module.exports = {
  Performance, PerformanceEntry, PerformanceMark, PerformanceMeasure, PerformanceObserver, PerformanceObserverEntryList, PerformanceResourceTiming,
  monitorEventLoopDelay, eventLoopUtilization, timerify, createHistogram, createSlidingWindowHistogram, importHistogram, performance,
};
const constants = {
  NODE_PERFORMANCE_GC_MAJOR: 4, NODE_PERFORMANCE_GC_MINOR: 1, NODE_PERFORMANCE_GC_MINOR_MARK_SWEEP: 2, NODE_PERFORMANCE_GC_INCREMENTAL: 8, NODE_PERFORMANCE_GC_WEAKCB: 16,
  NODE_PERFORMANCE_GC_FLAGS_NO: 0, NODE_PERFORMANCE_GC_FLAGS_CONSTRUCT_RETAINED: 2, NODE_PERFORMANCE_GC_FLAGS_FORCED: 4, NODE_PERFORMANCE_GC_FLAGS_SYNCHRONOUS_PHANTOM_PROCESSING: 8,
  NODE_PERFORMANCE_GC_FLAGS_ALL_AVAILABLE_GARBAGE: 16, NODE_PERFORMANCE_GC_FLAGS_ALL_EXTERNAL_MEMORY: 32, NODE_PERFORMANCE_GC_FLAGS_SCHEDULE_IDLE: 64,
};
// those of Node's own bindings
for (const [prefix, names] of [['ENTRY_TYPE', 'GC HTTP HTTP2 NET DNS QUIC'], ['MILESTONE', 'TIME_ORIGIN_TIMESTAMP TIME_ORIGIN ENVIRONMENT NODE_START V8_START LOOP_START LOOP_EXIT BOOTSTRAP_COMPLETE']]) {
  names.split(' ').forEach((name, value) => Object.defineProperty(constants, `NODE_PERFORMANCE_${prefix}_${name}`, { __proto__: null, value, enumerable: false }));
}
for (const name of Object.keys(constants)) Object.defineProperty(constants, name, { writable: false, configurable: false });
Object.defineProperty(module.exports, 'constants', { __proto__: null, configurable: false, enumerable: true, value: constants });
