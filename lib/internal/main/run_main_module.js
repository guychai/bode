'use strict';
// Decides what to run: a script, -e code, or standard input.
const { getOption } = require('internal/options');
const { safeEnv } = require('internal/safe_env');
const { runTicks, triggerUncaughtException } = require('internal/process/task_queues');

module.exports = main;
sys.setStackFloor(main);
function main() {
  const loop = require('internal/loop');
  const snapshot = prepare(loop);
  if (snapshot === null) return;
  loop.metrics.ready = sys.hrtime();
  const thread = process._isWorker ? require('internal/worker').childMain() : undefined;
  if (getOption('--heapsnapshot-near-heap-limit') > 0) require('internal/heap_limit').setSnapshots(getOption('--heapsnapshot-near-heap-limit'));
  try { if (thread) startThread(thread); else if (snapshot?.isBuild()) { startCoverage(); snapshot.startBuild(); } else { if (snapshot?.hasMain()) { startCoverage(); startProfiles(); freezeIntrinsics(); } if (!snapshot?.runMain()) start(); } } catch (err) { triggerUncaughtException(err, false); }
  loop.traceSync = Boolean(getOption('--trace-sync-io'));
  loop.run();
  let code = 0;
  if (!process._exiting) {
    const stalled = process.exitCode === undefined && require('internal/modules/run_main').isPending();
    if (stalled) { process.exitCode = 13; require('internal/modules/run_main').reportStalled(); }
    process._exiting = true;
    code = process.exitCode || 0; // (this stays if a listener sets it to undefined)
    // what its listeners leave to promises still runs, and may fail or set the exit code; ticks no longer do
    try { process.emit('exit', process.exitCode || 0); runTicks(); } catch (err) { triggerUncaughtException(err, false); }
  }
  if (snapshot?.isBuild() && !process.exitCode) try { snapshot.endBuild(); } catch (err) { triggerUncaughtException(err, false); }
  // a program may have replaced process.reallyExit(), which is for process.exit()
  if (process._isWorker) process.reallyExit(process.exitCode ?? code);
  loop.endThreads();
  loop.endAddons();
  sys.exit((process.exitCode ?? code) & 255);
}

/** Everything before the program, or what a thread is to run, comes in. Returns the module for startup snapshots, if there is one, or null when all is done. */
function prepare(loop) {
  const { metrics } = loop;
  metrics.environment = sys.hrtime();
  const { optionErrors: wrong } = require('internal/process');
  if (wrong.length > 0) { sys.rawDebug(wrong.map((e) => `${process.argv0}: ${e}\n`).join('')); sys.exit(wrong[0].endsWith('--disable-proto') ? 12 : 9); }
  const snapshot = findSnapshot();
  // (alone it is answered in src/main.blood)
  if (getOption('--version')) { process.stdout.write(`${process.version}\n`); return null; }
  if (getOption('--help') || getOption('--completion-bash')) {
    const { help, completion } = require('internal/help');
    const text = getOption('--help') ? help() : completion();
    process.stdout.on('error', () => {}); // such as when `head` has seen enough
    process.stdout.write(text);
    loop.run();
    return null;
  }
  if (getOption('--trace-env') || getOption('--trace-env-js-stack') || getOption('--trace-env-native-stack')) require('internal/process').traceEnv(getOption('--trace-env-js-stack'));
  if (getOption('--v8-options')) {
    // the flags of V8 that are accepted; for those given, and one that Node sets itself, also their value, under the name V8 has for it
    const { given } = require('internal/options'), values = { '__proto__': null, 'external-memory-max-reasonable-size': 0 };
    for (const [name, value] of given()) values[name.slice(2)] = value;
    const lines = ['Options of V8 that bode accepts; those that concern the insides of V8 have no effect.', '', 'Options:'];
    for (const name of require('internal/v8_options')) lines.push(`  --${name}${name in values ? `\n        default: ${values[name] === true ? `--${name}` : `--${name}=${values[name]}`}` : ''}`);
    process.stdout.write(`${lines.join('\n')}\n`);
    return null;
  }
  if (getOption('--run') !== undefined && !process._isWorker) sys.exit(require('internal/run_script')(getOption('--run'), process.argv.slice(1)));
  for (const [option, name] of [['--experimental-sea-config', 'writeBlob'], ['--build-sea', 'writeExecutable']]) {
    if (getOption(option) && !process._isWorker) { require('internal/warnings').install(); sys.exit(require('internal/sea_build')[name](getOption(option))); }
  }
  if (getOption('--stack-trace-limit') !== 10 && !snapshot?.isRestored()) Error.stackTraceLimit = Number(getOption('--stack-trace-limit'));
  require('internal/warnings').install();
  if (getOption('--enable-source-maps')) sys.mapStacks(true);
  // child_process.fork() leaves this code out of what the child runs
  if (getOption('--eval') !== undefined) Object.defineProperty(process, '_eval', { __proto__: null, value: getOption('--eval'), enumerable: true, configurable: true });
  const isScript = !snapshot?.hasMain() && getOption('--eval') === undefined && !getOption('--interactive') && process.argv.length > 1 && process.argv[1] !== '-' && process.argv[1] !== '';
  try {
    require('internal/process/permission').initialize(isScript ? process.argv[1] : undefined);
    if (getOption('--dns-result-order')) require('internal/dns/utils').getDefaultResultOrder(); // which looks whether it is one
  } catch (err) { triggerUncaughtException(err, false); }
  if (getOption('--enable-fips') || getOption('--force-fips')) { sys.rawDebug('Error: FIPS mode is not available: the cryptography of bode is not a validated module\n'); sys.exit(1); }
  if (getOption('--dns-result-order')) try { require('internal/dns/utils').getDefaultResultOrder(); } catch (err) { triggerUncaughtException(err, false); }
  if (getOption('--use-strict')) sys.setStrict();
  if (!process._isWorker) require('internal/inspector/start').begin();
  if (getOption('--trace-uncaught')) sys.traceThrows();
  if (getOption('--trace-promises')) require('internal/trace_promises').start();
  if (getOption('--expose-gc')) require('internal/realm').installGc(globalThis, true);
  if (getOption('--allow-natives-syntax')) sys.allowNatives(true);
  if (!process._isWorker && ['--js-immutable-arraybuffer', '--harmony', '--js-staging'].some((name) => getOption(name))) sys.immutableBuffers(true, true);
  if (getOption('--expose-externalize-string')) installStrings();
  const revert = getOption('--security-revert');
  if (revert !== undefined) { sys.rawDebug(`${process.argv0}: Error: Attempt to revert an unknown CVE [${revert}]\n`); sys.exit(12); }
  if (getOption('--use-largepages') === 'on') sys.rawDebug('Warning: --use-largepages is no longer supported\n');
  process.binding = require('internal/util').pendingDeprecate(process.binding, 'process.binding() is deprecated. Please use public APIs instead.', 'DEP0111');
  if (getOption('--disallow-code-generation-from-strings')) sys.newRealm(); // for the main realm
  if (!process._isWorker) {
    const group = require('internal/memory_limits').groupLimit();
    sys.setHeapLimit(require('internal/options').heapLimit(group) * 1048576, false, group);
    if (getOption('--stack-size') !== undefined) sys.setStackLimit(Number(getOption('--stack-size')));
  }
  if (process.env.NODE_CHANNEL_FD && !process._isWorker) {
    const fd = Number(process.env.NODE_CHANNEL_FD), mode = process.env.NODE_CHANNEL_SERIALIZATION_MODE;
    delete process.env.NODE_CHANNEL_FD;
    delete process.env.NODE_CHANNEL_SERIALIZATION_MODE;
    require('child_process')._forkChild(fd, mode);
    if (process.env.NODE_UNIQUE_ID) { require('cluster')._setupWorker(); delete process.env.NODE_UNIQUE_ID; }
  }
  if (getOption('--process-timeout') && !process._isWorker && !getOption('--watch')) {
    const watchdog = require('internal/process/timeout');
    loop.setWatchdog(watchdog);
    watchdog.start(require('internal/options').parseTimeout(getOption('--process-timeout')), getOption('--process-timeout'));
  }
  if (!process._isWorker && (getOption('--report-on-signal') || getOption('--report-on-fatalerror'))) require('internal/process/report').start();
  if (!process._isWorker && getOption('--heapsnapshot-signal')) {
    const signal = getOption('--heapsnapshot-signal');
    try { require('internal/validators').validateSignalName(signal); } catch (err) { triggerUncaughtException(err, false); }
    process.on(signal, () => require('v8').writeHeapSnapshot(getOption('--diagnostic-dir') ? require('path').resolve(getOption('--diagnostic-dir'), require('internal/profiler').profileName('Heap', 'heapsnapshot')) : undefined));
  }
  if (!process._isWorker && (getOption('--trace-event-categories') || getOption('--trace-events-enabled'))) require('internal/trace_writer').startFromOptions();
  if (!process._isWorker && getOption('--trace-sigint')) require('internal/trace_sigint').setTraceSigInt(true);
  return snapshot;
}

/** The module for startup snapshots if this process makes one or began with one. With one still to be read this does not return. */
function findSnapshot() {
  if (process._isWorker) return undefined;
  if (require('internal/builtins').loaded['internal/snapshot']?.exports.isRestored()) return require('internal/snapshot');
  if (sys.seaFuse()) {
    const sea = require('internal/sea').resource();
    if (sea.has('useSnapshot')) require('internal/snapshot').enter(sea.main());
    return undefined;
  }
  const snapshot = require('internal/snapshot');
  if (snapshot.isBuild()) return snapshot;
  if (getOption('--snapshot-blob') !== undefined) snapshot.load(getOption('--snapshot-blob'));
  return undefined;
}
/** The functions of V8's extension for strings kept outside of its heap. There are none here, so that they stay as they are. */
function installStrings() {
  Object.assign(globalThis, {
    externalizeString(string) { require('internal/validators').validateString(string, 'string'); },
    createExternalizableString: (string) => string,
    createExternalizableTwoByteString: (string) => string,
    isOneByteString: (string) => sys.isOneByte(string),
  });
}
/** global.gc: finalizers run in the next turn, as they do in V8. */
/** NODE_V8_COVERAGE, --experimental-test-coverage: what the program loads from here on is counted. */
function startCoverage() {
  if (getOption('--test') && getOption('--test-isolation') !== 'none') return; // the processes of the tests do that
  if (process.env.NODE_V8_COVERAGE) require('internal/coverage').reportTo(process.env.NODE_V8_COVERAGE);
  else if (getOption('--experimental-test-coverage')) require('internal/coverage').start();
}
function startProfiles() {
  if (getOption('--prof')) require('internal/profile_log').start();
  if (getOption('--cpu-prof') || getOption('--heap-prof')) require('internal/profiler').startFromOptions();
}

function freezeIntrinsics() {
  if (!getOption('--frozen-intrinsics')) return;
  require('internal/util').emitExperimentalWarning('Frozen intristics');
  require('internal/freeze_intrinsics')();
}

/** Runs what the command line names. The last line of a stack has no name, as in Node. */
const start = ((f) => f)(function() {
  const Module = require('module');
  require('internal/util').noteDebug();
  if (sys.seaFuse()) { startCoverage(); startProfiles(); Module._preloadModules(getOption('--require')); require('internal/sea').run(); return; }
  if (getOption('--prof-process')) { require('internal/main/prof_process')(); return; }
  const { checkSyntax, startPrompt } = require('internal/modules/run_main');
  const evalSource = (...args) => require('internal/process/execution').evalSource(...args);
  const path = require('path');
  const code = getOption('--eval');
  if (process.env.NODE_USE_ENV_PROXY === '1' || getOption('--use-env-proxy')) require('internal/http').checkEnvProxies();
  const script = code === undefined && !getOption('--vfs-load') && !getOption('--test') && !getOption('--bench') && process.argv.length > 1 && process.argv[1] !== '-' && process.argv[1] !== ''; // no name: the code comes from stdin
  if (script && process.argv[1] === 'inspect') { process.nextTick(() => require('internal/debugger/inspect').start()); return; }
  if (getOption('--watch') && !getOption('--test') && !getOption('--bench')) { require('internal/watch_mode/main')(); return; }
  if (script && !getOption('--entry-url')) process.argv[1] = path.resolve(process.argv[1]);
  startCoverage();
  startProfiles();
  if (safeEnv('NODE_COMPILE_CACHE')) Module.enableCompileCache();
  if (getOption('--test')) { if (getOption('--test-isolation') !== 'none') Module._preloadModules(getOption('--require')); require('internal/test_runner/runner').runCli(process.argv.slice(1)); return; }
  Module._preloadModules(getOption('--require'));
  freezeIntrinsics();
  if (getOption('--bench')) {
    const run = () => require('internal/bench/cli').run(process.argv.slice(1)).then((success) => { if (!success) process.exitCode = 1; }, (err) => triggerUncaughtException(err, true));
    if (getOption('--import').length > 0) require('internal/modules/run_main').runWithLoader(run); else run();
    return;
  }
  if (getOption('--vfs-load')) {
    const run = () => runMounted(path.resolve(getOption('--vfs-load')));
    if (getOption('--import').length > 0) require('internal/modules/run_main').runWithLoader(run); else run();
    return;
  }
  // a script given together with -i wins over the prompt
  if (process.argv.length < 2 && !getOption('--test') && (getOption('--interactive') || (code === undefined && sys.isatty(0)))) {
    startPrompt(code);
    return;
  }
  if (code !== undefined) { if (getOption('--check')) checkSyntax('[eval]', String(code)); else evalSource(String(code), '[eval]', getOption('--print')); return; }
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
});

/** --vfs-load: mounts a directory, or a file some provider can open. */
function mountSource(source) {
  require('internal/util').emitExperimentalWarning('--vfs-load');
  const { codes: { ERR_VFS_INVALID_TARGET } } = require('internal/errors');
  let stats;
  try { stats = require('fs').statSync(source); } catch { throw new ERR_VFS_INVALID_TARGET(source); }
  const provider = stats.isDirectory() || stats.isFile() ? require('internal/vfs/provider_registry').selectProvider(source, stats) : null;
  if (provider === null) throw new ERR_VFS_INVALID_TARGET(source);
  const { VirtualFileSystem, kLoadLayer } = require('internal/vfs/file_system');
  return new VirtualFileSystem(provider, { emitExperimentalWarning: false, [kLoadLayer]: true }).mount();
}
function runMounted(source) {
  const mountPoint = mountSource(source);
  process.argv.splice(1, 0, source); // where it is mounted is nobody's business
  require('module').runMain(mountPoint);
}

/** What a worker thread runs. */
function startThread(init) {
  const { filename, doEval, webWorker } = init;
  const { metrics } = require('internal/loop');
  metrics.mirror[0] = metrics.start = sys.hrtime(); // a thread's script runs with its loop under way
  const { runURL } = require('internal/modules/run_main');
  const { evalSource } = require('internal/process/execution');
  if (doEval === 'loader') { require('internal/loader_worker').serve(init); return; }
  if (webWorker) {
    require('internal/resolve').enableWorkerCondition();
    require('internal/webworker').install(webWorker, init.publicPort);
  }
  const Module = require('module');
  require('internal/util').noteDebug();
  for (const k of ['--eval', '--print', '--interactive', '--test', '--check', '--bench', '--watch']) require('internal/options').setOption(k, k === '--eval' ? undefined : false);
  startCoverage();
  startProfiles();
  require('internal/inspector/start').beginThread(init);
  if (safeEnv('NODE_COMPILE_CACHE')) Module.enableCompileCache();
  Module._preloadModules(getOption('--require'));
  freezeIntrinsics();
  if (getOption('--vfs-load')) mountSource(require('path').resolve(getOption('--vfs-load')));
  if (sys.seaFuse()) require('internal/sea').mountInWorker();
  if (webWorker) require('internal/webworker').start(webWorker, filename);
  else if (doEval === 'classic') {
    if (getOption('--input-type') !== 'module') Object.defineProperty(process, '_eval', { __proto__: null, value: filename, enumerable: true, configurable: true });
    evalSource(filename, '[worker eval]', false);
  } else if (doEval === 'data-url') runURL(filename);
  else Module.runMain(filename);
}
