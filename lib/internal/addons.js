'use strict';
// Native addons: process.dlopen, and what Node-API needs of the event loop. The functions themselves are in src/napi_*.blood.
const loop = require('internal/loop');
const pool = require('internal/pool');
const timers = require('internal/timers');
const { AsyncWrap, kShown, emitBefore, emitAfter, hasAsyncIdStack, popAsyncContext } = require('internal/async_hooks');
const { AsyncContextFrame } = require('internal/async_context');
const { runThenTicks, triggerUncaughtException } = require('internal/process/task_queues');
const { getOption } = require('internal/options');

// ---- callbacks

// Whether a callback of libuv runs, which is no callback scope: one opened in it ends with ticks.
let bare = false;
// Whether the environment ends (see cleanup() below): nothing of the program runs any more, so there are no ticks, hooks and contexts either.
let ending = false;

/** An error that nobody catches. */
function uncaught(err) { if (!ending) triggerUncaughtException(err, false); }

/** Calls an address, a callback of libuv. */
function callBare(...args) {
  const before = bare;
  bare = !ending;
  try { sys.addonCall(...args); } catch (err) { uncaught(err); } finally { bare = before; }
}

/** Runs `fn` as one callback of the program: ticks follow if nothing of it runs below. */
function outermost(fn) {
  if (!bare) return fn();
  let result, error, failed = false;
  bare = false;
  runThenTicks(() => { try { result = fn(); } catch (err) { error = err; failed = true; } });
  bare = true;
  if (failed) throw error;
  return result;
}

function runIn(wrap, fn, self, args) {
  if (wrap === undefined || ending) return (loop.withoutContext ?? Reflect.apply)(fn, self, args);
  const prior = AsyncContextFrame.current();
  try { return wrap.run(fn, self, args); } catch (err) {
    AsyncContextFrame.exchange(prior);
    if (hasAsyncIdStack()) popAsyncContext(wrap.id);
    throw err;
  }
}

function openScope(wrap) {
  if (ending) return undefined;
  const scope = { wrap, prior: AsyncContextFrame.exchange(wrap.frame), bare };
  bare = false;
  emitBefore(wrap.id, wrap.trigger, wrap[kShown]);
  return scope;
}
function closeScope(scope) {
  if (ending) return;
  const end = () => { emitAfter(scope.wrap.id); AsyncContextFrame.exchange(scope.prior); };
  if (scope.bare) runThenTicks(end); else end();
  bare = scope.bare;
}

const newWrap = (resource, name) => (ending ? { destroy() {} } : new AsyncWrap(name, resource ?? {}));

// ---- asynchronous work

// The program may be stopped at any place, but C hears of each work that it queued. So it is src/napi_async.blood that knows which are done
// and not told yet: addonWorkComplete() is what ends that, and sys.addonsEnd() has the ones that are left.

const working = new Map(); // number of a work in progress -> its AsyncWrap, undefined for libuv's

function completed(i) {
  const wrap = working.get(i);
  working.delete(i);
  if (wrap !== undefined && !ending) { loop.makeCallbackIn(wrap, sys.addonWorkComplete, undefined, i); return; }
  bare = !ending;
  try { sys.addonWorkComplete(i); } catch (err) { uncaught(err); } finally { bare = false; }
}
/** A thread is done with a work, or with one that was deleted meanwhile (-1). */
const workDone = (i) => { if (i >= 0) completed(i); };
function workQueued(i, wrap) {
  working.set(i, wrap);
  pool.addonWork(workDone);
}
/** Work that will not run: its callback is told so, unless it was deleted (-1). */
const cancelled = [];
function workCancelled(i) {
  pool.addonWorkGone();
  if (i < 0 || ending) return;
  cancelled.push(i);
  loop.queuePending(tellCancelled);
}
function tellCancelled() { if (cancelled.length > 0) completed(cancelled.shift()); }

// ---- thread-safe functions

const functions = new Map(); // number -> { wrap, ref }

let watchingEvents = false;
function watchEvents() {
  if (watchingEvents) return;
  watchingEvents = true;
  loop.watchFd(sys.addonsState()[0], 1, () => onAwake(), false);
}
/** Calls what was woken: thread-safe functions and handles of the loop `own`. Everybody else has to wait for a turn of its own. */
function onAwake(own) {
  let numbers = true;
  for (const who of sys.addonsAwake()) {
    if (who === undefined) { numbers = false; continue; }
    const theirs = numbers ? undefined : handles.get(who)?.own, call = numbers ? dispatch : callAsync;
    if (theirs === own) call(who);
    else if (theirs === undefined) loop.queuePending(call, who);
    else theirs.woken.add(who);
  }
}

/** Calls the callback of a uv_async_t. Until then it counts as sent, see addonsEnd(). */
function callAsync(address) {
  const h = handles.get(address), before = bare;
  if (h === undefined || h.closing) return;
  bare = !ending;
  sys.addonMemory(address + 120, 4, 0);
  try { sys.addonCall(h.callback, address); } catch (err) { uncaught(err); } finally { bare = before; }
}

const kMost = 1000; // calls of one function in one turn of the loop
function dispatch(i) {
  const f = functions.get(i);
  for (let n = 1; ; n++) {
    const next = sys.addonTsfnNext(i);
    if (next & 1) if (ending) try { sys.addonTsfnCall(i); } catch { /* nobody to tell */ } else loop.makeCallbackIn(f.wrap, sys.addonTsfnCall, undefined, i);
    if (next & 4) { if (ending) closings.push(i); else loop.queueClose(endFunction, i); return; }
    if (!(next & 2)) return;
    if (n === kMost) { sys.addonTsfnAgain(i); return; }
  }
}
function endFunction(i) {
  const f = functions.get(i);
  if (f === undefined) return;
  functions.delete(i);
  if (f.ref) loop.addActive(-1);
  try { runIn(f.wrap, sys.addonTsfnFinalize, undefined, [i]); } finally { f.wrap.destroy(); }
}
function newFunction(i, resource, name) {
  watchEvents();
  const wrap = newWrap(resource, name);
  functions.set(i, { wrap, ref: true });
  loop.addActive(1);
  return wrap;
}
function refFunction(i, ref) {
  const f = functions.get(i);
  if (f === undefined || f.ref === ref) return;
  f.ref = ref;
  loop.addActive(ref ? 1 : -1);
}

// ---- finalizers

let scheduled = false; // node_api_post_finalizer was called
function runFinalizers() {
  scheduled = false;
  while (sys.addonsDue() > 0) try { sys.addonFinalize(); } catch (err) { uncaught(err); }
}

// ---- libuv
//
// The parts of libuv that addons use on the main thread. A handle is known by its address; of its struct only the public
// fields at the start (data, loop, type) and what uv_async_send() needs are used.

const kAsync = 1, kCheck = 2, kIdle = 6, kPoll = 8, kPrepare = 9, kProcess = 10, kTimer = 13; // uv_handle_type
const handles = new Map(); // address -> { type, callback, ref, active, … }
// Loops that addons made themselves (uv_loop_init): address -> { closings, woken }. Their handles have it as `own`, and nothing of them happens but in uv_run().
const loops = new Map();
const EINVAL = -22;
// names and struct sizes by uv_handle_type and uv_req_type, on 64-bit Linux
const kHandles = [, ['async', 128], ['check', 120], ['fs_event', 136], ['fs_poll', 104], ['handle', 96], ['idle', 120], ['pipe', 264], ['poll', 160],
  ['prepare', 120], ['process', 136], ['stream', 248], ['tcp', 248], ['timer', 152], ['tty', 312], ['udp', 216], ['signal', 152], ['file']];
const kRequests = [, ['req', 64], ['connect', 96], ['write', 192], ['shutdown', 80], ['udp_send', 320], ['fs', 440], ['work', 128], ['getaddrinfo', 160],
  ['getnameinfo', 1320], ['random', 144]];

function setActive(h, active, ref = h.ref) {
  const before = h.active && h.ref;
  h.active = active; h.ref = ref;
  const now = active && ref;
  if (before !== now && h.own === undefined) loop.addActive(now ? 1 : -1);
}
const kFlags = 88; // other threads read them, for uv_is_closing(): 1 when it is to be closed, 2 when it is
function init(l, address, type, more) {
  sys.addonMemory(address + 8, 8, l);
  sys.addonMemory(address + 16, 4, type);
  sys.addonMemory(address + kFlags, 4, 0);
  handles.set(address, { type, callback: 0, ref: true, active: false, closing: false, own: loops.get(l), ...more });
  return 0;
}
function start(address, callback) {
  const h = handles.get(address);
  if (callback === 0 || h.closing) return EINVAL;
  if (h.active) return 0;
  h.callback = callback;
  setActive(h, true);
  return 0;
}
function stop(address) {
  const h = handles.get(address);
  if (h === undefined) return 0;
  if (h.stop !== undefined) return h.stop(address);
  if (h.type === kPoll && h.active && h.own === undefined) loop.unwatchFd(h.fd);
  if (h.timer !== undefined) { timers.clearTimeout(h.timer); h.timer = undefined; }
  setActive(h, false);
  return 0;
}
function startTimer(address, h, delay) {
  h.due = loop.getLoopTime() + delay;
  if (ending || h.own !== undefined) return; // turn() looks at `due`
  h.timer = timers.setTimeout(() => { callTimer(address, h); }, delay);
  h.timer.unref(); // the handle counts instead
}
function callTimer(address, h) {
  const before = bare, once = !(h.repeat > 0);
  h.timer = undefined;
  if (!once) startTimer(address, h, h.repeat); else if (h.ref && h.own === undefined) loop.addActive(-1);
  // no function of JavaScript is called from here on: the program may be stopped there, with a timer that is over and was not called
  bare = !ending;
  if (once) h.active = false;
  try { sys.addonCall(h.callback, address); } catch (err) { uncaught(err); } finally { bare = before; }
}
const each = (type, own) => { for (const [address, h] of [...handles]) if (h.type === type && h.active && h.own === own) callBare(h.callback, address); };
const errorText = (n, i) => require('util').getSystemErrorMap().get(n)?.[i];

const uv = {
  __proto__: null,
  default_loop: () => sys.addonLoop(),
  now: () => loop.getLoopTime(),
  update_time: () => { loop.updateTime(); },
  loop_alive: (l) => Number(loops.has(l) ? isAlive(loops.get(l)) : loop.loopAlive()),
  backend_fd: () => -1,
  version: () => { const [a, b, c] = process.versions.uv.split('.'); return a * 65536 + b * 256 + Number(c); },
  version_string: () => process.versions.uv,
  strerror: (n) => errorText(signed(n), 1) ?? `Unknown system error ${signed(n)}`,
  err_name: (n) => errorText(signed(n), 0) ?? `Unknown system error ${signed(n)}`,

  handle_size: (type) => kHandles[type]?.[1] ?? -1,
  handle_type_name: (type) => kHandles[type]?.[0] ?? 0,
  fileno(a, out) {
    const h = handles.get(a);
    if (h?.fd === undefined || h.type === kProcess) return EINVAL;
    if (h.closing || h.fd < 0) return -9; // EBADF
    sys.addonMemory(out, 4, h.fd);
    return 0;
  },
  req_size: (type) => kRequests[type]?.[1] ?? -1,
  req_type_name: (type) => kRequests[type]?.[0] ?? 0,
  ref: (a) => { const h = handles.get(a); if (h) setActive(h, h.active, true); },
  unref: (a) => { const h = handles.get(a); if (h) setActive(h, h.active, false); },
  has_ref: (a) => Number(handles.get(a)?.ref ?? false),
  is_active: (a) => Number(handles.get(a)?.active ?? false),
  close(a, callback) {
    const h = handles.get(a);
    if (h === undefined) return;
    stop(a);
    h.release?.();
    h.closing = true;
    sys.addonMemory(a + kFlags, 4, 1);
    if (h.type === kAsync) sys.addonAsync(a, false);
    callLater(a, callback);
  },

  async_init(l, a, callback) {
    init(l, a, kAsync);
    sys.addonMemory(a + 120, 4, 0);
    sys.addonAsync(a, true);
    watchEvents();
    const h = handles.get(a);
    h.callback = callback;
    setActive(h, true);
    return 0;
  },
  timer_init: (l, a) => init(l, a, kTimer, { repeat: 0, timer: undefined }),
  timer_start(a, callback, timeout, repeat) {
    const h = handles.get(a);
    if (callback === 0 || h.closing) return EINVAL;
    stop(a);
    h.callback = callback;
    h.repeat = repeat;
    setActive(h, true);
    startTimer(a, h, timeout);
    return 0;
  },
  timer_stop: stop,
  timer_again(a) {
    const h = handles.get(a);
    if (h.callback === 0) return EINVAL;
    if (h.repeat > 0) { stop(a); setActive(h, true); startTimer(a, h, h.repeat); }
    return 0;
  },
  timer_set_repeat: (a, repeat) => { handles.get(a).repeat = repeat; },
  timer_get_due_in: (a) => { const h = handles.get(a); return h.active ? Math.max(0, h.due - loop.getLoopTime()) : 0; },
  timer_get_repeat: (a) => handles.get(a).repeat,
  idle_init: (l, a) => init(l, a, kIdle), idle_start: start, idle_stop: stop,
  check_init: (l, a) => init(l, a, kCheck), check_start: start, check_stop: stop,
  prepare_init: (l, a) => init(l, a, kPrepare), prepare_start: start, prepare_stop: stop,
  poll_init: (l, a, fd) => init(l, a, kPoll, { fd: signed(fd) }),
  poll_init_socket: (l, a, fd) => uv.poll_init(l, a, fd),
  // events: UV_READABLE 1, UV_WRITABLE 2
  poll_start(a, events, callback) {
    const h = handles.get(a);
    stop(a);
    events &= 3;
    if (events === 0) return 0;
    h.callback = callback;
    h.events = (events & 1) | (events & 2 ? 4 : 0);
    h.ready = (got) => {
      const failed = got & 32 ? -9 : 0; // POLLNVAL
      callBare(callback, a, failed, (got & 1 ? 1 : 0) | (got & 4 ? 2 : 0) | (got & 24 ? events : 0));
    };
    setActive(h, true);
    if (h.own === undefined) loop.watchFd(h.fd, h.events, h.ready, false);
    return 0;
  },
  poll_stop: stop,
};
const signed = (n) => n % 0x100000000 | 0;
/** What is to be told, the last first: handles, and at the end numbers of thread-safe functions. */
const closings = [];
function callLater(address, callback, a = 0, b = 0) {
  const it = { address, callback, a, b }, own = handles.get(address)?.own;
  if (own !== undefined) { own.closings.push(it); return; }
  closings.push(it);
  loop.queueClose(closeOne, it);
}
function closeOne(next, own) {
  const list = own?.closings ?? closings, at = list.indexOf(next), before = bare;
  if (at < 0) return;
  list.splice(at, 1); // the call follows at once, as in callTimer()
  if (typeof next === 'number') { endFunction(next); return; }
  handles.get(next.address)?.finish?.();
  if (handles.delete(next.address)) sys.addonMemory(next.address + kFlags, 4, 2);
  bare = !ending;
  try { if (next.callback !== 0) sys.addonCall(next.callback, next.address, next.a, next.b); } catch (err) { uncaught(err); } finally { bare = before; }
}

// ---- the loop's side

loop.setAddons({
  /** Whether the loop has to go on for finalizers. */
  due: () => scheduled || sys.addonsDue() > 0,
  /** Whether the loop must not wait. */
  busy() { for (const h of handles.values()) if (h.type === kIdle && h.active && h.own === undefined) return true; return false; },
  beforePoll() { each(kIdle); each(kPrepare); },
  afterPoll() { each(kCheck); if (sys.addonsDue() > 0) runFinalizers(); },
  cleanup,
});

// ---- the end of the process or thread
//
// As in Node: work that was queued is waited for and its callbacks run, then cleanup hooks and finalizers, and what they wait for goes on.
// All of that is C: the program's JavaScript has ended, and with it the event loop, which has callbacks of the program. So there are
// turns here that know only what belongs to addons.

/** How many works are not over: queued, running, or done and not told. */
const works = () => sys.addonsState()[3];

/** Whether something keeps a loop of an addon, or at the end of the program that of the thread. */
const isAlive = (own) => (own?.closings ?? closings).length > 0 || [...handles.values()].some((h) => h.own === own && h.active && h.ref);

/** One turn of such a loop: `wait` is whether to sleep until something happens. */
function turn(wait, own) {
  const mine = () => [...handles.values()].filter((h) => h.own === own && h.active);
  const idle = mine().some((h) => h.type === kIdle);
  each(kIdle, own);
  each(kPrepare, own);
  const [event, , , , untold] = sys.addonsState(), watched = mine().filter((h) => h.events > 0);
  let timeout = -1;
  if (!wait || idle || (own?.closings ?? closings).length > 0 || (own === undefined ? untold > 0 : own.woken.size > 0)) timeout = 0;
  else for (const h of mine()) if (h.type === kTimer) { const left = Math.max(0, h.due - loop.getLoopTime()); if (timeout < 0 || left < timeout) timeout = left; }
  // (the pool is none of the business of an addon's loop, as its work is told in that of the thread)
  const found = sys.poll([event, 1, own === undefined ? sys.poolState() : -1, 1, ...watched.flatMap((h) => [h.fd, h.events])], timeout);
  loop.updateTime();
  if (own === undefined) for (const i of sys.addonsEnd()) completed(i);
  if (typeof found !== 'number') {
    if (found[0] !== 0) onAwake(own);
    watched.forEach((h, i) => { if (found[i + 2] !== 0 && h.active) h.ready(found[i + 2]); });
  }
  if (own !== undefined) for (const who of own.woken) { own.woken.delete(who); callAsync(who); }
  each(kCheck, own);
  for (const next of (own?.closings ?? closings).slice().reverse()) closeOne(next, own);
  turnTimers(own);
}
/** Calls the timers of such a loop that are due: when uv_run() begins with UV_RUN_DEFAULT, and at the end of each turn. */
function turnTimers(own) {
  loop.updateTime();
  const due = [...handles].filter(([, h]) => h.type === kTimer && h.own === own && h.active && h.due <= loop.getLoopTime()).sort(([, a], [, b]) => a.due - b.due);
  for (const [address, h] of due) if (h.active) callTimer(address, h);
}
/** uv_run() in a cleanup hook, as uv_run() of the library: 0 until nothing is left, 1 once, 2 without waiting. Undefined before the end. */
function runAtEnd(mode, stopped) {
  if (!ending) return undefined;
  const alive = () => works() > 0 || isAlive();
  if (mode !== 0) { if (alive()) turn(mode === 1); } else for (turnTimers(); alive() && !stopped();) turn(true);
  return Number(alive());
}

function cleanup() {
  ending = true;
  bare = false;
  for (const [, h] of handles) if (h.timer !== undefined) { timers.clearTimeout(h.timer); h.timer = undefined; }
  for (const i of sys.addonsEnd(true)) completed(i);
  for (;;) {
    // no hook runs before it: it may free what the work uses
    while (works() > 0) turn(true);
    let next;
    try { next = sys.addonCleanup(); } catch { continue; }
    // (closed when all hooks that there are have run, as in Node: they may still use it)
    if (typeof next === 'number' && functions.has(next) && !closings.includes(next)) closings.push(next);
    if (next !== false) continue;
    if (closings.length === 0 && sys.addonsState()[1] === 0) { if (works() === 0) return; } else turn(true);
  }
}

// ---- loading

const kMessage = 'Uncaught Node-API callback exception detected, please run node with option --force-node-api-uncaught-exceptions-policy=true to handle those exceptions properly.';
let prepared = false, cpp, moreUv;
const moreFunctions = () => {
  const parts = { init, setActive, callBare, callLater, handles, loops, isAlive, turn, turnTimers, runAtEnd, kProcess };
  return { __proto__: null, ...require('internal/addons_uv')(parts), ...require('internal/addons_loops')(parts) };
};
/** What the C++ API needs of JavaScript. */
const host = (name, ...args) => (cpp ??= require('internal/addons_v8'))(name, ...args);
function prepare() {
  if (prepared) return;
  prepared = true;
  pool.prepare(); // the size of the pool is read before the first job
  // in the order of HOST_* in src/napi_async.blood
  sys.addonsInit([
    () => { scheduled = true; },
    newWrap,
    (wrap) => { wrap.destroy(); },
    (wrap, self, fn, args) => outermost(() => runIn(wrap, fn, self, args)),
    openScope,
    closeScope,
    uncaught,
    newWrap,
    workQueued,
    workCancelled,
    newFunction,
    refFunction,
    () => getOption('--force-node-api-uncaught-exceptions-policy') === true || (process.emitWarning(kMessage, 'DeprecationWarning', 'DEP0168'), false),
    (name, ...args) => (uv[name.slice(3)] ?? (moreUv ??= moreFunctions())[name.slice(3)])(...args),
    require('internal/process/report').fatal,
    host,
    cleanup,
  ], require('buffer').Buffer.prototype, process.versions.node.split('.').map(Number), getOption('--report-on-fatalerror') === true, threadName());
  if (getOption('--report-on-fatalerror') === true) watchEvents();
}

/** What uv_thread_getname() gives. */
function threadName() {
  const worker = require.loaded['internal/worker']?.exports.state;
  return worker === undefined || worker.isMainThread ? 'node-MainThread' : worker.threadName;
}

/** Calls `use` with a file that the loader of the system can open: a copy for the moment if `filename` is in a virtual file system. */
function onDisk(filename, use) {
  if (!require('internal/vfs/state').hooks?.find(filename)) return use(filename);
  const fs = require('fs'), { basename, join } = require('path'), image = fs.readFileSync(filename);
  const place = fs.mkdtempSync(join(require('os').tmpdir(), 'node-addon-'));
  try {
    const file = join(place, basename(filename));
    fs.writeFileSync(file, image, { mode: 0o700 });
    return use(file);
  } finally { fs.rmSync(place, { recursive: true, force: true }); }
}

/** Loads the addon `filename` into `module.exports`. */
function open(module, filename, flags) {
  if (module?.exports == null) throw new TypeError('Cannot convert undefined or null to object');
  prepare();
  const exports = Object(module.exports), from = module.filename;
  const url = typeof from !== 'string' ? '' : from.startsWith('file:') ? from : require('url').pathToFileURL(from).href;
  const result = onDisk(filename, (file) => sys.addonOpen(file, flags, url, exports, module));
  const state = sys.addonsState();
  if (state[2]) watchEvents(); // for RequestInterrupt()
  if (result === undefined) return;
  if (typeof result === 'string') {
    const err = new Error(result);
    err.code = 'ERR_DLOPEN_FAILED';
    throw err;
  }
  if (result[0] !== exports) module.exports = result[0];
}

module.exports = {
  open, prepare, outermost, host,
  /** Files that a process started now as a thread must not load. */
  /** Callback scopes of the C++ API: `enter` gives whether nothing of the program ran before, which `leave` takes. */
  scopes: { enter() { const before = bare; bare = false; return before; }, leave(before) { bare = before && !ending; } },
};
