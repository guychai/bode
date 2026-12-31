'use strict';
// run() and `--test`: runs test files, each in its own process, and merges what they report.
const { codes: { ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_TEST_FAILURE } } = require('internal/errors');
const { isUsingInspector, getInspectPort, isInspectorMessage } = require('internal/inspect_port');
const { validateArray, validateBoolean, validateFunction, validateInteger, validateObject, validateOneOf, validateString, validateStringArray, validateUint32 } = require('internal/validators');
const { getOption, getOptionsAsFlags } = require('internal/options');
const { Test, kAborted, kCancelledByParent, kSubtestsFailed, kTestCodeFailure, kTestTimeoutFailure } = require('internal/test_runner/test');
const { createTree, startWhenBuilt } = require('internal/test_runner/harness');
const { commandLine, countCompletedTest, defaultPattern, randomSeed: makeSeed, toRegExp } = require('internal/test_runner/utils');
const { triggerUncaughtException } = require('internal/process/task_queues');
const path = require('path');

/** The name of the one child that runs all files, in watch mode without isolation. */
const kAllFiles = Symbol('kIsolatedProcessName');

/** The test files under `cwd` that patterns, files and directories name. */
function findFiles(patterns, cwd) {
  const { globSync, statSync } = require('fs');
  const isDirectory = (p) => { try { return statSync(path.resolve(cwd, p)).isDirectory(); } catch { return false; } };
  const all = patterns?.length > 0 ? patterns.map((p) => (isDirectory(p) ? `${p.replace(/[\\/]+$/, '')}/${defaultPattern}` : p)) : [defaultPattern];
  const found = globSync(all, { __proto__: null, cwd, exclude: (name) => name === 'node_modules' });
  if (patterns != null && found.length === 0 && all.every((p) => !/[*?[{]|[!+@]\(/.test(p))) {
    console.error(`Could not find '${all.join(', ')}'`);
    process.exit(1);
  }
  return found.sort();
}

// ---- a file in its own process

// Options that do not go to the children, and those that go along with their value.
const dropped = new Set(['--test', '--experimental-test-coverage', '--test-randomize', '--watch', '--experimental-default-config-file']);
const droppedValues = ['--experimental-test-tag-filter', '--test-reporter', '--test-reporter-destination', '--test-random-seed', '--config-file', '--experimental-config-file'];
const passesOn = (arg, i, all) => !dropped.has(arg) && !droppedValues.some((p) => arg === p || arg.startsWith(`${p}=`) || (!p.endsWith('config-file') && i > 0 && all[i - 1] === p));

function childArgs(file, o) {
  const flags = getOptionsAsFlags(), known = new Set(flags);
  const args = [...flags.filter(passesOn), ...process.execArgv.filter((a, i, all) => !known.has(a) && isEngineFlag(a) && passesOn(a, i, all))];
  if (o.forceExit === true) args.push('--test-force-exit');
  for (const p of o.testNamePatterns ?? []) args.push(`--test-name-pattern=${p}`);
  for (const p of o.testSkipPatterns ?? []) args.push(`--test-skip-pattern=${p}`);
  for (const p of o.tagExpressions ?? []) args.push(`--experimental-test-tag-filter=${p}`);
  if (o.only === true) args.push('--test-only');
  if (o.forbidOnly != null && o.forbidOnly !== !!getOption('--test-forbid-only')) args.push(o.forbidOnly ? '--test-forbid-only' : '--no-test-forbid-only');
  if (o.root.timeout != null) args.push(`--test-timeout=${o.root.timeout}`);
  if (o.rerunFailuresFilePath) args.push(`--test-rerun-failures=${o.rerunFailuresFilePath}`);
  if (o.randomize) args.push('--test-randomize');
  if (o.randomSeed != null) args.push(`--test-random-seed=${o.randomSeed}`);
  if (isUsingInspector()) args.push(`--inspect-port=${getInspectPort(o.inspectPort)}`);
  args.push(...o.execArgv);
  if (file === kAllFiles) args.push('--test', '--test-isolation=none', ...(o.hasFiles ? o.testFiles : o.globPatterns ?? []));
  else args.push(file);
  args.push(...o.argv);
  return args;
}
const isEngineFlag = (arg) => arg.startsWith('--') && require('internal/options').isV8(require('internal/options').canonical(arg));

const cancelledTypes = new Set([kCancelledByParent, kAborted, kTestTimeoutFailure]);
const atOnce = new Set(['test:enqueue', 'test:dequeue', 'test:complete', 'test:log']); // these are not part of the ordered report
const totals = /^(?:tests|suites|pass|fail|cancelled|skipped|todo|duration_ms) [^ ]*$/;
const kHeader = Buffer.from([0xff, 0x0f]), kFrameHeader = 6;

/** One test file. Its tests run in another process, which sends their events in frames on its standard output. */
class FileTest extends Test {
  #events = []; #raw = Buffer.alloc(0); #children = 0;
  failedSubtests = false;
  constructor(options) {
    super(options);
    this.loc ??= { __proto__: null, line: 1, column: 1, file: path.resolve(this.config.cwd, this.name) };
    this.timeout = null;
  }
  willBeFilteredByTags() { return false; } // the filter is for the tests in it
  /** A file only shows as a test itself when it has no tests or failed for another reason than its tests. */
  #isHidden() { return this.#children > 0 && (!this.error || this.error.failureType === kSubtestsFailed); }
  #handle({ type, data }) {
    if (this.name !== '') data.entryFile = this.loc.file; // no name: one child runs all files
    const top = data.nesting === 0, { details } = data;
    if (top && ((type === 'test:plan' && this.#isHidden()) || (type === 'test:diagnostic' && totals.test(data.message)))) return;
    if (details?.error) details.error = require('internal/error_serdes').deserializeError(details.error);
    if (type === 'test:pass' || type === 'test:fail') {
      if (top) data.testNumber = this.root.harness.counters.topLevel + 1;
      countCompletedTest({ __proto__: null, skipped: data.skip !== undefined, isTodo: data.todo !== undefined, passed: type === 'test:pass', cancelled: cancelledTypes.has(details?.error?.failureType), nesting: data.nesting, reportedType: details?.type }, this.root.harness);
    }
    this.reporter.send(type, data);
  }
  add(event) {
    const { type, data } = event;
    if (atOnce.has(type)) { this.#handle(event); return; }
    if (type === 'test:pass' || type === 'test:fail') { this.#children++; if (type === 'test:fail' && data.nesting === 0) this.failedSubtests = true; }
    this.#events.push(event);
    if (this.isClearToSend()) this.#drain();
  }
  #drain() { for (const event of this.#events.splice(0)) this.#handle(event); }
  #output(message) { this.add({ __proto__: null, type: 'test:stdout', data: { __proto__: null, file: this.name, message } }); }
  /** Takes frames out of what the child wrote. The rest is output of its tests, and may look like a frame. */
  parse(chunk) {
    this.#raw = this.#raw.length === 0 ? chunk : Buffer.concat([this.#raw, chunk]);
    while (this.#raw.length > 0) {
      const raw = this.#raw, at = raw.indexOf(kHeader);
      if (at !== 0) {
        // a header may begin with the last byte
        const end = at !== -1 ? at : raw.at(-1) === kHeader[0] ? raw.length - 1 : raw.length;
        if (end > 0) { this.#raw = raw.subarray(end); this.#output(raw.toString('utf8', 0, end)); }
        if (at === -1) return;
        continue;
      }
      if (raw.length < kFrameHeader) return;
      const size = raw.readUInt32BE(2);
      if (raw.length < kFrameHeader + size && !(size < 2 || (raw.length >= kFrameHeader + 2 && raw.indexOf(kHeader, kFrameHeader) !== kFrameHeader))) return;
      if (size < 2 || raw.indexOf(kHeader, kFrameHeader) !== kFrameHeader) { this.#raw = raw.subarray(1); this.#output(String.fromCharCode(raw[0])); continue; }
      this.#raw = raw.subarray(kFrameHeader + size);
      this.add(require('v8').deserialize(raw.subarray(kFrameHeader, kFrameHeader + size)));
    }
  }
  reportStarted() {}
  report() {
    // an unfinished frame is output after all
    while (this.#raw.length > 0) { const first = this.#raw[0], rest = this.#raw.subarray(1); this.#raw = Buffer.alloc(0); this.#output(String.fromCharCode(first)); if (rest.length > 0) this.parse(rest); }
    this.#drain();
    if (!this.#isHidden()) { super.reportStarted(); super.report(); }
  }
}

/** Runs one file, or all of them in one child, as a subtest of the root. */
function runFile(file, watching, o) {
  const ended = Promise.withResolvers();
  const sub = o.root.createSubtest(FileTest, file === kAllFiles ? '' : file, { __proto__: null, signal: o.signal }, async (t) => {
    const { spawn } = require('child_process'), { once } = require('events');
    const env = { __proto__: null, NODE_TEST_CONTEXT: 'child-v8', ...(o.env || process.env) };
    const stdio = ['pipe', 'pipe', 'pipe'];
    let worker;
    if (o.workers !== null) { for (worker = 1; o.workers.has(worker);) worker++; o.workers.add(worker); env.NODE_TEST_WORKER_ID = `${worker}`; }
    try {
      if (watching) { stdio.push('ipc'); env.WATCH_REPORT_DEPENDENCIES = '1'; }
      if (o.root.harness.colorize) env.FORCE_COLOR = '1';
      const child = spawn(process.execPath, childArgs(file, o), { __proto__: null, signal: t.signal, encoding: 'utf8', env, stdio, cwd: o.cwd });
      if (watching) { watching.processes.set(file, child); watching.watcher.watchChildProcessModules(child, file); }
      let err;
      child.on('error', (e) => { err = e; });
      child.stdout.on('data', (d) => sub.parse(d));
      const lines = require('readline').createInterface({ __proto__: null, input: child.stderr });
      lines.on('line', (line) => (isInspectorMessage(line) ? process.stderr.write(`${line}\n`) : sub.add({ __proto__: null, type: 'test:stderr', data: { __proto__: null, file, message: `${line}\n` } })));
      const [[code, signal]] = await Promise.all([once(child, 'exit', { __proto__: null, signal: t.signal }), require('stream/promises').finished(child.stdout, { __proto__: null, signal: t.signal })]);
      lines.close();
      if (watching) {
        watching.processes.delete(file);
        watching.subtests.delete(file);
        ended.promise.then(() => { if (watching.subtests.size === 0) { o.root.reporter.send('test:watch:drained'); o.root.postRun(); } });
      }
      if (code !== 0 || signal !== null) throw err ?? Object.assign(new ERR_TEST_FAILURE('test failed', sub.failedSubtests ? kSubtestsFailed : kTestCodeFailure), { exitCode: code, signal, stack: undefined });
    } finally { o.workers?.delete(worker); }
  });
  const done = sub.start();
  done.then(ended.resolve, ended.resolve);
  return done;
}

// ---- watch mode

function watchFiles(testFiles, o) {
  const { FilesWatcher } = require('internal/watch_mode/files_watcher');
  const processes = new Map(), subtests = new Map(), { root } = o;
  const watcher = new FilesWatcher({ __proto__: null, debounce: 200, mode: o.hasFiles ? 'filter' : 'all', signal: o.signal });
  if (!o.hasFiles) watcher.watchPath(o.cwd);
  const watching = { __proto__: null, watcher, processes, subtests };
  root.harness.watching = true;
  const restart = async (file) => {
    const running = processes.get(file);
    if (running) { running.kill(); await require('events').once(running, 'exit'); }
    if (subtests.size === 0) root.harness.counters.topLevel = 0;
    await subtests.get(file);
    subtests.set(file, runFile(file, watching, o));
  };
  const onChanged = ({ owners, eventType }) => {
    if (!o.hasFiles && (eventType === 'rename' || eventType === 'change')) {
      const now = findFiles(o.globPatterns, o.cwd), added = now.find((f) => !testFiles.includes(f)), removed = testFiles.find((f) => !now.includes(f));
      testFiles = now;
      if (added) { owners = new Set([added]); watcher.filterFile(path.resolve(o.cwd, added), added); }
      if (!added && removed) return;
    }
    root.clearExecutionTime();
    root.reporter.send('test:watch:restarted');
    const failed = (err) => triggerUncaughtException(err, true);
    if (o.isolation === 'none') { restart(kAllFiles).catch(failed); return; }
    owners = new Set(owners);
    watcher.unfilterFilesOwnedBy(owners);
    Promise.all(testFiles.filter((f) => owners.has(f)).map(restart)).catch(failed);
  };
  watcher.on('changed', onChanged);
  o.signal?.addEventListener('abort', () => {
    watcher.removeListener('changed', onChanged);
    root.harness.watching = false;
    root.postRun();
  }, { __proto__: null, once: true, [require('internal/event_target').kResistStop]: true });
  return watching;
}

// ---- without isolation

/** Loads every file here. Their tests become subtests of the root, and start once all are loaded. */
async function runInProcess(testFiles, { root, cwd }) {
  const { importNamespace } = require('internal/modules/esm/loader'), { pathToFileURL } = require('internal/url'), { harness } = root;
  const { promise, resolve } = Promise.withResolvers();
  await root.runInAsyncScope(async () => {
    const base = pathToFileURL(cwd + path.sep).href;
    harness.bootstrapPromise = harness.bootstrapPromise ? Promise.all([harness.bootstrapPromise, promise]) : promise;
    // here, so that hooks they declare belong to the root; other programs have loaded them before
    if (root.config.isTestRunner) require('module')._preloadModules(getOption('--require'));
    for (const specifier of getOption('--import')) await importNamespace(specifier, base);
    let count = 0;
    for (const file of testFiles) {
      let failed = false, error;
      root.entryFile = path.resolve(cwd, file);
      try { await importNamespace(pathToFileURL(root.entryFile).href, base); } catch (err) { failed = true; error = err; }
      if (failed || root.subtests.length === count) {
        // it could not be loaded or has no tests: it counts as one
        const sub = root.createSubtest(Test, file, {}, undefined, { __proto__: null, loc: { line: 1, column: 1, file: path.resolve(cwd, file) } });
        if (failed) sub.fail(error);
        startWhenBuilt(sub);
      }
      count = root.subtests.length;
    }
  });
  root.entryFile = null;
  resolve();
  return root.processPendingSubtests();
}

// ---- run()

function checkPatterns(v, name) {
  if (v == null) return v;
  return (Array.isArray(v) ? v : [v]).map((p, i) => {
    if (sys.kindOf(Object(p)) === 'RegExp') return p;
    if (typeof p !== 'string') throw new ERR_INVALID_ARG_TYPE(`${name}[${i}]`, ['string', 'RegExp'], p);
    return toRegExp(p, `${name}[${i}]`);
  });
}
function checkGlobs(v, name) {
  if (v == null) return v;
  if (!Array.isArray(v)) v = [v];
  validateStringArray(v, name);
  return v;
}
const refuse = (name, value, why) => { throw new ERR_INVALID_ARG_VALUE(name, value, why); };

function run(options = {}) {
  validateObject(options, 'options');
  let { shard, testTagFilters, randomize, randomSeed } = options;
  const {
    concurrency, timeout, signal, files, forceExit, inspectPort, isolation = 'process', watch, setup, globalSetupPath, only, globPatterns, forbidOnly, coverage = false, coverageIncludeAll = false,
    lineCoverage = 0, branchCoverage = 0, functionCoverage = 0, execArgv = [], argv = [], cwd = process.cwd(), rerunFailuresFilePath, env,
  } = options;
  if (files != null) validateArray(files, 'options.files');
  if (watch != null) validateBoolean(watch, 'options.watch');
  if (forceExit != null) { validateBoolean(forceExit, 'options.forceExit'); if (forceExit && watch) refuse('options.forceExit', watch, 'is not supported with watch mode'); }
  if (only != null) validateBoolean(only, 'options.only');
  if (forbidOnly != null) validateBoolean(forbidOnly, 'options.forbidOnly');
  if (globPatterns != null) validateArray(globPatterns, 'options.globPatterns');
  if (randomize != null) validateBoolean(randomize, 'options.randomize');
  if (randomSeed != null) { validateUint32(randomSeed, 'options.randomSeed'); randomize = true; }
  const noRandom = (where) => { if (randomSeed != null) refuse('options.randomSeed', randomSeed, `is not supported with ${where} mode`); if (randomize) refuse('options.randomize', randomize, `is not supported with ${where} mode`); };
  if (watch) noRandom('watch');
  if (rerunFailuresFilePath) { require('internal/fs_utils').validatePath(rerunFailuresFilePath, 'options.rerunFailuresFilePath'); noRandom('rerun failures'); }
  if (randomize) randomSeed ??= makeSeed();
  validateString(cwd, 'options.cwd');
  if (globPatterns?.length > 0 && files?.length > 0) refuse('options.globPatterns', globPatterns, 'is not supported when specifying \'options.files\'');
  if (shard != null) {
    validateObject(shard, 'options.shard');
    shard = { __proto__: null, index: shard.index, total: shard.total }; // read once
    validateInteger(shard.total, 'options.shard.total', 1);
    validateInteger(shard.index, 'options.shard.index', 1, shard.total);
    if (watch) refuse('options.shard', watch, 'shards not supported with watch mode');
  }
  if (setup != null) validateFunction(setup, 'options.setup');
  const testNamePatterns = checkPatterns(options.testNamePatterns, 'options.testNamePatterns'), testSkipPatterns = checkPatterns(options.testSkipPatterns, 'options.testSkipPatterns');
  let { tagExpressions = null } = options, tagFilters = options.tagFilters ?? null;
  if (testTagFilters != null) {
    if (!Array.isArray(testTagFilters)) testTagFilters = [testTagFilters];
    if (testTagFilters.length > 0) {
      require('internal/util').emitExperimentalWarning('Test tags');
      tagExpressions = testTagFilters.slice();
      tagFilters = testTagFilters.map((t, i) => require('internal/test_runner/tags').parse(t, `options.testTagFilters[${i}]`));
    }
  }
  validateOneOf(isolation, 'options.isolation', ['process', 'none']);
  validateBoolean(coverage, 'options.coverage');
  validateBoolean(coverageIncludeAll, 'options.coverageIncludeAll');
  const coverageExcludeGlobs = checkGlobs(options.coverageExcludeGlobs, 'options.coverageExcludeGlobs') ?? (coverage ? [defaultPattern] : undefined);
  const coverageIncludeGlobs = checkGlobs(options.coverageIncludeGlobs, 'options.coverageIncludeGlobs');
  validateInteger(lineCoverage, 'options.lineCoverage', 0, 100);
  validateInteger(branchCoverage, 'options.branchCoverage', 0, 100);
  validateInteger(functionCoverage, 'options.functionCoverage', 0, 100);
  validateStringArray(argv, 'options.argv');
  validateStringArray(execArgv, 'options.execArgv');
  if (globalSetupPath != null) require('internal/fs_utils').validatePath(globalSetupPath, 'options.globalSetupPath');
  if (env != null) { validateObject(env, 'options.env'); if (isolation === 'none') refuse('options.env', env, 'is not supported with isolation=\'none\''); }

  const config = {
    __proto__: null, ...commandLine(), setup, coverage, coverageIncludeAll, coverageExcludeGlobs, coverageIncludeGlobs, rerunFailuresFilePath, lineCoverage, branchCoverage, functionCoverage, cwd, globalSetupPath,
    randomize, randomSeed, tagFilters,
  };
  if (forbidOnly != null) config.forbidOnly = forbidOnly;
  if (isolation === 'none') {
    if (testNamePatterns != null) config.namePatterns = testNamePatterns;
    if (testSkipPatterns != null) config.skipPatterns = testSkipPatterns;
    if (only != null) config.only = only;
  }
  const root = createTree({ __proto__: null, concurrency, timeout, signal }, config);
  let testFiles = files ?? findFiles(globPatterns, cwd);
  if (randomize) root.diagnostic(`Randomized test order seed: ${randomSeed}`);
  if (shard) testFiles = testFiles.filter((_, i) => i % shard.total === shard.index - 1);
  const o = {
    __proto__: null, root, signal, testNamePatterns, testSkipPatterns, tagExpressions, hasFiles: files != null, globPatterns, only, forceExit, forbidOnly, cwd, isolation, argv, execArgv, rerunFailuresFilePath, env, inspectPort,
    workers: isolation === 'process' ? new Set() : null, randomize, randomSeed, testFiles,
  };
  if (isolation === 'process' && process.env.NODE_TEST_CONTEXT !== undefined) {
    process.emitWarning('node:test run() is being called recursively within a test file. skipping running files.');
    root.postRun();
    return root.reporter;
  }
  if (isolation === 'none') process.env.NODE_TEST_WORKER_ID = '1';
  const watching = watch ? watchFiles(isolation === 'none' ? testFiles.map((f) => path.resolve(cwd, f)) : testFiles, o) : undefined;
  const runFiles = () => {
    if (isolation === 'none' && !watch) return runInProcess(testFiles, o);
    root.harness.bootstrapPromise = root.harness.buildPromise = null;
    return Promise.allSettled((isolation === 'none' ? [kAllFiles] : testFiles).map((file) => {
      const sub = runFile(file, watching, o);
      watching?.subtests.set(file, sub);
      return sub;
    }));
  };
  (async () => {
    await root.harness.bootstrapPromise;
    await setup?.(root.reporter);
    await runFiles();
    if (isolation === 'process' && !watch) { root.postRun(); root.harness.teardown(); }
  })();
  return root.reporter;
}

/** `node --test [patterns]` */
function runCli(patterns) {
  const c = commandLine();
  require('util').debuglog('test_runner')('test runner configuration:', c);
  let only;
  if (isUsingInspector() && c.isolation === 'process') {
    process.emitWarning('Using the inspector with --test forces running at a concurrency of 1. Use the inspectPort option to run with concurrency');
    only = { concurrency: 1, inspectPort: process.debugPort };
  }
  run({
    __proto__: null, ...c, ...only, globPatterns: patterns, testNamePatterns: c.namePatterns, testSkipPatterns: c.skipPatterns, randomize: c.randomize || undefined, forceExit: c.forceExit,
  }).on('test:summary', (data) => { if (!data.success) process.exitCode = 1; });
}
module.exports = { run, runCli, FileTest };
