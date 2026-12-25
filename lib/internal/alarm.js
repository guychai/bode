'use strict';
// Several alarms over the one that the engine has. An alarm interrupts JavaScript that runs for long: its
// function is called from within whatever runs when the time has come.
const alarms = new Map(); // name -> { at, fn }

function arm() {
  let next = Infinity;
  for (const { at } of alarms.values()) next = Math.min(next, at);
  if (next === Infinity) sys.setAlarm(0, undefined); else sys.setAlarm(Math.max(1, next - sys.hrtime() / 1e6), ring);
}
function ring() {
  const now = sys.hrtime() / 1e6, due = [...alarms].filter(([, a]) => a.at <= now + 0.5);
  for (const [name] of due) alarms.delete(name);
  if (alarms.size > 0) arm();
  for (const [, { fn }] of due) fn();
}
sys.hideFrames?.(ring);
/** Calls `fn` in `ms` milliseconds, once; undefined for `fn` cancels. */
function setAlarm(name, ms, fn) {
  if (fn === undefined) { if (!alarms.delete(name)) return; } else alarms.set(name, { at: sys.hrtime() / 1e6 + ms, fn });
  arm();
}
module.exports = { setAlarm };
