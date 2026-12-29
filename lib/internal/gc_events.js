'use strict';
// Collections of the garbage collector as events, for PerformanceObserver, v8.GCProfiler and trace events. The engine only
// takes notes while somebody listens (`Vm.collect` in src/node_memory.blood).
const loop = require('internal/loop');
const { getOption } = require('internal/options');

const kRow = 8; // numbers for each collection
const listeners = new Set();
function deliver() {
  const rows = sys.gcLog();
  for (let i = 0; i < rows.length; i += kRow) {
    const [start, duration, kind, used, external, since, usedAfter, externalAfter] = rows.slice(i, i + kRow);
    // the engine has one kind of collection; one that was asked for as a minor one is called what V8 would do then
    const type = kind !== 2 ? 'MarkSweepCompact' : getOption('--minor-ms') ? 'MinorMarkSweep' : 'Scavenge';
    const event = { start, duration, type, forced: kind !== 0, before: [used, external, since], after: [usedAfter, externalAfter, 0] };
    for (const listener of listeners) listener(event);
  }
}
/** Calls `listener` with { start, duration (both in ns), type, forced, before, after } soon after each collection. */
function listen(listener) {
  if (listeners.size === 0) { sys.gcLog(true); loop.addWatcher(deliver); } else deliver();
  listeners.add(listener);
}
function unlisten(listener) {
  if (!listeners.has(listener)) return;
  deliver();
  listeners.delete(listener);
  if (listeners.size === 0) { sys.gcLog(false); loop.removeWatcher(deliver); }
}
// the engine that a snapshot is read into takes no notes yet
require('internal/moment').holds({ renew() { if (listeners.size > 0) sys.gcLog(true); } });
module.exports = { listen, unlisten, deliver };
