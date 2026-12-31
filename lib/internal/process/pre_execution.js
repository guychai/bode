'use strict';
// What is done before the program, or what a thread is to run, comes in: options that change the process, and answers that need no program.
const { getOption } = require('internal/options');
const { triggerUncaughtException } = require('internal/process/task_queues');

/** Everything before the program, or what a thread is to run, comes in. Returns the module for startup snapshots, if there is one, or null when all is done. */
function prepare(loop) {
  const { metrics } = loop;
  metrics.environment = sys.hrtime();
  const { optionErrors: wrong } = require('internal/process');
  if (wrong.length > 0) { sys.rawDebug(wrong.map((e) => `${process.execPath}: ${e}\n`).join('')); sys.exit(wrong[0].endsWith('--disable-proto') ? 12 : 9); }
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
  if (revert !== undefined) { sys.rawDebug(`${process.execPath}: Error: Attempt to revert an unknown CVE [${revert}]\n`); sys.exit(12); }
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

module.exports = { prepare };
