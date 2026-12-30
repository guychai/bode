'use strict';
// What the modules that report trace events need. While nothing is traced only `tracing.on` is
// looked at; internal/trace_writer does the work once something is.
const tracing = { on: false, writer: undefined, asynchronous: false };
const ch = (c) => c.charCodeAt(0);
const kAsyncBegin = ch('b'), kAsyncEnd = ch('e'), kSyncBegin = ch('B'), kSyncEnd = ch('E'), kTraceCount = ch('C'), kTraceInstant = ch('n');

/** Whether one of the comma-separated categories is recorded. */
function isTraceCategoryEnabled(category) { return tracing.on && tracing.writer.isEnabled(`${category}`); }
/** Records an event; `phase` is a character code. */
function trace(phase, category, name, id, data) {
  if (!isTraceCategoryEnabled(category)) return;
  tracing.writer.emit(String.fromCharCode(phase), `${category}`, `${name}`, id === undefined ? 0 : id, data === undefined ? {} : { data });
}
/** `node.fs.sync` is recorded as `node,node.fs,node.fs.sync`. */
const expand = (name) => { const parts = name.split('.'); return parts.map((_, i) => parts.slice(0, i + 1).join('.')).join(','); };
/** An event of the runtime itself: `args` are as they appear in the file. */
function record(phase, category, name, id = undefined, args = {}) {
  if (!tracing.on) return;
  const all = expand(category);
  if (tracing.writer.isEnabled(all)) tracing.writer.emit(phase, all, name, id, args);
}
/** Runs `fn`, which is one event with its duration. */
function span(category, name, fn, args = {}) {
  if (!tracing.on) return fn();
  const start = sys.hrtime();
  try { return fn(); } finally { if (tracing.on) tracing.writer.emitPast(expand(category), name, start, sys.hrtime() - start, args); }
}
sys.hideFrames(span);
/** Runs the system calls of a callback or promise operation, which count as asynchronous ones. */
function asynchronously(fn) {
  if (!tracing.on) return fn();
  const before = tracing.asynchronous;
  tracing.asynchronous = true;
  try { return fn(); } finally { tracing.asynchronous = before; }
}
/** An operation on files made of several system calls. */
function fileSpan(name, fn) {
  if (!tracing.on) return fn();
  return tracing.writer.fileOperation(name, fn);
}
let nextId = 0;
/** What Node calls work of its thread pool: `ran` is told when a thread was busy with it, in nanoseconds, and `over` how it ended. */
function beginWork(kind) {
  const id = ++nextId;
  record('b', 'node.threadpoolwork.async', kind, id);
  return {
    ran(from, to) { if (from > 0 && tracing.on) tracing.writer.recordPast(expand('node.threadpoolwork.sync'), kind, from, to); },
    over(status) { record('e', 'node.threadpoolwork.async', kind, id, { result: status }); },
  };
}
module.exports = {
  tracing, beginWork, trace, isTraceCategoryEnabled, record, span, asynchronously, fileSpan,
  categoryEnabledChecker: (category) => () => isTraceCategoryEnabled(category), kAsyncBegin, kAsyncEnd, kSyncBegin, kSyncEnd, kTraceCount, kTraceInstant,
  /** Begins an event that lasts; `target[key]` holds what traceEnd() needs. */
  traceBegin(target, key, category, name, args) { target[key] = { category, name, id: ++nextId }; record('b', category, name, nextId, args); },
  traceEnd(target, key, args) {
    const event = target[key];
    if (event === undefined) return;
    target[key] = undefined;
    record('e', event.category, event.name, event.id, args);
  },
};
