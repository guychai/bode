'use strict';
// The numbers behind the perf_hooks histograms: an HDR histogram. Values fall into buckets whose
// width grows with the value, so that `figures` significant digits are always kept. Counts are kept
// only for buckets that hold something: most histograms use few of their tens of thousands.
const { binomialCdf, normalCdf, studentCdf, studentUpperQuantile } = require('internal/histogram_stats');

const coded = (Type, code, message) => Object.assign(new Type(message), { code });
const badValue = (message) => coded(TypeError, 'ERR_INVALID_ARG_VALUE', message);
const outOfRange = (message) => coded(RangeError, 'ERR_OUT_OF_RANGE', message);

const maxInt64 = 2n ** 63n - 1n;
const two63 = 2 ** 63;
const { MAX_SAFE_INTEGER } = Number;
/** A BigInt as a number when no digit is lost. */
const plain = (v) => (typeof v === 'bigint' && v <= MAX_SAFE_INTEGER && v >= -MAX_SAFE_INTEGER ? Number(v) : v);
const bitLength = (v) => (v < 4294967296 ? 32 - Math.clz32(v) : 64 - Math.clz32(Math.floor(v / 4294967296)));
const int64 = (v, message) => { if (typeof v === 'bigint' && (v < 0n || v > maxInt64)) throw outOfRange(message); return plain(v); };

class HistogramData {
  constructor(lowest, highest, figures, halfLife = 0, threshold = 0) {
    this.lowest = plain(lowest);
    this.highest = plain(highest);
    this.figures = figures;
    // Buckets come in groups of `half`; the width doubles from one group to the next.
    this.magnitude = Math.ceil(Math.log(2 * 10 ** figures) / Math.log(2));
    this.unit = Math.trunc(Math.log(Number(lowest)) / Math.log(2));
    this.half = 2 ** (this.magnitude - 1);
    if (!(this.lowest >= 1) || !(figures >= 1 && figures <= 5) || BigInt(lowest) > BigInt(highest) / 2n || this.unit + this.magnitude > 62) throw badValue('Invalid histogram options');
    let groups = 1;
    for (let end = 2n ** BigInt(this.magnitude + this.unit); end <= BigInt(highest); end *= 2n) { groups++; if (end > maxInt64 / 2n) break; }
    this.length = (groups + 1) * this.half;
    this.offset = 0; // only for imported data: how far the counts are rotated
    this.ratio = 1;
    this.alpha = halfLife > 0 ? 1 - Math.exp(-Math.log(2) / halfLife) : 0;
    this.threshold = Math.trunc(threshold);
    this.resets = -1;
    this.reset();
  }
  reset() {
    this.counts = new Map(); // bucket index -> count
    this.order = []; // the used indexes in order, or null when that has to be worked out again
    this.total = 0;
    this.smallest = null; // the smallest value above zero
    this.largest = 0;
    this.resets++;
    this.exceeded = 0;
    this.previous = 0;
    this.ewma = null; // { mean, variance, errorRate } once there is a value
  }

  // ---- buckets
  index(v) {
    let shift = 0;
    // The top 18 bits decide, so the low ones of a large BigInt can go before it becomes a number.
    if (typeof v === 'bigint') { if (v > MAX_SAFE_INTEGER) { v >>= 20n; shift = 20; } v = Number(v); }
    const group = Math.max(bitLength(v) + shift, this.magnitude + this.unit) - this.unit - this.magnitude;
    return group * this.half + Math.floor(v / 2 ** (group + this.unit - shift));
  }
  /** The width of a bucket; as its lowest value, always exact as a number. */
  width(i) { return 2 ** (Math.max(Math.floor(i / this.half) - 1, 0) + this.unit); }
  low(i) { const group = Math.max(Math.floor(i / this.half) - 1, 0); return (i - group * this.half) * 2 ** (group + this.unit); }
  high(i) { return this.low(i) + this.width(i) - 1; }
  highBigInt(i) { return BigInt(this.low(i)) + BigInt(this.width(i)) - 1n; }
  median(i) { return this.low(i) + Math.floor(this.width(i) / 2); }
  /** The used buckets, lowest first. */
  used() { return this.order ??= [...this.counts.keys()].sort((a, b) => a - b); }

  // ---- recording
  put(value, count) {
    if (value > this.highest) return false;
    const i = this.index(value);
    if (i >= this.length) return false;
    const old = this.counts.get(i);
    if (old === undefined) {
      if (this.order !== null && (this.order.length === 0 || this.order[this.order.length - 1] < i)) this.order.push(i); else this.order = null;
    }
    this.counts.set(i, (old ?? 0) + count);
    this.total += count;
    if (value > this.largest) this.largest = value;
    if (value != 0 && (this.smallest === null || value < this.smallest)) this.smallest = value; // eslint-disable-line eqeqeq
    return true;
  }
  record(value) {
    value = int64(value, 'value is out of range');
    if (this.put(value, 1)) this.average(Number(value)); else this.exceeded++;
  }
  /** Also records the values that a stall of `value` kept from being measured every `interval`. */
  recordCorrected(value, interval) {
    value = int64(value, 'value is out of range');
    interval = int64(interval, 'expected_interval is out of range');
    if (interval < 1) throw outOfRange('expected_interval is out of range');
    if (typeof value !== typeof interval) { value = BigInt(value); interval = BigInt(interval); }
    if (!this.put(value, 1)) { this.exceeded++; return; }
    if (value > interval) for (let v = value - interval; v >= interval; v -= interval) this.put(v, 1);
    this.average(Number(value));
  }
  /** Records the nanoseconds since the last call; the first one only starts the clock. */
  recordDelta() {
    const time = sys.hrtime();
    if (this.previous > 0) this.record(Math.max(0, Math.round(time - this.previous)));
    this.previous = time;
  }
  /** Exponentially weighted averages, when a half-life is set. */
  average(value) {
    if (this.alpha <= 0) return;
    const over = this.threshold > 0 && value > this.threshold ? 1 : 0;
    if (this.ewma === null) { this.ewma = { mean: value, variance: 0, errorRate: over }; return; }
    const e = this.ewma, diff = value - e.mean;
    e.mean += this.alpha * diff;
    e.variance = (1 - this.alpha) * (e.variance + this.alpha * diff * diff);
    if (this.threshold > 0) e.errorRate += this.alpha * (over - e.errorRate);
  }
  ewmaMean() { return this.ewma?.mean ?? 0; }
  ewmaStddev() { return Math.sqrt(this.ewma?.variance ?? 0); }
  ewmaErrorRate() { return this.ewma?.errorRate ?? 0; }

  // ---- combining
  add(other) {
    this.exceeded += other.exceeded;
    if (other.previous > this.previous) this.previous = other.previous;
    for (const [i, count] of other.used().map((i) => [i, other.counts.get(i)])) this.put(other.low(i), count);
  }
  subtract(other) {
    for (const i of this.used()) {
      const left = this.counts.get(i) - (other.counts.get(i) ?? 0);
      if (left > 0) this.counts.set(i, left); else this.counts.delete(i);
    }
    this.recount();
    this.resets++;
    this.exceeded = Math.max(0, this.exceeded - other.exceeded);
  }
  /** Works out the total, smallest and largest from the counts. */
  recount() {
    this.order = null;
    const used = this.used();
    this.total = 0;
    for (const i of used) this.total += this.counts.get(i);
    const first = used[0] === 0 ? used[1] : used[0];
    this.smallest = first === undefined ? null : this.low(first);
    this.largest = used.length === 0 ? 0 : plain(this.highBigInt(used[used.length - 1]));
  }
  empty() { const h = new HistogramData(this.lowest, this.highest, this.figures); h.offset = this.offset; h.ratio = this.ratio; return h; }
  snapshot() {
    const h = Object.assign(Object.create(HistogramData.prototype), this);
    h.counts = new Map(this.counts);
    h.order = null;
    h.ewma = this.ewma && { ...this.ewma };
    return h;
  }
  /** What was recorded after the earlier snapshot `other`. */
  diff(other) {
    if (['lowest', 'highest', 'figures', 'offset'].some((k) => this[k] !== other[k])) throw badValue('other must have the same configuration as the histogram');
    if (this.resets !== other.resets) throw coded(Error, 'ERR_INVALID_STATE', 'Values were removed from the histogram after other was taken');
    const h = this.empty();
    h.exceeded = this.exceeded - other.exceeded;
    h.counts = new Map(this.counts);
    for (const [i, count] of other.counts) {
      const left = (this.counts.get(i) ?? 0) - count;
      if (left < 0) h.exceeded = -1; else if (left === 0) h.counts.delete(i); else h.counts.set(i, left);
    }
    if (h.exceeded < 0) throw badValue('other contains values that are not in the histogram');
    h.recount();
    return h;
  }

  // ---- reading
  count() { return this.total; }
  countBigInt() {
    if (this.total <= MAX_SAFE_INTEGER) return BigInt(this.total);
    let sum = 0n;
    for (const count of this.counts.values()) sum += BigInt(count);
    return sum;
  }
  minBigInt() { return this.total === 0 || this.smallest === null && !this.counts.has(0) ? maxInt64 : this.counts.has(0) ? 0n : BigInt(this.low(this.index(this.smallest))); }
  min() { return Number(this.minBigInt()); }
  maxBigInt() { return this.largest === 0 ? 0n : this.highBigInt(this.index(this.largest)); }
  max() { return Number(this.maxBigInt()); }
  /** The sum of count * f(middle of the bucket). */
  sum(f) { let sum = 0; for (const i of this.used()) sum += this.counts.get(i) * f(this.median(i)); return sum; }
  mean() { return this.total === 0 ? NaN : this.sum((v) => v) / this.total; }
  variance() { const mean = this.mean(); return this.sum((v) => (v - mean) * (v - mean)) / this.total; }
  stddev() { return Math.sqrt(this.variance()); }
  /** The variance of the population the values are a sample of. */
  sampleVariance() { return this.variance() * this.total / (this.total - 1); }
  skewness() {
    const variance = this.variance();
    if (this.total < 3 || variance === 0) return 0;
    const mean = this.mean();
    return this.sum((v) => (v - mean) ** 3) / this.total / (variance * Math.sqrt(variance));
  }
  kurtosis() {
    const variance = this.variance();
    if (this.total < 4 || variance === 0) return 0;
    const mean = this.mean();
    return this.sum((v) => (v - mean) ** 4) / this.total / (variance * variance) - 3;
  }
  cdf(value) {
    if (this.total === 0) return 0;
    const last = value > 0 ? value >= two63 ? Infinity : this.index(Math.trunc(value)) : 0;
    let sum = 0;
    for (const i of this.used()) { if (i > last) break; sum += this.counts.get(i); }
    return sum / this.total;
  }
  countAt(value) { return value > -1 && value < two63 ? this.counts.get(this.index(Math.trunc(Math.abs(value)))) ?? 0 : 0; }
  /** The bucket at which the running count reaches a percentile. */
  bucketAt(percentile) {
    const target = Math.min(Math.max(Math.floor(percentile / 100 * this.total + 0.5), 1), this.total);
    let sum = 0;
    for (const i of this.used()) if ((sum += this.counts.get(i)) >= target) return i;
    return undefined;
  }
  percentileBigInt(percentile) { const i = this.bucketAt(percentile); return i === undefined ? 0n : percentile === 0 ? BigInt(this.low(i)) : this.highBigInt(i); }
  percentile(percentile) { return Number(this.percentileBigInt(percentile)); }
  /** Steps through the distribution, halving the distance to 100% as it goes. */
  percentiles(convert) {
    const out = new Map();
    const used = this.used();
    let sum = 0, next = 0, value = 0;
    for (const i of used) {
      sum += this.counts.get(i);
      value = this.low(i);
      while (next <= 100 * sum / this.total) {
        out.set(next, convert(value));
        if (i === used[used.length - 1]) break;
        next += 100 / 2 ** (Math.trunc(Math.log(100 / (100 - next)) / Math.log(2)) + 1);
      }
    }
    return out.set(100, convert(value));
  }
  /** Counts per step of the value axis; `advance` gives the end of the next step. */
  steps(level, advance) {
    const out = new Map();
    const lowOf = (v) => this.low(this.index(v >= two63 ? maxInt64 : v));
    let edge = lowOf(level), i = -1, value = 0, sum = 0;
    while (sum < this.total || i < this.length && this.low(i + 1) > edge) {
      let added = 0;
      for (;;) {
        if (value >= edge) {
          if (level >= two63) edge = Infinity; else { level = Math.min(advance(level), two63); edge = lowOf(level); }
          break;
        }
        if (++i >= this.length) break;
        const count = this.counts.get(i) ?? 0;
        value = this.low(i);
        added += count;
        sum += count;
      }
      out.set(value, added);
    }
    return out;
  }
  linearBuckets(step) { return this.steps(step, (level) => level + step); }
  logBuckets(first, base) { base = Math.trunc(base); return this.steps(first, (level) => (base <= 1 ? two63 : level * base)); }

  // ---- statistics
  meanCI(confidence) {
    if (this.total === 0) return [NaN, NaN, NaN];
    const mean = this.mean();
    if (this.total < 2) return [mean, NaN, NaN];
    if (this.variance() === 0) return [mean, mean, mean];
    const margin = studentUpperQuantile((1 - confidence) / 2, this.total - 1) * Math.sqrt(this.sampleVariance() / this.total);
    return [mean, mean - margin, mean + margin];
  }
  percentileCI(percentile, confidence) {
    const value = this.percentile(percentile), n = this.total, p = percentile / 100, tail = (1 - confidence) / 2;
    if (n < 2) return [value, value, value];
    // The first rank in 0..n for which `reached` holds.
    const search = (reached) => { let lo = 0, hi = n + 1; while (lo < hi) { const mid = Math.floor((lo + hi) / 2); if (reached(mid)) hi = mid; else lo = mid + 1; } return lo; };
    const lower = search((k) => binomialCdf(k - 1, n, p) > tail) - 1;
    const upper = Math.min(search((k) => binomialCdf(k - 1, n, p) >= 1 - tail), n);
    return [value, this.percentile(lower / n * 100), this.percentile(upper / n * 100)];
  }
  /** Calls f(count here, count there) for every bucket that either histogram uses. */
  walk(other, f) { for (const i of [...new Set([...this.counts.keys(), ...other.counts.keys()])].sort((a, b) => a - b)) f(this.counts.get(i) ?? 0, other.counts.get(i) ?? 0); }
  ksTest(other) {
    if (this === other || this.total === 0 || other.total === 0) return 0;
    let a = 0, b = 0, most = 0;
    this.walk(other, (m, n) => { a += m; b += n; most = Math.max(most, Math.abs(a / this.total - b / other.total)); });
    return most;
  }
  welchTest(other, confidence) {
    const n1 = this.total, n2 = other.total;
    if (this === other || n1 < 2 || n2 < 2) return [0, 0, 1, 0, 0];
    const e1 = this.sampleVariance() / n1, e2 = other.sampleVariance() / n2, e = e1 + e2;
    if (e === 0) return [0, 0, 1, 0, 0];
    const difference = this.mean() - other.mean();
    const t = difference / Math.sqrt(e);
    const freedom = e * e / (e1 * e1 / (n1 - 1) + e2 * e2 / (n2 - 1));
    const margin = studentUpperQuantile((1 - confidence) / 2, freedom) * Math.sqrt(e);
    return [t, freedom, 2 * studentCdf(-Math.abs(t), freedom), difference - margin, difference + margin];
  }
  /** Pairs in which our value is larger, pairs of equal values, and the correction for ties. */
  pairs(other) {
    let below = 0, larger = 0, equal = 0, ties = 0;
    this.walk(other, (m, n) => { larger += m * below; equal += m * n; below += n; const t = m + n; if (t > 1) ties += t * t * t - t; });
    return { larger, equal, ties };
  }
  mannWhitneyTest(other) {
    const n1 = this.total, n2 = other.total, n = n1 + n2;
    if (this === other || n1 === 0 || n2 === 0) return [0, 0, 1];
    const { larger, equal, ties } = this.pairs(other);
    const u = larger + 0.5 * equal;
    const variance = n1 * n2 / 12 * (n + 1 - ties / (n * (n - 1)));
    if (variance <= 0) return [u, 0, 1];
    const z = (u - n1 * n2 / 2) / Math.sqrt(variance);
    return [u, z, 2 * normalCdf(-Math.abs(z))];
  }
  cohensD(other) {
    const n1 = this.total, n2 = other.total;
    if (this === other || n1 < 2 || n2 < 2) return 0;
    const pooled = Math.sqrt(((n1 - 1) * this.sampleVariance() + (n2 - 1) * other.sampleVariance()) / (n1 + n2 - 2));
    return pooled === 0 ? 0 : (this.mean() - other.mean()) / pooled;
  }
  cliffsD(other) {
    const all = this.total * other.total;
    if (this === other || all === 0) return 0;
    const { larger, equal } = this.pairs(other);
    return (larger - (all - larger - equal)) / all;
  }

  // ---- export and import: a CBOR map with small integer keys, as Node writes it
  export() {
    const bytes = [];
    const head = (major, value) => {
      const v = BigInt(value), first = major << 5;
      if (v < 24n) { bytes.push(first | Number(v)); return; }
      const size = v < 0x100n ? 0 : v < 0x10000n ? 1 : v < 0x100000000n ? 2 : 3;
      bytes.push(first | 24 + size);
      for (let at = (1 << size) - 1; at >= 0; at--) bytes.push(Number(v >> BigInt(at * 8) & 255n));
    };
    const float = (value) => { bytes.push(0xfb, ...new Uint8Array(new Float64Array([value]).buffer).reverse()); };
    const uints = (list) => list.forEach((v, key) => { head(0, key); head(0, v); });
    head(5, this.alpha > 0 ? 12 : 11);
    uints([2, this.lowest, this.highest, this.figures, this.countBigInt(), this.smallest ?? maxInt64, this.largest, this.offset]);
    head(0, 8); float(this.ratio);
    head(0, 9); head(0, this.length);
    head(0, 10); head(4, this.counts.size * 2);
    // Each index is written as its distance from the one before.
    const stored = [...this.counts].map(([i, count]) => [(i - this.offset + this.length) % this.length, count]).sort((a, b) => a[0] - b[0]);
    let last = 0;
    for (const [i, count] of stored) { head(0, i - last); head(0, count); last = i; }
    if (this.alpha > 0) {
      head(0, 11); head(5, 5);
      [this.alpha, this.ewmaMean(), this.ewma?.variance ?? 0, this.ewmaErrorRate()].forEach((v, key) => { head(0, key); float(v); });
      head(0, 4); head(0, this.threshold);
    }
    return new Uint8Array(bytes);
  }
  static import(data) {
    const fail = () => { throw badValue('Invalid histogram export data'); };
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    let at = 0;
    const need = (n) => { n = Number(n); if (n > data.length - at) fail(); at += n; return at - n; };
    const argument = (major) => {
      const byte = data[need(1)], info = byte & 31;
      if (major !== undefined && byte >> 5 !== major) fail();
      if (info < 24) return BigInt(info);
      if (info === 24) return BigInt(data[need(1)]);
      if (info === 25) return BigInt(view.getUint16(need(2)));
      if (info === 26) return BigInt(view.getUint32(need(4)));
      return info === 27 ? view.getBigUint64(need(8)) : fail();
    };
    const uint = (max = maxInt64) => { const v = argument(0); return v > max ? fail() : v; };
    const int32 = () => Number(uint(2147483647n));
    const number = () => (data[at] === 0xfb ? view.getFloat64(need(9) + 1) : Number(argument(0)));
    const skip = (depth = 0) => {
      if (at >= data.length || depth > 16) fail();
      const major = data[at] >> 5, info = data[at] & 31;
      if (major === 7) { if (info > 27) fail(); need(1 + (info < 24 ? 0 : 1 << info - 24)); return; }
      const n = argument();
      if (major === 2 || major === 3) need(n);
      if (major === 6) skip(depth + 1);
      if (major < 4 || major === 6) return;
      if (n > data.length - at) fail();
      for (let left = Number(n) * (major - 3); left > 0; left--) skip(depth + 1);
    };
    let unknown = false;
    /** Reads a map with the given readers for its keys; other keys are skipped. */
    const map = (readers) => {
      const out = [];
      for (let left = argument(5); left > 0n; left--) {
        const key = Number(argument(0));
        if (key >= readers.length) { skip(); unknown = true; continue; }
        if (key in out) fail();
        out[key] = readers[key]();
      }
      return out;
    };
    const list = () => {
      const n = Number(argument(4)), out = [];
      if (n % 2 !== 0 || n > data.length - at) fail();
      for (let i = 0, index = 0; i < n; i += 2) {
        const delta = int32();
        if (i > 0 && delta === 0) fail();
        out.push([index += delta, uint()]);
      }
      return out;
    };
    const [version = 1n, lowest = 1n, highest = maxInt64, figures = 3, total, min, max, offset = 0, ratio = 1, length = 0, counts = [], ewma] =
      map([uint, uint, uint, int32, uint, uint, uint, int32, number, int32, list, () => map([number, number, number, number, uint])]);
    if (version < 1n || version > 2n || version === 1n && unknown) fail();
    const [alpha = 0, mean = 0, variance = 0, errorRate = 0, threshold = 0] = ewma ?? [];
    let h;
    try { h = new HistogramData(lowest, highest, figures, 0, Number(threshold)); } catch { fail(); }
    if (h.length !== length || offset >= length) fail();
    let sum = 0n;
    for (const [i, count] of counts) {
      if (i >= length || (sum += count) > maxInt64) fail();
      if (count > 0n) h.counts.set((i + offset) % length, Number(count));
    }
    if (total !== undefined && total !== sum) fail();
    h.offset = offset;
    h.ratio = ratio;
    h.recount();
    if (min !== undefined) h.smallest = min === maxInt64 ? null : plain(min);
    if (max !== undefined) h.largest = plain(max);
    if (alpha > 0) { h.alpha = alpha; h.ewma = { mean, variance, errorRate }; }
    return h;
  }
}

/** The last `chunks` pieces of a stream of values, each a histogram of its own. */
class SlidingWindow {
  constructor(options, chunks, timeBased, rotateAt) { Object.assign(this, { options, chunks, timeBased, rotateAt }); this.reset(); }
  reset() { this.window = []; this.origin = sys.hrtime(); this.generation = 0; this.records = 0; }
  now() { return this.timeBased ? Math.floor((sys.hrtime() - this.origin) / this.rotateAt) : this.generation; }
  live(now) { return this.window.filter((c) => now - c.generation < this.chunks); }
  record(value) {
    value = int64(value, 'value is out of range');
    if (!this.timeBased && this.records === this.rotateAt) { this.generation++; this.records = 0; }
    const now = this.now();
    let chunk = this.window[this.window.length - 1];
    if (chunk?.generation !== now) {
      this.window = this.live(now);
      this.window.push(chunk = { generation: now, data: new HistogramData(...this.options) });
    }
    chunk.data.record(value);
    this.records++;
  }
  snapshot() {
    const out = new HistogramData(...this.options);
    for (const { data } of this.live(this.now())) out.add(data);
    return out;
  }
}
module.exports = { HistogramData, SlidingWindow, maxInt64 };
