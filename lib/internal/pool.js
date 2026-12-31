'use strict';
// The thread pool (src/pool.blood) as the library uses it: what would hold up the event loop is done by a thread, and its result
// is delivered in the poll phase.
//
// Work comes in calls of native functions, [sys.function, ...arguments]. What takes several of them, or something before or
// after, is a generator that yields such calls and goes on with their results: between them it runs on the main thread and may do as it
// likes. perform() does all of it at once, for the functions that end in Sync. A native function that is not made for a thread
// is called on the main thread, in the poll phase.
const loop = require('internal/loop');
const { late } = require('internal/errors');
const { tracing, asynchronously, fileSpan, beginWork } = require('internal/trace_events');

const waiting = []; // by the number of a job: what gets its result
let busy = 0; // jobs that are not over, those of addons too
let event = -1; // the descriptor that tells of finished jobs
let onAddonWork; // see internal/addons

function prepare() {
  event = sys.poolState();
  // like atoi(): what is no number is 0, and that is taken for 1
  const { UV_THREADPOOL_SIZE: size } = process.env;
  if (size !== undefined) { const n = Number.parseInt(size, 10) || 0; sys.poolInit(n < 0 ? 1024 : n); }
  // known to the kernel before the first job is done, to be told of ahead of what is ready later
  loop.watchFd(event, 1, deliver);
  loop.tellNow();
  loop.restFd(event);
}
function begun() { if (busy++ === 0) loop.watchFd(event, 1, deliver); }
/** The loop has been told that jobs are done. */
function deliver() {
  const done = sys.poolTake(), owners = [];
  // the numbers may be used again by what the first of these start
  for (let i = 0; i < done.length; i += 4) { const n = done[i]; if (n < 0) owners.push(undefined); else { owners.push(waiting[n]); waiting[n] = undefined; } }
  for (let i = 0; i < done.length; i += 4) {
    if (--busy === 0) loop.restFd(event);
    const then = owners[i / 4];
    if (then === undefined) onAddonWork(done[i + 1]); else then(done[i + 1], done[i + 2], done[i + 3]);
  }
}
/** Has a call done; `then(result, start, end)` runs in the poll phase, bare: what is the
 * program's to know goes through endRequest() or endStep() of the loop. `first`: ahead of what waits, for something that has begun. */
function submit(call, then, first = false) {
  if (event < 0) prepare();
  if (tracing.on) ({ call, then } = tracing.writer.traceCall(call, then));
  const n = sys.poolSubmit(first ? 1 : 0, ...call);
  if (n >= 0) { waiting[n] = then; begun(); return; }
  loop.queuePending(() => { const [fn, ...args] = call; then(asynchronously(() => fn(...args))); });
}

/** Does all steps of a generator now. */
function perform(steps) {
  let r = steps.next();
  while (!r.done) { const [fn, ...args] = r.value; r = steps.next(fn(...args)); }
  return r.value;
}

/** Does one call as a request of that provider type; `then(result)` runs in its scope. */
function request(type, call, then, resource) {
  const wrap = loop.beginRequest(type, resource);
  submit(call, (result) => loop.endRequest(wrap, then, result));
}
/** Does the steps of a generator; `done(error, result)` is called in the poll phase, bare. `work` is told when threads were busy with it.
 *  What Node does in one go stays ahead of what waits; `apart` is what takes several requests there. */
function drive(steps, done, work, apart = false) {
  let polling = false;
  const end = (error, result) => { if (polling) done(error, result); else loop.queuePending(done, error, result); };
  const go = (input) => {
    let r;
    // (`late`: also while the first of them runs, since the error is told later)
    late.on = true;
    try { r = steps.next(input); } catch (error) { end(error); return; } finally { late.on = false; }
    if (r.done) { end(undefined, r.value); return; }
    submit(r.value, (result, from, to) => { polling = true; work?.ran(from, to); go(result); }, polling && !apart);
  };
  go();
}
/** The same as one request; `done` runs in its scope. `kind` is what traces call such work. */
function requestSteps(type, steps, done, resource, kind, apart) {
  const wrap = loop.beginRequest(type, resource), work = tracing.on && kind !== undefined ? beginWork(kind) : undefined;
  drive(steps, (error, result) => { work?.over(error === undefined ? 0 : -1); loop.endRequest(wrap, done, error, result); }, work, apart);
}

// ---- operations
//
// An operation is a function that does something at once, like the thunks of fs.js. It may carry what it takes to have a thread
// do it: a call and what to make of the result, or steps.

/** An operation of one native call. */
function once(then, fn, ...args) {
  const op = () => then(fn(...args));
  op.task = [fn, ...args];
  op.finish = then;
  return op;
}
/** An operation of several; `span` is its name in traces, if it has one that covers them. For `apart` see drive(). */
function several(steps, span, apart = false) {
  const op = span === undefined ? () => perform(steps()) : () => fileSpan(span, () => perform(steps()));
  op.steps = steps;
  op.span = span;
  op.apart = apart;
  return op;
}
/** An operation within the steps of another. */
function* within(op) {
  if (op.steps !== undefined) return yield* op.steps();
  if (op.finish !== undefined) return op.finish(yield op.task);
  return op();
}
/** An error of the system that a callback gets has no stack: nothing of the program was running when it came. */
function nowhere() {}
function bare(error) {
  if (error instanceof Error && error.syscall !== undefined && error.errno !== undefined) Error.captureStackTrace(error, nowhere);
  return error;
}
/** Runs an operation for a callback or promise: `done(error, result)`. */
function start(type, op, done) {
  if (op.finish !== undefined) {
    request(type, op.task, (result) => {
      let value;
      late.on = true;
      try { value = op.finish(result); } catch (error) { late.on = false; done(error); return; }
      late.on = false;
      done(undefined, value);
    });
  } else if (op.steps !== undefined) {
    let steps = op.steps();
    if (tracing.on && op.span !== undefined) { const over = tracing.writer.traceSpan(op.span), then = done; steps = tracing.writer.hushed(steps); done = (error, value) => { over(); then(error, value); }; }
    requestSteps(type, steps, done, undefined, undefined, op.apart);
  } else {
    loop.queueRequest(type, () => {
      let value;
      try { value = asynchronously(op); } catch (error) { done(bare(error)); return; }
      done(undefined, value);
    });
  }
}

require('internal/moment').holds({ forget() { event = -1; } });
module.exports = {
  submit, perform, request, drive, requestSteps, once, several, within, start,
  /** Work of an addon was queued; `then` gets the numbers of what is done. */
  addonWork(then) { onAddonWork = then; if (event < 0) prepare(); begun(); },
  addonWorkGone() { if (--busy === 0) loop.restFd(event); },
  // before an addon queues its first work
  prepare() { if (event < 0) prepare(); },
};
