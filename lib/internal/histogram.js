'use strict';
// The histogram classes of perf_hooks around the numbers in histogram_data.js.
const { codes: { ERR_ILLEGAL_CONSTRUCTOR, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_INVALID_THIS, ERR_OUT_OF_RANGE } } = require('internal/errors');
const { validateArray, validateBoolean, validateInteger, validateNumber, validateObject, validateOneOf } = require('internal/validators');
const { customInspectSymbol } = require('internal/util');
const { HistogramData, SlidingWindow, maxInt64 } = require('internal/histogram_data');
const { markTransferMode, kClone, kDeserialize } = require('internal/worker/js_transferable');

const kData = Symbol('kHandle');
const kCreate = Symbol('kSkipThrow');
const isHistogram = (v) => v?.[kData] !== undefined;
const data = (self, C = Histogram) => {
  if (!isHistogram(self) || C !== Histogram && !(self instanceof C)) throw new ERR_INVALID_THIS(C.name);
  return self[kData];
};
const operand = (other, C = Histogram) => {
  if (!isHistogram(other) || C !== Histogram && !(other instanceof C)) throw new ERR_INVALID_ARG_TYPE('other', C.name, other);
  return other[kData];
};
const between = (v, name, ok, range) => { validateNumber(v, name); if (!ok(v)) throw new ERR_OUT_OF_RANGE(name, range, v); };
const checkPercentile = (v, name = 'percentile') => between(v, name, (v) => v > 0 && v <= 100, '> 0 && <= 100');
function confidenceOf(options) {
  validateObject(options, 'options');
  const { confidence = 0.95 } = options;
  between(confidence, 'options.confidence', (v) => v > 0 && v < 1, '> 0 && < 1');
  return confidence;
}
const record = (names, values) => { const out = { __proto__: null }; names.forEach((name, i) => { out[name] = values[i]; }); return out; };

// Numbers that were sent somewhere, so that a message arriving in this same thread finds them.
let home; // the name of this thread, once one was sent
const hereName = () => (home ??= `${process.hrtime.bigint()}-${Math.random()}`), shared = new Map(), ids = new WeakMap();
const gone = new FinalizationRegistry((id) => { shared.delete(id); });
require('internal/moment').holds({ forget() { home = undefined; } });
function idOf(numbers) {
  let id = ids.get(numbers);
  if (id === undefined) { ids.set(numbers, id = ids.nextId = (ids.nextId ?? 0) + 1); shared.set(id, new WeakRef(numbers)); gone.register(numbers, id); }
  return id;
}

class Histogram {
  constructor(key, numbers) { if (key !== kCreate) throw new ERR_ILLEGAL_CONSTRUCTOR(); this[kData] = numbers; markTransferMode(this, true, false); }
  [customInspectSymbol](depth, options) {
    if (depth < 0) return this;
    const { min, max, mean, exceeds, stddev, skewness, kurtosis, count, percentiles } = this;
    return `Histogram ${require('internal/inspect').inspect({ min, max, mean, exceeds, stddev, skewness, kurtosis, count, percentiles }, { ...options, depth: options.depth == null ? null : options.depth - 1 })}`;
  }
  get count() { return data(this).count(); }
  get countBigInt() { return data(this).countBigInt(); }
  get min() { return data(this).min(); }
  get minBigInt() { return data(this).minBigInt(); }
  get max() { return data(this).max(); }
  get maxBigInt() { return data(this).maxBigInt(); }
  get mean() { return data(this).mean(); }
  get stddev() { return data(this).stddev(); }
  get skewness() { return data(this).skewness(); }
  get kurtosis() { return data(this).kurtosis(); }
  get exceeds() { return data(this).exceeded; }
  get exceedsBigInt() { return BigInt(data(this).exceeded); }
  get resetCount() { return data(this).resets; }
  get ewmaMean() { return data(this).ewmaMean(); }
  get ewmaStddev() { return data(this).ewmaStddev(); }
  get ewmaErrorRate() { return data(this).ewmaErrorRate(); }
  get percentiles() { return data(this).percentiles((v) => v); }
  get percentilesBigInt() { return data(this).percentiles(BigInt); }
  cdf(value) { const d = data(this); validateNumber(value, 'value'); return d.cdf(value); }
  ccdf(value) { const d = data(this); validateNumber(value, 'value'); return 1 - d.cdf(value); }
  countAt(value) { const d = data(this); validateNumber(value, 'value'); return d.countAt(value); }
  percentile(percentile) { const d = data(this); checkPercentile(percentile); return d.percentile(percentile); }
  percentileBigInt(percentile) { const d = data(this); checkPercentile(percentile); return d.percentileBigInt(percentile); }
  percentilesAt(percentiles) {
    const d = data(this);
    validateArray(percentiles, 'percentiles');
    for (let i = 0; i < percentiles.length; i++) checkPercentile(percentiles[i], `percentiles[${i}]`);
    return new Map([...percentiles].sort((a, b) => a - b).map((p) => [p, d.percentile(p)]));
  }
  percentileCI(percentile, options = {}) { const d = data(this); checkPercentile(percentile); return record(['value', 'lower', 'upper'], d.percentileCI(percentile, confidenceOf(options))); }
  meanCI(options = {}) { const d = data(this); return record(['mean', 'lower', 'upper'], d.meanCI(confidenceOf(options))); }
  burnRate(sloTarget) { const d = data(this); between(sloTarget, 'sloTarget', (v) => v > 0 && v < 1, '> 0 && < 1'); return d.ewmaErrorRate() / (1 - sloTarget); }
  ksTest(other) { return data(this).ksTest(operand(other)); }
  cohensD(other) { return data(this).cohensD(operand(other)); }
  cliffsD(other) { return data(this).cliffsD(operand(other)); }
  mannWhitneyTest(other) { return record(['uStatistic', 'zScore', 'pValue'], data(this).mannWhitneyTest(operand(other))); }
  welchTest(other, options = {}) {
    const [t, freedom, p, lower, upper] = [data(this), operand(other)].reduce((a, b) => a.welchTest(b, confidenceOf(options)));
    return record(['tStatistic', 'degreesOfFreedom', 'pValue', 'confidenceInterval'], [t, freedom, p, record(['lower', 'upper'], [lower, upper])]);
  }
  linearBuckets(stepSize) { const d = data(this); validateInteger(stepSize, 'stepSize', 1); return d.linearBuckets(stepSize); }
  logBuckets(firstBucket, base) {
    const d = data(this);
    validateInteger(firstBucket, 'firstBucket', 1);
    validateNumber(base, 'base');
    if (base <= 1) throw new ERR_OUT_OF_RANGE('base', '> 1', base);
    return d.logBuckets(firstBucket, base);
  }
  qrde(options = {}) {
    const d = data(this);
    validateObject(options, 'options');
    const { bins, probabilities, dequantize = 'hdr', cache = false } = options;
    if (bins !== undefined && probabilities !== undefined) throw new ERR_INVALID_ARG_VALUE('options', options, '"bins" and "probabilities" are mutually exclusive');
    let bounds;
    if (probabilities === undefined) {
      const n = bins ?? 100;
      validateInteger(n, 'options.bins', 1, 1000);
      bounds = Float64Array.from({ length: n + 1 }, (_, i) => i / n);
    } else {
      const name = 'options.probabilities', { length } = validateArray(probabilities, name, 2) ?? probabilities;
      if (length > 1001) throw new ERR_OUT_OF_RANGE(`${name}.length`, '>= 2 && <= 1001', length);
      bounds = new Float64Array(length);
      for (let i = 0; i < length; i++) {
        validateNumber(probabilities[i], `${name}[${i}]`, 0, 1);
        if (i > 0 && probabilities[i] <= bounds[i - 1]) throw new ERR_INVALID_ARG_VALUE(name, probabilities, 'must be strictly increasing');
        bounds[i] = probabilities[i];
      }
      if (bounds[0] !== 0 || bounds[length - 1] !== 1) throw new ERR_INVALID_ARG_VALUE(name, probabilities, 'must start with 0 and end with 1');
    }
    validateOneOf(dequantize, 'options.dequantize', ['none', 'hdr', 'all']);
    // Taking the buckets is cheap here, so there is nothing for `cache` to keep.
    validateBoolean(cache, 'options.cache');
    let upTo = 0;
    const buckets = d.used().map((i) => ({ value: d.median(i), width: d.width(i), count: d.counts.get(i), upTo: (upTo += d.counts.get(i)), after: 0 }));
    for (let i = buckets.length - 2; i >= 0; i--) buckets[i].after = buckets[i + 1].after + buckets[i + 1].count;
    const count = d.countBigInt();
    const spread = (b) => b.count > 1 && (dequantize === 'all' || dequantize === 'hdr' && b.width > 1);
    return new Promise((resolve) => { setImmediate(() => resolve({ __proto__: null, probabilities: bounds, ...require('internal/histogram_stats').qrde(buckets, upTo, bounds, spread), count, bucketCount: buckets.length, dequantize })); });
  }
  export() { return data(this).export(); }
  reset() { data(this).reset(); }
  snapshot() { return new Histogram(kCreate, data(this).snapshot()); }
  diff(other) { return new Histogram(kCreate, data(this).diff(operand(other))); }
  // In this thread a copy shares the numbers: what one side records, the other one sees.
  [kClone]() { return { data: { home: hereName(), id: idOf(this[kData]), copy: this[kData].export() }, deserializeInfo: 'internal/histogram:ClonedHistogram' }; }
  [kDeserialize]({ home: from, id, copy }) { this[kData] = (from === home ? shared.get(id)?.deref() : undefined) ?? HistogramData.import(copy); }
  toJSON() {
    const { count, min, max, mean, exceeds, stddev, skewness, kurtosis, ewmaMean, ewmaStddev, ewmaErrorRate, percentiles } = this;
    return { count, min, max, mean, exceeds, stddev, skewness, kurtosis, ewmaMean, ewmaStddev, ewmaErrorRate, percentiles: Object.fromEntries(percentiles) };
  }
}
class RecordableHistogram extends Histogram {
  record(val) { const d = data(this, RecordableHistogram); if (typeof val !== 'bigint') validateInteger(val, 'val', 0); d.record(val); }
  recordDelta() { data(this, RecordableHistogram).recordDelta(); }
  recordCorrected(val, expectedInterval) {
    const d = data(this, RecordableHistogram);
    if (typeof val !== 'bigint') { validateInteger(val, 'val', 0); validateInteger(expectedInterval, 'expectedInterval', 1); }
    else if (typeof expectedInterval !== 'bigint') throw new ERR_INVALID_ARG_TYPE('expectedInterval', 'bigint', expectedInterval);
    d.recordCorrected(val, expectedInterval);
  }
  add(other) { data(this, RecordableHistogram).add(operand(other, RecordableHistogram)); }
  subtract(other) { data(this, RecordableHistogram).subtract(operand(other, RecordableHistogram)); }
  [kClone]() { return { ...super[kClone](), deserializeInfo: 'internal/histogram:ClonedRecordableHistogram' }; }
}
class SlidingWindowHistogram {
  #window;
  constructor(key, window) { if (key !== kCreate) throw new ERR_ILLEGAL_CONSTRUCTOR(); this.#window = window; markTransferMode(this, false, false); }
  static #of(self) { if (self === null || typeof self !== 'object' || !(#window in self)) throw new ERR_INVALID_THIS('SlidingWindowHistogram'); return self.#window; }
  record(val) { const w = SlidingWindowHistogram.#of(this); if (typeof val !== 'bigint') validateInteger(val, 'val', 0); w.record(val); }
  snapshot() { return new Histogram(kCreate, SlidingWindowHistogram.#of(this).snapshot()); }
  reset() { SlidingWindowHistogram.#of(this).reset(); }
}

function validateLimits(lowest, highest, figures) {
  for (const [name, v] of [['options.lowest', lowest], ['options.highest', highest]]) {
    if (typeof v !== 'bigint') validateInteger(v, name, 1);
    else if (v < 1n || v > maxInt64) throw new ERR_OUT_OF_RANGE(name, `>= 1n && <= ${maxInt64}n`, v);
  }
  const least = 2n * BigInt(lowest);
  if (BigInt(highest) < least) throw new ERR_OUT_OF_RANGE('options.highest', `>= 2 * options.lowest (${least}n)`, highest);
  validateInteger(figures, 'options.figures', 1, 5);
}
function createHistogram(options = {}) {
  validateObject(options, 'options');
  const { lowest = 1, highest = Number.MAX_SAFE_INTEGER, figures = 3, halfLife = 0, threshold = 0 } = options;
  validateLimits(lowest, highest, figures);
  between(halfLife, 'options.halfLife', (v) => !(v < 0), '>= 0');
  between(threshold, 'options.threshold', (v) => !(v < 0), '>= 0');
  return new RecordableHistogram(kCreate, new HistogramData(lowest, highest, figures, halfLife, threshold));
}
function createSlidingWindowHistogram(options) {
  validateObject(options, 'options');
  const { chunks, chunkDuration, recordsPerChunk, lowest = 1, highest = Number.MAX_SAFE_INTEGER, figures = 3 } = options;
  validateInteger(chunks, 'options.chunks', 1, 1024);
  validateLimits(lowest, highest, figures);
  const timed = chunkDuration !== undefined;
  if (timed === (recordsPerChunk !== undefined)) throw new ERR_INVALID_ARG_VALUE('options', options, 'must specify exactly one of "chunkDuration" or "recordsPerChunk"');
  if (timed) validateInteger(chunkDuration, 'options.chunkDuration', 1, 18_446_744_073_709);
  else validateInteger(recordsPerChunk, 'options.recordsPerChunk', 1);
  return new SlidingWindowHistogram(kCreate, new SlidingWindow([lowest, highest, figures], chunks, timed, timed ? chunkDuration * 1e6 : recordsPerChunk));
}
function importHistogram(bytes) {
  if (sys.kindOf(bytes) !== 'Uint8Array') throw new ERR_INVALID_ARG_TYPE('data', 'Uint8Array', bytes);
  return new RecordableHistogram(kCreate, HistogramData.import(bytes));
}

/** The delay of the event loop: how late a timer is, or how long each turn takes besides waiting. */
class ELDHistogram extends Histogram {
  #start; #stop = null;
  constructor(key, numbers, start) { super(key, numbers); this.#start = start; }
  static #check(self) { if (self === null || typeof self !== 'object' || !(#start in self)) throw new ERR_INVALID_THIS('ELDHistogram'); }
  enable() {
    ELDHistogram.#check(this);
    if (this.#stop !== null) return false;
    this.#stop = this.#start(this[kData]);
    return true;
  }
  disable() {
    ELDHistogram.#check(this);
    if (this.#stop === null) return false;
    this.#stop();
    this.#stop = null;
    return true;
  }
  [Symbol.dispose]() { this.disable(); }
}
function monitorEventLoopDelay(options = {}) {
  validateObject(options, 'options');
  const { samplePerIteration = false, resolution = 10 } = options;
  validateBoolean(samplePerIteration, 'options.samplePerIteration');
  validateInteger(resolution, 'options.resolution', 1);
  const { lowest = samplePerIteration ? 1 : 1000, highest = maxInt64, figures = 3 } = options;
  validateLimits(lowest, highest, figures);
  const start = samplePerIteration ? (numbers) => require('internal/loop').onIteration((ns) => numbers.record(Math.max(1, Math.round(ns)))) : (numbers) => {
    // setInterval() takes no more than 2^31 - 1 ms; a longer wait is made of several.
    const most = 2 ** 31 - 1;
    let left = resolution, timer;
    const wait = () => { timer = setTimeout(() => { left -= most; if (left <= 0) { numbers.recordDelta(); left = resolution; } wait(); }, Math.min(left, most)).unref(); };
    wait();
    return () => clearTimeout(timer);
  };
  return new ELDHistogram(kCreate, new HistogramData(lowest, highest, figures), start);
}
function ClonedHistogram() { return new Histogram(kCreate); }
ClonedHistogram.prototype = Histogram.prototype;
function ClonedRecordableHistogram() { return new RecordableHistogram(kCreate); }
ClonedRecordableHistogram.prototype = RecordableHistogram.prototype;
module.exports = { Histogram, RecordableHistogram, ClonedHistogram, ClonedRecordableHistogram, isHistogram, createHistogram, createSlidingWindowHistogram, importHistogram, monitorEventLoopDelay };
