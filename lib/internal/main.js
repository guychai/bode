'use strict';
// Decides what to run: a script, -e code, or standard input.
const { getOption } = require('internal/options');
const { triggerUncaughtException } = require('internal/task_queues');
const { codes: { ERR_EVAL_ESM_CANNOT_PRINT } } = require('internal/errors');
const { then } = Promise.prototype;

module.exports = function main() {
  const { metrics } = require('internal/loop');
  metrics.environment = sys.hrtime();
  if (process._optionErrors.length > 0) { sys.rawDebug(process._optionErrors.map((e) => `${process.execPath}: ${e}\n`).join('')); sys.exit(9); }
  if (getOption('--help') || getOption('--completion-bash')) {
    const { help, completion } = require('internal/help');
    const text = getOption('--help') ? help() : completion();
    process.stdout.on('error', () => {}); // such as when `head` has seen enough
    process.stdout.write(text);
    require('internal/loop').run();
    return;
  }
  if (getOption('--trace-env') || getOption('--trace-env-js-stack') || getOption('--trace-env-native-stack')) process._traceEnv(getOption('--trace-env-js-stack'));
  if (getOption('--version')) { process.stdout.write(`${process.version}\n`); return; }
  if (getOption('--stack-trace-limit') !== 10) Error.stackTraceLimit = Number(getOption('--stack-trace-limit'));
  require('internal/warnings').install();
  const isScript = getOption('--eval') === undefined && !getOption('--interactive') && process.argv.length > 1 && process.argv[1] !== '-';
  try { require('internal/process/permission').initialize(isScript ? process.argv[1] : undefined); } catch (err) { triggerUncaughtException(err, false); }
  if (getOption('--trace-uncaught')) sys.traceThrows();
  if (getOption('--expose-gc')) installGc();
  if (!process._isWorker) sys.setHeapLimit((Number(getOption('--max-old-space-size')) || 4144) * 1048576, false);
  if (process.env.NODE_CHANNEL_FD && !process._isWorker) {
    const fd = Number(process.env.NODE_CHANNEL_FD), mode = process.env.NODE_CHANNEL_SERIALIZATION_MODE;
    delete process.env.NODE_CHANNEL_FD;
    delete process.env.NODE_CHANNEL_SERIALIZATION_MODE;
    require('child_process')._forkChild(fd, mode);
    if (process.env.NODE_UNIQUE_ID) { require('cluster')._setupWorker(); delete process.env.NODE_UNIQUE_ID; }
  }
  const loop = require('internal/loop');
  if (getOption('--process-timeout') && !process._isWorker) {
    const watchdog = require('internal/process/timeout');
    loop.setWatchdog(watchdog);
    watchdog.start(require('internal/startup').parseTimeout(getOption('--process-timeout')));
  }
  if (!process._isWorker && (getOption('--trace-event-categories') || getOption('--trace-events-enabled'))) require('internal/trace_writer').startFromOptions();
  metrics.ready = sys.hrtime();
  const thread = process._isWorker ? require('internal/worker').childMain() : undefined;
  try { if (thread) startThread(thread); else start(); } catch (err) { triggerUncaughtException(err, false); }
  loop.run();
  if (!process._exiting) {
    if (process.exitCode === undefined && require('internal/esm').pendingMain()) {
      process.exitCode = 13;
      sys.rawDebug(`Warning: Detected unsettled top-level await at ${process.argv[1] ?? '[eval]'}\n`);
    }
    process._exiting = true;
    try { process.emit('exit', process.exitCode || 0); } catch (err) { triggerUncaughtException(err, false); }
  }
  // a program may have replaced process.reallyExit(), which is for process.exit()
  if (process._isWorker) process.reallyExit(process.exitCode || 0);
  sys.exit((process.exitCode || 0) & 255);
};

/** global.gc: finalizers run in the next turn, as they do in V8. */
function installGc() {
  const run = () => {
    const { hasObserver, now, report } = require('internal/perf_observe'), before = now();
    sys.gc();
    if (!hasObserver('gc')) return;
    const { NODE_PERFORMANCE_GC_MAJOR: kind, NODE_PERFORMANCE_GC_FLAGS_FORCED: flags } = require('perf_hooks').constants;
    report('gc', 'gc', before, { kind, flags });
  };
  const gc = { gc(options) {
    if (options?.execution === 'async') return new Promise((resolve) => { setImmediate(() => { run(); resolve(); }); });
    run();
  } }.gc;
  Object.defineProperty(globalThis, 'gc', { __proto__: null, configurable: true, writable: true, enumerable: false, value: gc });
}

function start() {
  const Module = require('module');
  const path = require('path');
  const code = getOption('--eval');
  if (process.env.NODE_USE_ENV_PROXY === '1' || getOption('--use-env-proxy')) require('internal/http').checkEnvProxies();
  Module._preload(getOption('--require'));
  if (getOption('--bench')) {
    require('internal/bench/cli').run(process.argv.slice(1)).then((success) => { if (!success) process.exitCode = 1; }, (err) => triggerUncaughtException(err, true));
    return;
  }
  for (const spec of getOption('--import')) require('internal/esm').importNow(spec, `${process.cwd()}/`);
  if (getOption('--vfs-load')) { runMounted(path.resolve(getOption('--vfs-load'))); return; }
  // a script given together with -i wins over the prompt
  if (process.argv.length < 2 && !getOption('--test') && (getOption('--interactive') || (code === undefined && sys.isatty(0)))) {
    require('internal/repl/cli').start(code, evalSource);
    return;
  }
  if (code !== undefined) { evalSource(String(code), '[eval]', getOption('--print')); return; }
  if (getOption('--test')) { require('internal/test_runner/runner').runCli(process.argv.slice(1)); return; }
  if (process.argv.length < 2 || process.argv[1] === '-') {
    const chunks = [];
    const buf = Buffer.alloc(65536);
    for (;;) {
      const n = sys.read(0, buf, 0, buf.length, -1);
      if (n === -11) { sys.poll([0, 1], -1); continue; }
      if (n <= 0) break;
      chunks.push(Buffer.from(buf.subarray(0, n)));
    }
    const text = Buffer.concat(chunks).toString();
    if (getOption('--check')) require('internal/cjs').checkSyntax('[stdin]', text);
    else evalSource(text, '[stdin]', getOption('--print'));
    return;
  }
  process.argv[1] = path.resolve(process.argv[1]);
  if (getOption('--check')) { require('internal/cjs').checkSyntax(process.argv[1]); return; }
  Module.runMain(process.argv[1]);
}

/** --vfs-load: mounts a directory, or a file some provider can open, and runs what is in it. */
function runMounted(source) {
  require('internal/util').emitExperimentalWarning('--vfs-load');
  const { codes: { ERR_VFS_INVALID_TARGET } } = require('internal/errors');
  let stats;
  try { stats = require('fs').statSync(source); } catch { throw new ERR_VFS_INVALID_TARGET(source); }
  const provider = stats.isDirectory() || stats.isFile() ? require('internal/vfs/provider_registry').selectProvider(source, stats) : null;
  if (provider === null) throw new ERR_VFS_INVALID_TARGET(source);
  const { VirtualFileSystem } = require('internal/vfs/file_system');
  const mountPoint = new VirtualFileSystem(provider, { emitExperimentalWarning: false }).mount();
  process.argv.splice(1, 0, source); // where it is mounted is nobody's business
  require('module').runMain(mountPoint);
}

/** What a worker thread runs. */
function startThread({ filename, doEval, isModule }) {
  const { metrics } = require('internal/loop');
  metrics.mirror[0] = metrics.start = sys.hrtime(); // a thread's script runs with its loop under way
  const Module = require('module');
  for (const k of ['--eval', '--print', '--interactive', '--test', '--check', '--bench']) require('internal/options').setOption(k, k === '--eval' ? undefined : false);
  Module._preload(getOption('--require'));
  for (const spec of getOption('--import')) require('internal/esm').importNow(spec, `${process.cwd()}/`);
  if (doEval === 'classic') {
    if (isModule) require('internal/esm').evalModule(filename, '[worker eval]');
    else evalSource(filename, '[worker eval]', false);
  } else if (doEval === 'data-url') require('internal/esm').runMainUrl(filename);
  else Module.runMain(filename);
}

function evalSource(code, name, print) {
  const Module = require('module');
  const path = require('path');
  const type = getOption('--input-type');
  if (type === 'module' && print) throw new ERR_EVAL_ESM_CANNOT_PRINT();
  if (type === 'module' || (type === '' && !print && require('internal/cjs').looksLikeModule(code, name))) { require('internal/esm').evalModule(code, name); return; }
  let cwd;
  // the directory may be gone
  try { cwd = process.cwd(); } catch { cwd = path.dirname(process.execPath); }
  const m = new Module(name);
  m.filename = path.join(cwd, name);
  m.paths = Module._nodeModulePaths(cwd);
  Object.assign(globalThis, { module: m, exports: m.exports, __filename: name, __dirname: '.', require: require('internal/cjs').makeRequire(m) });
  for (const id of Module.builtinModules) {
    if (id.includes('/') || id[0] === '_' || id.startsWith('node:') || Object.hasOwn(globalThis, id)) continue;
    require('internal/util').defineLazy(globalThis, id, () => Module._builtin(id), false);
  }
  const result = sys.runScript(code, name);
  if (!print) return;
  if (!require('util/types').isPromise(result)) { console.log(result); return; }
  // A promise is shown once it settles, or when the process ends first.
  let shown = false;
  const show = () => { if (!shown) { shown = true; process.off('exit', show); console.log(result); } };
  process.on('exit', show);
  Reflect.apply(then, result, [show]);
}
