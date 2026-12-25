'use strict';
// Decides what to run: a script, -e code, or standard input.
const { getOption } = require('internal/options');
const { triggerUncaughtException } = require('internal/task_queues');

module.exports = function main() {
  if (process._optionErrors.length > 0) { sys.rawDebug(process._optionErrors.map((e) => `${process.execPath}: ${e}\n`).join('')); sys.exit(9); }
  if (getOption('--version')) { process.stdout.write(`${process.version}\n`); return; }
  if (getOption('--stack-trace-limit') !== 10) Error.stackTraceLimit = Number(getOption('--stack-trace-limit'));
  require('internal/warnings').install();
  if (getOption('--enable-source-maps')) sys.mapStacks(true);
  const isScript = getOption('--eval') === undefined && !getOption('--interactive') && process.argv.length > 1 && process.argv[1] !== '-';
  try { require('internal/process/permission').initialize(isScript ? process.argv[1] : undefined); } catch (err) { triggerUncaughtException(err, false); }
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
  const thread = process._isWorker ? require('internal/worker').childMain() : undefined;
  try { if (thread) startThread(thread); else start(); } catch (err) { triggerUncaughtException(err, false); }
  loop.run();
  if (!process._exiting) {
    const stalled = process.exitCode === undefined && require('internal/run_main').isPending();
    if (stalled) { process.exitCode = 13; require('internal/run_main').reportStalled(); }
    process._exiting = true;
    try { process.emit('exit', process.exitCode || 0); } catch (err) { triggerUncaughtException(err, false); }
  }
  process.reallyExit(process.exitCode || 0);
};

/** global.gc: finalizers run in the next turn, as they do in V8. */
function installGc() {
  const collect = () => {
    sys.gc();
  };
  const gc = { gc(options) {
    if (options?.execution === 'async') return new Promise((resolve) => { setImmediate(() => { collect(); resolve(); }); });
    collect();
  } }.gc;
  Object.defineProperty(globalThis, 'gc', { __proto__: null, configurable: true, writable: true, enumerable: false, value: gc });
}

function start() {
  const Module = require('module');
  const { checkSyntax, evalSource, startPrompt } = require('internal/run_main');
  const path = require('path');
  const code = getOption('--eval');
  if (process.env.NODE_USE_ENV_PROXY === '1' || getOption('--use-env-proxy')) require('internal/http').checkEnvProxies();
  const script = code === undefined && !getOption('--test') && process.argv.length > 1 && process.argv[1] !== '-';
  if (script && !getOption('--entry-url')) process.argv[1] = path.resolve(process.argv[1]);
  if (process.env.NODE_COMPILE_CACHE) Module.enableCompileCache();
  Module._preloadModules(getOption('--require'));
  // a script given together with -i wins over the prompt
  if (process.argv.length < 2 && !getOption('--test') && (getOption('--interactive') || (code === undefined && sys.isatty(0)))) {
    startPrompt(code);
    return;
  }
  if (code !== undefined) { if (getOption('--check')) checkSyntax('[eval]', String(code)); else evalSource(String(code), '[eval]', getOption('--print')); return; }
  if (getOption('--test')) { require('internal/test_runner/runner').runCli(process.argv.slice(1)); return; }
  if (!script) {
    const chunks = [];
    const buf = Buffer.alloc(65536);
    for (;;) {
      const n = sys.read(0, buf, 0, buf.length, -1);
      if (n === -11) { sys.poll([0, 1], -1); continue; }
      if (n <= 0) break;
      chunks.push(Buffer.from(buf.subarray(0, n)));
    }
    if (getOption('--check')) checkSyntax('[stdin]', Buffer.concat(chunks).toString());
    else evalSource(Buffer.concat(chunks).toString(), '[stdin]', getOption('--print'));
    return;
  }
  if (getOption('--check')) { checkSyntax(process.argv[1]); return; }
  Module.runMain(process.argv[1]);
}

/** What a worker thread runs. */
function startThread(init) {
  const { filename, doEval, isModule } = init;
  const { evalModule, evalSource, runURL } = require('internal/run_main');
  if (doEval === 'loader') { require('internal/loader_worker').serve(init); return; }
  require('internal/resolve').enableWorkerCondition();
  const Module = require('module');
  for (const k of ['--eval', '--print', '--interactive', '--test', '--check']) require('internal/options').setOption(k, k === '--eval' ? undefined : false);
  if (process.env.NODE_COMPILE_CACHE) Module.enableCompileCache();
  Module._preloadModules(getOption('--require'));
  if (doEval === 'classic') {
    if (isModule) evalModule(filename);
    else evalSource(filename, '[worker eval]', false);
  } else if (doEval === 'data-url') runURL(filename);
  else Module.runMain(filename);
}
