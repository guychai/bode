'use strict';
// The event loop: timers, I/O polling, immediates and close callbacks, in libuv's order.
const { processTicksAndRejections, runThenTicks, triggerUncaughtException } = require('internal/task_queues');

const { AsyncContextFrame } = require('internal/async_context');

const { AsyncWrap, clearAsyncIdStack, hasDestroys, flushDestroys } = require('internal/async_hooks');

const pollers = new Map(); // fd -> { events, callback, ref }
const pending = []; // completions of asynchronous operations already performed
const closing = [];
const { tracing, record, span } = require('internal/trace_events');
const requests = new Set(), handles = new Set(); // what process._getActive…() report
const awake = []; // wake-ups from other queues; these do not keep the loop alive

const now0 = sys.hrtime();
let loopTime = 0;
let activeHandles = 0;

const updateTime = () => (loopTime = Math.floor((sys.hrtime() - now0) / 1e6));
updateTime();

/** Runs one callback from the loop, then ticks and microtasks. */
function makeCallback(fn, self, ...args) { runThenTicks(attempt, fn, self, args); }
function attempt(fn, self, args) {
  const prior = AsyncContextFrame.current();
  try { Reflect.apply(fn, self, args); } catch (err) { triggerUncaughtException(err, false); AsyncContextFrame.exchange(prior); }
}

/** Runs a callback of a handle or request in its async scope, then ticks and microtasks. */
function makeCallbackIn(wrap, fn, self, ...args) { runThenTicks(attemptIn, wrap, fn, self, args); }
function attemptIn(wrap, fn, self, args) {
  const prior = AsyncContextFrame.current();
  try { wrap.run(fn, self, args); } catch (err) { triggerUncaughtException(err, false); AsyncContextFrame.exchange(prior); }
}

/** Queues `fn` for the next poll phase as the completion of a request of that provider type. */
function queueRequest(type, fn, resource) { startRequest(type, resource)(fn); }
/** Begins a request that takes a while. The function returned completes it: it queues what to run then. */
function startRequest(type, resource) {
  const wrap = new AsyncWrap(type, resource);
  requests.add(wrap);
  return (fn) => { pending.push(() => { requests.delete(wrap); try { wrap.run(fn); } finally { wrap.destroy(); } }, []); };
}

/** Queues `fn` for the next poll phase, to run in the scope of an existing wrap. */
function queueIn(wrap, fn) { pending.push(() => wrap.run(fn), []); }

/** Queues `fn` for the next poll phase; keeps the loop alive until then. */
function queuePending(fn, ...args) {
  const frame = AsyncContextFrame.current();
  if (frame === undefined) { pending.push(fn, args); return; }
  pending.push(() => { const prior = AsyncContextFrame.exchange(frame); try { fn(...args); } catch (err) { triggerUncaughtException(err, false); } finally { AsyncContextFrame.exchange(prior); } }, []);
}

/** Watches a descriptor. events: POLLIN 1, POLLOUT 4. */
function watchFd(fd, events, callback, ref = true) {
  if (events === 0) { pollers.delete(fd); return; }
  pollers.set(fd, { events, callback, ref });
}
const unwatchFd = (fd) => pollers.delete(fd);
const queueClose = (fn, ...args) => closing.push(fn, args);

let watchdog; // of --process-timeout
let timers;
function loopAlive() {
  timers ??= require('internal/timers');
  if (pending.length > 0 || closing.length > 0 || activeHandles > 0 || timers.hasRefTimers() || timers.hasRefImmediates()) return true;
  for (const p of pollers.values()) if (p.ref) return true;
  return false;
}

function pollPhase() {
  if (pending.length > 0) {
    const batch = pending.splice(0);
    for (let i = 0; i < batch.length; i += 2) makeCallback(batch[i], undefined, ...batch[i + 1]);
  }
  if (awake.length > 0) for (const w of awake.splice(0).sort((a, b) => a.order - b.order)) w.fn();
  timers.collectFinalizers();
  let timeout = 0;
  if (pending.length === 0 && closing.length === 0 && awake.length === 0 && !timers.hasImmediates() && !hasDestroys() && !timers.hasFinalizers() && loopAlive()) {
    const next = timers.nextExpiry();
    updateTime();
    timeout = next === undefined ? -1 : Math.max(0, next - loopTime);
  }
  if (watchdog !== undefined) { const left = watchdog.remaining(); if (timeout === -1 || timeout > left) timeout = left; }
  if (pollers.size === 0) {
    if (timeout > 0) sys.poll([], Math.min(timeout, 2147483647));
    updateTime();
    return;
  }
  const fds = [], entries = [];
  for (const [fd, p] of pollers) { fds.push(fd, p.events); entries.push(fd, p); }
  const res = sys.poll(fds, Math.min(timeout, 2147483647));
  updateTime();
  if (typeof res === 'number') return;
  for (let i = 0; i < res.length; i++) {
    if (res[i] !== 0 && pollers.get(entries[i * 2]) === entries[i * 2 + 1]) makeCallback(entries[i * 2 + 1].callback, undefined, res[i]);
  }
}

function runLoopOnce() {
  updateTime();
  if (tracing.on && timers.nextExpiry() <= loopTime) span('node.environment', 'RunTimers', () => timers.processTimers(loopTime)); else timers.processTimers(loopTime);
  pollPhase();
  if (tracing.on) {
    span('node.environment', 'CheckImmediate', () => Reflect.apply(timers.processImmediate, process, []));
    span('node.environment', 'RunAndClearNativeImmediates', flushDestroys);
  } else Reflect.apply(timers.processImmediate, process, []);
  if (closing.length > 0) {
    const batch = closing.splice(0);
    for (let i = 0; i < batch.length; i += 2) makeCallback(batch[i], undefined, ...batch[i + 1]);
  }
  updateTime();
}

const names = {
  __proto__: null, TCPWRAP: 'TCPSocketWrap', TCPSERVERWRAP: 'TCPServerWrap', PIPEWRAP: 'PipeWrap', PIPESERVERWRAP: 'PipeWrap', TTYWRAP: 'TTYWrap', UDPWRAP: 'UDPWrap', PROCESSWRAP: 'ProcessWrap',
  SIGNALWRAP: 'SignalWrap', FSEVENTWRAP: 'FSEventWrap', STATWATCHER: 'StatWatcher', FSREQCALLBACK: 'FSReqCallback', FSREQPROMISE: 'FSReqPromise', GETADDRINFOREQWRAP: 'GetAddrInfoReqWrap', TCPCONNECTWRAP: 'TCPConnectWrap', PIPECONNECTWRAP: 'PipeConnectWrap',
};
const nameOf = (wrap) => names[wrap.type] ?? wrap.type;
const activeHandlesOf = () => [...handles].filter((h) => h.hasRef());
/** The kinds of things that keep the process alive now. */
function activeInfo() {
  const { timeouts, immediates } = require('internal/timers').activeCounts();
  return [...[...requests].map(nameOf), ...activeHandlesOf().map((h) => nameOf(h.wrap)), ...Array(timeouts).fill('Timeout'), ...Array(immediates).fill('Immediate')];
}

/** Runs until nothing is left to do, then 'beforeExit' and 'exit'. */
function run() {
  timers ??= require('internal/timers');
  clearAsyncIdStack();
  Reflect.apply(processTicksAndRejections, process, []);
  record('I', 'node.bootstrap', 'loopStart');
  do {
    while (loopAlive()) runLoopOnce();
    flushDestroys();
    span('node.environment', 'BeforeExit', () => makeCallback(() => process.emit('beforeExit', process.exitCode || 0)));
  } while (loopAlive());
  record('I', 'node.bootstrap', 'loopExit');
}

sys.setStackFloor(makeCallback, runLoopOnce, run);
module.exports = {
  wake: (fn, order = 0) => { awake.push({ fn, order }); },
  run, makeCallback, makeCallbackIn, queuePending, queueRequest, startRequest, queueIn, watchFd, unwatchFd, queueClose, updateTime, getLoopTime: () => loopTime,
  addActive: (n) => { activeHandles += n; }, runLoopOnce, loopAlive, setWatchdog(w) { watchdog = w; }, nameOf, pollers, requests, handles, activeInfo, activeHandlesOf,
};
