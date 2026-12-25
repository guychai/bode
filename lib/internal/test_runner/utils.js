'use strict';
// What the parts of the test runner share: whose code runs, the configuration, counters and random numbers.
const { codes: { ERR_INVALID_ARG_VALUE } } = require('internal/errors');
const { validateInteger, validateUint32 } = require('internal/validators');
const { getOption, wasGiven } = require('internal/options');
const { AsyncLocalStorage, AsyncResource } = require('async_hooks');
const { tracingChannel } = require('diagnostics_channel');
const path = require('path');

const reporterScope = new AsyncResource('TestReporterScope');
/** The test, suite or hook that runs, or `reporterScope` in the code of reporters. */
const testStorage = new AsyncLocalStorage();
const testChannel = tracingChannel('node.test');

const isTestFailure = (err) => err?.code === 'ERR_TEST_FAILURE' && err.failureType !== undefined;

const extensions = getOption('--strip-types') === false ? 'js,mjs,cjs' : 'js,mjs,cjs,ts,mts,cts';
const defaultPattern = `**/{test,test/**/*,test-*,*[._-]test}.{${extensions}}`;

/** "/re/flags" or plain text, as a RegExp. */
function toRegExp(str, name) {
  const m = /^\/(.*)\/([a-z]*)$/.exec(str);
  try { return new RegExp(m?.[1] ?? str, m?.[2] || ''); } catch (err) { throw new ERR_INVALID_ARG_VALUE(name, str, `is an invalid regular expression.${err?.message ? ` ${err.message}` : ''}`); }
}

const randomSeed = () => Math.floor(Math.random() * 2 ** 32);
/** Mulberry32: the same seed gives the same order as in Node. */
function seededGenerator(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) | 0;
    let v = Math.imul(state ^ state >>> 15, 1 | state);
    v ^= v + Math.imul(v ^ v >>> 7, 61 | v);
    return ((v ^ v >>> 14) >>> 0) / 4294967296;
  };
}

function countCompletedTest(test, harness) {
  const { counters } = harness;
  if (test.nesting === 0) counters.topLevel++;
  if (test.reportedType === 'suite') { counters.suites++; if (!test.passed && !test.isTodo) harness.success = false; return; }
  if (test.skipped) counters.skipped++;
  else if (test.isTodo) counters.todo++;
  else if (test.cancelled) { counters.cancelled++; harness.success = false; } else if (!test.passed) { counters.failed++; harness.success = false; } else counters.passed++;
  counters.tests++;
}

/** What names a test in the file of --test-rerun-failures. Code shared by several test files counts for each of them. */
function rerunId(cwd, { file, line, column }, entryFile) {
  const id = `${path.relative(cwd, file)}:${line}:${column}`;
  return entryFile == null || entryFile === file ? id : `${path.relative(cwd, entryFile)}::${id}`;
}

const list = (name) => { const v = getOption(name); return v === undefined ? [] : [].concat(v); };
const patterns = (name) => { const v = list(name); return v.length > 0 ? v.map((s) => toRegExp(s, name)) : null; };
let config;
/** The configuration the command line gives. */
function commandLine() {
  if (config !== undefined) return config;
  const isTestRunner = !!getOption('--test'), coverage = !!getOption('--experimental-test-coverage');
  const context = process.env.NODE_TEST_CONTEXT;
  const c = {
    __proto__: null, isTestRunner, coverage, coverageIncludeAll: !!getOption('--test-coverage-include-all'), forceExit: !!getOption('--test-force-exit'), sourceMaps: !!getOption('--enable-source-maps'),
    updateSnapshots: !!getOption('--test-update-snapshots'), watch: !!getOption('--watch'), timeout: getOption('--test-timeout') || Infinity, forbidOnly: !!getOption('--test-forbid-only'),
    only: !!getOption('--test-only'), randomize: !!getOption('--test-randomize'), randomSeed: undefined, rerunFailuresFilePath: getOption('--test-rerun-failures'),
    concurrency: 1, isolation: undefined, shard: undefined, globalSetupPath: undefined, namePatterns: patterns('--test-name-pattern'), skipPatterns: patterns('--test-skip-pattern'), tagFilters: null, tagExpressions: null,
  };
  if (context === 'child-v8' || context === 'child') { c.reporters = [context === 'child' ? 'tap' : 'v8-serializer']; c.destinations = ['stdout']; } else {
    c.reporters = list('--test-reporter');
    c.destinations = list('--test-reporter-destination');
    c.globalSetupPath = getOption('--test-global-setup');
    if (c.reporters.length === 0 && c.destinations.length === 0) c.reporters.push('spec');
    if (c.reporters.length === 1 && c.destinations.length === 0) c.destinations.push('stdout');
    if (c.reporters.length !== c.destinations.length) throw new ERR_INVALID_ARG_VALUE('--test-reporter', c.reporters, 'must match the number of specified \'--test-reporter-destination\'');
  }
  const tags = list('--experimental-test-tag-filter');
  if (tags.length > 0) {
    require('internal/util').emitExperimentalWarning('Test tags');
    c.tagExpressions = tags;
    c.tagFilters = tags.map((t, i) => require('internal/test_runner/tags').parse(t, `--experimental-test-tag-filter[${i}]`));
  }
  if (isTestRunner) {
    c.isolation = getOption('--test-isolation') ?? 'process';
    if (c.isolation !== 'none') { c.concurrency = getOption('--test-concurrency') || true; c.only = false; c.namePatterns = c.skipPatterns = null; }
    const shard = getOption('--test-shard');
    if (shard) {
      if (!/^\d+\/\d+$/.test(shard)) throw new ERR_INVALID_ARG_VALUE('--test-shard', shard, 'must be in the form of <index>/<total>');
      const [index, total] = shard.split('/').map(Number);
      c.shard = { __proto__: null, index, total };
    }
  }
  if (coverage) {
    c.coverageExcludeGlobs = list('--test-coverage-exclude');
    if (c.coverageExcludeGlobs.length === 0) c.coverageExcludeGlobs = [defaultPattern];
    c.coverageIncludeGlobs = list('--test-coverage-include');
    for (const [key, name] of [['branchCoverage', 'branches'], ['lineCoverage', 'lines'], ['functionCoverage', 'functions']]) {
      c[key] = getOption(`--test-coverage-${name}`) ?? 0;
      validateInteger(c[key], `--test-coverage-${name}`, 0, 100);
    }
  }
  if (wasGiven('--test-random-seed')) {
    c.randomSeed = getOption('--test-random-seed');
    validateUint32(c.randomSeed, '--test-random-seed');
    c.randomize = true;
  }
  c.setup = reporterScope.bind((reporter) => testStorage.run(reporterScope, () => require('internal/test_runner/reporters').connect(reporter, c)));
  return (config = c);
}

/** Waits for all, for its effects. (A stack trace of what runs in it is short.) */
function whenAll(items, fn) {
  return new Promise((resolve, reject) => {
    let left = items.length;
    if (left === 0) resolve();
    const done = () => { if (--left === 0) resolve(); };
    for (let i = 0; i < items.length; i++) Promise.prototype.then.call(fn(items[i]), done, reject);
  });
}

module.exports = { whenAll, reporterScope, testStorage, testChannel, isTestFailure, defaultPattern, toRegExp, randomSeed, seededGenerator, countCompletedTest, rerunId, commandLine };
