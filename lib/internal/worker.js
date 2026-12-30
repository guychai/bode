'use strict';
// Worker threads, connected by a socket that carries control messages. internal/worker/threads and src/thread.blood start and end them.
// docs/ARCHITECTURE.md, "Workers", says what that means for users.
const { AsyncWrap } = require('internal/async_hooks');
const EventEmitter = require('events');
const path = require('path');
const loop = require('internal/loop');
const { codes: { ERR_INVALID_ARG_TYPE, ERR_WORKER_PATH, ERR_WORKER_NOT_RUNNING, ERR_WORKER_UNSERIALIZABLE_ERROR, ERR_WORKER_UNSUPPORTED_OPERATION, ERR_WORKER_INIT_FAILED, ERR_WORKER_INVALID_EXEC_ARGV, ERR_WORKER_OUT_OF_MEMORY, ERR_WORKER_MESSAGING_ERRORED, ERR_WORKER_MESSAGING_FAILED, ERR_WORKER_MESSAGING_SAME_THREAD, ERR_WORKER_MESSAGING_TIMEOUT }, errnoName } = require('internal/errors');
const { validateArray, validateObject, validateString, validateNumber } = require('internal/validators');
const m = require('internal/worker/messaging');
const threads = require('internal/worker/threads');
const { serializeError, deserializeError } = require('internal/error_serdes');

const SHARE_ENV = Symbol.for('nodejs.worker_threads.SHARE_ENV');
const kNoDescriptors = 24; // how a thread ends that did not get those of its first message
const kCrashes = new Set([4, 6, 7, 8, 11]); // SIGILL, SIGABRT, SIGBUS, SIGFPE, SIGSEGV
const messageTypes = { UP_AND_RUNNING: 'upAndRunning', COULD_NOT_SERIALIZE_ERROR: 'couldNotSerializeError', ERROR_MESSAGE: 'errorMessage', STDIO_PAYLOAD: 'stdioPayload', STDIO_WANTS_MORE_DATA: 'stdioWantsMoreData', LOAD_SCRIPT: 'loadScript', EXIT: 'exit', BROADCAST: 'broadcast', TO_THREAD: 'toThread', ENV: 'env', STOP: 'stop', LOCK: 'lock', DEPENDENCY: 'dependency', REQUEST: 'request', RESPONSE: 'response', REPORT: 'report', INSPECT: 'inspect' };
const defaultLimits = { maxYoungGenerationSizeMb: 96, maxOldGenerationSizeMb: 4096, codeRangeSizeMb: 0, stackSizeMb: 4 };

/** What this thread is; the values are those of the main thread until childMain() has run, which then calls `told`. */
const state = { isMainThread: true, isLoader: false, threadId: 0, threadName: '', parentPort: null, workerData: null, resourceLimits: {}, control: undefined, pid: 0 };
const told = [];
/** For modules that copy some of it when they load. In a thread that is not told yet what it is that would make it take itself for the main one. */
function settledState() {
  if (process._isWorker && state.isMainThread) throw new (require('internal/errors').codes.ERR_INTERNAL_ASSERTION)('loaded before the thread knows its state');
  return state;
}
const environmentData = new Map();
const children = new Map(); // threadId -> Worker
const kStop = 3; // where terminate() asks a thread to stop, in the memory of its figures. (When the parent ends, sys.endThreads() stops them.)
const kMoves = 4094, kWaits = 4095;
/** Shared by all threads: [last thread id given out, parent of thread 1 (plus 1; 0 when it ended), ..., kMoves: calls of process.chdir(), kWaits: whether new threads wait for a client of the inspector] */
let ids;
let hasHooksThread = false; // that of module.register(), which runs until the program ends
let released = [0, 0, 0]; // the last id and the other two, while no thread is there to share them with
function makeIds() { ids = new Int32Array(new SharedArrayBuffer(4 * 4096)); [ids[0], ids[kMoves], ids[kWaits]] = released; }
/** The last thread is gone: its share of the memory needs no descriptor any more. */
function releaseIds() {
  if (hasHooksThread) return;
  released = [ids[0], ids[kMoves], ids[kWaits]];
  sys.shareBuffer(ids.buffer, true);
  ids = undefined;
}
function nextThreadId() {
  if (ids === undefined) makeIds();
  const id = Atomics.add(ids, 0, 1) + 1;
  if (id < kMoves) Atomics.store(ids, id, state.threadId + 1);
  return id;
}

function setEnvironmentData(key, value) { if (value === undefined) environmentData.delete(key); else environmentData.set(key, value); }
const getEnvironmentData = (key) => environmentData.get(key);

// ---- the parent's side

const kEnded = Symbol('kEnded');
const kPort = Symbol('kPort'), kPublic = Symbol('kPublicPort'), kThread = Symbol('kThread'), kIo = Symbol('kParentSideStdio'), kPending = Symbol('kPending'), kExit = Symbol('kExit'), kRefed = Symbol('kRefed'), kHandle = Symbol('kHandle'), kDesk = Symbol('kDesk'), kMirror = Symbol('kMirror'), kUp = Symbol('kUp'), kWebWorker = Symbol('kWebWorker');

// Reports of threads. The parent asks through shared memory, as it waits for the answer and the
// thread may be in the middle of something: [state, length of the piece, bytes ...].
const kDeskSize = 65496, IDLE = 0, ASKED = 1, PIECE = 2, LAST = 3, TAKEN = 4;
/** The reports of all threads that answer within a second. */
function reports() {
  const out = [];
  for (const w of children.values()) {
    const desk = w[kDesk];
    if (!desk || !w[kPort] || !w[kUp]) continue;
    const bytes = new Uint8Array(desk.buffer, desk.byteOffset + 8), parts = [];
    Atomics.store(desk, 0, ASKED);
    w[kPort].postMessage({ type: messageTypes.REPORT }); // wakes a thread that waits for something to do
    for (let waitFor = ASKED; ;) {
      if (Atomics.wait(desk, 0, waitFor, 1000) === 'timed-out' && Atomics.compareExchange(desk, 0, waitFor, IDLE) === waitFor) break;
      const now = Atomics.load(desk, 0);
      parts.push(bytes.slice(0, desk[1]));
      Atomics.store(desk, 0, now === LAST ? IDLE : TAKEN);
      Atomics.notify(desk, 0);
      if (now === LAST) { try { out.push(JSON.parse(Buffer.concat(parts).toString())); } catch { /* cut short */ } break; }
      waitFor = TAKEN;
    }
  }
  return out;
}
/** Leaves this thread's report where the parent asked for it. */
function answerReport(desk, error) {
  if (Atomics.load(desk, 0) !== ASKED) return;
  const text = Buffer.from(JSON.stringify(require('internal/process/report').make(`Worker thread subreport [${state.threadName}]`, 'Worker', null, error))), bytes = new Uint8Array(desk.buffer, desk.byteOffset + 8);
  for (let at = 0; at < text.length; at += kDeskSize) {
    const piece = text.subarray(at, at + kDeskSize), last = at + kDeskSize >= text.length;
    bytes.set(piece);
    desk[1] = piece.length;
    Atomics.store(desk, 0, last ? LAST : PIECE);
    Atomics.notify(desk, 0);
    if (last || Atomics.wait(desk, 0, PIECE, 1000) === 'timed-out') return;
  }
}
/** Looks at the desk now and then, also while the program runs without a pause. */
function watchDesk(desk) {
  const { setAlarm } = require('internal/alarm');
  const look = () => { setAlarm('desk', 50, look); if (Atomics.load(desk, 0) === ASKED) { const o = {}; Error.captureStackTrace(o, look); answerReport(desk, { stack: `Worker\n${o.stack.split('\n').slice(1).join('\n')}` }); } };
  look();
}

function limitsOf(given) {
  const out = { ...defaultLimits };
  if (given !== undefined && given !== null) for (const k of Object.keys(out)) if (typeof given[k] === 'number') out[k] = given[k];
  return out;
}
/** Options for the whole process: no worker takes them. */
const perProcess = new Set(`
  bench-isolation bench-name-pattern bench-reporter bench-reporter-destination bench-samples bench-warmup build-sea completion-bash debug-arraybuffer-allocations
  disable-proto disable-wasm-trap-handler enable-fips enable-fips-indicator-events experimental-sea-config expose-gc-as force-fips help icu-data-dir inspect-port
  node-memory-debug node-snapshot openssl-config openssl-legacy-provider openssl-shared-config process-timeout report-compact report-dir report-directory
  report-filename report-on-fatalerror report-on-process-timeout run secure-heap secure-heap-min security-revert snapshot-blob stack-size title tls-cipher-list
  trace-event-categories trace-event-file-pattern trace-events-enabled trace-sigint use-bundled-ca use-largepages use-openssl-ca v8-options v8-pool-size version
  zero-fill-buffers`.trim().split(/\s+/).map((name) => `--${name}`));
/** Those of the engine come from NODE_OPTIONS only. */
const forEngine = new Set(`
  abort-on-uncaught-exception disallow-code-generation-from-strings enable-etw-stack-walking experimental-shadow-realm expose-gc interpreted-frames-native-stack
  jitless max-heap-size max-old-space-size max-semi-space-size perf-basic-prof perf-basic-prof-only-functions perf-prof perf-prof-unwinding-info stack-trace-limit`.trim().split(/\s+/).map((name) => `--${name}`));
/** And these from execArgv only. */
const notInEnv = new Set(`
  build-snapshot build-snapshot-config check config-file env-file env-file-if-exists eval experimental-config-file experimental-default-config-file
  experimental-inspector-network-resource experimental-network-inspection experimental-storage-inspection experimental-test-coverage experimental-test-module-mocks
  experimental-test-tag-filter experimental-worker-inspection expose-internals inspect-brk-node interactive print prof-process test test-concurrency test-force-exit
  test-timeout test-udp-no-try-send test-update-snapshots vfs-load`.trim().split(/\s+/).map((name) => `--${name}`));
const positive = (option) => option.replace(/=.*/s, '').replaceAll('_', '-').replace(/^--no-/, '--');

class Worker extends EventEmitter {
  #threadId; #threadName; #resourceLimits;
  constructor(filename, options = {}) {
    require('internal/snapshot').refuse('Creating workers');
    super();
    if (options.execArgv != null && !Array.isArray(options.execArgv)) throw new ERR_INVALID_ARG_TYPE('options.execArgv', 'Array', options.execArgv);
    let argv;
    if (options.argv != null) { validateArray(options.argv, 'options.argv'); argv = options.argv.map(String); }
    let doEval = false;
    if (options.eval) {
      if (typeof filename !== 'string') throw new (require('internal/errors').codes.ERR_INVALID_ARG_VALUE)('options.eval', options.eval, 'must be false when \'filename\' is not a string');
      doEval = 'classic';
    } else if (isURL(filename) && filename.protocol === 'data:') {
      doEval = 'data-url'; filename = `${filename}`;
    } else {
      if (isURL(filename)) filename = require('url').fileURLToPath(filename);
      else if (typeof filename !== 'string') throw new ERR_INVALID_ARG_TYPE('filename', ['string', 'URL'], filename);
      else if (path.isAbsolute(filename) || /^\.\.?[\\/]/.test(filename)) filename = path.resolve(filename);
      else throw new ERR_WORKER_PATH(filename);
    }
    let env;
    if (options.env == null || options.env === SHARE_ENV) env = require('internal/process').environment();
    else if (typeof options.env === 'object' && options.env !== null) env = Object.fromEntries(Object.entries(options.env).map(([k, v]) => [k, `${v}`]));
    else throw new ERR_INVALID_ARG_TYPE('options.env', ['object', 'undefined', 'null', 'worker_threads.SHARE_ENV'], options.env);
    let name = 'WorkerThread';
    if (options.name) { validateString(options.name, 'options.name'); name = options.name.trim(); }

    require('internal/process/permission').check('worker');
    // what the thread's options may be: its own, or this process's
    const given = options.execArgv ?? undefined;
    const bad = [];
    if (given !== undefined) {
      const { isKnown, takesValue } = require('internal/options'), hasArchive = sys.seaFuse() && require('internal/sea').resource().has('vfsArchive');
      for (let i = 0; i < given.length; i++) {
        if (given[i] === '--') break;
        const o = positive(given[i]);
        if (o === '--vfs-load' && hasArchive) bad.push(given[i]); // its place is taken
        if (o.startsWith('-') && (perProcess.has(o) || forEngine.has(o) || !isKnown(given[i]))) bad.push(given[i]);
        else if (takesValue(o) && !given[i].includes('=')) { if (i + 1 >= given.length || given[i + 1].startsWith('-')) bad.push(`${given[i]} requires an argument`); else i++; }
      }
      if (bad.length > 0) throw new ERR_WORKER_INVALID_EXEC_ARGV(bad);
    }
    if (typeof env.NODE_OPTIONS === 'string' && options.env != null && options.env !== SHARE_ENV) {
      const { isKnown } = require('internal/options');
      for (const o of env.NODE_OPTIONS.split(/\s+/).filter(Boolean)) if (o.startsWith('-') && (perProcess.has(positive(o)) || notInEnv.has(positive(o)) || !isKnown(o))) bad.push(o);
      if (bad.length > 0 && env.NODE_OPTIONS !== process.env.NODE_OPTIONS) throw new ERR_WORKER_INVALID_EXEC_ARGV(bad, 'invalid NODE_OPTIONS env variable');
    }
    const execArgv = given?.filter((o) => o !== '--') ?? process.execArgv;

    const threadId = nextThreadId();
    const define = (k, value, writable = true) => Object.defineProperty(this, k, { __proto__: null, value, writable, enumerable: false, configurable: true });
    this.#threadId = threadId;
    this.#threadName = name;
    this.#resourceLimits = limitsOf(options.resourceLimits);
    const { metrics, utilization } = require('internal/loop'), shared = new SharedArrayBuffer(40 + kDeskSize), mirror = new Float64Array(shared, 0, 4), desk = new Int32Array(shared, 32);
    Object.defineProperties(this, { [kDesk]: { __proto__: null, value: desk }, [kMirror]: { __proto__: null, value: mirror } });
    this.performance = { eventLoopUtilization: (util1, util2) => utilization(this.#threadId === -1 ? [0] : mirror, util1, util2) };

    this.inspectorURL = doEval === 'classic' ? '' : doEval ? filename : require('internal/url').pathToFileURL(filename).href;
    Object.defineProperty(this, 'inspectorURL', { enumerable: false });
    const self = this;
    define(kHandle, { hasRef: () => (self[kThread] === null ? undefined : self[kRefed]) });
    this[kHandle].wrap = new AsyncWrap('WORKER', this[kHandle]);
    const { port1, port2 } = new m.MessageChannel();
    define(kPublic, port1);
    const init = {
      type: messageTypes.LOAD_SCRIPT, filename, doEval, isModule: options.type === 'module', workerData: options.workerData, webWorker: options[kWebWorker], environmentData, publicPort: port2, ids: ids.buffer, threadId, name,
      argv: argv ?? [], execArgv: [...execArgv], pid: state.isMainThread ? process.pid : state.pid, ppid: process.ppid, resourceLimits: this.#resourceLimits, trackFds: options.trackUnmanagedFds !== false, natives: sys.allowNatives(), immutables: sys.immutableBuffers(), hasStdin: !!options.stdin, shareEnv: options.env === SHARE_ENV,
      title: process.title, clock: [metrics.origin, metrics.epoch], mirror, desk, trace: require('internal/trace_events').tracing.on ? require('internal/trace_writer').forWorker() : undefined,
    };
    // clients of the inspector that want to hear of workers
    if (!state.isMainThread) {
      if (Atomics.load(ids, kWaits) !== 0) init.inspect = { ports: [], waits: true };
      tellMainThread({ started: { threadId, threadName: name, inspectorURL: this.inspectorURL } });
    } else if (require.loaded['internal/inspector/agent']) init.inspect = require('internal/inspector/bridge').workerStarting(this);
    const heard = state.isMainThread && init.inspect ? require('internal/inspector/bridge').workerReady : undefined;
    let packed;
    try { packed = m.pack(init, [port2, ...(init.inspect?.ports ?? []), ...(Array.isArray(options.transferList) ? options.transferList : [])]); } catch (err) { heard?.(); this[kHandle].wrap.destroy(); m.closePort(port1); m.closePort(port2); throw err; }

    // the thread's standard streams end here
    const side = { post: (message) => this.#control(message), ref: (on) => { if (this[kPort]) m.setRef(this[kPort], on); }, waiting: 0 };
    const io = { stdin: options.stdin ? writableEnd(side, 'stdin') : null, stdout: readableEnd(side, 'stdout', !!options.stdout), stderr: readableEnd(side, 'stderr', !!options.stderr) };
    define(kIo, io);
    if (!options.stdout) pipeQuietly(io.stdout, process.stdout);
    if (!options.stderr) pipeQuietly(io.stderr, process.stderr);

    // options of the engine, and what is forbidden to the process, hold for all threads, whatever execArgv says
    const { getOption } = require('internal/options'), inherited = ['--expose-gc', '--disallow-code-generation-from-strings', '--jitless'].filter((o) => getOption(o));
    if (getOption('--addons') === false || (getOption('--permission') && !getOption('--allow-addons'))) inherited.push('--no-addons');
    if (getOption('--disable-proto')) inherited.push(`--disable-proto=${getOption('--disable-proto')}`);
    const pair = m.Link.pair(), [[ours, near], [theirs, far]] = typeof pair === 'number' ? [[pair, 0], [-1, 0]] : pair;
    let failure = ours < 0 ? ours : undefined;
    const end = new m.End();
    if (failure === undefined) {
      end.link = new m.Link(ours, near);
      m.Link.greet(ours, far);
      // this may need more descriptors than there are
      try { end.link.send(packed); } catch (err) { failure = err.errno ?? -24; sys.close(theirs); end.link.close(); }
    }
    define(kThread, 0);
    define(kEnded, -1);
    if (failure === undefined) {
      loop.setThreads(endThreads);
      const [thread, ended] = threads.start([...inherited, ...execArgv], Object.entries(env).map(([k, v]) => `${k}=${v}`), theirs);
      if (ended >= 0) { this[kThread] = thread; this[kEnded] = ended; } else { failure = ended; end.link.dropOutput(); end.link.close(); }
    }
    if (failure === undefined) end.link.flushNow(10000);
    if (failure !== undefined) {
      heard?.();
      m.discard(packed); this[kHandle].wrap.destroy();
      for (const k of [kPort, kThread, kExit]) define(k, null);
      m.closePort(port1); define(kPublic, null);
      process.nextTick(() => { this.emit('error', new ERR_WORKER_INIT_FAILED(errnoName(failure))); this.emit('exit', 1); });
      return;
    }
    define(kExit, undefined);
    define(kPending, new Map());
    const control = m.attach(end);
    define(kPort, control);
    control.on('message', (message) => this.#receive(message));
    m.setRef(control, false);
    define(kRefed, true);
    loop.addActive(1);
    this.#watchEnd();
    this[kPublic].on('message', (message) => this.emit('message', message));
    this[kPublic].on('messageerror', (message) => this.emit('messageerror', message));
    m.setRef(this[kPublic], false);
    children.set(threadId, this);
    heard?.();
    if (options.env === SHARE_ENV) { sharing.add(control); watchEnvironment(); }
    m.relays.add(this.relay = { send: (group, message) => sendBroadcast(control, group, message) });
    Object.defineProperty(this, 'relay', { enumerable: false });
    process.nextTick(() => process.emit('worker', this));
    const channel = require('diagnostics_channel').channel('worker_threads');
    if (channel.hasSubscribers) channel.publish({ worker: this });
  }

  #watchEnd() {
    const ended = this[kEnded];
    loop.watchFd(ended, 1, () => {
      const r = sys.threadJoin(this[kThread]);
      if (r === undefined) return;
      loop.unwatchFd(ended); sys.close(ended);
      this[kEnded] = -1; // its number means nothing any more
      if (typeof r !== 'number' && r[1] === 24) { this.outOfMemory = true; Object.defineProperty(this, 'outOfMemory', { enumerable: false }); }
      // a thread that crashes, or is aborted, takes the process with it
      if (typeof r !== 'number' && kCrashes.has(r[1])) sys.kill(sys.ids()[0], r[1]);
      if (r[0] === kNoDescriptors && !this[kUp] && this[kExit] === undefined) this.#fail(new ERR_WORKER_INIT_FAILED('EMFILE'));
      this.#exited(typeof r === 'number' ? r : r[1] !== 0 ? 1 : r[0]);
    }, false, 2);
  }
  #control(message, list) { if (this[kPort]) this[kPort].postMessage(message, list); }

  #receive(message) {
    switch (message.type) {
      case messageTypes.UP_AND_RUNNING: this[kUp] = true; this.emit('online'); return;
      case messageTypes.COULD_NOT_SERIALIZE_ERROR: this.#fail(new ERR_WORKER_UNSERIALIZABLE_ERROR()); return;
      case messageTypes.ERROR_MESSAGE: { let e; try { e = deserializeError(message.error); } catch { e = new ERR_WORKER_UNSERIALIZABLE_ERROR(); } this.#fail(e); return; }
      case messageTypes.STDIO_PAYLOAD: {
        const s = this[kIo][message.stream];
        for (const { chunk, encoding } of message.chunks) s.push(chunk, encoding);
        return;
      }
      case messageTypes.STDIO_WANTS_MORE_DATA: this[kIo][message.stream][kWanted](); return;
      case messageTypes.EXIT: this[kExit] = message.code; return;
      case messageTypes.BROADCAST: m.broadcast(message.name, takeBroadcast(message.port), undefined, this.relay); return;
      case messageTypes.TO_THREAD: routeToThread(message); return;
      case messageTypes.LOCK: sendLock(message); return;
      case messageTypes.INSPECT: if (message.port) toInspector(message.target, message.port); else tellMainThread(message); return;
      case messageTypes.DEPENDENCY: if (state.isMainThread) { if (process.connected) process.send(message.message); } else state.control?.postMessage(message); return;
      case messageTypes.ENV: changeEnvironment(message, this[kPort]); return;
      case messageTypes.RESPONSE: { const p = this[kPending].get(message.id); this[kPending].delete(message.id); if (message.error) p.reject(deserializeError(message.error)); else p.resolve(message.value); return; }
      default: require('assert').fail(`Unknown worker message type ${message.type}`);
    }
  }
  #fail(err) { this.emit('error', err); }

  #exited(code) {
    const control = this[kPort], open = this[kPublic];
    // everything the thread sent before it ended still counts
    m.drain(open);
    for (let got; (got = m.receive(control)) !== undefined;) { const [v] = got; loop.makeCallback(() => this.#receive(v)); }
    if (this.outOfMemory) loop.makeCallback(() => this.#fail(new ERR_WORKER_OUT_OF_MEMORY('JS heap out of memory')));
    if (this[kExit] !== undefined) code = this[kExit];
    children.delete(this.#threadId);
    if (!state.isMainThread) tellMainThread({ ended: this.#threadId }); else if (require.loaded['internal/inspector/bridge']) loop.makeCallback(() => require('internal/inspector/bridge').workerEnded(this));
    if (this.#threadId < kMoves) Atomics.store(ids, this.#threadId, 0);
    if (state.isMainThread && children.size === 0) releaseIds();
    sendLock({ target: 0, thread: this.#threadId, op: 'gone' });
    sharing.delete(control);
    m.relays.delete(this.relay);
    m.setRef(open, false); // nobody waits for it, as the 'exit' listeners may look at
    m.closePort(control); m.closePort(open);
    // all that came has been read, and nobody is there to read more: 'exit' finds the descriptors closed
    for (const port of [control, open]) { const end = m.endOf(port); end?.link?.dropOutput(); end?.close(); }
    this[kPort] = null; this[kPublic] = null;
    const { wrap } = this[kHandle];
    setImmediate(() => { this[kThread] = null; }).unref();
    wrap.destroy();
    for (const p of this[kPending].values()) p.reject(new ERR_WORKER_NOT_RUNNING());
    this[kPending].clear();
    const { stdin, stdout, stderr } = this[kIo];
    if (stdin && !stdin.destroyed) stdin.destroy();
    for (const s of [stdout, stderr]) if (!s.readableEnded) { s.push(null); }
    if (this[kRefed]) loop.addActive(-1);
    sys.shareBuffer(this[kMirror].buffer, true);
    this.gone = true;
    Object.defineProperty(this, 'gone', { enumerable: false });
    this.#threadId = -1;
    this.#threadName = null;
    this.#resourceLimits = {};
    this.removeAllListeners('message'); this.removeAllListeners('messageerror');
    loop.makeCallbackIn(wrap, () => this.emit('exit', code));
  }

  postMessage(...args) { if (this[kPublic] === null) return; this[kPublic].postMessage(...args); }
  terminate(...args) {
    const [callback] = args;
    if (typeof callback === 'function') {
      process.emitWarning('Passing a callback to worker.terminate() is deprecated. It returns a Promise instead.', 'DeprecationWarning', 'DEP0132');
      if (this[kThread] === null) return Promise.resolve();
      this.once('exit', (code) => callback(null, code));
    }
    if (this[kThread] === null || this.gone) return Promise.resolve();
    this.ref();
    this.#stop();
    return new Promise((resolve) => { this.once('exit', resolve); });
  }
  /** Asks the thread to stop where it is. What it does outside of JavaScript is done first, as in Node: a call of an addon, writing a file. */
  #stop() {
    if (this[kExit] === undefined) this[kExit] = 1;
    if (this[kMirror][kStop] !== 0) return;
    this[kMirror][kStop] = 1;
    this.#control({ type: messageTypes.STOP }); // if it waits for something to do
  }
  ref() { if (this[kThread] === null || this.gone || this[kRefed]) return; this[kRefed] = true; loop.addActive(1); m.setRef(this[kPublic], true); }
  unref() { if (this[kThread] === null || this.gone || !this[kRefed]) return; this[kRefed] = false; loop.addActive(-1); m.setRef(this[kPublic], false); }
  get threadId() { return this.#threadId; }

  #request(what, arg) {
    if (this[kPort] === null) return Promise.reject(new ERR_WORKER_NOT_RUNNING());
    const { promise, resolve, reject } = Promise.withResolvers();
    const id = nextRequest++;
    this[kPending].set(id, { resolve, reject });
    this.#control({ type: messageTypes.REQUEST, id, what, arg });
    return promise;
  }
  get threadName() { return this.#threadName; }
  get stdin() { return this[kIo].stdin; }
  get stdout() { return this[kIo].stdout; }
  get stderr() { return this[kIo].stderr; }
  get resourceLimits() { return this.#resourceLimits; }
  getHeapSnapshot(options) {
    require('internal/profiler').checkSnapshotOptions(options);
    return this.#request('heapSnapshot', { exposeNumericValues: options?.exposeNumericValues === true }).then((text) => require('stream').Readable.from([text], { objectMode: false }));
  }
  getHeapStatistics() { return this.#request('heapStatistics').then((s) => ({ __proto__: null, ...s })); }
  cpuUsage(prev) {
    if (prev) {
      validateObject(prev, 'prev');
      validateNumber(prev.user, 'prev.user', 0, Number.MAX_SAFE_INTEGER); validateNumber(prev.system, 'prev.system', 0, Number.MAX_SAFE_INTEGER);
    }
    return this.#request('cpuUsage', prev);
  }
  startCpuProfile(options) {
    const checked = require('internal/profiler').cpuOptions(options);
    return this.#request('startCpuProfile', checked).then((id) => new CPUProfileHandle(() => this.#request('stopCpuProfile', id)));
  }
  startHeapProfile(options) {
    const checked = require('internal/profiler').heapOptions(options);
    return this.#request('startHeapProfile', checked).then(() => new HeapProfileHandle(() => this.#request('stopHeapProfile')));
  }
  async [Symbol.asyncDispose]() { await this.terminate(); }
}
let nextRequest = 1;
/** A profile that a worker takes; stop() promises it as JSON. */
class CPUProfileHandle {
  #stop; #profile;
  constructor(stop) { this.#stop = stop; }
  stop() { return this.#profile ??= this.#stop(); }
  async [Symbol.asyncDispose]() { await this.stop(); }
}
class HeapProfileHandle extends CPUProfileHandle {}
const isURL = (v) => v instanceof require('internal/url').URL || (v !== null && typeof v === 'object' && typeof v.href === 'string' && typeof v.protocol === 'string');
/** pipe() without the warning about many listeners that many workers would cause. */
function pipeQuietly(from, to) {
  const max = to._maxListeners;
  to.setMaxListeners(Infinity);
  from.pipe(to, { end: false });
  to._maxListeners = max;
}

// ---- messages to all threads, and to any thread

/** Starts the thread that runs asynchronous module hooks (lib/internal/loader_worker.js). */
function spawnHooksThread(workerCondition) {
  require('internal/process/permission').check('worker');
  const { metrics } = require('internal/loop');
  const threadId = nextThreadId();
  const [[ours, side], [theirs, far]] = m.Link.pair();
  loop.setThreads(endThreads);
  const [id] = threads.start(process.execArgv, Object.entries(process.env).map(([k, v]) => `${k}=${v}`), theirs);
  if (id < 0) { sys.close(ours); throw new ERR_WORKER_INIT_FAILED(errnoName(id)); }
  const end = new m.End(), link = new m.Link(ours, side), mirror = new Float64Array(new SharedArrayBuffer(32));
  hasHooksThread = true;
  end.link = link;
  m.Link.greet(ours, far);
  link.send(m.pack({
    type: messageTypes.LOAD_SCRIPT, filename: 'internal/loader_worker', doEval: 'loader', isModule: false, workerCondition, workerData: null, environmentData, publicPort: null, ids: ids.buffer, threadId, name: 'WorkerThread',
    argv: process.argv.slice(1), execArgv: [...process.execArgv], pid: state.isMainThread ? process.pid : state.pid, ppid: process.ppid, resourceLimits: limitsOf(), hasStdin: false, shareEnv: false, title: process.title,
    clock: [metrics.origin, metrics.epoch], mirror,
  }, []));
  link.flushNow(10000);
  return { control: m.attach(end), link };
}

function sendBroadcast(control, name, packed) {
  if (!control) return;
  const { port1, port2 } = new m.MessageChannel();
  m.endOf(port1).post(packed);
  control.postMessage({ type: messageTypes.BROADCAST, name, port: port2 }, [port2]);
}
/** The packed message that waits on a port. */
function takeBroadcast(port) {
  const end = m.endOf(port);
  end.pull();
  const packed = end.queue.shift();
  m.closePort(port);
  return packed;
}

const parentOf = (thread) => (ids && thread < kMoves ? Atomics.load(ids, thread) : 0) - 1; // -1 when it has ended
/** The control port that leads to a thread: that of the child above it, or this thread's own. */
function portTowards(target) {
  let next = target;
  while (next > 0 && !children.has(next)) next = parentOf(next);
  return next > 0 ? children.get(next)[kPort] : next === 0 ? state.control : undefined;
}
function routeToThread(message) {
  const { target, port } = message;
  if (target === state.threadId) { receiveFromThread(message); return; }
  const control = portTowards(target);
  if (control) control.postMessage(message, [port]); else { port.postMessage('missing'); m.closePort(port); }
}
/** Web Locks: the main thread grants the locks of all threads (internal/locks). */
function sendLock(message) {
  if (message.target !== state.threadId) portTowards(message.target)?.postMessage({ ...message, type: messageTypes.LOCK });
  else if (message.op !== 'gone' || require.loaded['internal/locks']) require('internal/locks').receive(message);
}
/** Hands a thread the port of a client of its inspector. */
function toInspector(target, port) {
  if (target === state.threadId) { require('internal/inspector/bridge').serve(port); return; }
  const control = portTowards(target);
  if (control) control.postMessage({ type: messageTypes.INSPECT, target, port }, [port]); else m.closePort(port);
}
/** Workers of workers, as the main thread knows them: thread id -> { threadId, threadName, inspectorURL }. */
const nested = new Map();
function tellMainThread({ started, ended }) {
  if (!state.isMainThread) { state.control.postMessage({ type: messageTypes.INSPECT, started, ended }); return; }
  const bridge = require.loaded['internal/inspector/agent'] && require('internal/inspector/bridge');
  if (started) { nested.set(started.threadId, started); bridge?.workerFound(started); return; }
  for (const [id, w] of nested) if (id === ended || parentOf(id) === -1) { nested.delete(id); bridge?.workerEnded(w); }
}
/** Whether the workers that workers make are to wait for a client. */
function setNestedWait(on) { if (ids === undefined) makeIds(); Atomics.store(ids, kWaits, on ? 1 : 0); }
function receiveFromThread({ port, source }) {
  const got = m.receiveMessageOnPort(port);
  let answer = 'ok';
  try {
    if (process.listenerCount('workerMessage') === 0) answer = 'missing';
    else process.emit('workerMessage', got.message, source);
  } catch { answer = 'errored'; }
  port.postMessage(answer);
  m.closePort(port);
}
async function postMessageToThread(threadId, value, transferList, timeout) {
  if (typeof transferList === 'number' && timeout === undefined) { timeout = transferList; transferList = []; }
  if (timeout !== undefined) validateNumber(timeout, 'timeout', 0);
  validateNumber(threadId, 'threadId', 0);
  if (threadId === state.threadId) throw new ERR_WORKER_MESSAGING_SAME_THREAD();
  await new Promise((resolve, reject) => {
    const { port1, port2 } = new m.MessageChannel();
    port1.postMessage(value, transferList);
    let timer;
    const finish = (err) => { clearTimeout(timer); m.closePort(port1); if (err) reject(err); else resolve(); };
    port1.on('message', (answer) => finish(answer === 'ok' ? undefined : answer === 'errored' ? new ERR_WORKER_MESSAGING_ERRORED() : new ERR_WORKER_MESSAGING_FAILED()));
    port1.on('close', () => finish(new ERR_WORKER_MESSAGING_FAILED()));
    if (timeout !== undefined) timer = setTimeout(() => finish(new ERR_WORKER_MESSAGING_TIMEOUT()), timeout);
    routeToThread({ type: messageTypes.TO_THREAD, target: threadId, source: state.threadId, port: port2 });
  });
}

/** The process or this thread ends: stops the threads and waits for them. */
function endThreads() {
  sys.endThreads();
  children.clear();
}

// ---- standard streams, whose two ends are in different threads

const kWanted = Symbol('kStdioWantsMoreData');
/** Counts the streams that wait for the other side: until it answers, the port between them keeps this one going. */
function awaits(side, by) { const before = side.waiting; side.waiting += by; if ((before === 0) !== (side.waiting === 0)) side.ref(before === 0); }
/** The end that is read. Each time it wants more it says so, and by that also that what it got before has arrived. */
function readableEnd(side, stream, counts) {
  const { Readable } = require('stream');
  let reads = false;
  const r = new (class ReadableWorkerStdio extends Readable {})({ read() { if (counts && !reads) { reads = true; awaits(side, 1); } side.post({ type: messageTypes.STDIO_WANTS_MORE_DATA, stream }); } });
  r.on('end', () => { if (reads) awaits(side, -1); });
  return r;
}
/** Logs of a stream do not show these, as in Node, where they belong to its class. */
const keepHidden = (o, names) => { for (const k of names) Object.defineProperty(o, k, { enumerable: false }); };
/** The end that is written to: a write is over when the other end wants more, as in Node, or at once while everything ends. */
function writableEnd(side, stream) {
  const { Writable } = require('stream');
  const send = (chunks) => side.post({ type: messageTypes.STDIO_PAYLOAD, stream, chunks });
  let done;
  const w = new (class WritableWorkerStdio extends Writable {})({
    decodeStrings: false,
    writev(chunks, cb) { send(chunks.map(({ chunk, encoding }) => ({ chunk, encoding }))); if (process._exiting) cb(); else { done = cb; awaits(side, 1); } },
    final(cb) { send([{ chunk: null, encoding: '' }]); cb(); },
  });
  keepHidden(w, ['_writev', '_final']);
  w[kWanted] = () => { if (done === undefined) return; const cb = done; done = undefined; cb(); awaits(side, -1); };
  return w;
}

// ---- the thread's side

function unsupported(name) { return Object.defineProperty(() => { throw new ERR_WORKER_UNSUPPORTED_OPERATION(name); }, 'disabled', { value: true }); }

function threadStreams(control, hasStdin) {
  const side = { post: (message) => control.postMessage(message), ref: (on) => m.setRef(control, on), waiting: 0 };
  const stdin = readableEnd(side, 'stdin', true), out = { stdout: writableEnd(side, 'stdout'), stderr: writableEnd(side, 'stderr') };
  if (!hasStdin) stdin.push(null);
  for (const w of Object.values(out)) { w._isStdio = true; w._destroy = (err, cb) => cb(err); keepHidden(w, ['_isStdio', '_destroy']); }
  return { stdin, ...out };
}

/** Runs in place of the ordinary main program. */
function childMain() {
  const controlFd = sys.threadControl();
  if (sys.poll([controlFd, 0], 0)[0] & 16) sys.exit(1); // POLLHUP: the parent is gone already
  const end = new m.End();
  end.link = m.Link.fromParent(controlFd);
  if (end.link === undefined) sys.exit(1);
  const control = m.attach(end);
  while (end.queue.length === 0) { end.pull(); if (end.queue.length === 0) sys.poll([controlFd, 1], -1); }
  let init;
  try { [init] = m.receive(control) ?? []; } catch (err) { if (err.code !== 'EMFILE') throw err; sys.exit(kNoDescriptors); }
  if (init === undefined) sys.exit(1);
  ids = new Int32Array(init.ids);
  const { metrics } = require('internal/loop');
  [metrics.origin, metrics.epoch] = init.clock; metrics.mirror = init.mirror;
  require('internal/process').startedAt(metrics.origin);
  for (const [k, v] of init.environmentData) environmentData.set(k, v);
  Object.assign(state, { isMainThread: false, isLoader: init.doEval === 'loader', threadId: init.threadId, threadName: init.name, parentPort: init.publicPort, workerData: init.workerData, resourceLimits: init.resourceLimits, control, pid: init.pid });
  for (const f of told) f(state);
  require('internal/fs/unmanaged').begin(init.trackFds !== false);

  const streams = threadStreams(control, init.hasStdin);
  if (init.doEval === 'loader') { delete streams.stdout; delete streams.stderr; } // these stay those of the process
  let used = false;
  const flush = () => { for (const k of ['stdout', 'stderr']) streams[k]?.[kWanted](); };
  for (const k of Object.keys(streams)) Object.defineProperty(process, k, { __proto__: null, configurable: true, enumerable: true, get() { if (!used) { used = true; process.on('exit', flush); } return streams[k]; } });
  Object.defineProperty(process, 'pid', { __proto__: null, enumerable: true, configurable: true, value: init.pid });
  Object.defineProperty(process, 'ppid', { __proto__: null, enumerable: true, configurable: true, get: () => init.ppid });
  require('internal/process').titled(init.title);
  process.execArgv = init.execArgv;
  if (init.trace) require('internal/trace_writer').join(init.trace, init.threadId, init.name);
  process.argv = [process.execPath, ...(init.doEval ? (init.doEval === 'classic' ? ['[worker eval]'] : [init.filename]) : [init.filename]), ...init.argv];
  for (const k of ['abort', 'chdir', 'initgroups', 'setegid', 'seteuid', 'setgid', 'setgroups', 'setuid']) process[k] = unsupported(`process.${k}()`);
  for (const k of ['_startProfilerIdleNotifier', '_stopProfilerIdleNotifier', '_debugProcess', '_debugPause', '_debugEnd']) delete process[k];
  process.umask = (mask) => { if (mask === undefined) return threads.umask(); throw new ERR_WORKER_UNSUPPORTED_OPERATION('Setting process.umask()'); };
  // (as in Node, whose own start takes that variable away: programs see by these names whether they are a child process with a channel)
  if (process.env.NODE_CHANNEL_FD) {
    for (const k of ['channel', 'connected']) Object.defineProperty(process, k, { __proto__: null, configurable: true, enumerable: false, get: () => { throw new ERR_WORKER_UNSUPPORTED_OPERATION(`process.${k}`); } });
    process.disconnect = unsupported('process.disconnect()');
    process.send = unsupported('process.send()');
  }
  if (init.shareEnv) shareEnvironment(control);
  // the system is asked for the directory only when process.chdir() of the main thread has moved all threads
  const AtomicsLoad = Atomics.load, { cwd } = process;
  let seen = -1, directory;
  process.cwd = function wrappedCwd() {
    const now = AtomicsLoad(ids, kMoves);
    if (now !== seen) { directory = cwd(); seen = now; }
    return directory;
  };

  m.relays.add({ send: (name, packed) => sendBroadcast(control, name, packed) });
  const [relay] = m.relays;
  const hear = (message) => {
    switch (message.type) {
      case messageTypes.STDIO_PAYLOAD: for (const { chunk, encoding } of message.chunks) { streams.stdin.push(chunk, encoding); } break;
      case messageTypes.STDIO_WANTS_MORE_DATA: streams[message.stream]?.[kWanted](); break;
      case messageTypes.BROADCAST: m.broadcast(message.name, takeBroadcast(message.port), undefined, relay); break;
      case messageTypes.TO_THREAD: routeToThread(message); break;
      case messageTypes.LOCK: sendLock(message); break;
      case messageTypes.INSPECT: toInspector(message.target, message.port); break;
      case messageTypes.ENV: changeEnvironment(message, control); break;
      case messageTypes.REQUEST: answer(control, message); break;
      case messageTypes.STOP: stopThread(); break;
      case messageTypes.REPORT: if (init.desk) answerReport(init.desk); break;
      default: break;
    }
  };
  control.on('message', hear);
  /** For a thread that stands still until a client of the inspector lets it go on: these come through here. */
  state.controlSource = { fds: () => [[controlFd, end.link.output.length > 0 ? 5 : 1]], ready(fd, events) { if (events & 4) end.link.flush(); if (events & 16) stopThread(); end.pull(); }, drain() { for (let got; (got = m.receive(control)) !== undefined;) hear(got[0]); } };
  control.on('close', stopThread); // the parent ends, or is gone
  m.setRef(control, false);

  let stopping = false;
  /** terminate(), or the end of the process: no JavaScript of the program runs any more. */
  function stopThread() {
    if (stopping) return;
    stopping = true;
    loop.endThreads();
    if (init.mirror[kStop] !== 0) for (const link of m.Link.busy) link.flushNow();
    sys.exit(1);
  }
  if (init.desk || init.doEval === 'loader') sys.stopWhen(init.mirror, kStop, stopThread);

  const { reallyExit } = process;
  process.reallyExit = (code) => {
    if (init.mirror[kStop] !== 0) code = 1; // it was stopped before it got here
    control.postMessage({ type: messageTypes.EXIT, code: code ?? 0 });
    for (const link of m.Link.busy) link.flushNow();
    reallyExit(code);
  };
  process._reportUncaught = (err) => {
    let error;
    try { error = serializeError(err); } catch { /* reported as such */ }
    control.postMessage(error ? { type: messageTypes.ERROR_MESSAGE, error } : { type: messageTypes.COULD_NOT_SERIALIZE_ERROR });
  };
  // what lives through a collection counts as V8's old generation
  sys.setHeapLimit(init.resourceLimits.maxOldGenerationSizeMb * 1048576, true);
  // as in Node, 192 KB of it are not for JavaScript
  sys.setStackLimit(init.resourceLimits.stackSizeMb * 1024 - 192);
  // V8's flags belong to the process
  if (init.natives) sys.allowNatives(true);
  if (init.immutables) sys.immutableBuffers(true, true);
  if (init.desk) watchDesk(init.desk);
  control.postMessage({ type: messageTypes.UP_AND_RUNNING });
  if (init.inspect?.ports.length > 0) {
    require('internal/inspector/agent').deafen(true); // until beginThread() has seen whether to wait for one of them
    for (const port of init.inspect.ports) toInspector(state.threadId, port);
  }
  return init;
}
const profiles = new Map(); // number -> CPU profile that the parent asked for
let lastProfile = 0;
function answer(control, { id, what, arg }) {
  const reply = { type: messageTypes.RESPONSE, id };
  try {
    if (what === 'heapStatistics') { const s = require('v8').getHeapStatistics(); reply.value = { ...s, does_zap_garbage: !!s.does_zap_garbage }; }
    else if (what === 'heapSnapshot') reply.value = require('internal/profiler').snapshotText(arg);
    else if (what === 'startCpuProfile') { profiles.set(++lastProfile, require('internal/profiler').startCpu(arg.interval, arg.maxSamples)); reply.value = lastProfile; } else if (what === 'stopCpuProfile') { reply.value = JSON.stringify(require('internal/profiler').stopCpu(profiles.get(arg), true)); profiles.delete(arg); } else if (what === 'startHeapProfile') require('internal/profiler').startOnlyHeap(arg);
    else if (what === 'stopHeapProfile') reply.value = require('internal/profiler').programHeapProfile();
    else reply.value = process.threadCpuUsage(arg);
  } catch (err) { reply.error = serializeError(err); }
  control.postMessage(reply);
}
const sharing = new Set(); // control ports of the threads that share this one's environment
let changing;
function watchEnvironment() {
  process._envChanged ??= (key, value) => { for (const c of sharing) if (c !== changing) c.postMessage({ type: messageTypes.ENV, key, value }); };
}
function changeEnvironment({ key, value }, from) {
  changing = from;
  try { if (value === undefined) delete process.env[key]; else process.env[key] = value; } finally { changing = undefined; }
}
/** With SHARE_ENV the parent sees changes as soon as it reads messages, and the other way round. */
function shareEnvironment(control) {
  sharing.add(control);
  watchEnvironment();
}

/** process.chdir() has moved all threads. */
function directoryChanged() { if (ids) Atomics.add(ids, kMoves, 1); }

/** Whether a thread and all the threads above it still run. */
function isRunning(thread) { while (thread > 0) thread = parentOf(thread); return thread === 0; }
module.exports = {
  settledState, told, toInspector, nested, setNestedWait, sendLock, isRunning, SHARE_ENV, state, Worker, kPublic, kWebWorker, setEnvironmentData, getEnvironmentData, postMessageToThread, childMain, messageTypes, directoryChanged, children, spawnHooksThread,
  reports, activeWorkers: () => [...children.values()].filter((w) => w[kRefed]).map((w) => ({ id: w.threadId, name: w.threadName })),
};
