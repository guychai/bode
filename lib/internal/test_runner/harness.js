'use strict';
// The root test: who starts it, how it ends, and what the process does with stray errors and signals.
const { codes: { ERR_TEST_FAILURE } } = require('internal/errors');
const { validateFunction, validateString } = require('internal/validators');
const { Test, Suite, callerLocation, getTestContext, kCancelledByParent } = require('internal/test_runner/test');
const { testStorage, reporterScope, countCompletedTest, commandLine, rerunId } = require('internal/test_runner/utils');
const { clearInterval, setImmediate, setInterval } = require('timers');
const path = require('path');

let globalRoot, globalSetupDone = false;

/** Loads the module of --test-global-setup. */
async function loadGlobalSetup(file, cwd) {
  validateString(file, 'options.globalSetupPath');
  const { pathToFileURL } = require('internal/url');
  const ns = await require('internal/modules/esm/loader').importNamespace(pathToFileURL(path.resolve(cwd, file)).href, pathToFileURL(cwd + path.sep).href);
  if (ns.globalSetup) validateFunction(ns.globalSetup, 'globalSetupModule.globalSetup');
  if (ns.globalTeardown) validateFunction(ns.globalTeardown, 'globalSetupModule.globalTeardown');
  return { setup: ns.globalSetup, teardown: ns.globalTeardown };
}

/** Creates the root test. `rootOptions` are options of the test, `config` is that of the run. */
function createTree(rootOptions, config) {
  const build = Promise.withResolvers();
  const harness = {
    __proto__: null, config, success: true, watching: false, counters: null, previousRuns: null, rerunEntryFile: null, globalTeardown: null, coverage: null,
    buildPromise: build.promise, buildSuites: [], waitingForBuild: false, bootstrapPromise: null,
    filterByName: !!(config.namePatterns || config.skipPatterns), filterByOnly: config.isolation === 'process' || process.env.NODE_TEST_CONTEXT ? config.only : true, filterByTags: config.tagFilters != null,
    colorize: config.destinations.some((d) => (d === 'stdout' || d === 'stderr') && require('internal/tty').shouldColorize(process[d])),
    resetCounters() { harness.counters = { __proto__: null, tests: 0, failed: 0, passed: 0, cancelled: 0, skipped: 0, todo: 0, topLevel: 0, suites: 0 }; },
    async waitForBuild() { await Promise.all(harness.buildSuites); build.resolve(); },
    finish, forceExit, teardown: null,
    fail(message) { globalRoot.diagnostic(message); harness.success = false; process.exitCode = 1; },
  };
  harness.resetCounters();
  harness.bootstrapPromise = (async () => {
    if (globalSetupDone) return;
    globalSetupDone = true;
    if (!config.globalSetupPath) return;
    const { setup, teardown } = await loadGlobalSetup(config.globalSetupPath, config.cwd);
    harness.globalTeardown = teardown ?? null;
    await setup?.();
  })();
  globalRoot = new Test({ __proto__: null, ...rootOptions, harness, name: '<root>' });
  attachToProcess(globalRoot, config);
  globalRoot.startTime = sys.hrtime();
  return globalRoot;
}

/** An error nobody caught: it fails the test it comes from, while that runs. */
function strayError(eventName, root) {
  return (err) => {
    if (root.harness.bootstrapPromise) throw err; // nothing can be reported yet
    const test = testStorage.getStore();
    if (test === reporterScope) throw err;
    if (test && !test.finished && !test.hookType) {
      test.fail(new ERR_TEST_FAILURE(err, eventName));
      test.abortController.abort();
      return;
    }
    let message = `Error: A resource generated asynchronous activity after the test ended. This activity created the error "${err}" which triggered an ${eventName} event, caught by the test runner.`;
    if (test) {
      const name = test.hookType ? `Test hook "${test.hookType}"` : `Test "${test.name}"`;
      const at = test.loc ? ` at ${path.relative(root.config.cwd, test.loc.file)}:${test.loc.line}:${test.loc.column}` : '';
      message = `Error: ${name}${at} generated asynchronous activity after the test ended. This activity created the error "${err}" and would have caused the test to fail, but instead triggered an ${eventName} event.`;
    }
    root.harness.fail(message);
  };
}

/** The innermost tests that run. */
function runningTests(test, found = []) {
  if (test.startTime === null || test.finished) return found;
  for (const sub of test.subtests) runningTests(sub, found);
  if (test.activeSubtests === 0 && test.parent !== null) found.push({ __proto__: null, name: test.name, nesting: test.nesting, file: test.loc?.file, line: test.loc?.line, column: test.loc?.column });
  return found;
}

function attachToProcess(root, config) {
  const { harness } = root;
  if (config.coverage) {
    try { harness.coverage = require('internal/test_runner/coverage').setup(config); } catch (err) { harness.fail(`Warning: Code coverage could not be enabled. ${err}`); }
  }
  if (config.rerunFailuresFilePath) loadPreviousRuns(root, config);
  const onException = strayError('uncaughtException', root), onRejection = strayError('unhandledRejection', root);
  const onExit = async (killed) => {
    // global hooks run even when there are no tests
    if (root.subtests.length === 0 && (root.hooks.before.length > 0 || root.hooks.after.length > 0)) await root.run();
    if (killed !== true && root.subtestsPromise !== null) {
      // tests may wait for something that doesn't hold the loop open
      const hold = setInterval(() => {}, 2 ** 31 - 1);
      await root.subtestsPromise.promise;
      clearInterval(hold);
    }
    root.postRun(new ERR_TEST_FAILURE('Promise resolution is still pending but the event loop has already resolved', kCancelledByParent));
    const teardown = harness.globalTeardown;
    harness.globalTeardown = null;
    await teardown?.();
    process.removeListener('uncaughtException', onException);
    process.removeListener('unhandledRejection', onRejection);
    process.removeListener('beforeExit', onExit);
    if (config.isTestRunner) { process.removeListener('SIGINT', onSignal); process.removeListener('SIGTERM', onSignal); }
  };
  const onSignal = async () => {
    const running = runningTests(root);
    if (running.length > 0) {
      root.reporter.interrupted(running);
      await new Promise((resolve) => setImmediate(resolve)); // for the reporters
    }
    await onExit(true);
    process.exit();
  };
  process.on('uncaughtException', onException);
  process.on('unhandledRejection', onRejection);
  process.on('beforeExit', onExit);
  if (config.isTestRunner) { process.on('SIGINT', onSignal); process.on('SIGTERM', onSignal); }
  harness.teardown = onExit;
}

// ---- --test-rerun-failures

/** Reads what passed in earlier attempts. The file is written by the process that merges the reports. */
function loadPreviousRuns(root, config) {
  const { harness } = root, fs = require('fs'), file = config.rerunFailuresFilePath;
  let text = '[]';
  try { text = fs.readFileSync(file, 'utf8'); } catch (err) { if (err.code !== 'ENOENT') throw err; }
  harness.previousRuns = JSON.parse(text);
  if (harness.previousRuns === null) { harness.fail(`Warning: The rerun failures file at ${file} is not a valid rerun file. The test runner will not be able to rerun failed tests.`); return; }
  if (process.env.NODE_TEST_CONTEXT) { harness.rerunEntryFile = root.entryFile; return; }
  const { compose, PassThrough } = require('stream');
  compose(root.reporter, (source) => recordRun(source, harness.previousRuns, config)).pipe(new PassThrough());
}
/** Adds an attempt to the file: the tests that passed, and what is needed to show them again. */
async function recordRun(source, runs, { cwd, rerunFailuresFilePath }) {
  const passed = { __proto__: null }, seen = { __proto__: null };
  let current = null;
  const open = (data) => { const t = { data, parent: current, children: [], failedBelow: false }; current?.children.push(t); current = t; };
  for await (const { type, data } of source) {
    if (type === 'test:start') open(data);
    if (type !== 'test:pass' && type !== 'test:fail') continue;
    if (current === null) open({ __proto__: null, name: 'root', nesting: 0 });
    if (current.data.name !== data.name || current.data.nesting !== data.nesting) open(data);
    const test = current;
    current = current.parent;
    const base = rerunId(cwd, data, data.entryFile), n = seen[base];
    seen[base] = (n ?? 0) + 1;
    if (type === 'test:fail') { for (let t = test.parent; t !== null; t = t.parent) t.failedBelow = true; } else if (!test.failedBelow) {
      const { passed_on_attempt: on, attempt, duration_ms } = data.details;
      passed[n === undefined ? base : `${base}:(${n})`] = { __proto__: null, name: data.name, children: test.children.map((c) => c.data), passed_on_attempt: on ?? attempt, duration_ms };
    }
  }
  runs.push(passed);
  require('fs').writeFileSync(rerunFailuresFilePath, JSON.stringify(runs, null, 2), 'utf8');
}

// ---- the end

/** Reports the root test: totals, coverage and whether the run succeeded. */
function finish(root) {
  if (root.reported) return;
  root.reported = true;
  const { harness, config, loc, nesting, reporter } = root, { counters } = harness;
  reporter.plan(nesting, loc, counters.topLevel);
  let coverage = null;
  if (harness.coverage) {
    try { coverage = harness.coverage.summary(); } catch (err) { harness.fail(`Warning: Could not report code coverage. ${err}`); }
    try { harness.coverage.cleanup(); } catch (err) { harness.fail(`Warning: Could not clean up code coverage. ${err}`); }
  }
  require('internal/test_runner/snapshot').writeSnapshots();
  for (const message of root.diagnostics) reporter.diagnostic(nesting, loc, message);
  const duration = root.duration();
  for (const [k, n] of [['tests', counters.tests], ['suites', counters.suites], ['pass', counters.passed], ['fail', counters.failed], ['cancelled', counters.cancelled], ['skipped', counters.skipped], ['todo', counters.todo], ['duration_ms', duration]]) reporter.diagnostic(nesting, loc, `${k} ${n}`);
  if (coverage) {
    const { coveredLinePercent, coveredBranchPercent, coveredFunctionPercent } = coverage.totals;
    for (const [name, actual, threshold] of [['line', coveredLinePercent, config.lineCoverage], ['branch', coveredBranchPercent, config.branchCoverage], ['function', coveredFunctionPercent, config.functionCoverage]]) {
      if (actual >= threshold) continue;
      harness.success = false;
      process.exitCode = 1;
      reporter.diagnostic(nesting, loc, `Error: ${actual.toFixed(2)}% ${name} coverage does not meet threshold of ${threshold}%.`, 'error');
    }
    reporter.coverage(nesting, loc, coverage);
  }
  reporter.summary(nesting, loc?.file, harness.success, counters, duration);
  if (harness.watching) { root.reported = false; harness.resetCounters(); require('internal/test_runner/snapshot').forget(); } else reporter.end();
}
/** --test-force-exit: ends the process once the reporters have written everything. */
async function forceExit() {
  const written = (reporterScope.reporters ?? []).map(({ destination }) => new Promise((resolve) => {
    destination.on('unpipe', () => {
      if (!destination.closed && typeof destination.close === 'function') destination.close(resolve);
      else if (destination.writableLength > 0) destination.write('', resolve);
      else resolve();
    });
  }));
  this.teardown();
  await Promise.all(written);
  process.exit();
}

// ---- node:test without --test or run()

function rootTest() {
  if (globalRoot) return globalRoot;
  const entryFile = process.argv[1], config = commandLine();
  config.cwd = process.cwd();
  createTree({ __proto__: null, entryFile, loc: entryFile ? { line: 1, column: 1, file: entryFile } : undefined }, config);
  const { harness, reporter } = globalRoot;
  reporter.on('test:summary', (data) => { if (!data.success) process.exitCode = 1; });
  harness.bootstrapPromise = Promise.all([harness.bootstrapPromise, config.setup(reporter)]);
  return globalRoot;
}

/** Top-level tests start once the file has declared them and its suites are built. */
async function startWhenBuilt(sub) {
  const { harness } = sub.root;
  if (harness.buildPromise) {
    if (harness.bootstrapPromise) { await harness.bootstrapPromise; harness.bootstrapPromise = null; }
    if (sub.buildSuite) harness.buildSuites.push(sub.buildSuite);
    if (!harness.waitingForBuild) { harness.waitingForBuild = true; queueMicrotask(harness.waitForBuild); }
    await harness.buildPromise;
    harness.buildPromise = null;
  }
  await sub.start();
}

function inParent(Factory) {
  const run = (name, options, fn, overrides) => {
    const parent = testStorage.getStore() || rootTest();
    const sub = parent.createSubtest(Factory, name, options, fn, overrides);
    return parent instanceof Suite ? Promise.resolve() : startWhenBuilt(sub);
  };
  const test = (name, options, fn) => run(name, options, fn, { __proto__: null, loc: callerLocation() });
  for (const keyword of ['expectFailure', 'skip', 'todo', 'only']) test[keyword] = (name, options, fn) => run(name, options, fn, { __proto__: null, [keyword]: true, loc: callerLocation() });
  return test;
}
const hook = (kind) => (fn, options) => { (testStorage.getStore() || rootTest()).createHook(kind, fn, options, callerLocation()); };

module.exports = {
  test: inParent(Test), suite: inParent(Suite), before: hook('before'), after: hook('after'), beforeEach: hook('beforeEach'), afterEach: hook('afterEach'),
  createTree, getTestContext, startWhenBuilt, countCompletedTest,
};
