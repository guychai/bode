'use strict';
// The event loop: timers, I/O polling, immediates and close callbacks, in libuv's order.
const { processTicksAndRejections, triggerUncaughtException } = require('internal/task_queues');

const { AsyncContextFrame } = require('internal/async_context');

const pollers = new Map(); // fd -> { events, callback, ref }
const pending = []; // completions of asynchronous operations already performed
const closing = [];
const awake = []; // wake-ups from other queues; these do not keep the loop alive

const now0 = sys.hrtime();
let loopTime = 0;
let activeHandles = 0;

const updateTime = () => (loopTime = Math.floor((sys.hrtime() - now0) / 1e6));
updateTime();

/** Runs one callback from the loop, then ticks and microtasks. */
function makeCallback(fn, self, ...args) {
  try { Reflect.apply(fn, self, args); } catch (err) { triggerUncaughtException(err, false); }
  Reflect.apply(processTicksAndRejections, process, []);
}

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
  let timeout = 0;
  if (pending.length === 0 && closing.length === 0 && awake.length === 0 && !timers.hasImmediates() && loopAlive()) {
    const next = timers.nextExpiry();
    updateTime();
    timeout = next === undefined ? -1 : Math.max(0, next - loopTime);
  }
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
  timers.processTimers(loopTime);
  pollPhase();
  Reflect.apply(timers.processImmediate, process, []);
  if (closing.length > 0) {
    const batch = closing.splice(0);
    for (let i = 0; i < batch.length; i += 2) makeCallback(batch[i], undefined, ...batch[i + 1]);
  }
  updateTime();
}

/** Runs until nothing is left to do, then 'beforeExit' and 'exit'. */
function run() {
  timers ??= require('internal/timers');
  Reflect.apply(processTicksAndRejections, process, []);
  do {
    while (loopAlive()) runLoopOnce();
    makeCallback(() => process.emit('beforeExit', process.exitCode || 0));
  } while (loopAlive());
}

sys.setStackFloor(makeCallback, runLoopOnce, run);
module.exports = {
  wake: (fn, order = 0) => { awake.push({ fn, order }); },
  run, makeCallback, queuePending, watchFd, unwatchFd, queueClose, updateTime, getLoopTime: () => loopTime,
  addActive: (n) => { activeHandles += n; }, runLoopOnce, loopAlive, pollers,
};
