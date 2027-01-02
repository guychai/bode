'use strict';
// Fills in the `process` object.
const { codes: { ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_OUT_OF_RANGE, ERR_UNKNOWN_SIGNAL, ERR_UNKNOWN_CREDENTIAL, ERR_FEATURE_UNAVAILABLE_ON_PLATFORM, ERR_ASSERTION, ERR_INVALID_OBJECT_DEFINE_PROPERTY },
  check, ErrnoException, uvException, hideStackFrames } = require('internal/errors');
const { validateArray, validateNumber, validateObject, validateString, validateUint32, validateInteger, validateFunction, parseFileMode, validateBoolean } = require('internal/validators');
const { allowedInEnvironment, getOption, setOption } = require('internal/options');
const { defineLazyGetter, standardStreams } = require('internal/util');
const { isElevated } = require('internal/safe_env');

const VERSION = '26.15.1';
let firstNs, startNs, startMs;
function noteStart() {
  firstNs = sys.hrtime();
  // The process began before that: by at least the processor time it has used.
  startNs = firstNs - sys.rusage().slice(0, 4).reduce((sum, v, i) => sum + v * (i % 2 ? 1e3 : 1e9), 0);
  startMs = sys.now();
}
noteStart();

/** process.finalization: callbacks for objects that are still there when the process ends. */
function createFinalization(process) {
  const { validateObject, kValidateObjectAllowFunction } = require('internal/validators');
  const refs = { __proto__: null, exit: new Set(), beforeExit: new Set() };
  const callAll = (event) => { for (const ref of refs[event]) { const obj = ref.deref(); if (obj !== undefined) ref.fn(obj, event); } refs[event].clear(); };
  const listeners = { __proto__: null, exit() { callAll('exit'); }, beforeExit() { callAll('beforeExit'); } };
  const drop = (event, ref) => { if (refs[event].delete(ref) && refs[event].size === 0) process.removeListener(event, listeners[event]); };
  const registry = new FinalizationRegistry((ref) => { drop('exit', ref); drop('beforeExit', ref); });
  const add = (event, obj, fn) => {
    validateObject(obj, 'obj', kValidateObjectAllowFunction);
    if (refs[event].size === 0) process.on(event, listeners[event]);
    const ref = new WeakRef(obj);
    ref.fn = fn;
    registry.register(obj, ref, ref);
    refs[event].add(ref);
    return remover(event, ref);
  };
  // does not see the object, which would keep it alive
  const remover = (event, ref) => function unregister() { if (refs[event].has(ref)) { registry.unregister(ref); drop(event, ref); } };
  return {
    register(obj, fn) { return add('exit', obj, fn); },
    registerBeforeExit(obj, fn) { return add('beforeExit', obj, fn); },
    unregister(obj) {
      for (const event of ['exit', 'beforeExit']) for (const ref of [...refs[event]]) { const o = ref.deref(); if (o === undefined || o === obj) { registry.unregister(ref); drop(event, ref); } }
    },
  };
}
module.exports = setup;
setup.firstNs = () => firstNs;
/** process.uptime() counts from `ns`, for a thread, whose program began before it. */
setup.startedAt = (ns) => { startNs = ns; };
function setup(target) {
  const EventEmitter = require('events');
  const proto = Object.create(EventEmitter.prototype, {
    constructor: { __proto__: null, value: function process() {}, writable: true, configurable: true, enumerable: false },
  });
  Object.defineProperty(proto.constructor, 'prototype', { value: proto });
  Object.setPrototypeOf(target, proto);
  // (in Node's order)
  for (const name of ('version versions arch platform release _rawDebug moduleLoadList binding _linkedBinding _events _eventsCount _maxListeners domain _exiting exitCode config dlopen uptime ' +
    '_getActiveRequests _getActiveHandles getActiveResourcesInfo reallyExit _kill loadEnvFile cpuUsage threadCpuUsage resourceUsage memoryUsage constrainedMemory ' +
    'availableMemory kill exit execve ref unref finalization hrtime openStdin getuid geteuid getgid getegid getgroups allowedNodeEnvironmentFlags features _fatalException ' +
    'setUncaughtExceptionCaptureCallback addUncaughtExceptionCaptureCallback hasUncaughtExceptionCaptureCallback emitWarning nextTick _tickCallback sourceMapsEnabled ' +
    'setSourceMapsEnabled getBuiltinModule _debugProcess _debugEnd _startProfilerIdleNotifier _stopProfilerIdleNotifier stdout stdin stderr abort umask chdir cwd initgroups ' +
    'setgroups setegid seteuid setgid setuid env title argv execArgv pid ppid execPath debugPort argv0').split(' ')) target[name] = undefined;
  EventEmitter.call(target);

  let argsSize = 0, argsStart, title;
  let isWorker;
  const noteThread = () => {
    isWorker = sys.threadControl() !== -1;
    if (isWorker) Object.defineProperty(target, '_isWorker', { __proto__: null, value: true, writable: true, enumerable: false, configurable: true });
  };
  noteThread();
  const { env, trace: traceEnv, fill, clear, settle, copy } = makeEnv();
  setup.environment = copy;
  /** What the command line and the environment say. A heap from a startup snapshot reads them again. */
  let prefix; // the folder that holds the bin/ with this program in it
  function readArguments() {
    let args = sys.argv();
    const cmdline = sys.open('/proc/self/cmdline', 0, 0), raw = new Uint8Array(4096);
    const got = cmdline < 0 ? 0 : sys.read(cmdline, raw, 0, raw.length, -1);
    argsSize = Math.max(got, 0);
    if (cmdline >= 0) sys.close(cmdline);
    const argv0 = got > 0 ? sys.decode(raw, 0, 0, raw.indexOf(0)) : 'node';
    sys.detach(raw.buffer, true); // no use to anyone, and memoryUsage() would count it until the first collection
    // in a single executable application the program in it says which options there are
    const isProgram = sys.seaFuse() && !isWorker, sea = isProgram ? require('internal/sea') : undefined;
    const { args: adjusted, error: wrong } = isProgram ? sea.adjustArguments(args, argv0) : { args };
    args = adjusted;
    const { execArgv, rest, errors, fromFiles, forThreads } = require('internal/startup')(args, isWorker, isProgram && sea.resource().extension !== 'env');
    if (wrong) errors.unshift(wrong);
    if (isProgram && getOption('--vfs-load') && sea.resource().has('vfsArchive')) errors.push('--vfs-load cannot be used in a single executable application built with "vfsArchive"');
    // (an image must not even show how long the path was)
    const exe = sys.writeImage() ? '/bode' : sys.readlink('/proc/self/exe', true);
    const execPath = typeof exe === 'number' ? 'node' : exe;
    prefix = execPath.replace(/\/+[^/]*\/+[^/]*$/, '') || '/';

    if (!isElevated()) for (const [name, option] of [['NODE_PRESERVE_SYMLINKS', '--preserve-symlinks'], ['NODE_PRESERVE_SYMLINKS_MAIN', '--preserve-symlinks-main'], ['NODE_PENDING_DEPRECATION', '--pending-deprecation']]) if (sys.getenv(name) === '1') setOption(option, true);
    Object.defineProperties(target, {
      pid: { __proto__: null, writable: false, enumerable: true, configurable: true, value: sys.ids()[0] },
    });
    setup.optionErrors = errors;
    setup.forThreads = forThreads;
    sys.jitMay(!getOption('--jitless'));
    target.execPath = execPath;
    target.execArgv = execArgv;
    target.argv = [execPath, ...rest];
    Object.defineProperty(target, 'argv0', { __proto__: null, enumerable: true, configurable: true, writable: false, value: argv0 });
    if (!getOption('--watch')) for (const k of Object.keys(fromFiles)) if (!Object.hasOwn(env, k)) env[k] = fromFiles[k];
    title = getOption('--title') || argv0;
  }

  Object.defineProperties(target, {
    [Symbol.toStringTag]: { __proto__: null, value: 'process', writable: true },
    version: { __proto__: null, writable: false, value: `v${VERSION}`, enumerable: true, configurable: true },
    versions: { __proto__: null, writable: false, enumerable: true, configurable: true, value: Object.defineProperty(readOnly({
      // There is none of these libraries here. Programs ask for them to learn what they can rely on, so each is the version whose behaviour is followed.
      node: VERSION, acorn: '8.19.0', ada: '4.1.1', amaro: '1.3.0', ares: '1.34.9', brotli: '1.2.1', cldr: '48.0', icu: '78.3', libffi: '3.8.2', lief: '1.0.0', llhttp: '9.5.0', merve: '1.2.2', modules: '147',
      napi: '10', nbytes: '0.1.5', ncrypto: '0.0.1', nghttp2: '1.71.0', nghttp3: '', ngtcp2: '', openssl: '3.5.10', simdjson: '5.3.0', simdutf: '7.7.0', sqlite: '3.54.1', tz: '2026e', undici: '8.14.1', unicode: '17.0', uv: '1.52.1',
      uvwasi: '0.0.23', v8: '14.6.202.34-node.59', zlib: '1.4-02826db', zstd: '1.6.0',
      // (to be read, but not listed: programs that go over the versions expect those of Node)
    }), 'bode', { __proto__: null, value: '0.0.4', writable: false, enumerable: false, configurable: true }) },
    arch: { __proto__: null, writable: false, value: 'x64', enumerable: true, configurable: true },
    platform: { __proto__: null, writable: false, value: 'linux', enumerable: true, configurable: true },
    release: { __proto__: null, enumerable: true, configurable: true, writable: false, value: readOnly({ name: 'node', lts: 'Lithium', sourceUrl: `https://nodejs.org/download/release/v${VERSION}/node-v${VERSION}.tar.gz`, headersUrl: `https://nodejs.org/download/release/v${VERSION}/node-v${VERSION}-headers.tar.gz` }) },
    pid: { __proto__: null, writable: false, enumerable: true, configurable: true, value: 0 },
    ppid: { __proto__: null, enumerable: true, configurable: true, get: () => sys.ids()[1] },
    debugPort: { __proto__: null, enumerable: true, configurable: true, get: () => require('internal/inspector/start').debugPort.get(), set: (v) => { require('internal/inspector/start').debugPort.set(v); } },
  });
  readArguments();
  target.exitCode = undefined;
  target._exiting = false;
  target.env = env;
  setup.traceEnv = traceEnv;
  const fixed = (name, value) => Object.defineProperty(target, name, { __proto__: null, value, writable: false, enumerable: true, configurable: true });
  /** Made anew by a heap that goes on elsewhere, as it names the folder of the program. */
  const makeConfig = () => fixed('config', deepFreeze({
    target_defaults: { cflags: [], default_configuration: 'Release', defines: [], include_dirs: [], libraries: [] },
    variables: {
      // node-gyp takes the headers in the folder of the program, if it has those of this version (tools/pack.sh), and fetches them otherwise
      use_prefix_to_find_headers: true, node_prefix: prefix,
      // common.gypi of Node's headers has no defaults for these four
      enable_lto: false, enable_thin_lto: false, lto_jobs: '', v8_use_siphash: 1,
      napi_build_version: '10', node_builtin_shareable_builtins: ['deps/undici/undici.js', 'deps/amaro/dist/internal.js'], node_byteorder: 'little', node_shared: false, node_use_openssl: true, node_use_quic: false,
      node_use_amaro: true, node_use_ffi: true, node_use_lief: true, single_executable_application: true, want_separate_host_toolset: 0, node_module_version: 147, node_quic: false,
      v8_enable_i18n_support: 1, v8_enable_temporal_support: 0, v8_enable_inspector: 1, v8_enable_sandbox: 0, v8_enable_webassembly: 1, asan: 0, ubsan: 0, target_arch: 'x64', host_arch: 'x64', icu_small: false, icu_ver_major: '78', is_debug: 0,
    },
  }));
  makeConfig();
  /** Where the arguments are in memory. */
  const findArguments = () => argsStart ??= Number(/^.*\) (.*)$/s.exec(sys.readFileText('/proc/self/stat'))?.[1].split(' ')[45]);
  // the title is written over the arguments, where ps finds it, cut to the space there is
  const setTitle = (text) => {
    const { Buffer } = require('buffer');
    const bytes = Buffer.from(text), room = Buffer.alloc(argsSize);
    title = text;
    // (and what the system calls the thread, as `ps -A` and top do)
    const comm = sys.open('/proc/self/comm', 1 | 0o2000000, 0);
    if (comm >= 0) { sys.write(comm, bytes.length === 0 ? Buffer.alloc(1) : bytes, 0, Math.min(Math.max(bytes.length, 1), 15), -1); sys.close(comm); }
    if (argsSize === 0) return;
    if (bytes.length >= argsSize) title = bytes.toString('utf8', 0, argsSize - 1);
    bytes.copy(room, 0, 0, argsSize - 1);
    const start = findArguments();
    const mem = sys.open('/proc/self/mem', 1 | 0o2000000, 0);
    if (mem < 0) return;
    if (start > 0) sys.write(mem, room, 0, argsSize, start);
    sys.close(mem);
  };
  if (getOption('--title')) setTitle(title);
  Object.defineProperty(target, 'title', { __proto__: null, enumerable: true, configurable: true, get: () => title, set(v) { setTitle(`${v}`); } });
  /** In a thread of the process: a change of the title is for itself only. */
  setup.titled = (value) => Object.defineProperty(target, 'title', { __proto__: null, value, writable: true, enumerable: true, configurable: true });
  const features = {
    inspector: true, debug: false, uv: true, ipv6: true, tls_alpn: true, tls_sni: true, tls_ocsp: true, tls: true, openssl_is_boringssl: false, cached_builtins: true,
    get require_module() { return getOption('--experimental-require-module') !== false; }, dtls: false, quic: false,
    get typescript() { return getOption('--strip-types') === false ? false : 'strip'; },
  };
  for (const name of ['cached_builtins', 'dtls', 'quic']) { const value = features[name]; Object.defineProperty(features, name, { __proto__: null, get: () => value }); }
  for (const name of Object.keys(features)) if ('get' in Object.getOwnPropertyDescriptor(features, name)) Object.defineProperty(features, name, { __proto__: null, set: undefined, configurable: true, enumerable: true });
  Object.defineProperty(target, 'features', { __proto__: null, enumerable: true, configurable: false, writable: false, value: features });

  const askFolder = () => {
    const r = sys.cwd();
    if (typeof r !== 'number') return r;
    const err = uvException(r, 'uv_cwd');
    err.message = `${err.code}: process.cwd failed with error ${err.message.replace(/^\w+: |, uv_cwd$/g, '')}, the current working directory was likely removed without changing the working directory, uv_cwd`;
    throw err;
  };
  // the system is asked once, and again after process.chdir(), as in Node: a folder that is renamed meanwhile keeps its name here
  let folder;
  const wrappedCwd = () => folder ??= askFolder();
  setup.askFolder = askFolder; // for workers, which look themselves whether the main thread has moved
  const wrappedChdir = (directory) => {
    validateString(directory, 'directory');
    require('internal/process/permission').check('fs.read', directory);
    const r = sys.pathop(7, directory, 0, 0);
    if (r < 0) {
      let from = '';
      try { from = askFolder(); } catch { /* it was removed */ }
      check(r, 'chdir', from, directory);
    }
    folder = undefined;
  };
  const cred = hideStackFrames((id, group) => {
    if (typeof id === 'number') { validateUint32(id, 'id'); return id; }
    if (typeof id !== 'string') throw new ERR_INVALID_ARG_TYPE('id', ['number', 'string'], id);
    const found = lookupName(group ? '/etc/group' : '/etc/passwd', id);
    if (found === undefined) throw new ERR_UNKNOWN_CREDENTIAL(group ? 'Group' : 'User', id);
    return found;
  });
  // the credentials that change: real, effective and saved id. The C library changes those of all threads
  const setCredential = (name, group, all) => function(id) {
    const to = cred(id, group), err = sys.setIds(group, to, all);
    if (err < 0) throw denied(err, name);
  };
  const denied = hideStackFrames((err, name) => { const e = new Error(`${uvErrName(err)}, ${uvMessage(err)}`); return Object.assign(e, { errno: -err, code: uvErrName(err), syscall: name }); });
  const uvErrName = (err) => require('internal/errors').errnoMap.get(err)?.[0];
  const uvMessage = (err) => ({ '-1': 'Operation not permitted', '-22': 'Invalid argument' })[err] ?? require('internal/errors').errnoMap.get(err)?.[1];

  function hrtime(time) {
    const t = sys.hrtime();
    const s = Math.floor(t / 1e9), n = t % 1e9;
    if (time === undefined) return [s, n];
    validateArray(time, 'time');
    if (time.length !== 2) throw new ERR_OUT_OF_RANGE('time', 2, time.length);
    let ds = s - time[0], dn = n - time[1];
    if (dn < 0) { ds--; dn += 1e9; }
    return [ds, dn];
  }
  hrtime.bigint = function hrtimeBigInt() { return BigInt(+sys.hrtime()); }; // (+: machine code knows then that it is a number)

  const residentSet = () => { const text = sys.readFileText('/proc/self/statm') + '', at = text.indexOf(' ') + 1; return Number(text.slice(at, text.indexOf(' ', at))) * 4096; };
  const memory = () => {
    const rss = residentSet();
    const [used, external] = sys.heapStats();
    return { rss, heapTotal: rss, heapUsed: Math.min(used, rss), external, arrayBuffers: external };
  };
  const memoryUsage = function memoryUsage() { return memory(); };
  memoryUsage.rss = function rss() { return residentSet(); };

  const rusage = () => sys.rusage();
  hideStackFrames(cpuUsage);
  function cpuUsage(prev, u = rusage()) {
    const user = u[0] * 1e6 + u[1], system = u[2] * 1e6 + u[3];
    if (!prev) return { user, system };
    validateObject(prev, 'prevValue');
    for (const k of ['user', 'system']) {
      validateNumber(prev[k], `prevValue.${k}`);
      if (!(prev[k] >= 0 && prev[k] <= Number.MAX_SAFE_INTEGER)) throw new ERR_INVALID_ARG_VALUE.RangeError(`prevValue.${k}`, prev[k]);
    }
    return { user: user - prev.user, system: system - prev.system };
  }

  function exit(code) {
    if (arguments.length !== 0) target.exitCode = code;
    if (!target._exiting) {
      target._exiting = true;
      target.emit('exit', target.exitCode || 0);
    }
    if (getOption('--trace-exit')) {
      const limit = Error.stackTraceLimit, trace = {};
      Error.stackTraceLimit = Number(getOption('--stack-trace-limit'));
      Error.captureStackTrace(trace);
      Error.stackTraceLimit = limit;
      const thread = target._isWorker ? `, thread:${require('worker_threads').threadId}` : '';
      sys.rawDebug(`(node:${target.pid}${thread}) WARNING: Exited the environment with code ${target.exitCode || 0}\n${String(trace.stack).replace(/^[^\n]*\n/, '')}\n`);
    }
    target.reallyExit(target.exitCode || 0);
  }
  let exitCode;
  Object.defineProperty(target, 'exitCode', {
    __proto__: null, enumerable: true, configurable: false,
    get: () => exitCode,
    set(value) {
      if (value !== null && value !== undefined) {
        let v = value;
        if (typeof v === 'string' && v !== '' && !Number.isNaN(+v)) v = +v;
        validateInteger(v, 'code');
        value = v | 0;
      }
      exitCode = value ?? undefined;
    },
  });

  const tq = require('internal/process/task_queues');
  Object.assign(target, {
    _rawDebug: (...a) => sys.rawDebug(`${require('internal/inspect').format(...a)}\n`),
    cwd: wrappedCwd,
    chdir: wrappedChdir,
    umask: function wrappedUmask(mask) {
      if (mask === undefined) { const m = sys.umask(0); sys.umask(m); return m; }
      return sys.umask(parseFileMode(mask, 'mask'));
    },
    uptime: () => (sys.hrtime() - startNs) / 1e9,
    hrtime, memoryUsage, cpuUsage: (prev) => cpuUsage(prev),
    threadCpuUsage: (prev) => cpuUsage(prev, sys.rusage(1)),
    resourceUsage() {
      const u = rusage();
      const names = ['maxRSS', 'sharedMemorySize', 'unsharedDataSize', 'unsharedStackSize', 'minorPageFault', 'majorPageFault', 'swappedOut', 'fsRead', 'fsWrite', 'ipcSent', 'ipcReceived', 'signalsCount', 'voluntaryContextSwitches', 'involuntaryContextSwitches'];
      const out = { userCPUTime: u[0] * 1e6 + u[1], systemCPUTime: u[2] * 1e6 + u[3] };
      names.forEach((n, i) => { out[n] = u[4 + i]; });
      return out;
    },
    constrainedMemory: () => require('internal/memory_limits').constrainedMemory(),
    availableMemory: () => require('internal/memory_limits').availableMemory(),
    getuid: () => sys.ids()[2], geteuid: () => sys.ids()[3], getgid: () => sys.ids()[4], getegid: () => sys.ids()[5],
    getgroups() {
      const line = /^Groups:[ \t]*(.*)$/m.exec(sys.readFileText('/proc/self/status'));
      const groups = line ? line[1].trim().split(/\s+/).filter(Boolean).map(Number) : [];
      const g = sys.ids()[5];
      return groups.includes(g) ? groups : [...groups, g];
    },
    setuid: setCredential('setuid', false, true), seteuid: setCredential('seteuid', false, false), setgid: setCredential('setgid', true, true), setegid: setCredential('setegid', true, false),
    setgroups(groups) {
      validateArray(groups, 'groups');
      groups.forEach((g, i) => { if (typeof g === 'number') validateUint32(g, `groups[${i}]`); else if (typeof g !== 'string') throw new ERR_INVALID_ARG_TYPE(`groups[${i}]`, ['number', 'string'], g); });
      const list = groups.map((g) => cred(g, true));
      const err = sys.setGroups(new Uint32Array(list));
      if (err < 0) throw denied(err, 'setgroups');
    },
    initgroups(user, extraGroup) {
      for (const [n, v] of [['user', user], ['extraGroup', extraGroup]]) {
        if (typeof v === 'number') validateUint32(v, n);
        else if (typeof v !== 'string') throw new ERR_INVALID_ARG_TYPE(n, ['number', 'string'], v);
      }
      // a name is taken as it is: initgroups(3) does not ask whether there is such a user
      const name = typeof user === 'string' ? user : (sys.readFileText('/etc/passwd') + '').split('\n').map((l) => l.split(':')).find((f) => Number(f[2]) === user)?.[0];
      if (name === undefined) throw new ERR_UNKNOWN_CREDENTIAL('User', user);
      const extra = cred(extraGroup, true);
      const list = [extra];
      for (const line of (sys.readFileText('/etc/group') + '').split('\n')) { const f = line.split(':'); if (f[3]?.split(',').includes(name) && Number(f[2]) !== extra) list.push(Number(f[2])); }
      const err = sys.setGroups(new Uint32Array(list));
      if (err < 0) throw denied(err, 'initgroups');
    },
    exit, abort() { sys.addonAbort(); sys.kill(sys.ids()[0], 6); },
    reallyExit(code) { require('internal/loop').endThreads(); sys.exit((code ?? 0) & 255); },
    _kill: (pid, sig) => sys.kill(pid, sig),
    kill(pid, sig) {
      if (pid != (pid | 0)) throw new ERR_INVALID_ARG_TYPE('pid', 'number', pid);
      let err;
      const { signals } = require('internal/constants').os;
      if (sig === (sig | 0)) err = target._kill(pid | 0, sig);
      else {
        const n = signals[sig || 'SIGTERM'];
        if (n === undefined) throw new ERR_UNKNOWN_SIGNAL(sig);
        err = target._kill(pid | 0, n);
      }
      if (err) throw new ErrnoException(err, 'kill');
      return true;
    },
    nextTick: tq.nextTick,
    _tickCallback: function runNextTicks() { tq.processTicksAndRejections(); },
    _fatalException: (0, (err, fromPromise) => { tq.triggerUncaughtException(err, fromPromise); return true; }),
    setUncaughtExceptionCaptureCallback: tq.setUncaughtExceptionCaptureCallback,
    addUncaughtExceptionCaptureCallback: tq.addUncaughtExceptionCaptureCallback,
    hasUncaughtExceptionCaptureCallback: tq.hasUncaughtExceptionCaptureCallback,
    emitWarning: require('internal/warnings').emitWarning,
    getBuiltinModule(id) { validateString(id, 'id'); const cjs = require('internal/modules/cjs/loader'); return cjs.Module.isBuiltin(id) ? cjs.loadBuiltin(cjs.builtinId(id)) : undefined; },
    binding(name) { return require('internal/process_bindings')(name); },
    dlopen: hideStackFrames({ dlopen(...args) {
      let [module, filename, flags] = args; // eslint-disable-line prefer-const
      if (args.length < 2) throw Object.assign(new TypeError('process.dlopen needs at least 2 arguments'), { code: 'ERR_MISSING_ARGS' });
      filename = `${filename}`;
      const permission = require('internal/process/permission');
      if (getOption('--addons') === false || (permission.enabled && !permission.audit && !getOption('--allow-addons'))) throw new (require('internal/errors').codes.ERR_DLOPEN_DISABLED)('Cannot load native addon because loading addons is disabled.');
      permission.check('addon', filename);
      if (flags !== undefined && !Number.isInteger(flags)) throw new (require('internal/errors').codes.ERR_INVALID_ARG_TYPE)('flag argument must be an integer.');
      require('internal/addons').open(Object(module), filename, flags ?? 1);
    } }.dlopen),
    _linkedBinding(name) {
      name = `${name}`;
      require('internal/process/permission').check('addon', name);
      const err = new Error(`No such binding was linked: ${name}`);
      err.code = 'ERR_INVALID_MODULE';
      throw err;
    },
    _getActiveHandles: () => require('internal/loop').activeHandlesOf().map((h) => h[require('internal/async_hooks').kOwner] ?? h),
    _getActiveRequests: () => [...require('internal/loop').requests].map((w) => w[require('internal/async_hooks').kShown] ?? w),
    getActiveResourcesInfo: () => require('internal/loop').activeInfo(),
    ref(o) { callFirst(o, Symbol.for('nodejs.ref'), 'ref'); },
    unref(o) { callFirst(o, Symbol.for('nodejs.unref'), 'unref'); },
    loadEnvFile(path = undefined) {
      let text;
      try { text = require('fs').readFileSync(path == null ? '.env' : require('internal/fs_utils').getValidatedPath(path), 'utf8'); } catch (err) {
        if (err.code !== 'EISDIR') throw err;
        throw Object.assign(new TypeError(`Contents of '${path}' should be a valid string.`), { code: 'ERR_INVALID_ARG_TYPE' });
      }
      const parsed = require('internal/dotenv').parse(text);
      for (const k of Object.keys(parsed)) if (!Object.hasOwn(target.env, k)) target.env[k] = parsed[k];
    },
    assert(x, msg) { if (!x) throw new ERR_ASSERTION(msg || 'assertion error'); },
    execve(execPath, args = [], env) {
      const { ERR_WORKER_UNSUPPORTED_OPERATION, ERR_INVALID_ARG_VALUE } = require('internal/errors').codes;
      require('internal/util').emitExperimentalWarning('process.execve');
      if (process._isWorker) throw new ERR_WORKER_UNSUPPORTED_OPERATION('Calling process.execve');
      validateString(execPath, 'execPath');
      validateArray(args, 'args');
      const plain = (v) => typeof v === 'string' && !v.includes('\u0000');
      args.forEach((a, i) => { if (!plain(a)) throw new ERR_INVALID_ARG_VALUE(`args[${i}]`, a, 'must be a string without null bytes'); });
      if (env !== undefined) validateObject(env, 'env');
      const pairs = [];
      for (const [k, v] of Object.entries(env ?? process.env)) {
        if (!plain(k) || !plain(v)) throw new ERR_INVALID_ARG_VALUE('env', env, 'must be an object with string keys and values without null bytes');
        pairs.push(`${k}=${v}`);
      }
      const channel = require('diagnostics_channel').channel('process.execve');
      if (channel.hasSubscribers) channel.publish({ execPath, args, env: pairs });
      require('internal/process/permission').check('child', execPath);
      const err = sys.execve(execPath, args, pairs);
      const code = uvErrName(-Math.abs(err)), text = uvMessage(-Math.abs(err)) ?? code;
      throw Object.assign(new Error(`${code}, ${text[0].toUpperCase()}${text.slice(1)} '${execPath}'`), { errno: Math.abs(err), code, path: execPath, syscall: 'execve' });
    },
    openStdin: (0, function() { target.stdin.resume(); return target.stdin; }),
    _debugProcess(pid) { require('internal/inspector/start').debugProcess(pid); }, _debugEnd() { require('internal/inspector/start').debugEnd(); }, _startProfilerIdleNotifier: (0, () => {}), _stopProfilerIdleNotifier: (0, () => {}),
    setSourceMapsEnabled(v) { validateBoolean(v, 'enabled'); require('internal/source_map').setSourceMapsSupport(v, { nodeModules: v, generatedCode: v }); },
  });
  Object.defineProperty(target, 'sourceMapsEnabled', { __proto__: null, get: () => require('internal/source_map').getSourceMapsSupport().enabled, enumerable: true, configurable: true });
  delete target.assert;
  fixed('moduleLoadList', Object.keys(require('internal/builtins').loaded).map((id) => `NativeModule ${id}`));
  fixed('_preload_modules', getOption('--require'));
  let finalization;
  Object.defineProperty(target, 'finalization', { __proto__: null, enumerable: true, configurable: true, get: () => (finalization ??= createFinalization(target)), set(v) { finalization = v; } });
  let allowed;
  Object.defineProperty(target, 'allowedNodeEnvironmentFlags', { __proto__: null, enumerable: true, configurable: true, get: () => (allowed ??= environmentFlags(allowedInEnvironment)), set(v) { allowed = v; } });
  const markDeprecations = () => {
    if (getOption('--deprecation') === false) target.noDeprecation = true;
    if (getOption('--throw-deprecation')) target.throwDeprecation = true;
    if (getOption('--trace-deprecation')) target.traceDeprecation = true;
  };
  markDeprecations();
  Object.defineProperty(target, 'domain', { __proto__: null, value: null, writable: true, enumerable: true, configurable: true });
  const forgetStreams = [['stdout', 1], ['stderr', 2], ['stdin', 0]].map(([name, fd]) => defineLazyStream(target, name, fd));
  defineLazyGetter(target, 'report', () => require('internal/process/report').report, 'get');
  const { holds, asked, kProcess } = require('internal/moment');
  asked?.options.clear(); // what was needed to read the arguments
  holds({
    forget() {
      clear();
      settle();
      for (const forget of forgetStreams) forget();
      firstNs = startNs = startMs = argsSize = 0;
      folder = undefined;
      argsStart = undefined;
      title = prefix = target.execPath = '';
      Object.defineProperty(target, 'argv0', { __proto__: null, value: '' });
      target.argv = [];
      target.execArgv = [];
      Object.defineProperty(target, 'pid', { value: 0 });
      exitCode = undefined;
      target._exiting = false;
    },
    renew() {
      noteStart();
      noteThread();
      fill();
      readArguments();
      makeConfig();
      if (getOption('--title')) setTitle(title);
      markDeprecations();
      fixed('_preload_modules', getOption('--require'));
    },
  }, kProcess);
  require('internal/signals').attach(target);
  void ERR_INVALID_OBJECT_DEFINE_PROPERTY;
};

function defineLazyStream(target, name, fd) {
  let stream;
  Object.defineProperty(target, name, {
    __proto__: null, enumerable: true, configurable: true,
    get: Object.defineProperty(() => (stream ??= require('internal/stdio').open(fd)), 'name', { __proto__: null, value: `getStd${name.slice(3)}` }),
  });
  standardStreams[fd] = { isOpen: () => stream !== undefined, get: Object.getOwnPropertyDescriptor(target, name).get };
  return () => { stream = undefined; };
}

function lookupName(file, name) {
  const text = sys.readFileText(file);
  if (typeof text !== 'string') return undefined;
  for (const line of text.split('\n')) {
    const f = line.split(':');
    if (f[0] === name) return Number(f[2]);
  }
  return undefined;
}

/** An object whose values cannot be changed; more can be added to it. */
function readOnly(o) {
  for (const k of Object.keys(o)) Object.defineProperty(o, k, { __proto__: null, writable: false });
  return o;
}
function deepFreeze(o) {
  for (const v of Object.values(o)) if (typeof v === 'object' && v !== null) deepFreeze(v);
  return Object.freeze(o);
}

/** process.env: strings only, backed by the real environment so child processes see changes. */
/** Calls the method `symbol` of an object, or else the one called `name`, if there is one. */
function callFirst(o, symbol, name) {
  if (o === null || o === undefined) return;
  const f = o[symbol] || o[name];
  if (typeof f === 'function') Reflect.apply(f, o, []);
}

/** A Set that cannot be changed and finds options however they are spelled. */
function environmentFlags(options) {
  class NodeEnvironmentFlagsSet extends Set {
    add() { return this; }
    delete() { return false; }
    clear() {}
    has(key) {
      if (typeof key !== 'string') return false;
      const k = key.replaceAll('_', '-');
      if (k[0] === '-') return list.includes(k.replace(/=.*$/, ''));
      return list.includes(`--${k}`) || (k.length === 1 && list.includes(`-${k}`));
    }
    get size() { return list.length; }
    entries() { return all().entries(); }
    forEach(callback, thisArg = undefined) { for (const v of list) Reflect.apply(callback, thisArg, [v, v, this]); }
    values() { return all().values(); }
  }
  const list = Object.freeze([...options]);
  let set;
  const all = () => (set ??= new Set(list));
  for (const name of ['keys', Symbol.iterator]) Object.defineProperty(NodeEnvironmentFlagsSet.prototype, name, { __proto__: null, value: NodeEnvironmentFlagsSet.prototype.values });
  Object.freeze(NodeEnvironmentFlagsSet.prototype.constructor);
  Object.freeze(NodeEnvironmentFlagsSet.prototype);
  return Object.freeze(new NodeEnvironmentFlagsSet());
}

function makeEnv() {
  const store = { __proto__: Object.defineProperty({}, 'constructor', { value: function() {}, writable: true, configurable: true }) }; // (as V8 makes it from a template)
  Object.defineProperty(Object.getPrototypeOf(store).constructor, 'name', { value: '' });
  /** Whatever the prototypes have under that name. */
  const keep = (key, s) => {
    if (key in store && !Object.hasOwn(store, key)) Object.defineProperty(store, key, { value: s, writable: true, enumerable: true, configurable: true });
    else store[key] = s;
  };
  const clear = () => { for (const k of Object.keys(store)) delete store[k]; };
  let version; // what `store` is a copy of, once another thread shares these variables (src/thread_env.blood)
  let ofMain; // in a worker that shares them: whether they are those of the C library, which the main thread has
  const system = () => ofMain ?? !process._isWorker;
  const fill = () => {
    clear();
    if (version !== undefined) version = sys.envVersion();
    for (const k of sys.envKeys()) { const s = k === '' ? undefined : sys.getenv(k); if (s !== undefined) keep(k, s); }
  };
  fill();
  /** Before each use: what the other threads changed. */
  const sync = () => { if (version !== undefined && version !== sys.envVersion()) fill(); };
  /** After a change of our own, which `store` has already, unless others were at it, too. */
  const changed = () => { if (version !== undefined && version + 1 === sys.envVersion()) version++; };
  const emitCoerce = (value) => {
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean' && getOption('--pending-deprecation')) {
      process.emitWarning('Assigning any value other than a string, number, or boolean to a process.env property is deprecated. Please make sure to convert the value to a string before setting process.env with it.', 'DeprecationWarning', 'DEP0104');
    }
  };
  const put = (key, value) => {
    if (typeof value === 'symbol') throw new TypeError('Cannot convert a Symbol value to a string');
    emitCoerce(value);
    let s = `${value}`;
    if (system()) { // it knows no names with a `=` in them, and no NUL
      if (key.includes('=')) return true;
      if (key.includes('\0')) key = key.slice(0, key.indexOf('\0'));
      if (s.includes('\0')) s = s.slice(0, s.indexOf('\0'));
    }
    if (key === '') return true;
    sync();
    keep(key, s);
    sys.path2(13, key, s);
    changed();
    return true;
  };
  const handler = {
    get(t, key, receiver) {
      if (version !== undefined) sync();
      return typeof key === 'string' && Object.hasOwn(t, key) ? t[key] : Reflect.get(t, key, receiver);
    },
    set(t, key, value, receiver) {
      if (receiver !== env) return Reflect.set(t, key, value, receiver); // an object that inherits from this one gets a property of its own
      if (typeof key === 'symbol') throw new TypeError('Cannot convert a Symbol value to a string');
      return put(key, value);
    },
    has(t, key) { sync(); return Reflect.has(t, key); },
    deleteProperty(t, key) {
      sync();
      if (typeof key === 'string' && Object.hasOwn(t, key)) { delete t[key]; sys.pathop(9, key, 0, 0); changed(); }
      return true;
    },
    defineProperty(t, key, desc) {
      if ('value' in desc) {
        if (!desc.configurable || !desc.writable || !desc.enumerable) throw new ERR_INVALID_OBJECT_DEFINE_PROPERTY("'process.env' only accepts a configurable, writable, and enumerable data descriptor");
        return put(key, desc.value);
      }
      if ('get' in desc || 'set' in desc) throw new ERR_INVALID_OBJECT_DEFINE_PROPERTY("'process.env' does not accept an accessor(getter/setter) descriptor");
      throw new ERR_INVALID_OBJECT_DEFINE_PROPERTY("'process.env' only accepts a configurable, writable, and enumerable data descriptor");
    },
    getOwnPropertyDescriptor(t, key) { sync(); return typeof key === 'string' && Object.hasOwn(t, key) ? { value: t[key], writable: true, enumerable: true, configurable: true } : undefined; },
  };
  const { asked } = require('internal/moment'), { get: plainGet } = handler;
  if (asked) handler.get = (t, key, receiver) => { if (typeof key === 'string') asked.variables.add(key); return plainGet(t, key, receiver); };
  /** --trace-env: every use is logged from now on. */
  const trace = (withStack) => {
    const log = (text, trap) => {
      let stack = '';
      if (withStack) {
        const at = {};
        Error.captureStackTrace(at, trap);
        stack = `${String(at.stack).replace(/^[^\n]*\n?/, '')}\n`;
      }
      sys.rawDebug(`[--trace-env] ${text}\n${stack}`);
    };
    const kinds = { get: 'get', set: 'set', has: 'query', deleteProperty: 'delete', defineProperty: 'set', getOwnPropertyDescriptor: 'query' };
    for (const name of Object.keys(kinds)) {
      const plain = handler[name];
      handler[name] = function trap(t, key, ...rest) {
        if (typeof key === 'string') log(`${kinds[name]} "${key}"`, trap);
        return plain(t, key, ...rest);
      };
    }
    handler.ownKeys = function trap(t) { log('enumerate environment variables', trap); return Reflect.ownKeys(t); };
  };
  const env = new Proxy(store, handler);
  // For programs it is an ordinary object: neither printed as a proxy, nor known as one to util.types.
  const details = sys.proxyDetails;
  sys.environment = env;
  /** The same for a proxy that is held by nobody else. */
  const disguised = new WeakSet();
  sys.disguise = (proxy) => { disguised.add(proxy); return proxy; };
  sys.proxyDetails = (value) => (value === env || disguised.has(value) ? undefined : details(value));
  /** All variables as a plain object, and much faster than by asking the proxy for each. */
  const copy = () => { sync(); return { ...(process.env === env ? store : process.env) }; };
  /** Another thread uses the same variables from now on. A worker is told whether they are those of the C library, its parent gets to know it. */
  const share = (isMains) => {
    ofMain ??= isMains;
    if (version !== undefined) return system();
    version = -1;
    const plain = handler.ownKeys ?? ((t) => Reflect.ownKeys(t));
    handler.ownKeys = (t) => { sync(); return plain(t); };
    return system();
  };
  setup.shareEnvironment = share;
  return { env, trace, fill, clear, copy, settle() { if (asked) handler.get = plainGet; } };
}
