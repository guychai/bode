'use strict';
// Tests, suites and hooks of node:test. The harness (harness.js) owns the root test.
//
// A test goes through createSubtest(), start() (which queues it while its parent has no free slot),
// run(), postRun() and finalize(). Results are reported in the order the tests were started, so a
// finished test waits in its parent's `readySubtests` for its turn.
const { codes: { ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_TEST_FAILURE }, AbortError } = require('internal/errors');
const { validateAbortSignal, validateFunction, validateNumber, validateObject, validateOneOf, validateString, validateUint32 } = require('internal/validators');
const { AsyncContextFrame } = require('internal/async_context');
const { emitBefore, emitAfter, hasAsyncIdStack } = require('internal/async_hooks');
const { AsyncResource } = require('async_hooks');
const { once } = require('internal/util');
const { MockTracker } = require('internal/test_runner/mock');
const { TestsStream } = require('internal/test_runner/reporters');
const { emptyTags, checkTags, matches } = require('internal/test_runner/tags');
const { whenAll, testStorage, testChannel, reporterScope, countCompletedTest, seededGenerator, rerunId, isTestFailure } = require('internal/test_runner/utils');
// taken before user code can mock them
const { setTimeout, clearTimeout } = require('timers');

const kSubtestsFailed = 'subtestsFailed', kTestCodeFailure = 'testCodeFailure', kTestTimeoutFailure = 'testTimeoutFailure', kCancelledByParent = 'cancelledByParent',
  kAborted = 'testAborted', kParentAlreadyFinished = 'parentAlreadyFinished', kHookFailure = 'hookFailed', kMultipleCallbackInvocations = 'multipleCallbackInvocations',
  kCallbackAndPromisePresent = 'callbackAndPromisePresent', kExpectedFailure = 'expectedFailure';
const TIMEOUT_MAX = 2 ** 31 - 1;
const noop = () => {};
const now = () => sys.hrtime();
const keep = { __proto__: null, preserveReturnValue: true };

/** {file, line, column} of the first caller outside the library. */
function callerLocation() {
  const raw = sys.callSites(30);
  for (let i = 0; i + 8 <= raw.length; i += 8) {
    const file = raw[i + 3];
    if (raw[i + 6] & 16) continue; // a built-in function
    if (file === '') return undefined; // eval
    if (!file.startsWith('node:')) return { __proto__: null, line: raw[i + 4], column: raw[i + 5], file: file.startsWith('file:') ? require('internal/url').fileURLToPath(file) : file };
  }
  return undefined;
}
/** Where a test is, with source maps applied and without URLs. */
function mapLocation(loc, sourceMaps) {
  let { line, column, file } = loc;
  if (sourceMaps) {
    const entry = require('internal/source_map').findSourceMap(file)?.findEntry(line - 1, column - 1);
    if (entry?.originalSource !== undefined) { line = entry.originalLine + 1; column = entry.originalColumn + 1; file = entry.originalSource; }
  }
  if (file.startsWith('file:')) file = require('internal/url').fileURLToPath(file);
  return { __proto__: null, line, column, file };
}

/** A promise that settles when the test has to stop: rejected by the time-out, resolved by the signal. */
function stopTest(timeout, signal) {
  let { promise, resolve } = Promise.withResolvers();
  signal.addEventListener('abort', resolve, { __proto__: null, once: true });
  let timer;
  if (timeout !== null) {
    timer = setTimeout(resolve, timeout);
    timer.unref();
    promise = promise.then(() => { throw new ERR_TEST_FAILURE(`test timed out after ${timeout}ms`, kTestTimeoutFailure); });
    promise.catch(noop);
  }
  return { promise, dispose() { clearTimeout(timer); signal.removeEventListener('abort', resolve); } };
}
/** The callback of a test that takes one, and a promise for its call. */
function deferredCallback() {
  let calls = 0;
  const { promise, resolve, reject } = Promise.withResolvers();
  const done = (err) => {
    if (++calls > 2) return;
    if (calls === 2) throw new ERR_TEST_FAILURE('callback invoked multiple times', kMultipleCallbackInvocations);
    if (err) reject(err); else resolve();
  };
  return { promise, done };
}

class TestPlan {
  #waiting = null; #timer;
  constructor(count, options = {}) {
    validateUint32(count, 'count');
    validateObject(options, 'options');
    this.expected = count;
    this.actual = 0;
    const { wait } = options;
    if (typeof wait === 'number') validateNumber(wait, 'options.wait', 0, TIMEOUT_MAX);
    else if (typeof wait !== 'boolean' && wait !== undefined) throw new ERR_INVALID_ARG_TYPE('options.wait', ['boolean', 'number'], wait);
    if (wait !== undefined) this.wait = wait;
  }
  count() { this.actual++; if (this.#waiting !== null) this.check(); }
  /** Returns a promise while there are assertions to wait for. */
  check() {
    if (this.actual === this.expected) {
      clearTimeout(this.#timer);
      this.#waiting?.resolve();
      this.#waiting = null;
      return undefined;
    }
    if (this.wait === undefined || this.wait === false) throw new ERR_TEST_FAILURE(`plan expected ${this.expected} assertions but received ${this.actual}`, kTestCodeFailure);
    if (this.#waiting === null) {
      this.#waiting = Promise.withResolvers();
      const { reject } = this.#waiting;
      if (this.wait !== true) this.#timer = setTimeout(() => reject(new ERR_TEST_FAILURE(`plan timed out after ${this.wait}ms with ${this.actual} assertions when expecting ${this.expected}`, kTestTimeoutFailure)), this.wait);
    }
    return this.#waiting.promise;
  }
}

/** The first of some promises to settle. Takes as many turns as Node's does, since what a test began may go on meanwhile. */
const race = (promises) => new Promise((resolve, reject) => {
  Promise.race(promises.map((p) => new Promise((a, b) => { Promise.resolve(p).then(a, b); }))).then(resolve, reject);
});

const copied = ['deepEqual', 'deepStrictEqual', 'doesNotMatch', 'doesNotReject', 'doesNotThrow', 'equal', 'fail', 'ifError', 'match', 'notDeepEqual', 'notDeepStrictEqual', 'notEqual', 'notStrictEqual', 'partialDeepStrictEqual', 'rejects', 'strictEqual', 'throws'];
let assertionMethods;
function assertions() {
  if (assertionMethods !== undefined) return assertionMethods;
  const assert = require('assert');
  assertionMethods = new Map(copied.map((k) => [k, assert[k]]));
  const { called, callCount, lastCalledWith, nthCalledWith } = require('internal/test_runner/mock');
  for (const [k, f] of Object.entries({ called, callCount, lastCalledWith, nthCalledWith })) assertionMethods.set(k, f);
  return assertionMethods;
}
/** assert.register() */
function registerAssertion(name, fn) {
  validateString(name, 'name');
  validateFunction(fn, 'fn');
  assertions().set(name, fn);
}

class TestContext {
  #test; #assert;
  constructor(test) { this.#test = test; }
  get signal() { return this.#test.signal; }
  get name() { return this.#test.name; }
  get filePath() { return this.#test.entryFile; }
  get fullName() { return this.#test.fullName; }
  get error() { return this.#test.error; }
  get passed() { return this.#test.passed; }
  get attempt() { return this.#test.attempt ?? 0; }
  get tags() { return this.#test.tags; }
  get workerId() { return Number(process.env.NODE_TEST_WORKER_ID) || undefined; }
  diagnostic(message) { this.#test.diagnostic(message); }
  log(message, data) { this.#test.log(message, data); }
  plan(count, options = {}) {
    if (this.#test.plan !== null) throw new ERR_TEST_FAILURE('cannot set plan more than once', kTestCodeFailure);
    this.#test.plan = new TestPlan(count, options);
  }
  get assert() {
    if (this.#assert !== undefined) return this.#assert;
    const { plan } = this.#test, map = assertions(), assert = this.#assert = { __proto__: null };
    const { snapshot, fileSnapshot } = require('internal/test_runner/snapshot');
    if (!map.has('snapshot')) map.set('snapshot', snapshot);
    if (!map.has('fileSnapshot')) map.set('fileSnapshot', fileSnapshot);
    for (const [name, method] of map) assert[name] = (...args) => { plan?.count(); return Reflect.apply(method, this, args); };
    if (!map.has('ok')) { const { innerOk } = require('internal/assert/utils'); assert.ok = function ok(...args) { plan?.count(); innerOk(ok, ...args); }; }
    return assert;
  }
  get mock() { return (this.#test.mock ??= new MockTracker()); }
  runOnly(value) {
    if (value && this.#test.config.forbidOnly) failForbiddenOnly(this.#test.root, 'runOnly() is not allowed when forbidOnly is enabled');
    this.#test.runOnlySubtests = !!value;
  }
  skip(message) { this.#test.skip(message); }
  todo(message) { this.#test.todo(message); }
  test(name, options, fn) {
    const overrides = { __proto__: null, loc: callerLocation() };
    this.#test.plan?.count();
    return this.#test.createSubtest(Test, name, options, fn, overrides).start();
  }
  before(fn, options) { this.#test.createHook('before', fn, options, callerLocation()); }
  after(fn, options) { this.#test.createHook('after', fn, options, callerLocation()); }
  beforeEach(fn, options) { this.#test.createHook('beforeEach', fn, options, callerLocation()); }
  afterEach(fn, options) { this.#test.createHook('afterEach', fn, options, callerLocation()); }
  waitFor(condition, options = {}) {
    validateFunction(condition, 'condition');
    validateObject(options, 'options');
    const { interval = 50, timeout = 1000 } = options;
    validateNumber(interval, 'options.interval', 0, TIMEOUT_MAX);
    validateNumber(timeout, 'options.timeout', 0, TIMEOUT_MAX);
    const { promise, resolve, reject } = Promise.withResolvers();
    const none = Symbol();
    let cause = none, poller, timer;
    const done = (err, result) => { clearTimeout(poller); clearTimeout(timer); if (err === none) resolve(result); else reject(err); };
    timer = setTimeout(() => {
      const err = new Error('waitFor() timed out');
      if (cause !== none) err.cause = cause;
      done(err);
    }, timeout);
    const poll = async () => {
      try { done(none, await condition()); } catch (err) { cause = err; poller = setTimeout(poll, interval); }
    };
    poll();
    return promise;
  }
}
class SuiteContext {
  #suite;
  constructor(suite) { this.#suite = suite; }
  get signal() { return this.#suite.signal; }
  get name() { return this.#suite.name; }
  get filePath() { return this.#suite.entryFile; }
  get fullName() { return this.#suite.fullName; }
  get passed() { return this.#suite.passed; }
  get attempt() { return this.#suite.attempt ?? 0; }
  diagnostic(message) { this.#suite.diagnostic(message); }
  log(message, data) { this.#suite.log(message, data); }
}

/** What `expectFailure` was given: {label, match} or false. */
function parseExpectFailure(v) {
  if (v === undefined || v === false) return false;
  if (typeof v === 'string') return { __proto__: null, label: v, match: undefined };
  if (typeof v === 'function' || sys.kindOf(Object(v)) === 'RegExp') return { __proto__: null, label: undefined, match: v };
  if (typeof v !== 'object') return { __proto__: null, label: undefined, match: undefined };
  const keys = Object.keys(v);
  if (keys.length === 0) throw new ERR_INVALID_ARG_VALUE('options.expectFailure', v, 'must not be an empty object');
  if (keys.every((k) => k === 'match' || k === 'label')) return { __proto__: null, label: v.label, match: v.match };
  return { __proto__: null, label: undefined, match: v };
}
/** The run fails even if the test in question is filtered out or expected to fail. */
function failForbiddenOnly(root, message) {
  root.harness.success = false;
  root.diagnostic(message);
  process.exitCode = 1;
  throw new ERR_TEST_FAILURE(message, kTestCodeFailure);
}

class Test extends AsyncResource {
  reportedType = 'test';
  #frame; #reportedStart = false; #ctx;
  constructor(options) {
    super('Test');
    this.#frame = AsyncContextFrame.with(testStorage, this);
    let { fn, name, parent } = options;
    const { concurrency, entryFile, expectFailure, loc, only, timeout, todo, skip, signal, plan, tags } = options;
    if (typeof fn !== 'function') fn = noop;
    if (typeof name !== 'string' || name === '') name = (fn === noop ? '' : fn.name) || '<anonymous>';
    if (!(parent instanceof Test)) parent = null;
    this.name = name;
    this.parent = parent;
    this.testNumber = 0;
    this.outputSubtestCount = 0;
    this.diagnostics = [];
    this.filtered = this.filteredByName = this.filteredByTag = this.hasOnlyTests = false;
    const ownTags = tags === undefined ? emptyTags : checkTags(tags, 'options.tags');
    this.tags = parent === null || parent.tags.length === 0 ? ownTags : ownTags.length === 0 ? parent.tags : Object.freeze([...new Set([...parent.tags, ...ownTags])]);
    if (parent === null) {
      this.root = this;
      this.harness = options.harness;
      this.config = this.harness.config;
      this.concurrency = 1;
      this.nesting = 0;
      this.only = this.config.only;
      this.reporter = new TestsStream();
      this.runOnlySubtests = this.only;
      this.childNumber = 0;
      this.timeout = null;
      this.entryFile = entryFile;
      this.sameLocation = new Map(); // how many tests came from one place, for --test-rerun-failures
      this.nextTestId = 1;
      this.testId = 0;
    } else {
      const { config } = parent;
      if (only && config.forbidOnly) failForbiddenOnly(parent.root, 'The only option is not allowed when forbidOnly is enabled');
      this.root = parent.root;
      this.harness = null;
      this.config = config;
      this.concurrency = parent.concurrency;
      this.nesting = parent.parent === null ? parent.nesting : parent.nesting + 1;
      this.only = only;
      this.reporter = parent.reporter;
      this.runOnlySubtests = false;
      this.childNumber = parent.subtests.length + 1;
      this.timeout = parent.timeout;
      this.entryFile = parent.entryFile;
      this.testId = this.root.nextTestId++;
      if (this.#selectBy(only)) fn = noop;
    }
    switch (typeof concurrency) {
      case 'number': validateUint32(concurrency, 'options.concurrency', true); this.concurrency = concurrency; break;
      case 'boolean': this.concurrency = concurrency ? (parent === null ? Math.max(require('os').availableParallelism() - 1, 1) : Infinity) : 1; break;
      default: if (concurrency != null) throw new ERR_INVALID_ARG_TYPE('options.concurrency', ['boolean', 'number'], concurrency);
    }
    if (timeout != null && timeout !== Infinity) { validateNumber(timeout, 'options.timeout', 0, TIMEOUT_MAX); this.timeout = timeout; } else if (timeout == null) {
      const general = this.config.timeout;
      if (general != null && general !== Infinity) { validateNumber(general, 'this.config.timeout', 0, TIMEOUT_MAX); this.timeout = general; }
    }
    if (skip) fn = noop;
    this.abortController = new AbortController();
    this.outerSignal = signal;
    this.signal = this.abortController.signal;
    validateAbortSignal(signal, 'options.signal');
    this.onOuterAbort = () => {
      const error = this.outerSignal?.reason || new AbortError('The test was aborted');
      try { error.failureType = kAborted; } catch { /* a primitive or frozen reason */ }
      this.cancel(error);
    };
    signal?.addEventListener('abort', this.onOuterAbort, { __proto__: null, [require('internal/event_target').kResistStop]: true });
    this.fn = fn;
    this.mock = null;
    this.plan = null;
    this.expectedAssertions = plan;
    this.cancelled = false;
    this.expectFailure = parseExpectFailure(expectFailure) || this.parent?.expectFailure;
    this.skipped = skip !== undefined && skip !== false;
    this.isTodo = (todo !== undefined && todo !== false) || this.parent?.isTodo;
    this.startTime = null;
    this.endTime = null;
    this.passed = false;
    this.error = null;
    this.attempt = undefined;
    this.passedAttempt = undefined;
    this.message = typeof skip === 'string' ? skip : typeof todo === 'string' ? todo : null;
    this.activeSubtests = 0;
    this.random = this.config.randomize ? seededGenerator(this.config.randomSeed) : null; // picks the next pending subtest
    this.pendingSubtests = [];
    this.picking = false;
    this.readySubtests = new Map();
    this.unfinishedSubtests = new Set();
    this.subtestsPromise = null;
    this.subtests = [];
    this.nextReportOrder = 1;
    this.reportOrder = 0;
    this.waitingOn = 0;
    this.finished = false;
    this.hooks = { __proto__: null, before: [], after: [], beforeEach: [], afterEach: [], ownAfterEachCount: 0 };
    this.loc = loc === undefined ? undefined : mapLocation(loc, this.config.sourceMaps);
    if (this.loc !== undefined && this.root.harness.previousRuns) this.#replay();
  }
  /** Notes which filters leave this test out; one that is kept keeps those around it too. True when it must not do anything. */
  #selectBy(only) {
    const { filterByName, filterByOnly, filterByTags } = this.root.harness;
    const keepOuter = (key) => { if (!this[key]) for (let t = this.parent; t !== null && t[key]; t = t.parent) t[key] = false; };
    if (filterByName) { this.filteredByName = this.willBeFilteredByName(); keepOuter('filteredByName'); }
    if (filterByTags) { this.filteredByTag = this.willBeFilteredByTags(); keepOuter('filteredByTag'); }
    if (!filterByOnly) {
      if (only || this.parent.runOnlySubtests) this.diagnostic("'only' and 'runOnly' require the --test-only command-line option.");
      return false;
    }
    if (!this.only) return this.only === false;
    this.parent.runOnlySubtests = true;
    if (this.parent === this.root || this.parent.startTime === null) for (let t = this.parent; t !== null && !t.hasOnlyTests; t = t.parent) t.hasOnlyTests = true;
    return false;
  }
  /** --test-rerun-failures: a test that passed in an earlier attempt only repeats what it reported. */
  #replay() {
    const { harness, sameLocation } = this.root, base = rerunId(this.config.cwd, this.loc, harness.rerunEntryFile);
    const seen = sameLocation.get(base);
    sameLocation.set(base, (seen ?? 0) + 1);
    this.attempt = harness.previousRuns.length;
    const before = harness.previousRuns[this.attempt - 1]?.[seen === undefined ? base : `${base}:(${seen})`];
    if (before == null) return;
    this.passedAttempt = before.passed_on_attempt;
    if (before.duration_ms !== undefined) this.replayedDuration = Math.round(before.duration_ms * 1e6);
    const pretend = (t) => { t.startTime = now(); t.endTime = t.startTime + (t.replayedDuration ?? 0); };
    this.fn = () => {
      if (this.reportedType !== 'suite') pretend(this);
      for (const child of before.children ?? []) {
        const t = this.createSubtest(Test, child.name, {}, noop, { __proto__: null, loc: { line: child.line, column: child.column, file: child.file } });
        pretend(t);
        if (this.reportedType !== 'suite') t.start(); // a suite starts its tests itself
      }
    };
  }
  get fullName() {
    let name = this.name;
    if (this !== this.root) for (let t = this.parent; t !== this.root && t; t = t.parent) name = `${t.name} > ${name}`;
    return name;
  }
  /** Runs `fn` with this test as the owner of all that happens in it. No other frames may show in stack traces. */
  runInAsyncScope(fn, thisArg, ...args) {
    const id = this.asyncId();
    emitBefore(id, this.triggerAsyncId(), this);
    const prior = AsyncContextFrame.exchange(this.#frame);
    try { return Reflect.apply(fn, thisArg, args); } finally {
      AsyncContextFrame.exchange(prior);
      if (hasAsyncIdStack()) emitAfter(id);
    }
  }

  // ---- filters

  applyFilters() {
    if (this.error) return; // errors always show
    if (this.filteredByName || this.filteredByTag) this.filtered = true;
    else if (this.root.harness.filterByOnly && !this.only && !this.hasOnlyTests && (this.parent.runOnlySubtests || this.parent.hasOnlyTests || this.only === false)) this.filtered = true;
  }
  willBeFilteredByName() {
    const { namePatterns, skipPatterns } = this.config;
    return !!(namePatterns && !this.matchesName(namePatterns)) || !!(skipPatterns && this.matchesName(skipPatterns));
  }
  willBeFilteredByTags() { return !matches(this.config.tagFilters, this.tags); }
  matchesName(patterns) {
    if (patterns.some((re) => re.exec(this.name) !== null) || this.parent?.matchesName(patterns)) return true;
    let full = '';
    for (let t = this; t.parent; t = t.parent) full = ` ${t.name}${full}`;
    full = full.trim();
    return patterns.some((re) => re.exec(full) !== null);
  }

  // ---- subtests

  hasConcurrency() { return this.concurrency > this.activeSubtests; }
  /** Randomized tests get their place in the report when they are picked. */
  assignReportOrder(sub) { if (sub.reportOrder === 0) sub.reportOrder = this.nextReportOrder++; }
  async processPendingSubtests() {
    while (this.pendingSubtests.length > 0 && this.hasConcurrency()) {
      const at = this.random !== null && this.pendingSubtests.length > 1 ? Math.floor(this.random() * this.pendingSubtests.length) : 0;
      const [{ test, deferred }] = this.pendingSubtests.splice(at, 1);
      this.assignReportOrder(test);
      test.reporter.dequeue(test);
      await test.run();
      deferred.resolve();
    }
  }
  addReadySubtest(sub) {
    this.assignReportOrder(sub);
    this.readySubtests.set(sub.reportOrder, sub);
    if (this.unfinishedSubtests.delete(sub) && this.unfinishedSubtests.size === 0) this.subtestsPromise.resolve();
  }
  processReadySubtests(canSend) {
    for (let i = this.waitingOn, end = i + this.readySubtests.size; i < end; i++) {
      const sub = this.readySubtests.get(i);
      if (sub === undefined) return;
      canSend ||= this.isClearToSend();
      if (!canSend) return;
      sub.finalize();
      this.readySubtests.delete(i);
    }
  }
  isClearToSend() { return this.parent === null || (this.parent.waitingOn === this.reportOrder && this.parent.isClearToSend()); }
  createSubtest(Factory, name, options, fn, overrides) {
    if (typeof name === 'function') fn = name;
    else if (name !== null && typeof name === 'object') { fn = options; options = name; } else if (typeof options === 'function') fn = options;
    if (options === null || typeof options !== 'object') options = {};
    let parent = this;
    // A test that has finished cannot get new subtests: report them at the top level.
    const tooLate = this.finished || this.buildFinished;
    if (tooLate) while (parent.parent !== null) parent = parent.parent;
    const test = new Factory({ __proto__: null, fn, name, parent, ...options, ...overrides });
    if (parent.waitingOn === 0) { parent.waitingOn = test.childNumber; parent.subtestsPromise = Promise.withResolvers(); }
    if (tooLate) test.fail(new ERR_TEST_FAILURE('test could not be started because its parent finished', kParentAlreadyFinished));
    parent.subtests.push(test);
    return test;
  }

  // ---- hooks

  createHook(kind, fn, options, loc) {
    validateOneOf(kind, 'hook name', ['before', 'after', 'beforeEach', 'afterEach']);
    const hook = new TestHook(fn, options, this, kind, loc);
    if (kind === 'before' || kind === 'after') hook.run = once(hook.run, keep);
    // The test runs already: so does the hook. Subtests wait for it.
    if (kind === 'before' && this.startTime !== null) hook.run(this.runArgs()).then(() => { if (hook.error != null) this.fail(hook.error); });
    if (kind === 'afterEach') this.hooks.afterEach.splice(this.hooks.ownAfterEachCount++, 0, hook); // own ones before inherited ones
    else this.hooks[kind].push(hook);
  }
  inheritHooks() {
    this.hooks.beforeEach.unshift(...this.parent.hooks.beforeEach);
    this.hooks.afterEach.push(...this.parent.hooks.afterEach);
  }
  async runHook(kind, args) {
    try {
      const hooks = this.hooks[kind];
      for (let i = 0; i < hooks.length; i++) {
        await hooks[i].run(args);
        if (hooks[i].error) throw hooks[i].error;
      }
    } catch (err) {
      const error = new ERR_TEST_FAILURE(`failed running ${kind} hook`, kHookFailure);
      error.cause = isTestFailure(err) ? err.cause : err;
      throw error;
    }
  }

  // ---- outcome

  cancel(error) {
    if (this.endTime !== null || this.error !== null) return;
    this.fail(error || new ERR_TEST_FAILURE('test did not finish before its parent and was cancelled', kCancelledByParent));
    this.cancelled = true;
    this.abortController.abort();
  }
  fail(err) {
    if (this.error !== null) return;
    this.passed = false;
    if (this.expectFailure) {
      const { match } = this.expectFailure;
      if (match !== undefined) {
        const cause = (err?.code === 'ERR_TEST_FAILURE' && err.failureType === kTestCodeFailure && err.cause) || err;
        try { require('assert').throws(() => { throw cause; }, match); } catch (e) {
          this.error = new ERR_TEST_FAILURE('The test failed, but the error did not match the expected validation', kTestCodeFailure);
          this.error.cause = e;
          return;
        }
      }
      this.passed = true;
    }
    this.error = err;
  }
  pass() {
    if (this.error !== null) return;
    if (this.expectFailure && !this.skipped) this.error = new ERR_TEST_FAILURE('test was expected to fail but passed', kExpectedFailure);
    else this.passed = true;
  }
  skip(message) { this.skipped = true; this.message = message; }
  todo(message) { this.isTodo = true; this.message = message; }
  diagnostic(message) { this.diagnostics.push(message); }
  log(message, data) { validateString(message, 'message'); this.reporter.log(this, message, data); }

  // ---- running

  start() {
    const { parent } = this;
    this.applyFilters();
    if (this.filtered) {
      this.reporter = silent ??= new TestsStream();
      this.run = this.filteredRun;
    } else this.testNumber = ++parent.outputSubtestCount;
    parent.unfinishedSubtests.add(this);
    this.reporter.enqueue(this);
    if (this.root.harness.buildPromise || !parent.hasConcurrency() || parent.random !== null) {
      const deferred = Promise.withResolvers();
      parent.pendingSubtests.push({ test: this, deferred });
      // With a random order all siblings made in this turn take part in the first draw.
      if (!this.root.harness.buildPromise && parent.hasConcurrency() && !parent.picking) {
        parent.picking = true;
        queueMicrotask(() => { parent.picking = false; parent.processPendingSubtests(); });
      }
      return deferred.promise;
    }
    parent.assignReportOrder(this);
    this.reporter.dequeue(this);
    return this.run();
  }
  shouldAbort() {
    if (!this.signal.aborted && !this.outerSignal?.aborted) return false;
    this.onOuterAbort();
    return true;
  }
  getCtx() { return (this.#ctx ??= new TestContext(this)); }
  runArgs() { const ctx = this.getCtx(); return { __proto__: null, ctx, args: [ctx] }; }
  async filteredRun() {
    this.pass();
    this.subtests = [];
    this.report = noop;
    queueMicrotask(() => this.postRun());
  }
  /** The events of the `node.test` tracing channel. `fn` runs in the stores bound to its start. */
  trace() {
    const context = { __proto__: null, name: this.name, nesting: this.nesting, file: this.entryFile, type: this.reportedType };
    let end = () => testChannel.end.publish(context), error = (err) => testChannel.error.publish({ __proto__: null, ...context, error: err });
    return {
      wrap: (fn) => (!testChannel.start.hasSubscribers ? fn : (...args) => testChannel.start.runStores(context, () => {
        end = AsyncResource.bind(end);
        error = AsyncResource.bind(error);
        return Reflect.apply(fn, this, args);
      })),
      error(err) { if (testChannel.error.hasSubscribers) error(err); },
      end() { if (testChannel.end.hasSubscribers) end(); },
    };
  }
  async run() {
    const { parent } = this;
    if (parent !== null) { parent.activeSubtests++; this.inheritHooks(); }
    this.startTime ??= now();
    if (this.shouldAbort()) { this.postRun(); return; }
    const events = this.hookType === undefined ? this.trace() : null;
    const hookArgs = this.runArgs(), { args, ctx } = hookArgs;
    if (this.plan === null && this.expectedAssertions) ctx.plan(this.expectedAssertions);
    const skippedBefore = this.skipped;
    const after = async () => { if (this.hooks.after.length > 0) await this.runHook('after', hookArgs); };
    let hasRun = skippedBefore || !(parent?.hooks.afterEach.length > 0);
    const afterEach = () => { if (hasRun) return undefined; hasRun = true; return parent.runHook('afterEach', hookArgs); };
    let stop;
    try {
      if (parent?.hooks.before.length > 0) await parent.runHook('before', parent.runArgs());
      if (parent?.hooks.beforeEach.length > 0 && !this.skipped) await parent.runHook('beforeEach', hookArgs);
      stop = stopTest(this.timeout, this.signal);
      const fn = events === null ? this.fn : events.wrap(this.fn);
      let result;
      if (this.fn.length === args.length + 1) {
        const { promise, done } = deferredCallback();
        result = this.runInAsyncScope(fn, ctx, ...args, done);
        if (sys.kindOf(Object(result)) === 'Promise') { promise.catch(noop); this.fail(new ERR_TEST_FAILURE('passed a callback but also returned a Promise', kCallbackAndPromisePresent)); } else result = promise;
      } else result = this.runInAsyncScope(fn, ctx, ...args);
      await race([result, stop.promise]);
      this.shouldAbort();
      if (this.subtestsPromise !== null) await race([this.subtestsPromise.promise, stop.promise]);
      const planned = this.plan?.check();
      if (planned) await race([planned, stop.promise]);
      this.pass();
      await afterEach();
      await after();
    } catch (err) {
      events?.error(err);
      if (!isTestFailure(err)) this.fail(new ERR_TEST_FAILURE(err, kTestCodeFailure));
      else if (err.failureType === kTestTimeoutFailure) this.cancel(err);
      else this.fail(err);
      try { await afterEach(); } catch { /* the test failed already */ }
      try { await after(); } catch { /* likewise */ }
    } finally {
      stop?.dispose();
      if (parent !== null) this.abortController.abort(); // hooks run again, and the root goes on
      events?.end();
    }
    // The root test is over when the process is about to exit, unless that is to be forced now.
    if (parent !== null || this.hookType !== undefined) this.postRun();
    else if (this.config.forceExit) await this.harness.forceExit();
  }
  postRun(pendingError) {
    this.endTime ??= now();
    this.startTime ??= this.endTime;
    this.pendingSubtests = [];
    let failed = 0;
    for (const sub of this.subtests) {
      if (!sub.finished) { sub.cancel(pendingError); sub.postRun(pendingError); }
      if (!sub.passed && !sub.isTodo) failed++;
    }
    if ((this.passed || this.parent === null) && failed > 0) this.fail(new ERR_TEST_FAILURE(`${failed} subtest${failed > 1 ? 's' : ''} failed`, kSubtestsFailed));
    this.outerSignal?.removeEventListener('abort', this.onOuterAbort);
    this.mock?.reset();
    const { parent } = this;
    if (parent === null) { this.harness.finish(this); return; }
    if (!this.filtered) {
      const { details, directive } = this.reportDetails();
      details.passed = this.passed;
      this.testNumber ||= ++parent.outputSubtestCount;
      this.reporter.complete(this, details, directive);
      parent.activeSubtests--;
    }
    parent.addReadySubtest(this);
    parent.processReadySubtests(false);
    parent.processPendingSubtests();
  }

  // ---- reporting

  /** This test and its subtests are over, and it is its turn to report. */
  finalize() {
    this.processReadySubtests(true);
    this.report();
    this.parent.waitingOn++;
    this.finished = true;
    // The last one: global after() hooks may now let go of what keeps the loop alive.
    if (this.parent === this.root && this.root.waitingOn > this.root.subtests.length) this.root.run();
  }
  duration() { return (this.endTime - this.startTime) / 1e6; }
  clearExecutionTime() { this.startTime = now(); this.endTime = null; }
  reportStarted() {
    if (this.#reportedStart || this.parent === null) return;
    this.#reportedStart = true;
    this.parent.reportStarted();
    this.reporter.start(this);
  }
  report() {
    countCompletedTest(this, this.root.harness);
    if (this.outputSubtestCount > 0) this.reporter.plan(this.subtests[0].nesting, this.loc, this.outputSubtestCount);
    else this.reportStarted();
    const { details, directive } = this.reportDetails();
    this.reporter.result(this, details, directive);
    for (const message of this.diagnostics) this.reporter.diagnostic(this.nesting, this.loc, message);
  }
  reportDetails() {
    let directive;
    const details = { __proto__: null, duration_ms: this.duration() };
    if (this.skipped) directive = { __proto__: null, skip: this.message ?? true };
    else if (this.isTodo) directive = { __proto__: null, todo: this.message ?? true };
    else if (this.expectFailure) directive = { __proto__: null, expectFailure: this.expectFailure.label ?? true };
    if (this.reportedType) details.type = this.reportedType;
    if (!this.passed) details.error = this.error;
    if (this.attempt !== undefined) details.attempt = this.attempt;
    if (this.passedAttempt !== undefined) details.passed_on_attempt = this.passedAttempt;
    const names = [];
    for (let t = this.parent; t && t !== this.root; t = t.parent) names.unshift(t.name);
    if (names.length > 0) details.classname = names.join('.'); // for junit
    return { __proto__: null, details, directive };
  }
}
let silent; // where filtered tests report to

/** A before/after/beforeEach/afterEach function. */
class TestHook extends Test {
  reportedType = 'hook';
  #args;
  constructor(fn, options, parent, hookType, loc) {
    validateFunction(fn, 'fn');
    const { timeout, signal } = options ?? {};
    super({ __proto__: null, fn, loc, timeout, signal, harness: parent.root.harness });
    this.parentTest = parent;
    this.hookType = hookType;
  }
  run(args) {
    if (this.error && !this.outerSignal?.aborted) {
      this.passed = false;
      this.error = null;
      this.abortController.abort();
      this.abortController = new AbortController();
      this.signal = this.abortController.signal;
    }
    this.#args = args;
    return super.run();
  }
  getCtx() { return this.parentTest.getCtx(); }
  runArgs() { return this.#args; }
  willBeFilteredByName() { return false; }
  postRun() {
    const { error, loc, parentTest: parent } = this;
    if (!error || parent !== parent.root || this.hookType !== 'after') return;
    // nothing is left to fail: the hook is reported as a test named after its file
    if (isTestFailure(error)) error.failureType = kHookFailure;
    this.endTime ??= now();
    parent.reporter.result({ __proto__: null, passed: false, nesting: 0, loc, testNumber: parent.subtests.length + 1, name: loc?.file, tags: parent.tags }, { __proto__: null, duration_ms: this.duration(), error });
  }
}

class Suite extends Test {
  reportedType = 'suite';
  #events; #ctx;
  constructor(options) {
    super(options);
    if (options.timeout == null) this.timeout = null;
    // patterns pick what runs even when skipping would drop the body
    if (this.config.namePatterns !== null && this.config.skipPatterns !== null && !options.skip) { this.fn = options.fn || this.fn; this.skipped = false; }
    this.buildSuite = this.build();
    this.fn = noop;
  }
  /** Runs the body, which declares the tests. */
  async build() {
    this.#events = this.trace();
    try {
      const { ctx, args } = this.runArgs();
      await this.runInAsyncScope(this.#events.wrap(this.fn), ctx, ...args);
    } catch (err) {
      this.#events.error(err);
      this.fail(new ERR_TEST_FAILURE(err, kTestCodeFailure));
    }
    this.buildFinished = true;
  }
  runArgs() { const ctx = (this.#ctx ??= new SuiteContext(this)); return { __proto__: null, ctx, args: [ctx] }; }
  async filteredRun() { await this.buildSuite; return super.filteredRun(); }
  async run() {
    const { parent } = this;
    this.inheritHooks();
    const hookArgs = this.runArgs();
    const after = once(() => this.runHook('after', hookArgs), keep);
    let stop;
    try {
      parent.activeSubtests++;
      await this.buildSuite;
      this.startTime = now();
      if (this.shouldAbort()) { this.subtests = []; this.postRun(); return; }
      if (parent.hooks.before.length > 0) await parent.runHook('before', parent.runArgs());
      await this.runHook('before', hookArgs);
      stop = stopTest(this.timeout, this.signal);
      const subtests = this.skipped || this.error ? [] : this.subtests;
      await race([whenAll(subtests, (s) => s.start()), stop.promise]);
      await after();
      this.pass();
    } catch (err) {
      try { await after(); } catch { /* the suite failed already */ }
      this.fail(isTestFailure(err) ? err : new ERR_TEST_FAILURE(err, kTestCodeFailure));
    } finally {
      stop?.dispose();
      this.#events.end();
    }
    this.postRun();
  }
}

/** The context of the test, suite or hook that runs. */
function getTestContext() {
  const test = testStorage.getStore();
  return test === undefined || test === reporterScope ? undefined : test.getCtx();
}

module.exports = {
  Test, Suite, TestContext, SuiteContext, callerLocation, registerAssertion, getTestContext,
  kCancelledByParent, kAborted, kTestCodeFailure, kSubtestsFailed, kTestTimeoutFailure, kHookFailure,
};
