'use strict';
// Collects trace events and writes them in Chrome's JSON format. The file is begun when the first
// category is turned on and ended when the process exits. Worker threads add to the same file.
const { tracing, record, span } = require('internal/trace_events');
const { getOption } = require('internal/options');

const O_WRONLY = 1, O_CREAT = 0o100, O_TRUNC = 0o1000, O_APPEND = 0o2000, O_CLOEXEC = 0o2000000;
const native = { open: sys.open, write: sys.write, close: sys.close, exit: sys.exit }; // not the traced ones
const kFlushAt = 2000;
const categories = new Map(); // name → how often it was turned on
let fd = -1, file, lines = [], first = true, owner = true, began = false;
const tid = Number(sys.readlink('/proc/thread-self', true).split('/')[2]); // a worker's is not process.pid

const isEnabled = (list) => list.split(',').some((c) => categories.has(c));
const micros = () => Math.trunc(sys.hrtime() / 1000);
/** Clients of the inspector that collect events: { names, events }. */
const taps = new Set();
function push(event) {
  for (const { names, events } of taps) if (event.ph === 'M' || event.cat.split(',').some((c) => names.has(c))) events.push(event);
  if (fd < 0) return;
  lines.push(`${first ? '' : ','}${JSON.stringify(event)}`);
  first = false;
  if (lines.length >= kFlushAt) flush();
}
function flush(tail = '') {
  if (fd < 0) return;
  const bytes = Buffer.from(lines.join('') + tail);
  lines = [];
  for (let at = 0; at < bytes.length;) {
    const n = native.write(fd, bytes, at, bytes.length - at, -1);
    if (n <= 0) return; // a full disk is not the program's problem
    at += n;
  }
}
/** `id` is left out for events that have none. */
function emit(ph, cat, name, id, args, at = undefined) {
  const cpu = sys.rusage();
  const event = { pid: process.pid, tid, ts: at === undefined ? micros() : Math.trunc(at / 1000), tts: Math.trunc((cpu[0] + cpu[2]) * 1e6 + cpu[1] + cpu[3]), ph, cat, name, dur: 0, tdur: 0 };
  if (id !== undefined) event.id = typeof id === 'number' ? `0x${id.toString(16)}` : String(id);
  event.args = args;
  push(event);
}
/** An event that is over, by its times in nanoseconds. */
function emitPast(cat, name, start, duration, args) {
  if (isEnabled(cat)) push({ pid: process.pid, tid, ts: Math.trunc(start / 1000), tts: 0, ph: 'X', cat, name, dur: Math.trunc(duration / 1000), tdur: 0, args });
}
/** What another thread did from `start` to `end`. */
function recordPast(cat, name, start, end) {
  if (!isEnabled(cat)) return;
  emit('B', cat, name, undefined, {}, start);
  emit('E', cat, name, undefined, {}, end);
}
const metaEvent = (name, args) => ({ pid: process.pid, tid, ts: 0, tts: 0, ph: 'M', cat: '__metadata', name, dur: 0, tdur: 0, args });
const metadata = (name, args) => push(metaEvent(name, args));
/** What each trace begins with. */
function describeProcess() {
  const { versions, arch, platform, release } = process;
  return [metaEvent('process_name', { name: process.title }), metaEvent('version', { node: versions.node }), metaEvent('thread_name', { name: 'JavaScriptMainThread' }),
    metaEvent('node', { process: { versions: { ...versions }, arch, platform, release: { name: release.name, lts: release.lts } } })];
}

let title;
function nameProcess() {
  if (process.title === title) return;
  title = process.title;
  metadata('process_name', { name: title });
}
/** Begins the file. */
const fileName = () => (getOption('--trace-event-file-pattern') || 'node_trace.${rotation}.log').replaceAll('${pid}', process.pid).replaceAll('${rotation}', '1');
/** Throws if the program may not write the file. */
function checkPermission() { if (fd < 0) require('internal/process/permission').check('fs.write', fileName()); }
function start() {
  if (fd >= 0) return;
  file = require('internal/process/permission').resolve(fileName());
  fd = native.open(file, O_WRONLY | O_CREAT | O_TRUNC | O_APPEND | O_CLOEXEC, 0o644);
  if (fd < 0) { sys.rawDebug(`Could not open trace file ${file}: ${require('internal/errors').errnoName(fd)}\n`); return; }
  lines.push('{"traceEvents":[');
  title = process.title;
  describeProcess().forEach(push);
  flush(); // threads may add to it from now on
}
/** In a worker thread: goes on with its parent's file. */
function join({ file: path, categories: names }, threadId, threadName) {
  owner = false;
  file = path;
  first = false;
  fd = native.open(path, O_WRONLY | O_APPEND | O_CLOEXEC, 0);
  if (fd < 0) return;
  metadata('thread_name', { name: `[worker ${threadId}]${threadName ? ` ${threadName}` : ''}` });
  turnOn(names);
}

const sources = { __proto__: null }; // what has to be set up for a category
let hook;
/** Node's C++ reports the callbacks of its own objects in another form than its JavaScript does. */
const isNative = (type) => type !== 'PROMISE' && type in require('async_hooks').asyncWrapProviders;
sources['node.async_hooks'] = {
  on() {
    const types = new Map();
    hook = require('async_hooks').createHook({
      init(id, type, triggerAsyncId) {
        types.set(id, type);
        record('b', 'node.async_hooks', type, id, { data: { executionAsyncId: require('async_hooks').executionAsyncId(), triggerAsyncId } });
      },
      before(id) { if (types.has(id)) record(isNative(types.get(id)) ? 'b' : 'B', 'node.async_hooks', `${types.get(id)}_CALLBACK`, id); },
      after(id) { if (types.has(id)) record(isNative(types.get(id)) ? 'e' : 'E', 'node.async_hooks', `${types.get(id)}_CALLBACK`, id); },
      destroy(id) { if (types.has(id)) { record('e', 'node.async_hooks', types.get(id), id); types.delete(id); } },
    }).enable();
  },
  off() { hook.disable(); },
};

// Files: every system call is named after the one of libuv that Node would use.
const pathop = { 0: ['mkdir'], 1: ['rmdir'], 2: ['unlink'], 3: ['access'], 4: ['chmod'], 5: ['chown'], 6: ['lchown'] };
const fdop = { 1: ['fchmod'], 2: ['fchown'], 3: ['ftruncate'], 4: ['fsync'], 5: ['fdatasync'] };
const path2 = { 10: ['rename'], 11: ['link'], 12: ['symlink'] };
const one = (sync, async = sync) => () => [sync, async];
const calls = {
  __proto__: null, open: one('open'), close: one('close'), read: one('read'), write: one('write'), readdir: one('readdir', 'scandir'), readlink: one('readlink'), statfs: one('statfs'), copyFile: one('copyfile'),
  stat: (kind) => [['stat'], ['lstat'], ['fstat']][kind], pathop: (op) => pathop[op], fdop: (op) => fdop[op], path2: (op) => path2[op],
  utimes: (...args) => (typeof args[0] === 'number' ? ['futimes', 'futime'] : args[5] ? ['lutimes', 'lutime'] : ['utimes', 'utime']),
};
// The engine's own work, under the names that V8 has for it.
const compilers = { compileFunction: 1, compileScript: 1, newSourceModule: 0 }; // which argument is the name of the file
const onGc = ({ start, duration, type, before, after }) => emitPast('v8', type === 'MarkSweepCompact' ? 'V8.GCFinalizeMC' : 'V8.GCScavenger', start, duration, { usedHeapSizeBefore: before[0], usedHeapSizeAfter: after[0] });
let compiling = false;
sources.v8 = {
  on() {
    require('internal/gc_events').listen(onGc);
    if (compiling) return;
    compiling = true;
    for (const [name, at] of Object.entries(compilers)) {
      const compile = sys[name];
      sys[name] = (...args) => {
        const start = sys.hrtime();
        try { return compile(...args); } finally { emitPast('v8', 'V8.CompileCode', start, sys.hrtime() - start, { fileName: args[at] }); }
      };
    }
  },
  off() { require('internal/gc_events').unlisten(onGc); },
};
let quiet = false, fileId = 0;
function fileEvent([sync, async = sync], fn) {
  if (quiet) return fn();
  quiet = true; // calls within a call are not recorded
  const later = tracing.asynchronous, id = later ? ++fileId : undefined;
  const kind = sync === 'opendir' ? 'node.fs_dir' : 'node.fs', full = `${kind.slice(5)}.sync.${sync}`;
  if (later) record('b', `${kind}.async`, async, id); else record('B', `${kind}.sync`, full);
  try { return fn(); } finally {
    if (later) record('e', `${kind}.async`, async, id); else record('E', `${kind}.sync`, full);
    quiet = false;
  }
}
// Calls that go to the thread pool: the functions as fs.js sees them, with the real one and what names its call.
const pooled = new Map();
const beginAsync = (kind, name) => { const id = ++fileId; record('b', `${kind}.async`, name, id); return () => record('e', `${kind}.async`, name, id); };
/** A call for a thread, and what gets its result, with the events of it. */
function traceCall(call, then) {
  const known = pooled.get(call[0]);
  if (known === undefined) return { call, then };
  const [native, naming] = known, [, ...args] = call, names = naming(...args);
  call = [native, ...args];
  if (names === undefined) return { call, then };
  const over = beginAsync('node.fs', names[1] ?? names[0]);
  return { call, then: (...result) => { over(); then(...result); } };
}
/** The steps of an operation that is one event: its calls are none. */
function* hushed(steps) {
  for (let r = steps.next(); ; ) {
    if (r.done) return r.value;
    const [fn, ...args] = r.value;
    r = steps.next(yield [pooled.get(fn)?.[0] ?? fn, ...args]);
  }
}
const traceSpan = (name) => beginAsync(name === 'opendir' ? 'node.fs_dir' : 'node.fs', name);
let watching = false;
/** Replaces the system calls that fs makes by ones that report themselves. */
function watchFiles() {
  if (watching) return;
  watching = true;
  for (const name of Object.keys(calls)) {
    const call = sys[name], naming = calls[name];
    sys[name] = (...args) => { const names = naming(...args); return names === undefined ? call(...args) : fileEvent(names, () => call(...args)); };
    pooled.set(sys[name], [call, naming]);
  }
  for (const [name, shown] of [['openPlain', 'open'], ['readv', 'read'], ['writev', 'write']]) pooled.set(sys[name], [sys[name], one(shown)]);
}
for (const c of ['node', 'node.fs', 'node.fs.sync', 'node.fs.async', 'node.fs_dir', 'node.fs_dir.sync', 'node.fs_dir.async']) sources[c] = { on: watchFiles, off() {} };
{ const { on, off } = sources['node.async_hooks']; sources.node = { on() { watchFiles(); on(); }, off }; }

function turnOn(names, tapped = false) {
  if (!tapped) {
    if (owner) start();
    if (fd < 0) return;
  }
  tracing.on = true;
  for (const name of names) {
    const count = categories.get(name) ?? 0;
    categories.set(name, count + 1);
    if (count === 0) sources[name]?.on();
  }
}
function turnOff(names) {
  for (const name of names) {
    const count = categories.get(name);
    if (count === 1) { categories.delete(name); sources[name]?.off(); } else categories.set(name, count - 1);
  }
  tracing.on = categories.size > 0;
}
/** Collects events without writing them to a file; the function returned ends that and gives them: what a trace begins with, and
 * all of it. */
function tap(names) {
  const about = describeProcess(), it = { names: new Set(names), events: about.slice() };
  taps.add(it);
  turnOn(names, true);
  return () => { turnOff(names); taps.delete(it); return [about, it.events]; };
}
/** The categories in use, or undefined. */
const enabled = () => (categories.size === 0 ? undefined : [...categories.keys()].sort().join(','));

function finish() {
  if (fd < 0) return;
  if (categories.has('v8')) require('internal/gc_events').deliver();
  if (owner) nameProcess();
  flush(owner ? ']}' : '');
  native.close(fd);
  fd = -1;
  tracing.on = false;
}
sys.exit = (code) => {
  if (fd >= 0) {
    span('node.environment', 'RunCleanup', () => {});
    span('node.environment', 'AtExit', () => {});
    if (began) record('e', 'node.environment', 'Environment', 1);
  }
  finish();
  native.exit(code);
};

/** What the command line asks for. */
function startFromOptions() {
  const given = getOption('--trace-event-categories');
  turnOn(given ? given.split(',').filter(Boolean) : ['node', 'node.async_hooks', 'v8']);
  record('b', 'node.environment', 'Environment', 1, { args: { args: process.argv, exec_args: process.execArgv } });
  began = true;
  const { nodeTiming } = performance, all = 'node,node.bootstrap', origin = sys.hrtime() - performance.now() * 1e6;
  if (isEnabled(all)) for (const name of ['nodeStart', 'v8Start', 'environment']) emit('I', all, name, undefined, {}, origin + nodeTiming[name] * 1e6);
  record('I', 'node.bootstrap', 'bootstrapComplete');
}
tracing.writer = { isEnabled, emit, emitPast, recordPast, traceCall, traceSpan, hushed, fileOperation: (name, fn) => fileEvent([name], fn) };
module.exports = { tap, checkPermission, turnOn, turnOff, enabled, startFromOptions, join, forWorker: () => (tracing.on ? { file, categories: [...categories.keys()] } : undefined) };
