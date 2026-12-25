'use strict';
// Collects declarations, then runs them one by one and reports each step as a record.
const { AsyncLocalStorage } = require('async_hooks');
const { subscribe, unsubscribe } = require('diagnostics_channel');
const { addAbortListener } = require('events');
const { AbortError, codes: { ERR_INVALID_ARG_TYPE, ERR_INVALID_STATE, ERR_OPERATION_FAILED } } = require('internal/errors');
const { kEmptyObject } = require('internal/util');
const { validateAbortSignal, validateBoolean, validateFunction, validateObject, validateUint32 } = require('internal/validators');
const { queueMicrotask } = require('internal/process/task_queues');
const { getOption } = require('internal/options');
const { callerLocation } = require('internal/test_runner/test');
const { clearTimeout, setImmediate, setTimeout } = require('timers');
const { Bench, BenchContext, Suite, normalizeArgs, summarizeSamples } = require('internal/bench/declare');
const { BenchmarksStream } = require('internal/bench/stream');
const hrtime = process.hrtime.bigint;
const GRACE = 100; // how long cancelled work may take to settle
const isCli = getOption('--bench');

let runs = 0;
const createRunId = () => `${process.pid}:${hrtime()}:${runs++}`;
const wasAborted = (signal) => new AbortError(undefined, { __proto__: null, cause: signal.reason });
const settle = async (promise) => { try { await promise; } catch { /* only that it is over matters */ } };
async function settlesPromptly(work) {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(resolve, GRACE, false); });
  try { return await Promise.race([settle(work).then(() => true), late]); } finally { clearTimeout(timer); }
}

class Harness {
  #autoRun; #yields; #builds = []; #duplicates = new Map(); #hasOnly = false;
  #explicit = false; #starting = false; #scheduled = false; #cli = false;
  #gaveUp = null; // set once cancelled work would not end: nothing after it can be measured
  #scopes = new AsyncLocalStorage(); // the file being loaded
  #current = new AsyncLocalStorage(); // the suite or benchmark being run
  constructor(options = kEmptyObject) {
    validateObject(options, 'options');
    const { autoRun = true, yieldBetweenSamples = true } = options;
    validateBoolean(autoRun, 'options.autoRun');
    validateBoolean(yieldBetweenSamples, 'options.yieldBetweenSamples');
    this.#autoRun = autoRun; this.#yields = yieldBetweenSamples;
    this.runId = this.fileRunId = createRunId();
    this.entryFile = process.argv?.[1] ?? null;
    this.stream = new BenchmarksStream();
    this.state = 'collecting';
    this.namePattern = null;
    this.outerSignal = this.samples = this.warmup = undefined; // given for the whole run
    this.success = true;
    this.counts = { __proto__: null, completed: 0, failed: 0, skipped: 0, total: 0 };
    this.root = new Suite(this, null, '<root>', kEmptyObject);
  }

  // ---- declaring

  getFileScope() { return this.#scopes.getStore() ?? null; }
  runInFileScope(scope, fn) { return this.#scopes.run(scope, fn); }
  setRunScope({ entryFile, fileRunId, runId }) {
    if (this.state !== 'collecting') throw new ERR_INVALID_STATE('benchmark execution scope cannot change after execution has started');
    Object.assign(this, { entryFile, fileRunId, runId });
  }
  /** The suite a declaration goes to. */
  #parent() {
    const current = this.#current.getStore(), inSuite = current instanceof Suite;
    if (!(this.state === 'building' && inSuite) && (this.#explicit || this.#starting || this.state !== 'collecting')) throw new ERR_INVALID_STATE('benchmarks cannot be declared after execution has started');
    return inSuite ? current : this.root;
  }
  declare(Class, type, args, extra) {
    const loc = callerLocation(), parent = this.#parent(), { name, options, fn } = normalizeArgs(type, ...args);
    const node = new Class(this, parent, name, { __proto__: null, ...options, ...extra }, fn, loc);
    parent.children.push(node);
    if (node instanceof Suite) this.#build(node);
    this.#schedule();
    return parent.isRoot ? node.completion.promise : Promise.resolve();
  }
  hook(name, fn, options = kEmptyObject) {
    const loc = callerLocation(), parent = this.#parent();
    validateFunction(fn, 'hook function');
    validateObject(options, 'options');
    parent.hooks[name].push({ __proto__: null, fn, loc, fileScope: parent.isRoot ? this.getFileScope() : parent.fileScope });
    this.#schedule();
  }
  #build(suite) {
    const done = (async () => suite.runInAsyncScope(() => this.#current.run(suite, () => Reflect.apply(suite.fn, undefined, []))))();
    this.#builds.push(done.catch((error) => { suite.buildError = { error }; }));
  }

  // ---- starting

  #configure(options) {
    validateObject(options, 'options');
    let { namePattern, samples, signal, warmup, yieldBetweenSamples } = options;
    if (typeof namePattern === 'string' || sys.kindOf(namePattern) === 'RegExp') namePattern = new RegExp(namePattern);
    else if (namePattern !== undefined) throw new ERR_INVALID_ARG_TYPE('options.namePattern', ['string', 'RegExp'], namePattern);
    if (samples !== undefined) validateUint32(samples, 'options.samples', true);
    validateAbortSignal(signal, 'options.signal');
    if (warmup !== undefined) validateUint32(warmup, 'options.warmup');
    if (yieldBetweenSamples !== undefined) validateBoolean(yieldBetweenSamples, 'options.yieldBetweenSamples');
    this.outerSignal = signal;
    this.namePattern = namePattern ?? this.namePattern;
    this.samples = samples ?? this.samples;
    this.warmup = warmup ?? this.warmup;
    this.#yields = yieldBetweenSamples ?? this.#yields;
  }
  run(options = kEmptyObject, force = false) {
    if (isCli && !force) throw new ERR_INVALID_STATE('run() cannot be called from a file run with --bench');
    if (this.#explicit || this.#starting || this.state !== 'collecting') throw new ERR_INVALID_STATE('benchmark execution has already started');
    this.#starting = true; // an option's getter may call back
    try { this.#configure(options); this.#explicit = true; this.#cli = force; } finally { this.#starting = false; }
    this.#schedule(true);
    return this.stream;
  }
  #schedule(asked = false) {
    if (this.#scheduled || !asked && (isCli || !this.#autoRun)) return;
    this.#scheduled = true;
    queueMicrotask(() => {
      if (!this.#explicit) this.stream.resume();
      this.#execute().catch((error) => this.#recover(error));
    });
  }
  async #execute() {
    this.state = 'building';
    const start = hrtime();
    for (let i = 0; i < this.#builds.length; i++) await this.#builds[i]; // the list may grow
    this.#scopes.disable();
    const all = [...this.#benchmarks(this.root)], identities = new Set();
    for (const b of all) {
      const identity = JSON.stringify([this.#scope(b).fileRunId, b.benchId]);
      if (identities.has(identity)) this.#duplicates.set(b, new ERR_INVALID_STATE(`duplicate benchmark identity for "${b.fullName}"`));
      identities.add(identity);
    }
    this.counts.total = all.length;
    const hasOnly = (suite) => suite.children.some((c) => c.only || c instanceof Suite && hasOnly(c));
    this.#hasOnly = hasOnly(this.root);
    this.state = 'running';
    for (const b of all) {
      const skip = this.#skipped(b);
      await this.#send('plan', {
        ...this.#identity(b), diagnosticChannels: b.diagnosticChannels, ...b.loc, tags: b.tags, params: b.params,
        samples: this.samples ?? b.samples, warmup: this.warmup ?? b.warmup, timeout: b.timeout === Infinity ? null : b.timeout,
        yieldBetweenSamples: this.#yields, selected: skip === null, ...(skip === null ? undefined : { skip }),
      });
    }
    await this.#runSuite(this.root);
    await this.#finish(hrtime() - start);
  }
  /** Something of ours, or a listener, threw: settles what is waiting and still ends the stream. */
  async #recover(error) {
    const settleAll = (suite) => {
      for (const child of suite.children) {
        if (child.finished) continue;
        if (child instanceof Suite) { settleAll(child); this.#close(child); continue; }
        this.success = false;
        this.counts.failed++;
        this.#close(child, this.#result(child, [], { error }));
      }
    };
    settleAll(this.root);
    if (this.state !== 'finished') await settle(this.#problem(error));
    await settle(this.#finish(0n));
  }
  async #finish(duration) {
    if (this.state === 'finished') return;
    this.state = 'finished';
    try {
      await this.#send('summary', { ...this.#scope(), success: this.success, counts: this.counts, duration_ns: duration, file: this.entryFile });
    } catch (error) { await settle(this.#problem(error)); } finally {
      this.stream.end();
      this.#close(this.root);
      this.#current.disable();
      if (this.#autoRun && !this.#cli && !this.success) process.exitCode ??= 1;
    }
  }

  // ---- reporting

  async #send(type, data) {
    if (this.stream.send(`bench:${type}`, { __proto__: null, ...data })) return;
    try { await this.stream.waitForDrain(); } catch (error) { if (!this.stream.destroyed) throw error; }
  }
  /** Which run and which file a record belongs to; `node` is anything with a file scope. */
  #scope(node) {
    const { runId } = this, own = node?.fileScope;
    if (own) return { runId, fileRunId: own.fileRunId, entryFile: own.entryFile };
    return { runId, fileRunId: this.fileRunId, entryFile: node !== undefined && isCli ? null : this.entryFile };
  }
  #identity(b) { return { ...this.#scope(b), benchId: b.benchId, parentId: b.parentId, name: b.name, namePath: b.namePath }; }
  #result(b, samples, outcome) { return { __proto__: null, ...this.#identity(b), ...b.loc, tags: b.tags, params: b.params, samples, ...outcome }; }
  async #problem(error, loc, node) {
    this.success = false;
    await this.#send('diagnostic', { ...this.#scope(node), message: error?.message ?? `${error}`, error, level: 'error', file: loc?.file, line: loc?.line, column: loc?.column });
  }
  #close(node, result) {
    node.finished = true;
    if (result !== undefined) node.result = result;
    node.completion.resolve(result);
    node.emitDestroy();
  }
  /** Counts and reports how a benchmark ended. */
  async #complete(b, samples, outcome) {
    if ('error' in outcome) { this.success = false; this.counts.failed++; } else this.counts['skip' in outcome ? 'skipped' : 'completed']++;
    const result = this.#result(b, samples, outcome);
    let sent;
    try { sent = this.#send('complete', result); } finally { this.#close(b, result); }
    await sent;
  }

  // ---- running

  *#benchmarks(suite) { for (const child of suite.children) if (child instanceof Suite) yield* this.#benchmarks(child); else yield child; }
  /** Why a benchmark does not run, or null. */
  #skipped(b) {
    let only = false;
    for (let node = b; node !== null; node = node.parent) if (node.skip !== undefined && node.skip !== false) return node.skip; else only ||= node.only;
    if (this.#hasOnly && !only) return 'only';
    if (this.namePattern === null) return null;
    this.namePattern.lastIndex = 0;
    return RegExp.prototype.exec.call(this.namePattern, b.fullName) === null ? 'name pattern' : null;
  }
  async #invoke(node, fn, args) { return node.runInAsyncScope(() => this.#current.run(node, () => Reflect.apply(fn, undefined, args))); }

  /** `failed` is null, or { error } from an outer suite, which then is the result of every benchmark in this one. */
  async #runSuite(suite, failed = null) {
    failed = this.#gaveUp ?? failed;
    if (failed === null && suite.buildError !== null) {
      failed = suite.buildError;
      await this.#problem(failed.error, suite.loc, suite);
    }
    const active = failed === null && [...this.#benchmarks(suite)].some((b) => this.#skipped(b) === null);
    if (active) failed = await this.#suiteHooks(suite, 'before');
    for (const child of suite.children) await (child instanceof Suite ? this.#runSuite(child, failed) : this.#runBench(child, failed));
    if (active && this.#gaveUp === null) await this.#suiteHooks(suite, 'after');
    if (!suite.isRoot) this.#close(suite);
  }
  /** Runs a suite's before or after hooks up to the first that fails; its { error } is reported and returned. */
  async #suiteHooks(suite, name) {
    for (const hook of suite.hooks[name]) {
      try { await this.#invoke(suite, hook.fn, [{ __proto__: null, name: suite.name, signal: this.outerSignal }]); } catch (error) {
        await this.#problem(error, hook.loc, hook);
        return { error };
      }
    }
    return null;
  }
  async #benchHooks(b, name, context) {
    const suites = [];
    for (let s = b.parent; s !== null; s = s.parent) suites.push(s);
    if (name === 'beforeEach') suites.reverse();
    for (const s of suites) for (const hook of s.hooks[name]) await this.#invoke(b, hook.fn, [context]);
  }

  async #runBench(b, failed) {
    const duplicate = this.#duplicates.get(b);
    if (duplicate !== undefined) { await this.#complete(b, [], { error: duplicate }); return; }
    const skip = this.#skipped(b);
    if (skip !== null) { await this.#complete(b, [], { skip }); return; }
    failed = this.#gaveUp ?? failed;
    if (failed !== null) { await this.#complete(b, [], failed); return; }
    await this.#send('start', { ...this.#identity(b), ...b.loc, tags: b.tags, params: b.params });
    const controller = new AbortController(), samples = [];
    const deadline = b.timeout === Infinity ? null : { at: hrtime() + BigInt(Math.ceil(b.timeout * 1e6)) };
    let outcome;
    try {
      await this.#withStop(b, controller, deadline, (paused) => this.#measure(b, controller, deadline, samples, paused));
      outcome = { summary: summarizeSamples(samples) };
    } catch (error) { outcome = { error }; } finally { controller.abort(); }
    await this.#complete(b, samples, outcome);
  }
  /** Takes the samples of a benchmark. Reporting goes through `paused`, so that a slow reader does not use up the timeout. */
  async #measure(b, controller, deadline, samples, paused) {
    const { signal } = controller, warmup = this.warmup ?? b.warmup, total = warmup + (this.samples ?? b.samples);
    const context = { __proto__: null, name: b.name, params: b.params, signal };
    const goOn = () => { if (signal.aborted) throw signal.reason; };
    const inTime = () => {
      if (deadline === null || hrtime() < deadline.at) return;
      controller.abort(this.#timedOut(b));
      throw signal.reason;
    };
    try {
      await this.#benchHooks(b, 'beforeEach', context);
      inTime();
      for (let i = 0; i < total; i++) {
        goOn();
        const measured = i >= warmup, phase = measured ? 'measurement' : 'warmup', index = measured ? i - warmup : i;
        const { diagnostics, failed, error, done, sample } = await this.#runSample(b, signal, phase, index);
        if (!failed) {
          inTime();
          goOn();
          if (measured) samples.push(sample);
        }
        try {
          if (!signal.aborted && diagnostics.length > 0) await paused(async () => { for (const d of diagnostics) await this.#send('diagnostic', { ...this.#identity(b), phase, index, ...b.loc, ...d }); });
        } catch (cause) { if (!failed) throw cause; }
        if (failed) throw error;
        goOn();
        if (measured) {
          await paused(() => this.#send('sample', { ...this.#identity(b), index, ...sample }));
          goOn();
        }
        if (done) break;
        if (this.#yields && i + 1 < total) await new Promise((resolve) => { setImmediate(resolve); });
      }
    } finally {
      await this.#benchHooks(b, 'afterEach', context);
      inTime();
    }
  }
  #timedOut(b) { return new ERR_OPERATION_FAILED(`Benchmark timed out after ${b.timeout}ms`); }

  /** Runs `work` until it ends, a signal aborts or time is up. */
  async #withStop(b, controller, deadline, work) {
    const signals = new Set([this.outerSignal, b.outerSignal]);
    signals.delete(undefined);
    for (const s of signals) if (s.aborted) { controller.abort(wasAborted(s)); throw controller.signal.reason; }
    const stop = Promise.withResolvers(), halt = (error) => { controller.abort(error); stop.reject(error); };
    const listeners = [...signals].map((s) => addAbortListener(s, () => halt(wasAborted(s))));
    let timer, pause;
    const arm = () => { const left = deadline.at - hrtime(); timer = setTimeout(() => halt(this.#timedOut(b)), left > 0n ? Number(left) / 1e6 : 0); };
    if (deadline !== null) arm();
    const paused = (report) => (pause = (async () => {
      if (deadline === null) return report();
      clearTimeout(timer);
      const start = hrtime();
      try { return await report(); } finally {
        deadline.at += hrtime() - start;
        if (!controller.signal.aborted) arm();
      }
    })());
    const running = work(paused);
    try { return await Promise.race([running, stop.promise]); } catch (error) {
      await settle(pause);
      if (!await settlesPromptly(running)) this.#gaveUp ??= { error: new AbortError('The benchmark run was aborted because asynchronous work did not settle after cancellation', { __proto__: null, cause: error }) };
      throw error;
    } finally {
      clearTimeout(timer);
      for (const l of listeners) l[Symbol.dispose]();
    }
  }
  /** Calls the benchmark once: { diagnostics, failed } with { error }, or { done, sample }. */
  async #runSample(b, signal, phase, index) {
    const diagnostics = [], context = new BenchContext(b, signal, phase, index, (d) => { diagnostics.push(d); });
    let problem, listening = [], stopped;
    const onMessage = (message, name) => {
      if (signal.aborted || problem !== undefined) return;
      try { context.diagnostic({ __proto__: null, name, message }); } catch (error) { problem = { error }; }
    };
    const silence = () => { for (const name of listening.reverse()) unsubscribe(name, onMessage); listening = []; };
    try {
      for (const name of b.diagnosticChannels) { subscribe(name, onMessage); listening.push(name); }
      if (listening.length > 0) stopped = addAbortListener(signal, silence);
      await this.#invoke(b, b.fn, [context]);
      if (problem !== undefined) throw problem.error;
      return { diagnostics, failed: false, ...context.finish() };
    } catch (error) {
      context.close();
      return { diagnostics, failed: true, error };
    } finally {
      stopped?.[Symbol.dispose]();
      silence();
    }
  }
}

let shared;
const sharedHarness = () => (shared ??= new Harness());
/** The declaring functions, for the harness `get` returns. */
function declarations(get) {
  const bench = (...args) => get().declare(Bench, 'benchmark', args.slice(0, 3));
  bench.skip = (...args) => get().declare(Bench, 'benchmark', args.slice(0, 3), { skip: true });
  bench.only = (...args) => get().declare(Bench, 'benchmark', args.slice(0, 3), { only: true });
  const suite = (...args) => get().declare(Suite, 'suite', args.slice(0, 3));
  const hook = (name) => (fn, options) => get().hook(name, fn, options);
  return { __proto__: null, after: hook('after'), afterEach: hook('afterEach'), before: hook('before'), beforeEach: hook('beforeEach'), bench, describe: suite, suite };
}
function createRunner(options = kEmptyObject) {
  validateObject(options, 'options');
  const { yieldBetweenSamples = true } = options;
  const harness = new Harness({ __proto__: null, autoRun: false, yieldBetweenSamples });
  return { __proto__: null, ...declarations(() => harness), run: (runOptions) => harness.run(runOptions) };
}
module.exports = { createRunId, createRunner, declarations: declarations(sharedHarness), sharedHarness };
