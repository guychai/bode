'use strict';
// run() and `--test`: runs test files, each in its own process, and merges what they report.
const { codes: { ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_TEST_FAILURE, ERR_OUT_OF_RANGE } } = require('internal/errors');
const { validateArray, validateBoolean, validateFunction, validateInteger, validateObject, validateOneOf, validateString, validateStringArray, validateUint32, validateAbortSignal } = require('internal/validators');
const { getOption } = require('internal/options');
const { inspect } = require('internal/inspect');
const { Test, Suite, checkTags } = require('internal/test_runner/test');
const path = require('path');

// ---- events between processes: 0xFF 0x0F, a 32-bit length, JSON

/** What was thrown: things that inspect specially arrive as an object that shows the same text. */
function encodeCause(value, inner) {
  const special = typeof value === 'symbol' || (value !== null && typeof value === 'object' && !(value instanceof Error) && inspect.custom in value);
  if (!special) return inner(value);
  try { return { $: 'shown', v: inspect(value) }; } catch { return inner(value); }
}
const errorFields = ['name', 'message', 'stack'];
function encode(value, depth = 0, seen = new Map()) {
  switch (typeof value) {
    case 'undefined': return { $: 'undefined' };
    case 'bigint': return { $: 'bigint', v: `${value}` };
    case 'symbol': case 'function': return { $: 'text', v: inspect(value) };
    case 'number': return Number.isFinite(value) && !Object.is(value, -0) ? value : { $: 'number', v: Object.is(value, -0) ? '-0' : `${value}` };
    case 'object': break;
    default: return value;
  }
  if (value === null) return null;
  // objects are numbered in the order they are first met, and referred to by number after that
  if (seen.has(value)) return { $: 'ref', v: seen.get(value) };
  if (depth > 40) return { $: 'text', v: '[Object]' };
  seen.set(value, seen.size);
  const inner = (v) => encode(v, depth + 1, seen);
  let out;
  if (value instanceof Error) {
    out = { $: 'error', test: value.code === 'ERR_TEST_FAILURE' && value.failureType !== undefined, own: {} };
    for (const k of errorFields) { try { out[k] = `${value[k]}`; } catch { out[k] = ''; } }
    for (const k of new Set([...Object.keys(value), 'cause', 'code', 'failureType'])) { if (errorFields.includes(k)) continue; try { if (k in value) out.own[k] = k === 'cause' ? encodeCause(value[k], inner) : inner(value[k]); } catch { /* a throwing getter */ } }
  } else if (Array.isArray(value)) out = value.map(inner);
  else if (value instanceof Date) out = { $: 'date', v: value.getTime() };
  else if (value instanceof Map) out = { $: 'map', v: [...value].map(([k, v]) => [inner(k), inner(v)]) };
  else if (value instanceof Set) out = { $: 'set', v: [...value].map(inner) };
  else if (value instanceof RegExp) out = { $: 'regexp', v: value.source, f: value.flags };
  else { out = {}; for (const k of Object.keys(value)) { try { out[k === '$' ? '$$' : k] = inner(value[k]); } catch { /* likewise */ } } }
  return out;
}
function decode(v, made = []) {
  if (v === null || typeof v !== 'object') return v;
  const inner = (x) => decode(x, made);
  const note = (o) => { made.push(o); return o; };
  if (Array.isArray(v)) { const a = note([]); for (const x of v) a.push(inner(x)); return a; }
  switch (v.$) {
    case undefined: { const o = note({}); for (const k of Object.keys(v)) o[k === '$$' ? '$' : k] = inner(v[k]); return o; }
    case 'ref': return made[v.v];
    case 'undefined': return undefined;
    case 'bigint': return BigInt(v.v);
    case 'number': return Number(v.v);
    case 'shown': return { [inspect.custom]: () => v.v };
    case 'date': return note(new Date(v.v));
    case 'map': { const m = note(new Map()); for (const [k, x] of v.v) { const key = inner(k); m.set(key, inner(x)); } return m; }
    case 'set': { const m = note(new Set()); for (const x of v.v) m.add(inner(x)); return m; }
    case 'regexp': return note(new RegExp(v.v, v.f));
    case 'error': {
      const Class = { TypeError, RangeError, SyntaxError, ReferenceError, EvalError, URIError }[v.name] ?? Error;
      let err;
      if (v.test) err = new ERR_TEST_FAILURE(v.message, 'x');
      else err = new Class(v.message);
      note(err);
      for (const [k, x] of Object.entries(v.own)) err[k] = inner(x);
      if (v.test && !('cause' in v.own)) delete err.cause;
      Object.defineProperty(err, 'stack', { value: v.stack, configurable: true, writable: true, enumerable: false });
      if (err.name !== v.name) Object.defineProperty(err, 'name', { value: v.name, configurable: true, writable: true, enumerable: false });
      return err;
    }
    default: return v.v;
  }
}
/** In a test file run by run(): writes the events of the root test to standard output. */
function reportToParent(reporter) {
  const fs = require('fs');
  const write = (event) => {
    const all = frame(event);
    for (let done = 0; done < all.length;) { try { done += fs.writeSync(1, all, done); } catch (e) { if (e.code !== 'EAGAIN') return; sys.poll([1, 4], -1); } }
  };
  reporter.on('data', write);
}

function frame(event) {
  const body = Buffer.from(JSON.stringify(encode(event))), head = Buffer.alloc(6);
  head[0] = 0xff; head[1] = 0x0f;
  head.writeUInt32BE(body.length, 2);
  return Buffer.concat([head, body]);
}

const kSkipDiagnostics = new Set(['tests', 'suites', 'pass', 'fail', 'cancelled', 'skipped', 'todo', 'duration_ms']);
/** One test file, whose subtests run in another process. */
class FileTest extends Test {
  constructor(options) { super(options); this.loc ??= { __proto__: null, line: 1, column: 1, file: path.resolve(this.root.harness.cwd, this.name) }; }
  #events = []; #raw = Buffer.alloc(0); #children = 0;
  handle(event) {
    const { type, data } = event, top = data.nesting === 0;
    if (type === 'test:summary') { if (!data.success) this.childFailed = true; this.add({ type, data }); return; }
    if (top && type === 'test:plan') return;
    if (top && type === 'test:diagnostic' && kSkipDiagnostics.has(data.message.split(' ')[0])) return;
    if (type === 'test:pass' || type === 'test:fail') {
      if (top) this.#children++;
      this.add({ type, data, count: true });
      return;
    }
    this.add({ type, data });
  }
  add(event) {
    // enqueue, dequeue and complete events are not part of the ordered report
    if (event.type === 'test:enqueue' || event.type === 'test:dequeue' || event.type === 'test:complete' || event.type === 'test:log') { this.reporter.send(event.type, event.data); return; }
    this.#events.push(event);
    this.drain();
  }
  drain() {
    if (!this.isClearToSend() && !this.flushing) return;
    for (const { type, data, count } of this.#events.splice(0)) {
      if (count) {
        const { harness } = this.root, { details } = data;
        if (data.nesting === 0) data.testNumber = harness.counters.topLevel + 1;
        harness.count({ __proto__: null, nesting: data.nesting, reportedType: details?.type, skipped: data.skip !== undefined, isTodo: data.todo !== undefined, passed: type === 'test:pass', cancelled: ['cancelledByParent', 'testAborted', 'testTimeoutFailure'].includes(details?.error?.failureType) });
      }
      this.reporter.send(type, data);
    }
  }
  parse(chunk) {
    this.#raw = this.#raw.length === 0 ? chunk : Buffer.concat([this.#raw, chunk]);
    for (;;) {
      const raw = this.#raw;
      if (raw.length === 0) return;
      if (raw[0] === 0xff && (raw.length < 2 || raw[1] === 0x0f)) {
        if (raw.length < 6) return;
        const size = raw.readUInt32BE(2);
        if (raw.length < 6 + size) return;
        const event = decode(JSON.parse(raw.toString('utf8', 6, 6 + size)));
        this.#raw = raw.subarray(6 + size);
        this.handle(event);
        continue;
      }
      let end = raw.indexOf(Buffer.from([0xff, 0x0f]));
      if (end === -1) end = raw.length;
      this.add({ type: 'test:stdout', data: { __proto__: null, file: this.loc.file, message: raw.toString('utf8', 0, end) } });
      this.#raw = raw.subarray(end);
    }
  }
  flush() { if (this.#raw.length > 0) { const message = this.#raw.toString(); this.#raw = Buffer.alloc(0); this.add({ type: 'test:stdout', data: { __proto__: null, file: this.loc.file, message } }); } }
  // A file is only reported itself when it has no tests or failed for another reason than its tests.
  hides() { return this.#children > 0 && (!this.error || this.error.failureType === 'subtestsFailed'); }
  reportStarted() { if (!this.hides()) super.reportStarted(); }
  report() {
    this.flushing = true;
    this.drain();
    if (!this.hides()) { this.testNumber = this.root.harness.counters.topLevel + 1; super.report(); }
  }
}

function childArgs(file, o) {
  const args = process.execArgv.filter((a, i, all) => !/^--(test|watch|experimental-test-coverage|test-.*|experimental-test-tag-filter.*|experimental-default-config-file|experimental-config-file.*)(=|$)/.test(a) && !(i > 0 && /^--(test-reporter|test-reporter-destination|test-name-pattern|test-skip-pattern|test-concurrency|test-timeout|test-isolation|test-shard|test-global-setup|experimental-test-tag-filter)$/.test(all[i - 1])));
  if (o.forceExit) args.push('--test-force-exit');
  for (const p of o.testNamePatterns ?? []) args.push(`--test-name-pattern=${p}`);
  for (const p of o.testSkipPatterns ?? []) args.push(`--test-skip-pattern=${p}`);
  for (const p of o.testTagFilters ?? []) args.push(`--experimental-test-tag-filter=${p}`);
  if (o.only) args.push('--test-only');
  if (o.timeout != null && o.timeout !== Infinity) args.push(`--test-timeout=${o.timeout}`);
  args.push(...(o.execArgv ?? []));
  args.push(file, ...(o.argv ?? []));
  return args;
}
function runFile(file, root, o) {
  const fn = async (t) => {
    const { spawn } = require('child_process');
    const env = { __proto__: null, ...(o.env ?? process.env), NODE_TEST_CONTEXT: 'child-v8' };
    env.NODE_TEST_WORKER_ID = `${o.takeWorker()}`;
    const child = spawn(process.execPath, childArgs(file, o), { __proto__: null, signal: t.signal, encoding: 'utf8', env, cwd: o.cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    let err;
    child.on('error', (e) => { err = e; });
    child.stdin.end();
    child.stdout.on('data', (d) => sub.parse(d));
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (message) => sub.add({ type: 'test:stderr', data: { __proto__: null, file: sub.loc.file, message } }));
    const [code, signal] = await new Promise((resolve) => child.on('close', (...a) => resolve(a)));
    o.freeWorker(Number(env.NODE_TEST_WORKER_ID));
    sub.flush();
    if (code !== 0 || signal !== null) {
      if (!err) {
        err = new ERR_TEST_FAILURE('test failed', sub.childFailed ? 'subtestsFailed' : 'testCodeFailure');
        err.cause = undefined;
        delete err.cause;
        Object.assign(err, { exitCode: code, signal });
        err.stack = undefined;
      }
      throw err;
    }
  };
  const sub = root.createSubtest(FileTest, path.relative(o.cwd, path.resolve(o.cwd, file)) || file, {}, fn, { loc: { __proto__: null, line: 1, column: 1, file: path.resolve(o.cwd, file) }, entryFile: path.resolve(o.cwd, file) });
  return sub.start();
}

const defaultPatterns = ['**/{test,test/**/*,test-*,*[._-]test}.{cjs,mjs,js}'];
function findFiles(patterns, cwd) {
  const { globSync } = require('fs');
  const found = new Set();
  const given = patterns?.length > 0;
  for (const p of given ? patterns : ['**/*.test.?(c|m)js', '**/*-test.?(c|m)js', '**/*_test.?(c|m)js', '**/test-*.?(c|m)js', '**/test.?(c|m)js', '**/test/**/*.?(c|m)js']) {
    for (const f of globSync(p, { cwd, exclude: given ? undefined : (n) => n === 'node_modules' })) {
      const full = path.resolve(cwd, f);
      if (require('fs').statSync(full, { throwIfNoEntry: false })?.isDirectory()) continue;
      found.add(full);
    }
  }
  return [...found].sort();
}
void defaultPatterns;

function run(options = {}) {
  validateObject(options, 'options');
  let { testNamePatterns, testSkipPatterns, testTagFilters, shard, files, cwd = process.cwd(), timeout, concurrency } = options;
  const { inspectPort, signal, watch, setup, only, globPatterns, isolation = 'process', execArgv = [], argv = [], env, forceExit, randomize, randomSeed, globalSetupPath, rerunFailuresFilePath } = options;
  if (files != null) validateArray(files, 'options.files');
  if (watch != null) validateBoolean(watch, 'options.watch');
  if (forceExit != null) {
    validateBoolean(forceExit, 'options.forceExit');
    if (forceExit && watch) throw new ERR_INVALID_ARG_VALUE('options.forceExit', watch, 'is not supported with watch mode');
  }
  if (only != null) validateBoolean(only, 'options.only');
  if (globPatterns != null) validateArray(globPatterns, 'options.globPatterns');
  if (globPatterns?.length > 0 && files?.length > 0) throw new ERR_INVALID_ARG_VALUE('options.globPatterns', globPatterns, 'is not supported when specifying \'options.files\'');
  validateString(cwd, 'options.cwd');
  if (rerunFailuresFilePath != null) validateString(rerunFailuresFilePath, 'options.rerunFailuresFilePath');
  if (shard != null) {
    validateObject(shard, 'options.shard');
    shard = { __proto__: null, index: shard.index, total: shard.total };
    validateInteger(shard.total, 'options.shard.total', 1);
    validateInteger(shard.index, 'options.shard.index', 1, shard.total);
    if (watch) throw new ERR_INVALID_ARG_VALUE('options.shard', watch, 'is not supported with watch mode');
  }
  if (setup != null) validateFunction(setup, 'options.setup');
  const patterns = (v, name) => {
    if (v == null) return undefined;
    const list = Array.isArray(v) ? v : [v];
    list.forEach((p, i) => { if (typeof p !== 'string' && !(p instanceof RegExp)) throw new ERR_INVALID_ARG_TYPE(Array.isArray(v) ? `${name}[${i}]` : name, ['string', 'RegExp'], p); });
    const { toRegExp } = require('internal/test_runner/harness');
    return list.map((p) => (typeof p === 'string' ? toRegExp(p, name) : p));
  };
  testNamePatterns = patterns(testNamePatterns, 'options.testNamePatterns');
  testSkipPatterns = patterns(testSkipPatterns, 'options.testSkipPatterns');
  if (testTagFilters != null) {
    if (!Array.isArray(testTagFilters)) testTagFilters = [testTagFilters];
    testTagFilters.forEach((t, i) => { validateString(t, `options.testTagFilters[${i}]`); });
    require('internal/test_runner/tags').compile(testTagFilters);
  }
  validateOneOf(isolation, 'options.isolation', ['process', 'none']);
  validateStringArray(argv, 'options.argv');
  validateStringArray(execArgv, 'options.execArgv');
  if (env != null) { validateObject(env, 'options.env'); if (isolation === 'none') throw new ERR_INVALID_ARG_VALUE('options.env', env, 'is not supported with isolation=\'none\''); }
  if (randomize != null) validateBoolean(randomize, 'options.randomize');
  if (randomSeed != null) validateUint32(randomSeed, 'options.randomSeed');
  if (globalSetupPath != null) validateString(globalSetupPath, 'options.globalSetupPath');
  if (signal != null) validateAbortSignal(signal, 'options.signal');
  if (inspectPort != null && typeof inspectPort !== 'function' && typeof inspectPort !== 'number') throw new ERR_INVALID_ARG_TYPE('options.inspectPort', ['number', 'function'], inspectPort);
  void ERR_OUT_OF_RANGE;
  concurrency ??= isolation === 'process' ? true : 1;

  const { createRoot } = require('internal/test_runner/harness');
  const config = { __proto__: null, only: false, namePatterns: null, skipPatterns: null, tagFilter: null, forceExit, isRunner: true };
  if (isolation === 'none') Object.assign(config, { only: !!only, byOnly: true, namePatterns: testNamePatterns ?? null, skipPatterns: testSkipPatterns ?? null, tagFilter: testTagFilters?.length ? require('internal/test_runner/tags').compile(testTagFilters) : null });
  const root = createRoot(config, { standalone: false, cwd });
  if (typeof concurrency === 'number') { validateUint32(concurrency, 'options.concurrency', true); root.concurrency = concurrency; } else if (concurrency === true) root.concurrency = Math.max(require('os').availableParallelism() - 1, 1);
  else if (concurrency !== false) throw new ERR_INVALID_ARG_TYPE('options.concurrency', ['boolean', 'number'], concurrency);
  if (timeout != null && timeout !== Infinity) { require('internal/validators').validateNumber(timeout, 'options.timeout', 0, 2 ** 31 - 1); root.timeout = timeout; }
  if (signal) { const stop = () => { for (const s of root.subtests) s.cancel(signal.reason instanceof Error ? signal.reason : undefined); }; if (signal.aborted) root.preAborted = true; else signal.addEventListener('abort', stop, { __proto__: null, once: true }); }

  let testFiles = files ? files.map((f) => path.resolve(cwd, f)) : findFiles(globPatterns, cwd);
  if (shard) testFiles = testFiles.filter((_, i) => i % shard.total === shard.index - 1);
  if (process.env.NODE_TEST_CONTEXT !== undefined) {
    process.emitWarning('node:test run() is being called recursively within a test file. skipping running files.');
    testFiles = [];
  }
  const workers = new Set();
  const o = { testNamePatterns, testSkipPatterns, testTagFilters, forceExit, only, timeout, execArgv, argv, env, cwd, takeWorker() { let i = 1; while (workers.has(i)) i++; workers.add(i); return i; }, freeWorker: (i) => workers.delete(i) };

  (async () => {
    await new Promise((resolve) => process.nextTick(resolve));
    try {
      if (setup) await setup(root.reporter);
      let globalSetup;
      if (globalSetupPath) {
        const { pathToFileURL } = require('internal/url');
        globalSetup = await require('internal/esm').importNamespace(pathToFileURL(path.resolve(cwd, globalSetupPath)).href, pathToFileURL(`${cwd}/`).href);
        await globalSetup.globalSetup?.();
      }
      if (root.preAborted) { for (const f of testFiles) root.createSubtest(FileTest, path.relative(cwd, f), {}, () => {}, {}); } else if (isolation === 'none') await runInProcess(root, testFiles, cwd);
      else await Promise.all(testFiles.map((f) => runFile(f, root, o)));
      await globalSetup?.globalTeardown?.();
    } catch (err) { root.fail(new ERR_TEST_FAILURE(err, 'testCodeFailure')); }
    root.postRun();
  })().catch((err) => root.reporter.destroy(err));
  return root.reporter;
}

/** Isolation "none": every file is loaded here and its tests become subtests of `root`. */
async function runInProcess(root, files, cwd) {
  const { currentTest } = require('internal/test_runner/test');
  const { pathToFileURL } = require('internal/url');
  root.isBuilding = true;
  const queued = [];
  // tests register while loading and start once every file is loaded
  const { start } = Test.prototype;
  root.deferStart = queued;
  for (const f of files) {
    await currentTest.run(root, async () => {
      const before = root.entryFile;
      root.entryFile = f;
      try { await require('internal/esm').importNamespace(pathToFileURL(f).href, pathToFileURL(`${cwd}/`).href); } catch (err) {
        const sub = root.createSubtest(Test, f, {}, () => { throw err; }, { loc: { __proto__: null, line: 1, column: 1, file: f } });
        void sub;
      } finally { root.entryFile = before; }
    });
  }
  root.isBuilding = false;
  void start; void queued;
  if (root.hooks.before.length > 0) await root.runHook('before', root.runArgs());
  await Promise.all(root.subtests.filter((s) => !s.started).map((s) => s.start()));
  await Promise.all(root.subtests.map((s) => s.running));
  if (root.hooks.after.length > 0) await root.runHook('after', root.runArgs());
}

/** `node --test [patterns]` */
function runCli(patterns) {
  const { attachReporters } = require('internal/test_runner/reporters');
  const strings = (name) => { const v = getOption(name); return v?.length > 0 ? [].concat(v) : undefined; };
  const number = (name) => { const v = getOption(name); return v === undefined ? undefined : Number(v); };
  let shard;
  const s = getOption('--test-shard');
  if (s) {
    if (!/^\d+\/\d+$/.test(s)) throw new ERR_INVALID_ARG_VALUE('--test-shard', s, 'must be in the form of <index>/<total>');
    const [index, total] = s.split('/').map(Number);
    if (index <= 0 || index > total) throw new ERR_OUT_OF_RANGE('options.shard.index', `>= 1 && <= ${total} ("options.shard.total")`, index);
    shard = { index, total };
  }
  const isolation = getOption('--test-isolation') ?? getOption('--experimental-test-isolation') ?? 'process';
  const options = {
    __proto__: null, isolation, shard, concurrency: number('--test-concurrency') || undefined, timeout: number('--test-timeout'), forceExit: !!getOption('--test-force-exit'), only: !!getOption('--test-only'),
    testNamePatterns: strings('--test-name-pattern'), testSkipPatterns: strings('--test-skip-pattern'), testTagFilters: strings('--experimental-test-tag-filter'), globalSetupPath: getOption('--test-global-setup'),
    globPatterns: patterns,
  };
  const found = findFiles(patterns, process.cwd());
  if (found.length === 0 && patterns.length > 0) {
    sys.rawDebug(`Could not find '${patterns.join(', ')}'\n`);
    process.exitCode = 1;
    process.reallyExit(1);
  }
  const stream = run(options);
  attachReporters({ __proto__: null, reporter: stream });
}
void Suite; void checkTags;
module.exports = { frame, run, runCli, reportToParent, encode, decode, FileTest };
