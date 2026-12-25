'use strict';
// What the network modules need of perf_hooks, without loading it: observers register here.
const observers = new Set();
/** Whether anyone observes entries of `type`. */
function hasObserver(type) {
  for (const o of observers) if (o._wants(type)) return true;
  return false;
}
function startPerf(target, key, entry) { target[key] = { ...entry, start: require('perf_hooks').performance.now() }; }
function stopPerf(target, key, detail) {
  const entry = target[key];
  if (entry === undefined) return;
  target[key] = undefined;
  const { performance, _createEntry } = require('perf_hooks');
  const e = _createEntry(entry.name, entry.type, entry.start, performance.now() - entry.start, { ...entry.detail, ...detail });
  for (const o of observers) o._add(e);
}
module.exports = { observers, hasObserver, startPerf, stopPerf };
