'use strict';
// Tests, suites and hooks of node:test. The harness (harness.js) owns the root test.
const { codes: { ERR_INVALID_ARG_TYPE, ERR_TEST_FAILURE }, AbortError } = require('internal/errors');
const { validateAbortSignal, validateFunction, validateNumber, validateObject, validateOneOf, validateUint32 } = require('internal/validators');
const { AsyncContextFrame } = require('internal/async_context');
const { AsyncLocalStorage } = require('async_hooks');
const { MockTracker } = require('internal/test_runner/mock');

const kSubtestsFailed = 'subtestsFailed', kTestCodeFailure = 'testCodeFailure', kTestTimeoutFailure = 'testTimeoutFailure', kCancelledByParent = 'cancelledByParent',
  kAborted = 'testAborted', kParentAlreadyFinished = 'parentAlreadyFinished', kHookFailure = 'hookFailed', kMultipleCallbackInvocations = 'multipleCallbackInvocations',
  kCallbackAndPromisePresent = 'callbackAndPromisePresent';
const TIMEOUT_MAX = 2 ** 31 - 1;
const noop = () => {};
const now = () => sys.hrtime();
const currentTest = new AsyncLocalStorage(); // the Test, Suite or TestHook running
const isTestFailure = (err) => err?.code === 'ERR_TEST_FAILURE' && err.failureType !== undefined;
// taken before user code can mock them
const { setTimeout, clearTimeout } = require('timers');

/** {file, line, column} of the first caller outside the library. */
function callerLocation() {
  const raw = sys.callSites(30);
  for (let i = 0; i + 8 <= raw.length; i += 8) {
    const file = raw[i + 3];
    if (raw[i + 6] & 16) continue; // a built-in function
    if (file === '') return undefined; // eval
    if (!file.startsWith('node:')) {
      return { __proto__: null, file: file.startsWith('file:') ? require('internal/url').fileURLToPath(file) : file, line: raw[i + 4], column: raw[i + 5] };
    }
  }
  return undefined;
}

function stopTest(timeout, signal) {
  const { promise, reject } = Promise.withResolvers();
  promise.catch(noop);
  let timer;
  if (timeout !== null && timeout !== Infinity) {
    timer = setTimeout(() => reject(new ERR_TEST_FAILURE(`test timed out after ${timeout}ms`, kTestTimeoutFailure)), timeout);
    timer.unref();
  }
  const onAbort = () => reject(signal.reason instanceof Error && isTestFailure(signal.reason) ? signal.reason : new AbortError(undefined, { cause: signal.reason }));
  signal.addEventListener('abort', onAbort, { __proto__: null, once: true });
  return { promise, dispose() { clearTimeout(timer); signal.removeEventListener('abort', onAbort); } };
}
const runOnce = (fn, keep = true) => {
  let result, ran = false;
  return (...args) => { if (ran) return keep ? result : undefined; ran = true; return (result = fn(...args)); };
};

class TestPlan {
  #deferred; #timer;
  constructor(count, options = {}) {
    validateUint32(count, 'count');
    validateObject(options, 'options');
    this.expected = count;
    this.actual = 0;
    const { wait } = options;
    if (typeof wait !== 'boolean' && wait !== undefined && typeof wait !== 'number') throw new ERR_INVALID_ARG_TYPE('options.wait', ['boolean', 'number'], wait);
    if (typeof wait === 'number') validateNumber(wait, 'options.wait', 0, TIMEOUT_MAX);
    this.wait = wait;
  }
  count() {
    this.actual++;
    if (this.#deferred && this.actual >= this.expected) { clearTimeout(this.#timer); this.#deferred.resolve(); this.#deferred = undefined; }
  }
  #error(text) { return new ERR_TEST_FAILURE(text, kTestCodeFailure); }
  check() {
    if (this.actual === this.expected) return undefined;
    if (this.wait === undefined || this.wait === false || this.actual > this.expected) throw this.#error(`plan expected ${this.expected} assertions but received ${this.actual}`);
    this.#deferred = Promise.withResolvers();
    if (typeof this.wait === 'number') {
      const { reject } = this.#deferred;
      this.#timer = setTimeout(() => reject(new ERR_TEST_FAILURE(`plan timed out after ${this.wait}ms with ${this.actual} assertions when expecting ${this.expected}`, kTestTimeoutFailure)), this.wait);
      this.#timer.unref();
    }
    return this.#deferred.promise;
  }
}

const customAssertions = new Map();
let assertionMethods;
function assertions() {
  if (assertionMethods !== undefined) return assertionMethods;
  const assert = require('assert');
  assertionMethods = new Map();
  for (const k of Object.keys(assert)) if (!['AssertionError', 'strict', 'Assert', 'options'].includes(k) && typeof assert[k] === 'function') assertionMethods.set(k, assert[k]);
  const { called, callCount, lastCalledWith, nthCalledWith } = require('internal/test_runner/mock');
  for (const [k, f] of Object.entries({ called, callCount, lastCalledWith, nthCalledWith })) assertionMethods.set(k, f);
  const { snapshot, fileSnapshot } = require('internal/test_runner/snapshot');
  assertionMethods.set('snapshot', snapshot);
  assertionMethods.set('fileSnapshot', fileSnapshot);
  for (const [k, f] of customAssertions) assertionMethods.set(k, f);
  return assertionMethods;
}
function registerAssertion(name, fn) {
  require('internal/validators').validateString(name, 'name');
  validateFunction(fn, 'fn');
  customAssertions.set(name, fn);
  assertionMethods?.set(name, fn);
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
  get workerId() { const id = process.env.NODE_TEST_WORKER_ID; return id === undefined ? undefined : Number(id) || undefined; }
  get tags() { return [...this.#test.tags]; }
  diagnostic(message) { this.#test.diagnostic(message); }
  log(message) { this.#test.root.reporter.log?.(this.#test.nesting, this.#test.loc, message); }
  plan(count, options) {
    if (this.#test.plan !== null) throw new ERR_TEST_FAILURE('cannot set plan more than once', kTestCodeFailure);
    this.#test.plan = new TestPlan(count, options);
  }
  get assert() {
    if (this.#assert === undefined) {
      const test = this.#test, assert = (...args) => { test.plan?.count(); return assertions().get('ok')(...args); };
      for (const [name, method] of assertions()) {
        assert[name] = { [name]: (...args) => {
          test.plan?.count();
          return Reflect.apply(method, name === 'snapshot' || name === 'fileSnapshot' ? test : this, args);
        } }[name];
      }
      this.#assert = assert;
    }
    return this.#assert;
  }
  get mock() { return (this.#test.mock ??= new MockTracker()); }
  runOnly(value) { this.#test.runOnlySubtests = !!value; }
  skip(message) { this.#test.skip(message); }
  todo(message) { this.#test.todo(message); }
  get test() {
    const run = (name, options, fn) => {
      const test = this.#test;
      test.plan?.count();
      const sub = test.createSubtest(Test, name, options, fn, { loc: callerLocation() });
      return sub.start();
    };
    for (const k of ['skip', 'todo', 'only', 'expectFailure']) run[k] = (name, options, fn) => { const a = shuffle(name, options, fn); return run(a.name, { ...a.options, [k]: true }, a.fn); };
    return run;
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
  get tags() { return [...this.#suite.tags]; }
  get passed() { return this.#suite.passed; }
  get attempt() { return this.#suite.attempt ?? 0; }
  diagnostic(message) { this.#suite.diagnostic(message); }
  log(message) { this.#suite.root.reporter.log?.(this.#suite.nesting, this.#suite.loc, message); }
}
Object.defineProperty(SuiteContext, 'name', { value: 'SuiteContext' });

/** Sorts out (name, options, fn) with any of them left out. */
function shuffle(name, options, fn) {
  if (typeof name === 'function') fn = name;
  else if (name !== null && typeof name === 'object') { fn = options; options = name; } else if (typeof options === 'function') fn = options;
  if (options === null || typeof options !== 'object') options = {};
  return { name: typeof name === 'string' ? name : undefined, options, fn };
}

let tagsWarned = false;
function checkTags(tags) {
  if (tags === undefined) return [];
  const { validateArray, validateString } = require('internal/validators');
  const { ERR_INVALID_ARG_VALUE } = require('internal/errors').codes;
  validateArray(tags, 'options.tags');
  const out = [];
  tags.forEach((t, i) => {
    validateString(t, `options.tags[${i}]`);
    if (t === '') throw new ERR_INVALID_ARG_VALUE(`options.tags[${i}]`, t, 'must not be an empty string');
    out.push(t.toLowerCase());
  });
  if (!tagsWarned && out.length > 0) { tagsWarned = true; require('internal/util').emitExperimentalWarning('Test tags'); }
  return [...new Set(out)];
}

/** What `expectFailure` was given: {label, match} or undefined. */
function parseExpectFailure(v) {
  if (v === undefined || v === false) return undefined;
  if (typeof v === 'string') return { label: v, match: undefined };
  if (typeof v === 'function' || v instanceof RegExp || v instanceof Error) return { label: undefined, match: v };
  if (typeof v === 'object' && v !== null) {
    const keys = Object.keys(v);
    if (keys.length === 0) throw new (require('internal/errors').codes.ERR_INVALID_ARG_VALUE)('options.expectFailure', v, 'must not be an empty object');
    if (keys.every((k) => k === 'match' || k === 'label')) return { label: v.label, match: v.match };
    return { label: undefined, match: v };
  }
  return v ? { label: undefined, match: undefined } : undefined;
}

class Test {
  reportedType = 'test';
  constructor(options) {
    let { fn, name, parent } = options;
    const { concurrency, entryFile, expectFailure, only, timeout, todo, skip, signal, plan, loc, tags } = options;
    if (typeof name !== 'string' || name === '') name = fn?.name || '<anonymous>';
    if (typeof fn !== 'function') fn = noop;
    this.name = name;
    this.fn = fn;
    this.parent = parent;
    this.loc = loc;
    this.childNumber = 0;
    this.outputSubtestCount = 0;
    this.testNumber = 0;
    if (parent === null) {
      this.root = this;
      this.config = options.config;
      this.concurrency = 1;
      this.nesting = 0;
      this.only = this.config.only;
      this.reporter = options.reporter;
      this.runOnlySubtests = this.only;
      this.timeout = Infinity;
      this.entryFile = entryFile;
      this.hooks = { __proto__: null, before: [], after: [], beforeEach: [], afterEach: [], ownAfterEachCount: 0 };
      this.tags = [];
    } else {
      this.root = parent.root;
      this.config = parent.config;
      this.reporter = parent.reporter;
      this.concurrency = parent.concurrency;
      this.nesting = parent === parent.root ? parent.nesting : parent.nesting + 1;
      this.only = only;
      this.runOnlySubtests = false;
      this.timeout = parent.timeout;
      this.entryFile = entryFile ?? parent.entryFile;
      this.childNumber = parent.subtests.length + 1;
      this.hooks = { __proto__: null, before: [], after: [], beforeEach: parent.hooks.beforeEach.slice(), afterEach: parent.hooks.afterEach.slice(), ownAfterEachCount: 0 };
      const own = checkTags(tags);
      this.tags = own.length === 0 ? parent.tags : [...new Set([...parent.tags, ...own])];
    }
    switch (typeof concurrency) {
      case 'number': validateUint32(concurrency, 'options.concurrency', true); this.concurrency = concurrency; break;
      case 'boolean': this.concurrency = concurrency ? (parent === null ? Math.max(require('os').availableParallelism() - 1, 1) : Infinity) : 1; break;
      default: if (concurrency != null) throw new ERR_INVALID_ARG_TYPE('options.concurrency', ['boolean', 'number'], concurrency);
    }
    if (timeout != null && timeout !== Infinity) { validateNumber(timeout, 'options.timeout', 0, TIMEOUT_MAX); this.timeout = timeout; }
    else if (timeout == null && parent !== null && this.config.timeout !== undefined) this.timeout = this.config.timeout;
    this.expectFailure = parseExpectFailure(expectFailure);
    if (signal !== undefined) validateAbortSignal(signal, 'options.signal');
    this.outerSignal = signal;
    this.abortController = new AbortController();
    this.signal = this.abortController.signal;
    if (signal) {
      this.onOuterAbort = () => this.cancelByOuter();
      if (signal.aborted) this.onOuterAbort.pending = true;
      else signal.addEventListener('abort', this.onOuterAbort, { __proto__: null, once: true });
    }
    this.plan = null;
    if (plan !== undefined) this.plan = new TestPlan(plan);
    this.mock = null;
    this.cancelled = false;
    this.skipped = skip !== undefined && skip !== false;
    this.isTodo = (todo !== undefined && todo !== false) || !!parent?.isTodo && parent !== parent.root;
    this.startTime = null;
    this.endTime = null;
    this.passed = false;
    this.error = null;
    this.message = typeof skip === 'string' ? skip : typeof todo === 'string' ? todo : null;
    this.diagnostics = [];
    this.activeSubtests = 0;
    this.pendingSubtests = [];
    this.readySubtests = new Map();
    this.subtests = [];
    this.waitingOn = 0;
    this.finished = false;
    this.started = false;
    this.subtestsDone = null;
    this.filtered = false;
    if (parent !== null) this.selectBy(only);
    if (skip) this.fn = noop;
  }
  /** Notes which filters leave this test out; one that is kept keeps the suites around it too. */
  selectBy(only) {
    const { byOnly: onlyMode, namePatterns, skipPatterns, tagFilter } = this.config;
    const keep = (key) => { if (!this[key]) for (let t = this.parent; t !== null && t[key]; t = t.parent) t[key] = false; };
    if (namePatterns || skipPatterns) { this.leftOutByName = this.isLeftOutByName(namePatterns, skipPatterns); keep('leftOutByName'); }
    if (tagFilter) { this.leftOutByTag = !tagFilter(this.tags); keep('leftOutByTag'); }
    if (onlyMode) {
      if (this.only) {
        this.parent.runOnlySubtests = true;
        if (this.parent === this.root || this.parent.startTime === null) for (let t = this.parent; t !== null && !t.hasOnlyTests; t = t.parent) t.hasOnlyTests = true;
      } else if (this.only === false) this.fn = noop;
    } else if (only || this.parent.runOnlySubtests) this.diagnostic("'only' and 'runOnly' require the --test-only command-line option.");
  }
  isLeftOutByName(namePatterns, skipPatterns) { return !!(namePatterns && !this.matchesName(namePatterns)) || !!(skipPatterns && this.matchesName(skipPatterns)); }
  applyFilters() {
    if (this.error) return;
    const { parent } = this;
    if (this.leftOutByName || this.leftOutByTag) this.filtered = true;
    else if (this.config.byOnly && !this.only && !this.hasOnlyTests && (parent.runOnlySubtests || parent.hasOnlyTests || this.only === false)) this.filtered = true;
  }
  get fullName() { let n = this.name; for (let p = this.parent; p && p.parent !== null; p = p.parent) n = `${p.name} > ${n}`; return n; }
  patternName() { let n = this.parent === null ? '' : this.name; for (let p = this.parent; p && p.parent !== null; p = p.parent) n = `${p.name} ${n}`; return n; }
  matchesName(patterns) {
    if (patterns.some((re) => re.test(this.name)) || this.parent?.matchesName(patterns)) return true;
    const full = this.patternName();
    return patterns.some((re) => re.test(full));
  }
  hasConcurrency() { return this.concurrency > this.activeSubtests; }
  createSubtest(Factory, name, options, fn, overrides) {
    ({ name, options, fn } = shuffle(name, options, fn));
    let parent = this;
    // A test that has finished, or been stopped, cannot get new subtests: report them at the top level.
    let failed = false;
    if (this.finished || this.buildFinished) {
      while (parent.parent !== null) parent = parent.parent;
      failed = true;
    }
    const test = new Factory({ __proto__: null, fn, name, parent, ...options, ...overrides });
    if (parent.waitingOn === 0) parent.waitingOn = test.childNumber;
    if (failed) {
      test.fn = noop;
      test.fail(new ERR_TEST_FAILURE('test could not be started because its parent finished', kParentAlreadyFinished));
      test.filtered = false;
    }
    parent.subtests.push(test);
    return test;
  }
  createHook(name, fn, options, loc) {
    validateOneOf(name, 'hook name', ['before', 'after', 'beforeEach', 'afterEach']);
    const hook = new TestHook(fn, options, this, name, loc);
    if (name === 'before' || name === 'after') hook.run = runOnce(hook.run.bind(hook));
    if (name === 'before' && this.startTime !== null) {
      // The test runs already: so does the hook. Subtests wait for it.
      this.hooks.before.push(hook);
      Promise.resolve(hook.run(this.runArgs())).then(() => { if (hook.error != null) this.fail(hook.error); });
      return;
    }
    if (name === 'afterEach') {
      // own hooks run before inherited ones
      this.hooks.afterEach.splice(this.hooks.ownAfterEachCount++, 0, hook);
    } else this.hooks[name].push(hook);
  }
  fail(err) {
    if (this.error !== null) return;
    this.passed = false;
    this.error = err;
    if (this.expectFailure && !this.cancelled && !this.skipped && this.expectedErrorMatches(err)) { this.passed = true; this.failedAsExpected = true; }
    this.endTime = now();
  }
  expectedErrorMatches(err) {
    const { match } = this.expectFailure;
    if (match === undefined) return true;
    const cause = err?.code === 'ERR_TEST_FAILURE' && err.cause !== undefined ? err.cause : err;
    try { require('assert').throws(() => { throw cause; }, match); return true; } catch (e) {
      this.error = new ERR_TEST_FAILURE('The test failed, but the error did not match the expected validation', kTestCodeFailure);
      this.error.cause = e;
      return false;
    }
  }
  pass() {
    if (this.error === null && this.expectFailure && !this.skipped) { this.expectFailure.unmet = true; const e = this.expectFailure; this.expectFailure = undefined; this.fail(new ERR_TEST_FAILURE('test was expected to fail but passed', kTestCodeFailure)); this.expectFailure = e; return; }
    if (this.endTime !== null) return;
    this.passed = this.error === null;
    this.endTime = now();
  }
  cancel(error) {
    if (this.endTime !== null || this.error !== null) return;
    this.cancelled = true;
    this.fail(error || new ERR_TEST_FAILURE('test did not finish before its parent and was cancelled', kCancelledByParent));
    this.abortController.abort();
  }
  cancelByOuter() {
    const error = this.outerSignal?.reason || new AbortError('The test was aborted');
    try { error.failureType = kAborted; } catch { /* a primitive reason */ }
    this.cancel(error);
  }
  skip(message) { this.skipped = true; this.message = message; }
  todo(message) { this.isTodo = true; this.message = message; }
  diagnostic(message, level = 'info') { this.diagnostics.push({ message, level }); }
  start() {
    if (this.parent.subtestsDone === null) this.parent.subtestsDone = Promise.withResolvers();
    this.parent.unfinished = (this.parent.unfinished ?? 0) + 1;
    this.started = true;
    this.applyFilters();
    if (this.filtered) this.run = this.runFiltered;
    this.reporter.enqueue(this.nesting, this.loc, this.name, this.reportedType, this.filtered, this.tags);
    if (this.root.harness.building || !this.parent.hasConcurrency()) {
      const deferred = Promise.withResolvers();
      this.parent.pendingSubtests.push({ test: this, deferred });
      return deferred.promise;
    }
    this.reporter.dequeue(this.nesting, this.loc, this.name, this.reportedType, this.filtered, this.tags);
    return this.run();
  }
  async processPendingSubtests() {
    while (this.pendingSubtests.length > 0 && this.hasConcurrency()) {
      const { test, deferred } = this.pendingSubtests.shift();
      this.reporter.dequeue(test.nesting, test.loc, test.name, test.reportedType, test.filtered, test.tags);
      deferred.resolve(await test.run());
    }
  }
  runArgs() { this.ctx ??= new TestContext(this); return { __proto__: null, ctx: this.ctx, args: [this.ctx] }; }
  shouldAbort() {
    if (!this.signal.aborted && !this.outerSignal?.aborted) return false;
    this.cancelByOuter();
    return true;
  }
  async runHook(kind, hookArgs) {
    try {
      for (const hook of this.hooks[kind].slice()) {
        await hook.run(hookArgs);
        if (hook.error) throw hook.error;
      }
    } catch (err) {
      const error = new ERR_TEST_FAILURE(`failed running ${kind} hook`, kHookFailure);
      error.cause = isTestFailure(err) && err.cause !== undefined ? err.cause : err;
      throw error;
    }
  }
  async runFiltered() {
    this.parent.activeSubtests++;
    if (this.buildSuite) await this.buildSuite;
    this.pass();
    this.subtests = [];
    await undefined;
    this.postRun();
  }
  scoped(fn, ...args) {
    // currentTest.run() without its frames, which would push the caller's out of short stack traces
    const prior = AsyncContextFrame.exchange(AsyncContextFrame.with(currentTest, this));
    try { return Reflect.apply(fn, args[0], args.slice(1)); } finally { AsyncContextFrame.exchange(prior); }
  }
  async run() {
    if (this.parent !== null) this.parent.activeSubtests++;
    this.startTime ??= now();
    this.root.harness?.diagnosticsStart?.(this);
    if (this.shouldAbort() || this.endTime !== null) { this.postRun(); return; }
    const hookArgs = this.runArgs();
    const { args, ctx } = hookArgs;
    const active = () => !this.filtered;
    const after = async () => { if (this.hooks.after.length > 0) await this.runHook('after', hookArgs); };
    const afterEach = runOnce(async () => { if (this.parent?.hooks.afterEach.length > 0 && !this.skipped && active()) await this.parent.runHook('afterEach', hookArgs); });
    let stop;
    try {
      if (this.parent?.hooks.before.length > 0 && active()) await this.parent.runHook('before', this.parent.runArgs());
      if (this.parent?.hooks.beforeEach.length > 0 && !this.skipped && active()) await this.parent.runHook('beforeEach', hookArgs);
      stop = stopTest(this.timeout, this.signal);
      const { fn } = this;
      if (fn.length === args.length + 1) {
        const { promise, resolve, reject } = Promise.withResolvers();
        promise.catch(noop);
        let calls = 0;
        const done = (err) => {
          // called again: an error, thrown in the caller when the test is over
          if (++calls > 1) {
            const e = new ERR_TEST_FAILURE('callback invoked multiple times', kMultipleCallbackInvocations);
            if (calls > 2) return;
            throw e;
          }
          if (err) reject(err); else resolve();
        };
        const ret = this.scoped(fn, ctx, ...args, done);
        if (ret instanceof Promise) {
          this.fail(new ERR_TEST_FAILURE('passed a callback but also returned a Promise', kCallbackAndPromisePresent));
          await Promise.race([ret, stop.promise]);
        } else await Promise.race([promise, stop.promise]);
      } else await Promise.race([this.scoped(fn, ctx, ...args), stop.promise]);
      this.shouldAbort();
      if (this.subtestsDone !== null && this.unfinished > 0) await Promise.race([this.subtestsDone.promise, stop.promise]);
      if (this.plan !== null) {
        const p = this.plan.check();
        if (p) await Promise.race([p, stop.promise]);
      }
      this.pass();
      await afterEach();
      await after();
    } catch (err) {
      if (isTestFailure(err)) { if (err.failureType === kTestTimeoutFailure) this.cancel(err); else this.fail(err); } else if (this.signal.aborted && this.endTime !== null) void 0;
      else this.fail(new ERR_TEST_FAILURE(err, kTestCodeFailure));
      try { await afterEach(); } catch { /* the test failed already */ }
      try { await after(); } catch { /* likewise */ }
    } finally {
      stop?.dispose();
      if (this.parent !== null) this.abortController.abort();
    }
    if (this.parent !== null) this.postRun();
    else if (this.config.forceExit) setImmediate(() => { this.postRun(); this.reporter.once('close', () => process.exit()); if (this.reporter.readableEnded) process.exit(); });
  }
  postRun(pendingError) {
    if (this.reported) return;
    this.reported = true;
    this.endTime ??= now();
    this.startTime ??= this.endTime;
    this.pendingSubtests = [];
    let failed = 0;
    for (const sub of this.subtests) {
      if (!sub.finished) { sub.cancel(pendingError); sub.postRun(pendingError); }
      if (!sub.passed && !sub.isTodo) failed++;
    }
    if ((this.passed || this.parent === null) && failed > 0) {
      this.passed = false;
      this.error = new ERR_TEST_FAILURE(`${failed} subtest${failed > 1 ? 's' : ''} failed`, kSubtestsFailed);
    }
    if (this.onOuterAbort) this.outerSignal.removeEventListener('abort', this.onOuterAbort);
    this.mock?.reset();
    if (this.parent !== null) {
      if (!this.filtered) {
        const r = this.reportDetails();
        r.details.passed = this.passed;
        this.reporter.complete(this.nesting, this.loc, this.childNumber, this.name, r.details, r.directive, this.tags);
        this.parent.outputSubtestCount++;
      }
      this.parent.activeSubtests--;
      this.parent.readySubtests.set(this.childNumber, this);
      this.parent.processReadySubtests(false);
      this.parent.processPendingSubtests();
      if (--this.parent.unfinished === 0) this.parent.subtestsDone?.resolve();
    } else {
      const { harness, loc, nesting, reporter } = this;
      this.processReadySubtests(true);
      const { counters } = harness;
      reporter.plan(nesting, loc, counters.topLevel);
      for (const d of this.diagnostics) reporter.diagnostic(nesting, loc, d.message, d.level);
      const duration = this.duration();
      for (const [k, n] of [['tests', counters.tests], ['suites', counters.suites], ['pass', counters.passed], ['fail', counters.failed], ['cancelled', counters.cancelled], ['skipped', counters.skipped], ['todo', counters.todo], ['duration_ms', duration]]) reporter.diagnostic(nesting, loc, `${k} ${n}`);
      reporter.summary(nesting, loc?.file, harness.success, { ...counters }, duration);
      if (!harness.watching) reporter.end();
    }
  }
  isClearToSend() { return this.parent === null || (this.parent.waitingOn === this.childNumber && this.parent.isClearToSend()); }
  processReadySubtests(canSend) {
    for (;;) {
      const sub = this.readySubtests.get(this.waitingOn);
      if (sub === undefined) return;
      // The first test of the range is reported when everything before it has been.
      if (!canSend && !this.isClearToSend()) return;
      this.readySubtests.delete(this.waitingOn);
      sub.finalize();
    }
  }
  finalize() {
    this.processReadySubtests(true);
    if (!this.filtered) { this.testNumber = this.parent.reportedCount = (this.parent.reportedCount ?? 0) + 1; this.report(); }
    this.parent.waitingOn++;
    this.finished = true;
    const { root } = this;
    if (this.parent === root && root.activeSubtests <= 0 && root.pendingSubtests.length === 0 && root.readySubtests.size === 0 && !root.isBuilding) root.harness.rootIdle();
  }
  // a test that failed before it could start took no time, but did run
  duration() { const d = this.endTime - this.startTime; return d < 0 ? 1e-6 : d / 1e6; }
  report() {
    this.root.harness.count(this);
    if (this.outputSubtestCount > 0) this.reporter.plan(this.nesting + 1, this.loc, this.outputSubtestCount);
    else this.reportStarted();
    const { details, directive } = this.reportDetails();
    this.reporter[this.passed ? 'ok' : 'fail'](this.nesting, this.loc, this.testNumber, this.name, details, directive, this.tags);
    for (const d of this.diagnostics) this.reporter.diagnostic(this.nesting, this.loc, d.message, d.level);
  }
  reportStarted() {
    if (this.startReported || this.parent === null) return;
    this.startReported = true;
    this.parent.reportStarted();
    this.reporter.start(this.nesting, this.loc, this.name, this.tags);
  }
  reportDetails() {
    let directive;
    const text = (v) => (v === undefined || v === null || v === '' ? true : v);
    if (this.skipped) directive = { __proto__: null, skip: text(this.message) };
    else if (this.isTodo) directive = { __proto__: null, todo: text(this.message) };
    else if (this.expectFailure) directive = { __proto__: null, expectFailure: this.expectFailure.label ?? true };
    const details = { __proto__: null, duration_ms: this.duration(), type: this.reportedType };
    if (!this.passed) details.error = this.error;
    if (this.passedAttempt !== undefined) details.passed_on_attempt = this.passedAttempt;
    return { details, directive };
  }
}

/** A before/after/beforeEach/afterEach function. */
class TestHook extends Test {
  reportedType = 'hook';
  constructor(fn, options, parent, hookType, loc) {
    if (options === null || typeof options !== 'object') options = {};
    const { timeout, signal } = options;
    validateFunction(fn, 'fn');
    super({ __proto__: null, fn, loc, timeout, signal, parent: null, config: { ...parent.config, only: false, byOnly: false }, name: '' });
    this.root = parent.root;
    this.reporter = parent.reporter;
    this.owner = parent;
    this.hookType = hookType;
    this.name = hookType;
    this.hookTimeout = timeout;
  }
  run(hookArgs) {
    if (this.error && !this.outerSignal?.aborted) this.error = null;
    this.passed = false;
    this.endTime = null;
    this.startTime = null;
    this.hookArgs = hookArgs;
    this.subject = hookArgs.ctx;
    return this.runHookBody();
  }
  async runHookBody() {
    this.startTime = now();
    if (this.shouldAbort()) return;
    const stop = stopTest(this.timeout, this.signal);
    const { ctx, args } = this.hookArgs;
    try {
      if (this.fn.length > args.length) {
        const { promise, resolve, reject } = Promise.withResolvers();
        promise.catch(noop);
        let calls = 0;
        const ret = this.scoped(this.fn, ctx, ...args, (err) => { if (++calls > 1) throw new ERR_TEST_FAILURE('callback invoked multiple times', kMultipleCallbackInvocations); if (err) reject(err); else resolve(); });
        if (ret instanceof Promise) throw new ERR_TEST_FAILURE('passed a callback but also returned a Promise', kCallbackAndPromisePresent);
        await Promise.race([promise, stop.promise]);
      } else await Promise.race([this.scoped(this.fn, ctx, ...args), stop.promise]);
      if (this.error === null) this.passed = true;
    } catch (err) {
      this.error = isTestFailure(err) ? err : new ERR_TEST_FAILURE(err, kTestCodeFailure);
    } finally { stop.dispose(); this.endTime = now(); }
    const { owner, error } = this;
    if (error && owner.parent === null && this.hookType === 'after') {
      // nothing is left to fail: the hook is reported as a test named after its file
      error.failureType = kHookFailure;
      owner.root.harness.success = false;
      owner.reporter.fail(0, this.loc, owner.subtests.length + 1, this.loc?.file, { __proto__: null, duration_ms: this.duration(), error }, undefined, owner.tags);
    }
  }
  createSubtest(...args) { return this.owner.createSubtest(...args); }
  createHook(...args) { return this.owner.createHook(...args); }
}

class Suite extends Test {
  reportedType = 'suite';
  constructor(options) {
    super(options);
    if (options.timeout == null) this.timeout = null;
    // patterns pick what runs even when skipping would drop the body
    if (this.config.namePatterns && this.config.skipPatterns && !options.skip) { this.fn = options.fn || this.fn; this.skipped = false; }
    this.buildSuite = this.build();
    this.fn = noop;
  }
  async build() {
    this.isBuilding = true;
    try {
      const { ctx, args } = this.runArgs();
      await this.scoped(this.fn, ctx, ...args);
    } catch (err) { this.fail(new ERR_TEST_FAILURE(err, kTestCodeFailure)); } finally {
      this.isBuilding = false;
      this.buildFinished = true;
    }
  }
  runArgs() { this.ctx ??= new SuiteContext(this); return { __proto__: null, ctx: this.ctx, args: [this.ctx] }; }
  async run() {
    const hookArgs = this.runArgs();
    const after = runOnce(() => this.runHook('after', hookArgs));
    let stop;
    try {
      this.parent.activeSubtests++;
      await this.buildSuite;
      this.startTime = now();
      if (this.shouldAbort()) { this.subtests = []; this.postRun(); return; }
      if (this.parent.hooks.before.length > 0) await this.parent.runHook('before', this.parent.runArgs());
      if (!this.skipped && !this.error) await this.runHook('before', hookArgs);
      stop = stopTest(this.timeout, this.signal);
      const subtests = this.skipped || this.error ? [] : this.subtests;
      const promise = new Promise((resolve, reject) => {
        let left = subtests.length;
        if (left === 0) resolve();
        for (const s of subtests) s.start().then(() => { if (--left === 0) resolve(); }, reject);
      });
      await Promise.race([promise, stop.promise]);
      await after();
      this.pass();
    } catch (err) {
      try { await after(); } catch { /* the suite failed already */ }
      if (isTestFailure(err)) { if (err.failureType === kTestTimeoutFailure) this.cancel(err); else this.fail(err); } else this.fail(new ERR_TEST_FAILURE(err, kTestCodeFailure));
    } finally { stop?.dispose(); }
    this.postRun();
  }
}

module.exports = { Test, Suite, TestHook, TestContext, SuiteContext, currentTest, callerLocation, shuffle, registerAssertion, isTestFailure, kCancelledByParent, kAborted, kTestCodeFailure, kSubtestsFailed, checkTags };
