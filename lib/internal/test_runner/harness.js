'use strict';
// The root test, the event stream and what node:test exports.
const { codes: { ERR_INVALID_ARG_VALUE, ERR_TEST_FAILURE } } = require('internal/errors');
const { getOption } = require('internal/options');
const { Test, Suite, currentTest, callerLocation, shuffle, kCancelledByParent } = require('internal/test_runner/test');
const { TestsStream } = require('internal/test_runner/reporters');

const cancelledTypes = new Set(['cancelledByParent', 'testAborted', 'testTimeoutFailure']);

/** "/re/flags" or plain text, as a RegExp. */
function toRegExp(str, name) {
  const m = /^\/(.*)\/([a-z]*)$/s.exec(str);
  try { return m ? new RegExp(m[1], m[2] || '') : new RegExp(str); } catch (err) { throw new ERR_INVALID_ARG_VALUE(name, str, `is an invalid regular expression.${err ? ` ${err}` : ''}`); }
}

function configFromOptions() {
  const patterns = (name) => { const v = getOption(name); return v?.length > 0 ? [].concat(v).map((s) => toRegExp(s, name)) : null; };
  const timeout = getOption('--test-timeout');
  const tags = getOption('--experimental-test-tag-filter');
  return {
    __proto__: null, only: !!getOption('--test-only'), byOnly: !process.env.NODE_TEST_CONTEXT || !!getOption('--test-only'), namePatterns: patterns('--test-name-pattern'), skipPatterns: patterns('--test-skip-pattern'),
    tagFilter: tags?.length > 0 ? require('internal/test_runner/tags').compile([].concat(tags)) : null,
    forceExit: !!getOption('--test-force-exit'), timeout: timeout === undefined ? undefined : Number(timeout), isRunner: false,
  };
}

/** Creates the root test. `standalone` is false for the root of run(), which gets events from other processes. */
function createRoot(config, { standalone, entryFile, cwd = process.cwd() }) {
  const reporter = new TestsStream();
  const root = new Test({ __proto__: null, name: '<root>', parent: null, config, reporter, entryFile, loc: standalone && entryFile ? { __proto__: null, file: entryFile, line: 1, column: 1 } : undefined });
  const counters = { __proto__: null, tests: 0, failed: 0, passed: 0, cancelled: 0, skipped: 0, todo: 0, topLevel: 0, suites: 0 };
  const harness = root.harness = {
    __proto__: null, counters, success: true, watching: false, cwd,
    count(test) {
      if (test.nesting === 0) counters.topLevel++;
      if (test.reportedType === 'suite') { counters.suites++; if (!test.passed) harness.success = false; return; }
      if (test.skipped) counters.skipped++;
      else if (test.isTodo) counters.todo++;
      else if (test.cancelled) { counters.cancelled++; harness.success = false; } else if (!test.passed) { counters.failed++; harness.success = false; } else counters.passed++;
      counters.tests++;
    },
    rootIdle() { if (standalone && !root.ranItself) { root.ranItself = true; root.passed = true; root.run(); } },
  };
  root.startTime = sys.hrtime();
  if (!standalone) return root;

  const onError = (eventName) => (err) => {
    if (err?.failureType === 'hookFailed') throw err;
    const test = currentTest.getStore();
    if (!test || test.finished || test.endTime !== null) {
      // nobody left to fail: say so at the end of the report
      let msg;
      if (test) {
        const name = test.hookType ? `Test hook "${test.hookType}"` : `Test "${test.name}"`;
        const at = test.loc ? ` at ${require('path').relative(cwd, test.loc.file)}:${test.loc.line}:${test.loc.column}` : '';
        msg = `Error: ${name}${at} generated asynchronous activity after the test ended. This activity created the error "${err}" and would have caused the test to fail, but instead triggered an ${eventName} event.`;
      } else msg = `Error: A resource generated asynchronous activity after the test ended. This activity created the error "${err}" which triggered an ${eventName} event, caught by the test runner.`;
      root.diagnostic(msg, 'warn');
      process.exitCode = 1;
      return;
    }
    test.fail(new ERR_TEST_FAILURE(err, eventName));
    test.abortController.abort();
  };
  const onException = onError('uncaughtException'), onRejection = onError('unhandledRejection');
  const finish = async (killed) => {
    if (harness.finishing) return;
    harness.finishing = true;
    if (root.subtests.length === 0 && (root.hooks.before.length > 0 || root.hooks.after.length > 0)) { root.ranItself = true; await root.run(); }
    if (!killed && root.unfinished > 0 && !process._exiting) {
      // tests may wait on something that doesn't hold the loop open
      const hold = setInterval(() => {}, 2 ** 31 - 1);
      await root.subtestsDone.promise;
      clearInterval(hold);
    }
    root.postRun(new ERR_TEST_FAILURE('Promise resolution is still pending but the event loop has already resolved', kCancelledByParent));
    process.removeListener('uncaughtException', onException);
    process.removeListener('unhandledRejection', onRejection);
    process.removeListener('beforeExit', finish);
    if (!killed) require('internal/test_runner/snapshot').writeSnapshots();
  };
  const onSignal = () => { finish(true); process.exit(1); };
  process.on('uncaughtException', onException);
  process.on('unhandledRejection', onRejection);
  process.on('beforeExit', () => finish(false));
  process.on('exit', () => { finish(false); });
  if (getOption('--test')) { process.on('SIGINT', onSignal); process.on('SIGTERM', onSignal); }
  return root;
}

let globalRoot;
function rootTest() {
  if (globalRoot === undefined) {
    const config = configFromOptions();
    globalRoot = createRoot(config, { standalone: true, entryFile: process.argv[1] });
    globalRoot.harness.building = Promise.withResolvers();
    globalRoot.harness.suites = [];
    require('internal/test_runner/reporters').attachReporters(globalRoot);
  }
  return globalRoot;
}

/** The test new tests and hooks belong to. */
function currentParent() {
  const t = currentTest.getStore();
  if (t === undefined) return rootTest();
  return t.owner ?? t;
}

/** Top-level tests start once the file has defined them and its suites are built. */
async function startWhenBuilt(sub) {
  const { harness } = sub.root;
  if (harness.building) {
    if (sub.buildSuite) harness.suites.push(sub.buildSuite);
    if (!harness.waiting) {
      harness.waiting = true;
      queueMicrotask(async () => { for (const s of harness.suites) await s; harness.building.resolve(); });
    }
    await harness.building.promise;
    harness.building = null;
  }
  await sub.start();
}

function runInParent(Factory) {
  function run(name, options, fn, overrides) {
    const parent = currentParent();
    const sub = parent.createSubtest(Factory, name, options, fn, { loc: callerLocation(), ...overrides });
    if (parent instanceof Suite) return Promise.resolve();
    if (parent !== sub.parent && sub.parent instanceof Suite) return Promise.resolve();
    return startWhenBuilt(sub);
  }
  const test = (name, options, fn) => run(name, options, fn);
  for (const keyword of ['expectFailure', 'skip', 'todo', 'only']) {
    test[keyword] = (name, options, fn) => { const a = shuffle(name, options, fn); return run(a.name, a.options, a.fn, { [keyword]: a.options[keyword] || true }); };
  }
  return test;
}
const hook = (kind) => (fn, options) => { currentParent().createHook(kind, fn, options, callerLocation()); };

function getTestContext() {
  const t = currentTest.getStore();
  if (t === undefined) return undefined;
  if (t.hookType) return t.subject;
  return t.runArgs().ctx;
}

module.exports = {
  test: runInParent(Test), suite: runInParent(Suite),
  before: hook('before'), after: hook('after'), beforeEach: hook('beforeEach'), afterEach: hook('afterEach'),
  createRoot, configFromOptions, toRegExp, getTestContext, cancelledTypes, currentParent, rootTest,
};
