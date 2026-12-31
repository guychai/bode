'use strict';
// node --bench and bench.runFile(). By default every file runs in a process of its own, which sends
// its records here over IPC, one at a time: the next leaves when the last was acknowledged, so that
// a slow reader here holds the benchmarks there.
const { spawn } = require('child_process');
const { addAbortListener } = require('events');
const { createWriteStream, globSync, statSync } = require('fs');
const { resolve } = require('path');
const { pipeline } = require('stream/promises');
const { clearTimeout, setTimeout } = require('timers');
const { createRunId, sharedHarness } = require('internal/bench/harness');
const { BenchmarksStream } = require('internal/bench/stream');
const { serializeError, deserializeError } = require('internal/error_serdes');
const { AbortError, codes: { ERR_ACCESS_DENIED, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_INVALID_STATE } } = require('internal/errors');
const { importNamespace } = require('internal/modules/esm/loader');
const { getOption, takesValue, canonical, environmentOptions } = require('internal/options');
const takesNext = (name) => takesValue(name) || name === '--print';
const { TIMEOUT_MAX } = require('internal/timers');
const { pathToFileURL } = require('internal/url');
const { kEmptyObject } = require('internal/util');
const { validateAbortSignal, validateArray, validateObject, validateString, validateUint32 } = require('internal/validators');
const hrtime = process.hrtime.bigint;
const RECORD = 'node:bench:record', ACK = 'node:bench:ack';
const noCounts = () => ({ __proto__: null, completed: 0, failed: 0, skipped: 0, total: 0 });
const validateText = (value, name) => { validateString(value, name); if (value.includes('\0')) throw new ERR_INVALID_ARG_VALUE(name, value, 'must be a string without null bytes'); };

// ---- records

const isCount = (v, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(v) && v >= 0 && v <= max;
const isText = (v) => typeof v === 'string';
const isTexts = (v) => Array.isArray(v) && v.every(isText);
const isObject = (v) => v !== null && typeof v === 'object';
const hasPlace = (d) => isText(d.file) && isCount(d.line) && isCount(d.column);
/** Whether a diagnostic came from a benchmark's context, not from the runner. */
const isFromContext = ({ type, data }) => type === 'bench:diagnostic' && ['benchId', 'phase', 'index', 'detail'].some((key) => data[key] !== undefined);
const ofBenchmark = new Set(['bench:plan', 'bench:start', 'bench:sample', 'bench:complete']);
const isRecord = (r) => isObject(r) && (ofBenchmark.has(r.type) || r.type === 'bench:diagnostic' || r.type === 'bench:summary') && isObject(r.data) &&
  isText(r.data.runId) && (r.data.fileRunId === null || isText(r.data.fileRunId)) && (r.data.entryFile === null || isText(r.data.entryFile));
const hasIdentity = (d) => isText(d.fileRunId) && isText(d.benchId) && (d.parentId === null || isText(d.parentId)) && isText(d.name) && isTexts(d.namePath);
const isParams = (p) => isObject(p) && !Array.isArray(p) && [null, Object.prototype].includes(Object.getPrototypeOf(p)) &&
  Object.values(p).every((v) => isText(v) || typeof v === 'boolean' || Number.isFinite(v));
const isPlan = (d) => isTexts(d.diagnosticChannels ?? null) && hasPlace(d) && isTexts(d.tags) && isParams(d.params) &&
  isCount(d.samples, 0xffffffff) && d.samples > 0 && isCount(d.warmup, 0xffffffff) &&
  (d.timeout === null || Number.isFinite(d.timeout) && d.timeout >= 0 && d.timeout <= TIMEOUT_MAX) && typeof d.yieldBetweenSamples === 'boolean' &&
  (d.selected === true ? d.skip === undefined : d.selected === false && (d.skip === true || isText(d.skip)));
const isContextDiagnostic = (d) => ['warmup', 'measurement'].includes(d.phase) && isCount(d.index, 0xffffffff) && Object.hasOwn(d, 'message') &&
  ['info', 'warning'].includes(d.level) && hasPlace(d) && d.error === undefined;
const isSummary = (d) => typeof d.success === 'boolean' && typeof d.duration_ns === 'bigint' && isObject(d.counts) && ['completed', 'failed', 'skipped', 'total'].every((k) => isCount(d.counts[k]));
/** A benchmark can send messages of its own, so nothing about a record is taken for granted. */
function validateRecord(record) {
  const context = isRecord(record) && isFromContext(record);
  if (!isRecord(record) || (context || ofBenchmark.has(record.type)) && !hasIdentity(record.data)) throw new ERR_INVALID_ARG_VALUE('benchmark child message', record, 'is not a valid benchmark record');
  const { type, data } = record;
  const kind = type === 'bench:plan' && !isPlan(data) ? 'plan' : context && !isContextDiagnostic(data) ? 'diagnostic' : type === 'bench:summary' && !isSummary(data) ? 'summary' : undefined;
  if (kind !== undefined) throw new ERR_INVALID_ARG_VALUE(`benchmark child ${kind}`, data, `is not a valid benchmark ${kind}`);
  return record;
}
const mapError = ({ type, data }, map) => ({ __proto__: null, type, data: data.error === undefined ? data : { __proto__: null, ...data, error: map(data.error) } });
const diagnostic = (data) => ({ __proto__: null, type: 'bench:diagnostic', data: { __proto__: null, ...data } });

/** Passes a record on; a promise when the reader is behind. */
function forward(output, { type, data }) {
  const closed = () => Promise.reject(output.errored ?? new ERR_INVALID_STATE('benchmark output stream is closed'));
  if (output.destroyed) return closed();
  if (output.send(type, data)) return undefined;
  return output.destroyed ? closed() : output.waitForDrain();
}

// ---- in the child

/** Returns a function that sends a record to the parent and resolves once it was taken. */
function parentLink() {
  const waiting = new Map();
  let next = 0;
  process.on('message', (message) => {
    if (message?.type !== ACK) return;
    waiting.get(message.id)?.resolve();
    waiting.delete(message.id);
  });
  process.once('disconnect', () => {
    for (const w of waiting.values()) w.reject(new ERR_INVALID_STATE('benchmark IPC channel closed before acknowledging records'));
    waiting.clear();
  });
  return (record) => {
    const id = next++, taken = Promise.withResolvers(), failed = (error) => { if (error) { waiting.delete(id); taken.reject(error); } };
    waiting.set(id, taken);
    try { process.send({ __proto__: null, id, type: RECORD, record: mapError(record, serializeError) }, undefined, undefined, failed); } catch (error) { failed(error); }
    return taken.promise;
  };
}

/** Loads the files into this process and runs what they declare. Returns the summary. */
async function runHere(files, options, onRecord) {
  const { runId, scopes, base, namePattern, samples, warmup } = options;
  const whole = files.length === 1 ? { ...scopes[0], file: files[0] } : { entryFile: null, fileRunId: null, file: null };
  let success = true, summary;
  for (let i = 0; i < files.length; i++) {
    try { await sharedHarness().runInFileScope(scopes[i], () => importNamespace(pathToFileURL(files[i]).href, base)); } catch (error) {
      success = false;
      await onRecord(diagnostic({ runId, ...scopes[i], message: error?.message ?? String(error), error, level: 'error', file: files[i] }));
    }
  }
  for await (const record of sharedHarness().run({ __proto__: null, namePattern, samples, warmup }, true)) {
    if (record.type === 'bench:summary') {
      if ((process.exitCode ?? 0) !== 0) {
        success = false;
        await onRecord(diagnostic({ runId, ...whole, message: `Benchmark process set exit code ${process.exitCode}`, level: 'error' }));
      }
      summary = Object.assign(record.data, whole);
      summary.success &&= success;
    }
    await onRecord(record);
  }
  return summary;
}

// ---- options for the child

// These start something other than a benchmark run.
const otherModes = new Set(['--build-sea', '--build-snapshot', '--build-snapshot-config', '--check', '--completion-bash', '--eval', '--experimental-sea-config', '--help', '--help-all', '--input-type',
  '--interactive', '--print', '--prof-process', '--run', '--test', '--version', '--v8-options', '--watch', '--watch-path']);
const isOurs = (name) => /^--(bench(-.*)?|experimental-bench|(experimental-(default-)?)?config-file)$/.test(name);
/** The full name of an option; -e1 is -e with its value attached. */
function optionName(arg) {
  if (/^-[^-]./.test(arg) && otherModes.has(canonical(arg.slice(0, 2)))) arg = arg.slice(0, 2);
  return canonical(arg);
}
const isOption = (arg) => arg.startsWith('-') && arg !== '-' && arg !== '--';
/** Options and their values, without those that `drop` names. */
function without(args, drop) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    if (!isOption(args[i])) continue;
    const name = optionName(args[i]), group = [args[i]];
    if (takesNext(name) && !args[i].includes('=') && i + 1 < args.length) group.push(args[++i]);
    if (!drop(name)) out.push(...group);
  }
  return out;
}
const ownOptions = () => [...process.execArgv, ...(process.debugPort === 0 ? ['--inspect-port=0'] : [])];
function validateExecArgv(given) {
  validateArray(given, 'options.execArgv');
  const out = [], bad = (i, reason) => { throw new ERR_INVALID_ARG_VALUE(`options.execArgv[${i}]`, given[i], reason); };
  for (let i = 0; i < given.length; i++) {
    const arg = given[i];
    validateText(arg, `options.execArgv[${i}]`);
    if (!isOption(arg)) bad(i, 'must be a Node.js command-line option');
    const name = optionName(arg);
    if (otherModes.has(name)) bad(i, 'is not compatible with benchmark execution');
    out.push(arg);
    if (takesNext(name) && (!arg.includes('=') || arg.endsWith('='))) {
      if (arg.includes('=')) bad(i, 'must include a non-empty value');
      if (i + 1 >= given.length) bad(i, 'must be followed by a value');
      validateText(given[++i], `options.execArgv[${i}]`);
      if (given[i] === '') bad(i, 'must not be empty');
      out.push(given[i]);
    } else if (!arg.startsWith('--') && arg.includes('=')) bad(i, 'must not use = with a short option');
  }
  if (without(out, isOurs).length !== out.length) throw new ERR_INVALID_ARG_VALUE('options.execArgv', out, 'must not contain benchmark runner options');
  return out;
}

// ---- in the parent

/** Runs a file in a process of its own; { error } when aborted, else { code, signal }. */
async function runChild(file, options, scope, output, onRecord) {
  const { runId, signal } = options, abortError = () => new AbortError(undefined, { __proto__: null, cause: signal.reason });
  if (signal?.aborted) return { error: abortError() };
  const permission = require('internal/process/permission');
  if (!permission.allows('fs.read', file) && !permission.audit) throw Object.assign(new ERR_ACCESS_DENIED('Use --allow-fs-read to manage permissions.'), { permission: 'FileSystemRead', resource: file });
  const args = [...options.execArgv, '--experimental-bench', '--bench', '--bench-isolation=none'];
  if (options.namePattern !== undefined) args.push(`--bench-name-pattern=${options.namePattern.source}`);
  if (options.samples !== undefined) args.push(`--bench-samples=${options.samples}`);
  if (options.warmup !== undefined) args.push(`--bench-warmup=${options.warmup}`);
  const child = spawn(options.execPath, [...args, '--', file], {
    __proto__: null, cwd: options.cwd, serialization: 'advanced', stdio: ['inherit', 'pipe', 'pipe', 'ipc'],
    env: { __proto__: null, ...options.env, NODE_BENCH_CONTEXT: 'child', NODE_BENCH_FILE_RUN_ID: scope.fileRunId, NODE_BENCH_RUN_ID: runId },
  });
  let closed = false, killer, spawnFailure, failure, aborted;
  const end = new Promise((done) => { child.once('close', (code, by) => { closed = true; done({ code, signal: by }); }); });
  const kill = () => {
    if (closed) return;
    child.kill();
    killer ??= setTimeout(() => child.kill('SIGKILL'), 1000);
  };
  const fail = (error) => { if (aborted === undefined) failure ??= { error }; kill(); };
  child.once('error', (error) => { spawnFailure ??= { error }; kill(); });
  const listener = signal && addAbortListener(signal, () => { aborted = abortError(); kill(); });
  output.once('close', kill);
  if (output.destroyed) kill();

  const pending = new Set();
  const track = (promise, source) => {
    if (promise === undefined) return;
    source?.pause();
    const tracked = promise.then(() => source?.resume(), fail).finally(() => { pending.delete(tracked); });
    pending.add(tracked);
  };
  const deliver = (record) => { if (failure === undefined) try { return onRecord(record); } catch (error) { fail(error); } return undefined; };
  for (const name of ['stdout', 'stderr']) {
    const source = child[name];
    source?.setEncoding('utf8');
    source?.on('data', (message) => track(deliver(diagnostic({ runId, ...scope, message, level: 'info', file: options.shown ?? file, stream: name })), source));
  }
  const acknowledge = (id) => new Promise((done, reject) => {
    if (!child.connected) throw new ERR_INVALID_STATE('benchmark child disconnected before acknowledgement');
    child.send({ __proto__: null, id, type: ACK }, undefined, undefined, (error) => (error ? reject(error) : done()));
  });
  let busy = false, planned = false, running, finished = false;
  child.on('message', (message) => {
    if (message?.type !== RECORD) return;
    const refuse = (what) => { throw new ERR_INVALID_ARG_VALUE('benchmark child message', message, `does not have a valid ${what} sequence`); };
    try {
      if (!isCount(message.id) || busy) refuse('record');
      busy = true;
      const record = mapError(validateRecord(message.record), deserializeError), { type, data } = record;
      const inOrder = {
        'bench:plan': !planned, 'bench:start': running === undefined, 'bench:sample': running === data.benchId, 'bench:complete': running === undefined || running === data.benchId,
        'bench:diagnostic': !isFromContext(record) || running === data.benchId, 'bench:summary': running === undefined,
      };
      if (finished || !inOrder[type]) refuse('lifecycle');
      if (type !== 'bench:plan' && type !== 'bench:diagnostic') planned = true;
      if (type === 'bench:start') running = data.benchId; else if (type === 'bench:complete') running = undefined;
      finished = type === 'bench:summary';
      Object.assign(data, { runId, fileRunId: scope.fileRunId });
      if (data.entryFile !== null) data.entryFile = scope.entryFile;
      const taken = deliver(record);
      if (failure === undefined) track(Promise.resolve(taken).then(() => { busy = false; return acknowledge(message.id); }));
    } catch (error) { fail(error); }
  });

  const status = await end;
  clearTimeout(killer);
  listener?.[Symbol.dispose]();
  output.removeListener('close', kill);
  await Promise.all(pending);
  if (aborted !== undefined) return { error: aborted };
  const wrong = spawnFailure ?? failure;
  if (wrong !== undefined) throw wrong.error;
  return status;
}

/** Runs each file in turn and returns the summary of all. */
async function runIsolated(files, options, output) {
  const { runId } = options, counts = noCounts(), start = hrtime();
  let success = true;
  for (let i = 0; i < files.length; i++) {
    const scope = options.scopes[i], file = options.shown?.[i] ?? files[i], seen = noCounts();
    const problem = (message, error) => { success = false; return forward(output, diagnostic({ runId, ...scope, message, ...(error && { error }), level: 'error', file })); };
    let summary, result;
    try {
      result = await runChild(files[i], { ...options, shown: file }, scope, output, (record) => {
        const { type, data } = record;
        if (type === 'bench:summary') { summary = data; return undefined; }
        if (type === 'bench:plan') seen.total++;
        if (type === 'bench:complete') seen[Object.hasOwn(data, 'error') ? 'failed' : Object.hasOwn(data, 'skip') ? 'skipped' : 'completed']++;
        return forward(output, record);
      });
    } catch (error) { result = { error }; summary = undefined; }
    seen.total = Math.max(seen.total, seen.completed + seen.failed + seen.skipped);
    for (const key of Object.keys(counts)) counts[key] += (summary?.counts ?? seen)[key];
    success &&= summary?.success ?? false;
    const { error, code, signal } = result;
    if (error !== undefined) await problem(error.message, error);
    else if ((code !== 0 || signal !== null) && summary?.success !== false || summary === undefined) await problem(`Benchmark file '${file}' failed with ${signal === null ? `exit code ${code}` : `signal ${signal}`}`);
    else if (code !== 0 || signal !== null) success = false;
  }
  if (options.ownExitCode !== false && (process.exitCode ?? 0) !== 0) success = false;
  const { fileRunId, entryFile } = files.length === 1 ? options.scopes[0] : { fileRunId: null, entryFile: null };
  const summary = { __proto__: null, runId, fileRunId, entryFile, success, counts, duration_ns: hrtime() - start, file: files.length === 1 ? files[0] : null };
  await forward(output, { type: 'bench:summary', data: summary });
  return summary;
}

/** bench.runFile(): a stream of one file's records, without its options or ours in the way. */
function runFile(path, options = kEmptyObject) {
  path = require('internal/fs_utils').getValidatedPath(path);
  const file = resolve(typeof path === 'string' ? path : Buffer.from(path).toString());
  validateObject(options, 'options');
  const { env = process.env, execArgv, signal } = options;
  const args = execArgv === undefined ? without([...environmentOptions, ...ownOptions()], (name) => isOurs(name) || otherModes.has(name)) : validateExecArgv(execArgv);
  validateObject(env, 'options.env');
  const childEnv = { __proto__: null };
  for (const key of Object.keys(env)) {
    validateText(key, 'options.env key');
    const value = env[key];
    if (value === undefined) continue;
    validateText(value, `options.env.${key}`);
    if (!/^NODE_(CHANNEL_FD|CHANNEL_SERIALIZATION_MODE|BENCH_CONTEXT|BENCH_FILE_RUN_ID|BENCH_RUN_ID|OPTIONS)$/i.test(key)) childEnv[key] = value;
  }
  validateAbortSignal(signal, 'options.signal');
  if (signal !== undefined && (typeof signal.addEventListener !== 'function' || typeof signal.removeEventListener !== 'function')) throw new ERR_INVALID_ARG_TYPE('options.signal', 'AbortSignal', signal);
  const output = new BenchmarksStream(), runId = createRunId(), scopes = [{ entryFile: file, fileRunId: createRunId() }];
  const run = { cwd: process.cwd(), env: childEnv, execPath: process.execPath, execArgv: args, scopes, runId, signal, ownExitCode: false };
  Promise.resolve().then(() => (output.destroyed ? undefined : runIsolated([file], run, output))).then(() => output.end(), (error) => output.destroy(error));
  return output;
}

// ---- node --bench

function readOptions() {
  const reporters = [...getOption('--bench-reporter') ?? []], destinations = [...getOption('--bench-reporter-destination') ?? []];
  if (reporters.length === 0 && destinations.length === 0) reporters.push('spec');
  if (reporters.length === 1 && destinations.length === 0) destinations.push('stdout');
  if (reporters.length !== destinations.length) throw new ERR_INVALID_ARG_VALUE('--bench-reporter', reporters, "must match the number of specified '--bench-reporter-destination'");
  const samples = getOption('--bench-samples'), warmup = getOption('--bench-warmup'), pattern = getOption('--bench-name-pattern') ?? '';
  if (samples !== undefined) validateUint32(samples, '--bench-samples', true);
  if (warmup !== undefined) validateUint32(warmup, '--bench-warmup');
  let namePattern;
  try { if (pattern !== '') namePattern = new RegExp(pattern); } catch (error) { throw new ERR_INVALID_ARG_VALUE('--bench-name-pattern', pattern, `is an invalid regular expression. ${error.message}`); }
  return { reporters, destinations, samples, warmup, namePattern };
}
async function loadReporter(name, base) {
  const builtin = require('internal/bench/reporters');
  if (name === 'json') return builtin.json;
  if (name === 'spec') return new builtin.SpecReporter();
  const loaded = await importNamespace(name, base);
  const reporter = loaded?.default ?? loaded;
  if (!reporter) throw new ERR_INVALID_ARG_VALUE('--bench-reporter', name, 'is not a valid reporter');
  return reporter.prototype && Object.getOwnPropertyDescriptor(reporter.prototype, 'constructor') ? new reporter() : reporter;
}
/** Connects the reporters; returns a function that waits for them, and throws what went wrong in one. */
async function connectReporters(output, { reporters, destinations, base }) {
  const pending = [];
  let failure;
  try {
    for (let i = 0; i < reporters.length; i++) {
      const reporter = await loadReporter(reporters[i], base), own = ['stdout', 'stderr'].includes(destinations[i]);
      const target = own ? process[destinations[i]] : createWriteStream(destinations[i], { __proto__: null, flush: true });
      pending.push(pipeline(output, reporter, target, { __proto__: null, end: !own }).catch((error) => { failure ??= { error }; }));
    }
  } catch (error) { output.destroy(); await Promise.all(pending); throw error; }
  return async () => { await Promise.all(pending); if (failure !== undefined) throw failure.error; };
}
const loadImports = async ({ base }) => { for (const spec of getOption('--import')) await importNamespace(spec, base); };
const isFile = (path) => { try { return statSync(path).isFile(); } catch { return false; } };

/** Runs the files that the patterns name; false when something failed. */
async function run(patterns) {
  const isChild = process.env.NODE_BENCH_CONTEXT === 'child' && typeof process.send === 'function', cwd = process.cwd();
  if (!isChild) require('internal/util').emitExperimentalWarning('Benchmarks');
  const options = readOptions(), refuse = (message) => { process.stderr.write(`${message}\n`); return false; };
  let shown;
  if (isChild) {
    if (patterns.length !== 1) return refuse('benchmark child process requires exactly one file');
    shown = patterns.filter((p) => isFile(resolve(cwd, p)));
  } else {
    if (patterns.length === 0) return refuse('--bench requires at least one file or glob pattern');
    shown = globSync(patterns, { __proto__: null, cwd }).filter((p) => isFile(resolve(cwd, p))).sort();
  }
  if (shown.length === 0) return refuse(`Could not find '${patterns.join(', ')}'`);
  const files = shown.map((p) => resolve(cwd, p)), given = isChild ? process.env : kEmptyObject;
  const runId = given.NODE_BENCH_RUN_ID || createRunId();
  const scopes = files.map((entryFile) => ({ entryFile, fileRunId: given.NODE_BENCH_FILE_RUN_ID || createRunId() }));
  Object.assign(options, { cwd, runId, scopes, shown, base: pathToFileURL(`${cwd}/`).href });
  sharedHarness().setRunScope({ runId, ...(files.length === 1 ? scopes[0] : { entryFile: null, fileRunId: runId }) });
  if (isChild) {
    try { await loadImports(options); return (await runHere(files, options, parentLink())).success; } finally { if (process.connected) process.disconnect(); }
  }
  const output = new BenchmarksStream();
  let reported, failure, summary;
  try {
    await loadImports(options);
    reported = await connectReporters(output, options);
    if (getOption('--bench-isolation') === 'none') summary = await runHere(files, options, (record) => forward(output, record));
    else summary = await runIsolated(files, { ...options, env: process.env, execPath: process.execPath, execArgv: without(ownOptions(), isOurs) }, output);
  } catch (error) { failure = { error }; } finally { output.end(); }
  await reported?.();
  if (failure !== undefined) throw failure.error;
  return summary.success;
}
module.exports = { run, runFile };
