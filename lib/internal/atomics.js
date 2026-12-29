'use strict';
// The waits of Atomics.waitAsync (src/waits.blood). As in Node, neither they nor their time limits keep the process alive.
const loop = require('internal/loop');
const take = () => sys.takeWoken();
let event = -1;
/** A wait begins, or without arguments: a notification of this thread has ended one. */
module.exports = function waits(promise, ms) {
  if (promise === undefined) { loop.queueNative(take); return; }
  if (event < 0) loop.watchFd(event = sys.waitsEvent(), 1, take, false);
  // (a timer fires at the end of its millisecond at the earliest, and has a limit of its own)
  if (ms !== Infinity) limit(promise, performanceNow() + ms);
};
require('internal/moment').holds({ forget() { event = -1; } });
const performanceNow = () => sys.hrtime() / 1e6;
function limit(promise, end) {
  const { setUnrefTimeout, TIMEOUT_MAX } = require('internal/timers'), left = end - performanceNow();
  if (left <= 0) sys.waitTimeout(promise); else setUnrefTimeout(() => limit(promise, end), Math.min(Math.ceil(left), TIMEOUT_MAX));
}
