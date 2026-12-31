'use strict';
// The event loop: timers, I/O polling, immediates and close callbacks, in libuv's order.
const { runTicks, runThenTicks, triggerUncaughtException } = require('internal/process/task_queues');

const { AsyncContextFrame } = require('internal/async_context');
const { Queue } = require('internal/queue');

const { AsyncWrap, kOwner, leaveMainScript, hasDestroys, flushDestroys } = require('internal/async_hooks');

const pollers = new Map(); // fd -> { fd, events, callback, ref, last, told, place, rests, leaves }
let refs = 0; // how many of them keep the loop alive
let resting = 0; // and how many are to tell of nothing for now
// A single descriptor is handed to poll() each time. For more the kernel keeps the list (epoll): it tells of those that are ready in the order in which they
// became so, as programs see it in Node, and without a look at all others: thousands of idle connections cost nothing.
const ADD = 1, DELETE = 2, MODIFY = 3;
const EBADF = -9, EINVAL = -22;
let list = -1, kept = -1; // the descriptor of that list, and the same once the list is used
const changed = new Queue(); // descriptors that it has to be told of, before the next wait
const refused = new Set(); // those that it does not take, as files: while there is one, all are for poll()
const pending = new Queue(); // completions of asynchronous operations already performed
const ended = new Queue(); // what a callback for a descriptor has found out: requests that are over
const closing = new Queue();
const { tracing, record, span } = require('internal/trace_events');
const requests = new Set(), handles = new Set(); // what process._getActive…() report
const soon = new Queue(); // see queueNative()
const awake = new Queue(); // wake-ups from other queues; these do not keep the loop alive

let now0 = sys.hrtime();
let loopTime = 0;
let activeHandles = 0;
// What performance.nodeTiming and the event loop histograms report. Times are from sys.hrtime().
const metrics = { origin: now0 - process.uptime() * 1e9, first: require('internal/process').firstNs(), loaded: now0, environment: 0, ready: 0, start: 0, exit: 0, idle: 0, turns: 0, events: 0, waiting: 0 };
metrics.epoch = sys.now() - process.uptime() * 1000; // the origin as a date
// In a worker thread, what its parent may see: [start, idle, waiting since].
metrics.mirror = new Float64Array(3);
const samplers = new Set();
// Replaced by internal/perf_observe: whether a PerformanceObserver wants entries of a type.
metrics.hasObserver = () => false;

const updateTime = () => (loopTime = Math.floor((sys.hrtime() - now0) / 1e6));
updateTime();

/** Runs one callback from the loop, then ticks and microtasks. */
function makeCallback(fn, self, ...args) { runThenTicks(attempt, fn, self, args); }
function attempt(fn, self, args) {
  const prior = AsyncContextFrame.current();
  try { Reflect.apply(fn, self, args); } catch (err) { triggerUncaughtException(err, false); AsyncContextFrame.exchange(prior); }
}

/** The same for the callback of a descriptor, without a list for its one argument. */
function attemptReady(callback, events) {
  const prior = AsyncContextFrame.current();
  try { callback(events); } catch (err) { triggerUncaughtException(err, false); AsyncContextFrame.exchange(prior); }
}

/** Runs a callback of a handle or request in its async scope, then ticks and microtasks. False if one of these threw. */
function makeCallbackIn(wrap, fn, self, ...args) { return runThenTicks(attemptIn, wrap, fn, self, args); }
function attemptIn(wrap, fn, self, args) {
  const prior = AsyncContextFrame.current();
  try { wrap.run(fn, self, args); } catch (err) { triggerUncaughtException(err, false); AsyncContextFrame.exchange(prior); }
}

/** The same for the bytes that a stream has read: a function of ours with two arguments. */
function tellIn(wrap, fn, self, a, b) { runThenTicks(attemptTell, wrap, fn, self, a, b); }
function attemptTell(wrap, fn, self, a, b) {
  const prior = AsyncContextFrame.current();
  try { wrap.tell(fn, self, a, b); } catch (err) { triggerUncaughtException(err, false); AsyncContextFrame.exchange(prior); }
}

/** Queues `fn` for the next poll phase as the completion of a request of that provider type. */
function queueRequest(type, fn, resource) { startRequest(type, resource)(fn); }
/** Begins a request that takes a while. The function returned completes it: it queues what to run then. */
function startRequest(type, resource) {
  const wrap = beginRequest(type, resource);
  return (fn) => { completeRequest(wrap, fn); };
}
/** Begins a request. One of the next two ends it: for a callback for a descriptor, right after that, or in the next poll phase. */
function beginRequest(type, resource) {
  const wrap = new AsyncWrap(type, resource);
  // Node does not count work for the thread pool that is not about files
  if (!type.endsWith('REQUEST')) requests.add(wrap);
  return wrap;
}
function runRequest(wrap, fn, ...args) { requests.delete(wrap); try { wrap.run(fn, undefined, args); } finally { wrap.destroy(); } }
function endRequest(wrap, fn, ...args) { ended.add(runRequest, [wrap, fn, ...args]); }
/** The same for one of several callbacks of a wrap. */
function endStep(wrap, fn) { ended.add(runStep, [wrap, fn]); }
function runStep(wrap, fn) { wrap.run(fn); }
function completeRequest(wrap, fn, ...args) { pending.add(runRequest, [wrap, fn, ...args]); }

/** Queues `fn` for the next poll phase, to run in the scope of an existing wrap. */
function queueIn(wrap, fn) { pending.add(() => wrap.run(fn), []); }

/** Queues `fn` for the next poll phase; keeps the loop alive until then. */
/** What a stream has done without waiting: told after descriptors were looked at in this turn, or at the start of the next, as libuv does. */
const fed = new Queue();
const feed = (fn) => { fed.add(fn); };
const runFed = () => { for (let e = fed.take(); e !== null; e = e.next) makeCallback(e.item, undefined); };
function queuePending(fn, ...args) {
  const frame = AsyncContextFrame.current();
  if (frame === undefined) { pending.add(fn, args); return; }
  pending.add(() => { const prior = AsyncContextFrame.exchange(frame); try { fn(...args); } catch (err) { triggerUncaughtException(err, false); } finally { AsyncContextFrame.exchange(prior); } }, []);
}

/** Watches a descriptor. events: POLLIN 1, POLLOUT 4. What is `last` comes after the others of its turn: messages of other processes with
 * 1, as what they wrote before is told first, then signals with 2, and the ends of children with 4: ctrl-c is for both, and a child that it ends does so later. */
function watchFd(fd, events, callback, ref = true, last = 0) {
  if (events === 0) { pauseFd(fd); return; }
  plan = undefined;
  const before = pollers.get(fd), told = before === undefined ? 0 : before.told;
  if (before !== undefined) { if (before.ref) refs--; if (before.rests) resting--; }
  if (ref) refs++;
  const place = before === undefined ? ++places : before.place;
  pollers.set(fd, { fd, events, callback, ref, last, told, place, rests: false, leaves: false });
  if (kept >= 0) { if (told !== events) changed.add(fd); } else if (pollers.size > 1) keepList();
}
/** To be called before the descriptor is closed: the kernel would go on telling of it if another process has it too. */
function unwatchFd(fd) {
  const p = pollers.get(fd);
  if (p === undefined) return false;
  plan = undefined;
  if (p.ref) refs--;
  if (p.rests) resting--;
  if (p.told !== 0) sys.epollSet(kept, DELETE, fd, 0);
  if (refused.size > 0) refused.delete(fd);
  return pollers.delete(fd);
}
/** Nothing is ready with a descriptor until watchFd() is called for it again. It stays in the kernel's list, and so in its place among those that are ready. */
function restFd(fd, leaves = false) {
  const p = pollers.get(fd);
  if (p === undefined || p.rests) return;
  plan = undefined;
  if (p.ref) { refs--; p.ref = false; }
  p.rests = true;
  p.leaves = leaves;
  resting++;
}
/** The same where something may be ready, and nobody wants to know, as with a stream that is not read from. If the kernel tells of it nevertheless, it leaves the list (`tellReady`), as in libuv. */
function pauseFd(fd) { if (refused.has(fd)) unwatchFd(fd); else restFd(fd, true); }
const isWatched = (fd) => pollers.get(fd)?.rests === false;
/** Before the program runs, as in libuv: one that counts its descriptors is not to find another one later. */
function openList() { if (list < 0) list = sys.epollSet(-1, 0, 0, 0); }
function keepList() {
  openList();
  if (list < 0) return;
  kept = list;
  for (const fd of pollers.keys()) changed.add(fd);
}
/** The program has closed the list, which it took for a descriptor of its own: its number may stand for something else now. */
function renewList() {
  list = kept = -1;
  for (const p of pollers.values()) p.told = 0;
  keepList();
}
function tellChanges() {
  for (let e = changed.take(); e !== null; e = e.next) {
    const fd = e.item, p = pollers.get(fd);
    if (p === undefined || p.told === p.events || (p.leaves && p.told === 0)) continue;
    if (sys.epollSet(kept, p.told === 0 ? ADD : MODIFY, fd, p.events) === 0) p.told = p.events; else refused.add(fd);
  }
}
const tellNow = () => { if (kept >= 0) tellChanges(); };
let places = 0; // counts those that are watched
let plan; // of `pollers`, for the calls of poll() until something changes: { fds, entries }
/** For --trace-sync-io: says that a synchronous call was made, once `module.exports.traceSync` is set. */
function noteSync() {
  const trace = {};
  Error.captureStackTrace(trace, noteSync);
  sys.rawDebug(`(node:${process.pid}) WARNING: Detected use of sync API${trace.stack.slice(trace.stack.indexOf('\n'))}\n`);
}
/** Runs `fn` as soon as reading from `fd` would not wait. */
function whenReadable(fd, fn) {
  const ready = sys.poll([fd, 1], 0);
  if (typeof ready === 'number' || ready[0] !== 0 || isWatched(fd)) { fn(); return; }
  watchFd(fd, 1, () => { unwatchFd(fd); fn(); });
}
let together; // a list while closeTogether() runs
/** Queues `fn` for the end of the turn. What is queued last runs first, as libuv does with the handles that a turn closes. */
const queueClose = (fn, ...args) => { if (together !== undefined) together.add(fn, args); else closing.add(fn, args); };
/** What `fn` queues for the end of the turn keeps its order there: a handle and its requests. */
function closeTogether(fn) {
  const before = together, mine = together = new Queue();
  try { fn(); } finally { together = before; }
  if (mine.waiting) (before ?? closing).add(mine, []);
}
/** Queues `fn` to run after the poll phase, ahead of immediates and unseen by hooks. It keeps the loop alive until then. What is queued by one that runs follows at once. */
const queueNative = (fn) => { soon.add(fn); };
function runNative() {
  while (soon.waiting) for (let e = soon.take(); e !== null; e = e.next) makeCallback(e.item);
}

let watchdog; // of --process-timeout
let watchers = []; // called in each turn, before it waits: they look at what the engine noted (internal/gc_events, internal/profile_log)
let endWorkers; // stops the threads that run (internal/worker)
let timers;
let addons; // what native addons want of the loop (internal/addons)
function loopAlive() {
  timers ??= require('internal/timers');
  if (pending.waiting || ended.waiting || fed.waiting || closing.waiting || soon.waiting || activeHandles > 0 || timers.hasRefTimers() || timers.hasRefImmediates()) return true;
  if (addons !== undefined && addons.due()) return true;
  return refs > 0;
}

/** Waits for descriptors, or without a list for those that the kernel knows; time spent here that the loop asked for counts as idle. */
let nudged = false; // something interrupted the loop itself and left microtasks: it must not sleep on them
function poll(fds, timeout) {
  const before = sys.hrtime(), { mirror } = metrics;
  if (timeout !== 0) mirror[2] = before;
  const ms = Math.min(timeout, 2147483647);
  const res = fds === undefined ? sys.epollWait(kept, nudged ? 0 : ms) : sys.poll(fds, nudged ? 0 : ms);
  const after = sys.hrtime();
  if (timeout !== 0) { metrics.idle += after - before; mirror[2] = 0; mirror[1] = metrics.idle; }
  for (const sample of samplers) sample(before, after, timeout);
  updateTime();
  return res;
}

/** Time spent working and waiting since a loop began, since `util1`, or between two results. */
function utilization([start, idle, since], util1, util2) {
  if (start === 0) return { idle: 0, active: 0, utilization: 0 };
  const share = (idle, active) => ({ idle, active, utilization: active / (idle + active) });
  if (util2) return share(util1.idle - util2.idle, util1.active - util2.active);
  const now = sys.hrtime();
  idle = (idle + (since === 0 ? 0 : now - since)) / 1e6;
  const active = (now - start) / 1e6 - idle;
  return util1 ? share(idle - util1.idle, active - util1.active) : share(idle, active);
}

/** Calls `record` with the length of each turn in nanoseconds, waiting left out; returns a stop function. */
function onIteration(record) {
  let last = sys.hrtime();
  const sample = (before, after, timeout) => {
    record(before - last + (timeout >= 0 ? Math.max(0, after - before - timeout * 1e6) : 0));
    last = after;
  };
  samplers.add(sample);
  return () => samplers.delete(sample);
}

/** A busy loop looks at descriptor `fd` once in a millisecond only, if there is no other: that spares it a system call in each turn. */
function pollSeldom(fd) { pollers.get(seldom = fd).seldom = true; }
let seldom, polledAt = -1;
function makePlan() {
  const entries = [...pollersThat(0), ...pollersThat(1), ...pollersThat(2), ...pollersThat(4)].sort((a, b) => a.last - b.last || a.place - b.place);
  return { fds: [...asked(entries)], entries };
}
// (not `filter` and `flatMap`, which ask for the constructor that a program may have put on Array.prototype)
function* pollersThat(last) { for (const p of pollers.values()) if (p.last === last && !p.rests) yield p; }
function* asked(entries) { for (const p of entries) { yield p.fd; yield p.events; } }
function runQueue(queue) { for (let e = queue.take(); e !== null; e = e.next) if (e.item instanceof Queue) runQueue(e.item); else makeCallback(e.item, undefined, ...e.args); }
function wakeAll() {
  let all = [];
  for (let e = awake.take(); e !== null; e = e.next) all = [...all, e];
  for (const { item } of all.sort((a, b) => a.args - b.args)) item();
}
function pollPhase() {
  runFed();
  pending.addAll(ended);
  if (pending.waiting) {
    runQueue(pending);
    pending.addAll(ended);
  }
  if (awake.waiting) wakeAll();
  timers.collectFinalizers();
  if (watchers.length > 0) for (const look of watchers) look();
  if (addons !== undefined) addons.beforePoll();
  let timeout = 0;
  if ((addons === undefined || !(addons.busy() || addons.due())) && !pending.waiting && !fed.waiting && !closing.waiting && !soon.waiting && !awake.waiting && !timers.hasImmediates() && !hasDestroys() && !timers.hasFinalizers() && loopAlive()) {
    const next = timers.nextExpiry();
    updateTime();
    timeout = next === undefined ? -1 : Math.max(0, next - loopTime);
  }
  if (watchdog !== undefined) { const left = watchdog.remaining(); if (timeout === -1 || timeout > left) timeout = left; }
  if (pollers.size === resting) {
    if (timeout > 0 || samplers.size > 0) poll([], Math.max(0, timeout)); else updateTime();
    return;
  }
  if (timeout === 0 && pollers.size - resting === 1 && samplers.size === 0 && pollers.get(seldom)?.seldom) {
    if (loopTime === polledAt) return updateTime();
    polledAt = loopTime;
  }
  if (changed.waiting) tellChanges();
  if (kept >= 0 && refused.size === 0) {
    const res = poll(undefined, timeout);
    if (typeof res === 'number') { if (res === EBADF || res === EINVAL) renewList(); return; }
    // [descriptor, events, ...]; whose they are is settled before the first callback, which may close some and open others
    let late = 0;
    for (let i = 0; i < res.length; i += 2) { const p = res[i] = pollers.get(res[i]); if (p !== undefined && p.last > 0) late |= p.last; }
    for (let i = 0; i < res.length; i += 2) if (late === 0 || !(res[i]?.last > 0)) tellReady(res[i], res[i + 1], timeout);
    for (let last = 1; last <= 4; last *= 2) if ((late & last) !== 0) for (let i = 0; i < res.length; i += 2) if (res[i]?.last === last) tellReady(res[i], res[i + 1], timeout);
    return;
  }
  const { fds, entries } = plan ??= makePlan();
  const res = poll(fds, timeout);
  if (typeof res === 'number') return;
  for (let i = 0; i < res.length; i++) if (res[i] !== 0) tellReady(entries[i], res[i], timeout);
}
function tellReady(p, events, timeout) {
  if (p === undefined || pollers.get(p.fd) !== p) return;
  if (p.leaves) { unwatchFd(p.fd); return; }
  metrics.events++;
  if (timeout === 0) metrics.waiting++;
  runThenTicks(attemptReady, p.callback, events);
  // here and not there, so that the stack traces of a program have room for its own functions
  while (ended.waiting) runQueue(ended);
}

function runTimers() {
  updateTime();
  if (tracing.on && timers.nextExpiry() <= loopTime) span('node.environment', 'RunTimers', () => timers.processTimers.call(process, loopTime)); else timers.processTimers.call(process, loopTime);
}
/** A turn as for uv_run() with UV_RUN_ONCE or UV_RUN_NOWAIT, whose timers come first. */
function runLoopOnce() {
  timers ??= require('internal/timers'); // (an addon may call uv_run() before the main script has ended)
  runTimers();
  runTurn();
}
function runTurn() {
  metrics.turns++;
  pollPhase();
  for (let i = 0; i < 8 && fed.waiting; i++) runFed();
  if (nudged) { nudged = false; makeCallback(() => {}); }
  if (addons !== undefined) addons.afterPoll();
  if (soon.waiting) runNative();
  if (tracing.on) {
    span('node.environment', 'CheckImmediate', () => Reflect.apply(timers.processImmediate, process, []));
    span('node.environment', 'RunAndClearNativeImmediates', flushDestroys);
  } else Reflect.apply(timers.processImmediate, process, []);
  closePhase();
  updateTime();
}
function closePhase() {
  const all = [];
  for (let e = closing.take(); e !== null; e = e.next) all.push(e);
  while (all.length > 0) { const { item, args } = all.pop(); if (item instanceof Queue) runQueue(item); else makeCallback(item, undefined, ...args); }
}

const names = {
  __proto__: null, TCPWRAP: 'TCPSocketWrap', TCPSERVERWRAP: 'TCPServerWrap', PIPEWRAP: 'PipeWrap', PIPESERVERWRAP: 'PipeWrap', TTYWRAP: 'TTYWrap', UDPWRAP: 'UDPWrap', PROCESSWRAP: 'ProcessWrap',
  SIGNALWRAP: 'SignalWrap', FSEVENTWRAP: 'FSEventWrap', STATWATCHER: 'StatWatcher', FSREQCALLBACK: 'FSReqCallback', FSREQPROMISE: 'FSReqPromise', GETADDRINFOREQWRAP: 'GetAddrInfoReqWrap', MESSAGEPORT: 'MessagePort', TCPCONNECTWRAP: 'TCPConnectWrap', PIPECONNECTWRAP: 'PipeConnectWrap',
};
const nameOf = (wrap) => names[wrap.type] ?? wrap.type;
const ports = new Map(); // the message ports that are waited for, by their wraps
const activeHandlesOf = () => [...[...handles].filter((h) => h.hasRef()), ...[...ports].map(([wrap, owner]) => ({ wrap, [kOwner]: owner }))];
/** The kinds of things that keep the process alive now. */
function activeInfo() {
  const { timeouts, immediates } = require('internal/timers').activeCounts();
  return [...[...requests].map(nameOf), ...activeHandlesOf().map((h) => nameOf(h.wrap)), ...Array(timeouts).fill('Timeout'), ...Array(immediates).fill('Immediate')];
}

/** Runs until nothing is left to do, then 'beforeExit' and 'exit'. */
function run() {
  timers ??= require('internal/timers');
  leaveMainScript();
  AsyncContextFrame.exchange(undefined); // what the script has entered ends with it, and what callbacks left behind is not for the last events
  runTicks();
  record('I', 'node.bootstrap', 'loopStart');
  metrics.mirror[0] = metrics.start ||= sys.hrtime();
  do {
    for (;;) {
      // timers end a turn: if nothing is left after them, what has just happened to something that is not waited for goes unseen, as in Node
      if (loopAlive()) { runTimers(); do { runTurn(); runTimers(); } while (loopAlive()); }
      timers.collectFinalizers(); // those of the last turn
      if (!timers.hasFinalizers()) break;
      Reflect.apply(timers.processImmediate, process, []);
    }
    flushDestroys();
    AsyncContextFrame.exchange(undefined);
    span('node.environment', 'BeforeExit', () => makeCallback(process.emit, process, 'beforeExit', process.exitCode || 0));
  } while (loopAlive());
  AsyncContextFrame.exchange(undefined);
  record('I', 'node.bootstrap', 'loopExit');
  metrics.exit = sys.hrtime();
}

/** In a heap that goes on elsewhere the clock goes on where it stopped, for the timers there are. */
function setClock() {
  const now = sys.hrtime(), up = process.uptime() * 1000;
  now0 = now - loopTime * 1e6;
  Object.assign(metrics, { origin: now - up * 1e6, first: require('internal/process').firstNs(), loaded: now, epoch: sys.now() - up });
}
require('internal/moment').holds({
  forget() { pollers.clear(); refused.clear(); changed.take(); refs = resting = 0; list = kept = -1; plan = undefined; Object.assign(metrics, { origin: 0, first: 0, loaded: 0, environment: 0, ready: 0, start: 0, exit: 0, idle: 0, turns: 0, events: 0, waiting: 0, epoch: 0 }); metrics.mirror.fill(0); now0 = loopTime = 0; },
  renew: setClock,
});
sys.setStackFloor(makeCallback, runLoopOnce, runTurn, runTimers, run);
// Traces end where the loop calls something, as in Node, whose loop is not JavaScript.
sys.hideFrames(attempt, attemptReady, attemptIn, attemptTell, runRequest, runStep, AsyncWrap.prototype.run, AsyncWrap.prototype.tell);
sys.onWaits((promise, ms) => require('internal/atomics')(promise, ms));
module.exports = {
  reporters: [attempt, attemptReady, attemptTell, attemptIn], // catch what a program throws only to report it: no handlers for a debugger
  nudge() { nudged = true; },
  wake: (fn, order = 0) => { awake.add(fn, order); },
  run, openList, pollSeldom, makeCallback, makeCallbackIn, tellIn, attemptIn, feed, queuePending, queueRequest, startRequest, beginRequest, endRequest, endStep, completeRequest, queueIn, watchFd, unwatchFd, restFd, tellNow, whenReadable, noteSync, queueClose, closeTogether, queueNative, updateTime, getLoopTime: () => loopTime,
  setAddons(a) { addons = a; }, endAddons() { if (addons !== undefined) addons.cleanup(); }, turnForAddons() { pollPhase(); closePhase(); },
  /** The process ends: its threads go first, and it waits for them, as an addon or a file they write to may be in the middle of something. */
  endThreads() { watchdog?.stopping(); endWorkers?.(); }, setThreads(end) { endWorkers = end; },
  addActive: (n) => { activeHandles += n; }, runLoopOnce, loopAlive, setWatchdog(w) { watchdog = w; }, addWatcher(look) { watchers = [...watchers, look]; }, removeWatcher(look) { watchers = watchers.filter((w) => w !== look); }, nameOf, isWatched, requests, handles, activeInfo, activeHandlesOf, ports, metrics, onIteration, utilization,
};
