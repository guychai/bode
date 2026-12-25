'use strict';
// Distribution functions for the histogram tests and intervals, and the quantile-respectful
// density estimate (Harrell-Davis quantiles over the histogram's buckets).
const { SQRT2, PI, abs, exp, log, log1p, sqrt, max, min } = Math;
const clamp = (v, lo, hi) => max(lo, min(hi, v));

/** 1 - erf(x): a series near zero, a continued fraction (Lentz) in the tail. */
function erfc(x) {
  if (x < 0) return 2 - erfc(-x);
  if (x < 2) {
    let term = x, sum = x;
    for (let n = 1; abs(term) > 1e-17 * sum; n++) { term *= -x * x / n; sum += term / (2 * n + 1); }
    return 1 - 2 / sqrt(PI) * sum;
  }
  let c = x, d = 0, h = x;
  for (let n = 1; n < 500; n++) {
    d = 1 / (x + n / 2 * d);
    c = x + n / 2 / c;
    h *= c * d;
    if (abs(c * d - 1) < 1e-16) break;
  }
  return exp(-x * x) / sqrt(PI) / h;
}
const normalCdf = (x) => 0.5 * erfc(-x / SQRT2);

/** The part of Stirling's series beyond (x - 1/2) ln x - x + ln(2 pi) / 2. */
function stirling(x) {
  const r = 1 / x, r2 = r * r;
  return r * (1 / 12 + r2 * (-1 / 360 + r2 * (1 / 1260 + r2 * (-1 / 1680 + r2 / 1188))));
}
function lgamma(x) {
  let shift = 1;
  while (x < 15) shift *= x++;
  return (x - 0.5) * log(x) - x + 0.5 * log(2 * PI) + stirling(x) - log(shift);
}

/** What the incomplete beta function needs to know about its shape. */
function betaShape(a, b, approximate = false) {
  const sum = a + b, mean = a / sum;
  const shape = {
    a, b, mean,
    centre: (a + 1) / (sum + 2),
    deviation: sqrt(mean * (1 - mean) / (sum + 1)),
    skewness: 2 * (b - a) * sqrt(sum + 1) / ((sum + 2) * sqrt(a * b)),
    kurtosis: 6 * ((a - b) * (a - b) * (sum + 1) - a * b * (sum + 2)) / (a * b * (sum + 2) * (sum + 3)),
    // For large shapes log-gammas cancel badly, so their Stirling forms are subtracted by hand;
    // for very large ones an Edgeworth expansion beats a cut-off continued fraction.
    large: approximate && a >= 8 && b >= 8,
    huge: approximate && a * b / sum >= 25000,
  };
  shape.scale = shape.large ? 0.5 * log(sum * mean * (1 - mean) / (2 * PI)) + stirling(sum) - stirling(a) - stirling(b) : lgamma(sum) - lgamma(a) - lgamma(b);
  return shape;
}
const reflect = (s) => ({ ...s, a: s.b, b: s.a, mean: 1 - s.mean, centre: 1 - s.centre, skewness: -s.skewness });

function betaFraction(a, b, x) {
  const tiny = (v) => (abs(v) < 1e-30 ? 1e-30 : v);
  let c = 1, d = 1 / tiny(1 - (a + b) * x / (a + 1)), h = d;
  for (let m = 1; m <= 200; m++) {
    let factor = m * (b - m) * x / ((a - 1 + 2 * m) * (a + 2 * m));
    d = 1 / tiny(1 + factor * d); c = tiny(1 + factor / c); h *= d * c;
    factor = -(a + m) * (a + b + m) * x / ((a + 2 * m) * (a + 1 + 2 * m));
    d = 1 / tiny(1 + factor * d); c = tiny(1 + factor / c); h *= d * c;
    if (abs(d * c - 1) <= 3e-12) break;
  }
  return h;
}
/** The regularized incomplete beta function: { cdf, front: x^a (1 - x)^b / B(a, b) }. */
function beta(s, x) {
  if (x <= 0) return { cdf: 0, front: 0 };
  if (x >= 1) return { cdf: 1, front: 0 };
  if (s.huge) {
    const z = (x - s.mean) / s.deviation, normal = normalCdf(z);
    if (abs(z) >= 8) return { cdf: normal, front: 0 };
    const pdf = exp(-0.5 * z * z) / sqrt(2 * PI), z2 = z * z, z3 = z2 * z, { skewness, kurtosis } = s;
    const density = 1 + skewness / 6 * (z3 - 3 * z) + kurtosis / 24 * (z2 * z2 - 6 * z2 + 3) + skewness * skewness / 72 * (z3 * z3 - 15 * z2 * z2 + 45 * z2 - 15);
    const correction = skewness / 6 * (1 - z2) - kurtosis / 24 * (z3 - 3 * z) - skewness * skewness / 72 * (z3 * z2 - 10 * z3 + 15 * z);
    return { cdf: clamp(normal + pdf * correction, 0, 1), front: x * (1 - x) * pdf / s.deviation * max(0, density) };
  }
  const front = exp(s.scale + (s.large ? s.a * log1p((x - s.mean) / s.mean) + s.b * log1p((s.mean - x) / (1 - s.mean)) : s.a * log(x) + s.b * log(1 - x)));
  // The fraction converges fast on one side of the centre only.
  const cdf = x < s.centre ? front * betaFraction(s.a, s.b, x) / s.a : 1 - front * betaFraction(s.b, s.a, 1 - x) / s.b;
  return { cdf, front };
}
const betaCdf = (a, b, x) => beta(betaShape(a, b), x).cdf;

function studentCdf(t, freedom) {
  const squared = t * t, all = freedom + squared;
  if (squared < freedom) return 0.5 + (t >= 0 ? 0.5 : -0.5) * betaCdf(0.5, freedom / 2, squared / all);
  const tail = 0.5 * betaCdf(freedom / 2, 0.5, freedom / all);
  return t >= 0 ? 1 - tail : tail;
}
/** The t whose upper tail has probability p, by bisection. */
function studentUpperQuantile(p, freedom) {
  let lo = 0, hi = 1;
  while (studentCdf(-hi, freedom) > p) hi *= 2;
  for (let i = 0; i < 100; i++) { const mid = (lo + hi) / 2; if (studentCdf(-mid, freedom) > p) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}
const binomialCdf = (k, n, p) => (k < 0 ? 0 : k >= n ? 1 : betaCdf(n - k, k + 1, 1 - p));

/**
 * Quantiles at `probabilities` and the densities between them. `buckets` is a list of
 * { value, width, count, upTo, after } (the counts up to its end, and beyond it). `spread(bucket)` tells whether a bucket's
 * values are taken as spread over its width rather than all at its middle.
 */
function qrde(buckets, total, probabilities, spread) {
  const quantiles = new Float64Array(buckets.length === 0 ? 0 : probabilities.length);
  const densities = new Float64Array(buckets.length === 0 ? 0 : probabilities.length - 1);
  if (buckets.length === 0) return { quantiles, densities, corrections: 0 };
  const range = (i) => {
    const b = buckets[i], half = spread(b) ? b.width / 2 : 0, only = buckets.length === 1;
    return [b.value - (i > 0 || only ? half : 0), b.value + (i < buckets.length - 1 || only ? half : 0)];
  };
  const lowest = range(0)[0], highest = range(buckets.length - 1)[1];
  const quantile = (p) => {
    const a = (total + 1) * p, b = (total + 1) * (1 - p);
    const shape = betaShape(a, b, true), mirrored = reflect(shape);
    // Ranks this far out weigh nothing: less than 2e-33 beyond 12 deviations, 2^-80 otherwise.
    const first = (test) => { let lo = 0, hi = buckets.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (test(buckets[mid].upTo)) hi = mid; else lo = mid + 1; } return lo; };
    let begin = 0, end = buckets.length;
    if (shape.huge) {
      begin = first((n) => n >= max(0, shape.mean - 12 * shape.deviation) * total);
      end = min(first((n) => n >= min(1, shape.mean + 12 * shape.deviation) * total) + 1, buckets.length);
    } else if (buckets.length >= 512) {
      begin = min(first((n) => beta(shape, n / total).cdf >= 2 ** -80), buckets.length - 1);
      end = max(begin, min(first((n) => beta(mirrored, (total - n) / total).cdf <= 2 ** -80), buckets.length - 1)) + 1;
    }
    let count = begin === 0 ? 0 : buckets[begin - 1].upTo;
    let { cdf, front } = beta(shape, count / total);
    let survival = null; // above the centre weights come from the upper tail, which keeps small ones exact
    let sum = lowest * cdf;
    for (let i = begin; i < end; i++) {
      const bucket = buckets[i], upTo = bucket.upTo / total;
      const old = front;
      let mass;
      if (upTo <= shape.centre) {
        const next = beta(shape, upTo);
        next.cdf = clamp(next.cdf, cdf, 1);
        mass = next.cdf - cdf;
        ({ cdf, front } = next);
      } else {
        const next = beta(mirrored, bucket.after / total), before = survival ?? 1 - cdf;
        survival = clamp(next.cdf, 0, before);
        mass = before - survival;
        front = next.front;
      }
      if (spread(bucket)) {
        // I_x(a + 1, b) = I_x(a, b) - front / a gives the mean rank within the bucket.
        const share = bucket.count / total, [from, to] = range(i);
        const moment = clamp((a / (a + b) - count / total) * mass - (front - old) / (a + b), 0, share * mass);
        sum += from * mass + (to - from) * moment / share;
      } else sum += bucket.value * mass;
      count = bucket.upTo;
    }
    return sum + highest * clamp(survival ?? 1 - cdf, 0, 1);
  };
  let corrections = 0;
  quantiles[0] = lowest;
  for (let i = 1; i < probabilities.length; i++) {
    let value = i === probabilities.length - 1 ? highest : clamp(quantile(probabilities[i]), lowest, highest);
    if (value < quantiles[i - 1]) { value = quantiles[i - 1]; corrections++; }
    quantiles[i] = value;
    const width = value - quantiles[i - 1];
    densities[i - 1] = width === 0 ? Infinity : (probabilities[i] - probabilities[i - 1]) / width;
  }
  return { quantiles, densities, corrections };
}
module.exports = { binomialCdf, normalCdf, studentCdf, studentUpperQuantile, qrde };
