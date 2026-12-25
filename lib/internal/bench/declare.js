'use strict';
// What a benchmark file declares: suites, benchmarks, and the context each sample gets.
const { AsyncResource } = require('async_hooks');
const { codes: { ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_INVALID_STATE, ERR_OUT_OF_RANGE } } = require('internal/errors');
const { createHistogram } = require('internal/histogram');
const { TIMEOUT_MAX } = require('internal/timers');
const { kEmptyObject } = require('internal/util');
const { validateAbortSignal, validateFunction, validateInteger, validateNumber, validateObject, validateString, validateUint32 } = require('internal/validators');
const { structuredClone } = require('internal/structured_clone');
const hrtime = process.hrtime.bigint;
const nothing = Object.freeze([]);

/** Adds the new names in a list to those inherited; `check` returns the name to keep, or undefined to pass over it. */
function inherit(list, name, inherited, check) {
  if (list === undefined) return inherited;
  if (!Array.isArray(list)) throw new ERR_INVALID_ARG_TYPE(name, 'Array', list);
  const out = new Set(inherited);
  for (let i = 0; i < list.length; i++) { const v = check(list[i], `${name}[${i}]`); if (v !== undefined) out.add(v); }
  return Object.freeze([...out]);
}
const inheritTags = (list, inherited) => inherit(list, 'options.tags', inherited, (tag, name) => {
  validateString(tag, name);
  if (tag.length === 0) throw new ERR_INVALID_ARG_VALUE(name, tag, 'must not be empty');
  return tag.toLowerCase();
});
const inheritChannels = (list, inherited) => inherit(list, 'options.diagnosticChannels', inherited, (channel, name) => {
  if (typeof channel === 'symbol') return undefined; // could not be reported
  if (typeof channel !== 'string') throw new ERR_INVALID_ARG_TYPE(name, ['string', 'symbol'], channel);
  return channel;
});
function sortedParams(params) {
  const out = { __proto__: null };
  if (params === undefined) return Object.freeze(out);
  validateObject(params, 'options.params');
  for (const key of Object.keys(params).sort()) {
    const value = params[key], name = `options.params.${key}`;
    if (typeof value === 'number' && !Number.isFinite(value)) throw new ERR_OUT_OF_RANGE(name, 'a finite number', value);
    if (!['string', 'number', 'boolean'].includes(typeof value)) throw new ERR_INVALID_ARG_TYPE(name, ['string', 'number', 'boolean'], value);
    out[key] = value;
  }
  return Object.freeze(out);
}

/** What suites and benchmarks have in common. */
class Node extends AsyncResource {
  constructor(type, harness, parent, name, options, fn, loc) {
    super(type);
    validateObject(options, 'options');
    const { diagnosticChannels, only = false, skip, tags } = options;
    if (typeof only !== 'boolean') throw new ERR_INVALID_ARG_TYPE('options.only', 'boolean', only);
    if (skip !== undefined && typeof skip !== 'boolean' && typeof skip !== 'string') throw new ERR_INVALID_ARG_TYPE('options.skip', ['boolean', 'string'], skip);
    const isRoot = parent === null;
    Object.assign(this, {
      parent, name, fn, only, skip, isRoot,
      diagnosticChannels: inheritChannels(diagnosticChannels, parent?.diagnosticChannels ?? nothing),
      tags: inheritTags(tags, parent?.tags ?? nothing),
      loc: { __proto__: null, file: loc?.file ?? harness.entryFile, line: loc?.line, column: loc?.column },
      fileScope: isRoot ? null : parent.isRoot ? harness.getFileScope() : parent.fileScope,
      namePath: isRoot ? nothing : Object.freeze([...parent.namePath, name]),
      parentId: isRoot || parent.isRoot ? null : parent.suiteId,
      finished: false,
      completion: Promise.withResolvers(),
    });
  }
}
class Suite extends Node {
  constructor(harness, parent, name, options, fn, loc) {
    super('BenchSuite', harness, parent, name, options, fn, loc);
    this.suiteId = this.isRoot ? null : JSON.stringify([this.loc.file, this.namePath]);
    this.children = [];
    this.hooks = { __proto__: null, after: [], afterEach: [], before: [], beforeEach: [] };
    this.buildError = null;
  }
}
class Bench extends Node {
  constructor(harness, parent, name, options, fn, loc) {
    super('Benchmark', harness, parent, name, options, fn, loc);
    const { params, samples = 30, signal, timeout = Infinity, warmup = 10 } = options;
    validateUint32(samples, 'options.samples', true);
    validateUint32(warmup, 'options.warmup');
    validateAbortSignal(signal, 'options.signal');
    if (timeout !== Infinity) validateNumber(timeout, 'options.timeout', 0, TIMEOUT_MAX);
    Object.assign(this, { params: sortedParams(params), samples, warmup, timeout, outerSignal: signal, result: null });
    this.fullName = this.namePath.join(' ');
    this.benchId = JSON.stringify([this.loc.file, this.namePath, this.params]);
  }
}

/** A sample from a count and a time. */
function toSample(operations, duration, detail) {
  const sample = { __proto__: null, operations, duration_ns: duration, rate: operations / (Number(duration) / 1e9) };
  if (detail !== undefined) sample.detail = structuredClone(detail);
  return sample;
}
const copySample = ({ operations, duration_ns: duration, detail }) => toSample(operations, duration, detail);

/** What the benchmark function gets. A misused context fails the sample even if the error it threw is caught. */
class BenchContext {
  #closed = false; #done = false; #ended = false; #invalid = false; #recorded = false; #started = false;
  #sample = null; #startTime; #phase; #index; #onDiagnostic;
  constructor(bench, signal, phase, index, onDiagnostic) {
    this.name = bench.name;
    this.params = bench.params;
    this.signal = signal;
    this.#phase = phase; this.#index = index; this.#onDiagnostic = onDiagnostic;
  }
  get index() { return this.#index; }
  get phase() { return this.#phase; }
  #refuse(message) { this.#invalid = true; throw new ERR_INVALID_STATE(message); }
  #active() { if (this.#closed) this.#refuse('benchmark sample is no longer active'); }
  #attempt(fn) { try { return fn(); } catch (error) { this.#invalid = true; throw error; } }

  diagnostic(message, options = kEmptyObject) {
    this.#active();
    this.#attempt(() => {
      const copy = structuredClone(message);
      validateObject(options, 'options');
      const { detail, level = 'info' } = options;
      validateString(level, 'options.level');
      if (level !== 'info' && level !== 'warning') throw new ERR_INVALID_ARG_VALUE('options.level', level, "must be 'info' or 'warning'");
      const diagnostic = { __proto__: null, level, message: copy };
      if (detail !== undefined) diagnostic.detail = structuredClone(detail);
      this.#onDiagnostic(diagnostic);
    });
  }
  start() {
    this.#active();
    if (this.#recorded) this.#refuse('start() cannot be combined with record()');
    if (this.#started) this.#refuse('start() must be called exactly once per benchmark sample');
    this.#started = true;
    this.#startTime = hrtime();
  }
  end(operations, options = kEmptyObject) {
    const endTime = hrtime();
    this.#active();
    if (this.#recorded) this.#refuse('end() cannot be combined with record()');
    if (this.#ended) this.#refuse('end() must be called exactly once per benchmark sample');
    this.#ended = true;
    if (!this.#started) this.#refuse('end() cannot be called before start()');
    return this.#attempt(() => {
      validateObject(options, 'options');
      const { detail } = options;
      validateInteger(operations, 'operations', 1, Number.MAX_SAFE_INTEGER);
      const duration = endTime - this.#startTime;
      if (duration === 0n) throw new ERR_INVALID_STATE('insufficient clock precision for benchmark sample');
      return copySample(this.#sample = toSample(operations, duration, detail));
    });
  }
  record(sample) {
    this.#active();
    if (this.#recorded) this.#refuse('record() must be called exactly once per benchmark sample');
    if (this.#started || this.#ended) this.#refuse('record() cannot be combined with start() or end()');
    this.#recorded = true;
    return this.#attempt(() => {
      validateObject(sample, 'sample');
      const { detail, duration_ns: duration, operations } = sample, name = 'sample.duration_ns';
      validateInteger(operations, 'sample.operations', 1, Number.MAX_SAFE_INTEGER);
      if (typeof duration !== 'bigint') throw new ERR_INVALID_ARG_TYPE(name, 'bigint', duration);
      if (duration <= 0n) throw new ERR_OUT_OF_RANGE(name, 'a positive bigint', duration);
      if (duration > BigInt(Number.MAX_SAFE_INTEGER)) throw new ERR_OUT_OF_RANGE(name, 'less than or equal to Number.MAX_SAFE_INTEGER', duration);
      return copySample(this.#sample = toSample(operations, duration, detail));
    });
  }
  done() {
    this.#active();
    if (this.#phase !== 'measurement') this.#refuse('done() can only be called during a measured sample');
    this.#done = true;
  }
  /** Ends the sample and returns { done, sample }; throws unless exactly one was taken. */
  finish() {
    this.#closed = true;
    if (this.#invalid) throw new ERR_INVALID_STATE('benchmark sample violated the context method contract');
    if (!this.#recorded && !this.#started) throw new ERR_INVALID_STATE('benchmark callback did not call start() or record()');
    if (this.#sample === null) throw new ERR_INVALID_STATE('benchmark callback did not call end()');
    return { __proto__: null, done: this.#done, sample: this.#sample };
  }
  close() { this.#closed = true; }
}

/** Compensated summation, as rates can differ by orders of magnitude. */
function average(values) {
  let sum = 0, lost = 0;
  for (const v of values) { const y = v - lost, t = sum + y; lost = (t - sum) - y; sum = t; }
  return sum / values.length;
}
/** Statistics of the samples' rates; the intervals come from a histogram, which holds integers and so needs a scale. */
function summarizeSamples(samples) {
  const rates = samples.map((s) => s.rate), sorted = rates.toSorted((a, b) => a - b), n = rates.length;
  const mean = average(rates), min = sorted[0], max = sorted[n - 1];
  const stddev = Math.sqrt(rates.reduce((sum, r) => sum + (r - mean) ** 2, 0) / n);
  const half = n >> 1, median = n % 2 === 0 ? (sorted[half - 1] + sorted[half]) / 2 : sorted[half];
  const scale = Math.min(1e6, Number.MAX_SAFE_INTEGER / max);
  const histogram = createHistogram({ __proto__: null, figures: 5 });
  for (const r of rates) histogram.record(Math.min(Number.MAX_SAFE_INTEGER, Math.round(r * scale)));
  const around = histogram.meanCI(), middle = histogram.percentileCI(50), shift = mean - around.mean / scale;
  return {
    __proto__: null, mean, median, min, max, stddev,
    coefficientOfVariation: stddev / mean,
    confidenceInterval: { __proto__: null, lower: around.lower / scale + shift, upper: around.upper / scale + shift },
    medianConfidenceInterval: { __proto__: null, lower: middle.lower / scale, upper: middle.upper / scale },
    skewness: histogram.skewness,
  };
}

/** (name, options, fn) with either of the first two left out. */
function normalizeArgs(type, name, options, fn) {
  if (typeof name === 'function') [name, options, fn] = [name.name || '<anonymous>', kEmptyObject, name];
  else if (name !== null && typeof name === 'object') [name, options, fn] = [options?.name || '<anonymous>', name, options];
  else if (typeof options === 'function') [options, fn] = [kEmptyObject, options];
  validateFunction(fn, `${type} function`);
  validateString(name, `${type} name`);
  if (name.length === 0) throw new ERR_INVALID_ARG_VALUE(`${type} name`, name, 'must not be empty');
  validateObject(options, 'options');
  return { fn, name, options };
}

module.exports = { Bench, BenchContext, Suite, normalizeArgs, summarizeSamples };
