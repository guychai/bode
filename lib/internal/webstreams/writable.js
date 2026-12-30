'use strict';
// WritableStream, its writer and its controller.
//
// stream state: { self, state, error, controller, writer, closed, backpressure, requests, inFlightWrite,
//   closeRequest, inFlightClose, abortRequest }; writer state: { self, stream, closed, ready };
// controller state: { self, stream, queue, total, hwm, size, started, write, close, abort, sink, abortController }.
const { codes: { ERR_ILLEGAL_CONSTRUCTOR, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE } } = require('internal/errors');
const { validateObject, validateFunction } = require('internal/validators');
const { customInspectSymbol, kEmptyObject } = require('internal/util');
const { kIsErrored, kIsWritable, kIsClosedPromise, kControllerErrorFunction } = require('internal/streams/utils');
const { markTransferMode, kTransfer, kTransferList, kDeserialize } = require('internal/worker/js_transferable');
const { queueMicrotask } = require('internal/process/task_queues');
const { nop, isObject, stateError, Queue, defaultSize, extractSize, extractHighWaterMark, enqueueSized, dequeueSized, resetQueue, record, resolvedRecord, rejectedRecord,
  handled, react, Deferred, DEFERRED, settle, promiseCall, callback, showStream, describe, sharedError, INTERNAL, wrongThis } = require('internal/webstreams/util');

const releasedError = sharedError('Writer has been released');
const CLOSE = Symbol('close');
let ws, writerOf, controllerOf;

class WritableStream {
  #s;
  static { ws = (o) => (isObject(o) && #s in o ? o.#s : undefined); }
  constructor(sink = kEmptyObject, strategy = kEmptyObject) {
    markTransferMode(this, false, true);
    this.#s = {
      self: this, state: 'writable', error: undefined, controller: undefined, writer: undefined, closed: undefined, backpressure: false, requests: new Queue(),
      inFlightWrite: undefined, closeRequest: undefined, inFlightClose: undefined, abortRequest: undefined,
    };
    if (sink === INTERNAL) return;
    validateObject(sink, 'sink', 6);
    validateObject(strategy, 'strategy', 7);
    const type = sink?.type;
    if (type !== undefined) throw new ERR_INVALID_ARG_VALUE.RangeError('type', type);
    const size = extractSize(strategy?.size);
    const hwm = extractHighWaterMark(strategy?.highWaterMark, 1);
    const { start, write, close, abort } = sink;
    const writeFn = write ? callback('sink.write', write, sink) : nop;
    if (close) validateFunction(close, 'sink.close');
    if (abort) validateFunction(abort, 'sink.abort');
    const c = newController(this.#s, {
      hwm, size, write: writeFn, close: close ? () => promiseCall(close, sink) : async () => {}, abort: abort ? (reason) => promiseCall(abort, sink, reason) : async () => {},
    });
    if (start && typeof start !== 'function') throw new TypeError('Bind must be called on a function');
    begin(c, start ? () => Reflect.apply(start, sink, [c.self]) : nop);
  }
  get [kIsErrored]() { return this.#s.state === 'errored'; }
  get [kIsWritable]() { return this.#s.state === 'writable'; }
  [kControllerErrorFunction](error) { this.#s.controller.self.error(error); }
  get [kIsClosedPromise]() { return closedRecord(this.#s, this.#s); }
  get locked() { return (ws(this) ?? bad()).writer !== undefined; }
  abort(reason = undefined) {
    const s = ws(this);
    if (!s) return Promise.reject(wrongThis('WritableStream'));
    if (s.writer) return Promise.reject(stateError('WritableStream is locked'));
    return abortStream(s, reason);
  }
  close() {
    const s = ws(this);
    if (!s) return Promise.reject(wrongThis('WritableStream'));
    if (s.writer) return Promise.reject(stateError('WritableStream is locked'));
    if (closing(s)) return Promise.reject(stateError('Failure closing WritableStream'));
    return closeStream(s);
  }
  getWriter() { return new WritableStreamDefaultWriter((ws(this) ?? bad()).self); }
  [kTransferList]() { return require('internal/webstreams/transfer').open(this); }
  [kTransfer]() { return require('internal/webstreams/transfer').sendWritable(this); }
  [kDeserialize]({ port }) { this.#s = ws(require('internal/webstreams/transfer').receiveWritable(port)); this.#s.self = this; }
  [customInspectSymbol](depth, options) { return showStream(this, depth, options, 'WritableStream', { locked: this.locked, state: this.#s.state }); }
}
const bad = () => { throw wrongThis('WritableStream'); };
describe(WritableStream, ['locked', 'abort', 'close', 'getWriter']);

class WritableStreamDefaultWriter {
  #w;
  static { writerOf = (o) => (isObject(o) && #w in o ? o.#w : undefined); }
  constructor(stream) {
    const s = ws(stream);
    if (!s) throw new ERR_INVALID_ARG_TYPE('stream', 'WritableStream', stream);
    if (s.writer) throw stateError('WritableStream is locked');
    s.writer = this.#w = { self: this, stream: s, closed: undefined, ready: undefined };
  }
  static #check(o) { const w = writerOf(o); if (!w) throw wrongThis('WritableStreamDefaultWriter'); return w; }
  static #bound(o) { const w = WritableStreamDefaultWriter.#check(o); if (!w.stream) throw stateError('Writer is not bound to a WritableStream'); return w.stream; }
  get closed() { try { const w = WritableStreamDefaultWriter.#check(this); return closedRecord(w, w.stream).promise; } catch (e) { return Promise.reject(e); } }
  get desiredSize() { return desiredSize(WritableStreamDefaultWriter.#bound(this)); }
  get ready() { try { return readyRecord(WritableStreamDefaultWriter.#check(this)).promise; } catch (e) { return Promise.reject(e); } }
  abort(reason = undefined) { try { return abortStream(WritableStreamDefaultWriter.#bound(this), reason); } catch (e) { return Promise.reject(e); } }
  close() {
    try {
      const s = WritableStreamDefaultWriter.#bound(this);
      if (closing(s)) throw stateError('Failure to close WritableStream');
      return closeStream(s);
    } catch (e) { return Promise.reject(e); }
  }
  releaseLock() { const w = WritableStreamDefaultWriter.#check(this); if (w.stream) releaseWriter(w); }
  write(chunk = undefined) {
    try { WritableStreamDefaultWriter.#bound(this); } catch (e) { return Promise.reject(e); }
    const request = new Deferred();
    writeChunk(this.#w, chunk, request);
    return request.promise;
  }
  [customInspectSymbol](depth, options) { return showStream(this, depth, options, 'WritableStreamDefaultWriter', { stream: this.#w.stream?.self, close: this.closed, ready: this.ready, desiredSize: this.desiredSize }); }
}
describe(WritableStreamDefaultWriter, ['closed', 'ready', 'desiredSize', 'abort', 'close', 'releaseLock', 'write']);

class WritableStreamDefaultController {
  #c;
  static { controllerOf = (o) => (isObject(o) && #c in o ? o.#c : undefined); }
  constructor(key = undefined, state = undefined) { if (key !== INTERNAL) throw new ERR_ILLEGAL_CONSTRUCTOR(); this.#c = state; state.self = this; }
  static #check(o) { const c = controllerOf(o); if (!c) throw wrongThis('WritableStreamDefaultController'); return c; }
  get signal() { return WritableStreamDefaultController.#check(this).abortController.signal; }
  error(error = undefined) { errorIfNeeded(WritableStreamDefaultController.#check(this), error); }
  [customInspectSymbol](depth, options) { return showStream(this, depth, options, 'WritableStreamDefaultController', { stream: this.#c.stream.self }); }
}
describe(WritableStreamDefaultController, ['signal', 'error']);

/** Adds a controller; the `write`, `close` and `abort` algorithms take (chunk or reason, public controller). */
function newController(s, algorithms) {
  const c = { stream: s, queue: new Queue(), total: 0, started: false, abortController: new AbortController(), written: undefined, writeFailed: undefined, ...algorithms };
  new WritableStreamDefaultController(INTERNAL, c);
  s.controller = c;
  updateBackpressure(c);
  return c;
}
function begin(c, start) {
  const r = start();
  if (r === DEFERRED) return;
  if (!isObject(r)) queueMicrotask(() => started(c));
  else react(new Promise((resolve) => resolve(r)), () => started(c), (e) => startFailed(c, e));
}
function started(c) { c.started = true; advance(c); }
function startFailed(c, e) { c.started = true; dealWithRejection(c.stream, e); }
function createWritableStream(start, algorithms) {
  const s = ws(new WritableStream(INTERNAL));
  begin(newController(s, { hwm: 1, size: defaultSize, ...algorithms }), start);
  return s;
}

const closing = (s) => s.closeRequest !== undefined || s.inFlightClose !== undefined;
/** The promise record behind `closed`, made when first asked for. `owner` is a stream or a writer. */
function closedRecord(owner, s) {
  return (owner.closed ??= !s ? rejectedRecord(releasedError()) : s.state === 'closed' ? resolvedRecord() : s.state === 'errored' ? rejectedRecord(s.error) : record());
}
function readyRecord(w) {
  const s = w.stream;
  if (w.ready === undefined) {
    if (!s) w.ready = rejectedRecord(releasedError());
    else if (s.state === 'errored' || s.state === 'erroring') w.ready = rejectedRecord(s.error);
    else w.ready = s.state === 'writable' && !closing(s) && s.backpressure ? record() : resolvedRecord();
  }
  return w.ready;
}
/** Rejects a writer's pending promise; one already settled is made anew when asked for. */
function rejectRecord(owner, key, e) {
  const r = owner[key];
  if (r?.pending) { if (r.promise) handled(r.promise); r.reject(e); } else owner[key] = undefined;
}

function abortStream(s, reason) {
  if (s.state === 'closed' || s.state === 'errored') return Promise.resolve();
  s.controller.abortController.abort(reason);
  if (s.state === 'closed' || s.state === 'errored') return Promise.resolve();
  if (s.abortRequest) return s.abortRequest.promise;
  const wasErroring = s.state === 'erroring';
  s.abortRequest = { ...Promise.withResolvers(), reason: wasErroring ? undefined : reason, wasErroring };
  const { promise } = s.abortRequest;
  if (!wasErroring) startErroring(s, reason);
  return promise;
}
function closeStream(s) {
  if (s.state === 'closed' || s.state === 'errored') return Promise.reject(stateError('WritableStream is closed'));
  s.closeRequest = Promise.withResolvers();
  const { promise } = s.closeRequest;
  if (s.writer && s.backpressure && s.state === 'writable') s.writer.ready?.resolve();
  enqueueSized(s.controller, CLOSE, 0);
  advance(s.controller);
  return promise;
}
/** Closes on behalf of a pipe, which reports the stream's own error. */
function closeWithErrorPropagation(s) {
  if (closing(s) || s.state === 'closed') return Promise.resolve();
  return s.state === 'errored' ? Promise.reject(s.error) : closeStream(s);
}
function updateBackpressure(c) {
  const s = c.stream;
  const backpressure = c.hwm - c.total <= 0;
  if (backpressure === s.backpressure) return;
  s.backpressure = backpressure; // first, as a pipe goes on writing at once
  if (s.writer) { if (backpressure) s.writer.ready = undefined; else s.writer.ready?.resolve(); }
}
function startErroring(s, reason) {
  s.state = 'erroring';
  s.error = reason;
  if (s.writer) rejectRecord(s.writer, 'ready', reason);
  if (!s.inFlightWrite && !s.inFlightClose && s.controller.started) finishErroring(s);
}
function finishErroring(s) {
  s.state = 'errored';
  resetQueue(s.controller);
  while (s.requests.length) s.requests.shift().reject(s.error);
  const abort = s.abortRequest;
  s.abortRequest = undefined;
  if (!abort) return rejectClosed(s);
  if (abort.wasErroring) { abort.reject(s.error); return rejectClosed(s); }
  // `closed` stays pending until the abort is through, also for those who ask meanwhile
  s.closed ??= record();
  if (s.writer) s.writer.closed ??= record();
  const c = s.controller;
  const done = c.abort(abort.reason, c);
  clearAlgorithms(c);
  react(done, () => { abort.resolve(); rejectClosed(s); }, (e) => { abort.reject(e); rejectClosed(s); });
  return undefined;
}
function rejectClosed(s) {
  if (s.closeRequest) { s.closeRequest.reject(s.error); s.closeRequest = undefined; }
  for (const owner of [s, s.writer]) if (owner?.closed?.pending) { if (owner.closed.promise) handled(owner.closed.promise); owner.closed.reject(s.error); }
}
function dealWithRejection(s, e) { if (s.state === 'writable') startErroring(s, e); else finishErroring(s); }
function desiredSize(s) {
  if (s.state === 'errored' || s.state === 'erroring') return null;
  return s.state === 'closed' ? 0 : s.controller.hwm - s.controller.total;
}
function releaseWriter(w) {
  const e = releasedError();
  rejectRecord(w, 'ready', e);
  rejectRecord(w, 'closed', e);
  w.stream.writer = undefined;
  w.stream = undefined;
}

/** Writes a chunk. `request` has resolve() and reject(); its queued() tells that the stream took it. */
function writeChunk(w, chunk, request) {
  const s = w.stream, c = s.controller;
  let size = 1;
  if (c.size !== undefined && c.size !== defaultSize) { try { size = (0, c.size)(chunk); } catch (e) { errorIfNeeded(c, e); } }
  if (s !== w.stream) return request.reject(stateError('Mismatched WritableStreams'));
  if (s.state === 'errored') return request.reject(s.error);
  if (closing(s) || s.state === 'closed') return request.reject(stateError('WritableStream is closed'));
  if (s.state === 'erroring') return request.reject(s.error);
  request.queued?.();
  s.requests.push(request);
  try { enqueueSized(c, chunk, size); } catch (e) { errorIfNeeded(c, e); return undefined; }
  if (!closing(s) && s.state === 'writable') updateBackpressure(c);
  advance(c);
  return undefined;
}
function clearAlgorithms(c) { c.write = c.close = c.abort = c.size = undefined; }
function errorIfNeeded(c, e) { if (c.stream.state === 'writable') { clearAlgorithms(c); startErroring(c.stream, e); } }
function advance(c) {
  const s = c.stream;
  if (!c.started || s.inFlightWrite) return;
  if (s.state === 'erroring') { finishErroring(s); return; }
  if (c.queue.length === 0) return;
  const { value } = c.queue.peek();
  if (value === CLOSE) processClose(c); else processWrite(c, value);
}
function processClose(c) {
  const s = c.stream;
  s.inFlightClose = s.closeRequest;
  s.closeRequest = undefined;
  dequeueSized(c);
  const done = c.close(c);
  clearAlgorithms(c);
  react(done, () => {
    s.inFlightClose.resolve();
    s.inFlightClose = undefined;
    if (s.state === 'erroring') {
      s.error = undefined;
      s.abortRequest?.resolve();
      s.abortRequest = undefined;
    }
    s.state = 'closed';
    s.writer?.closed?.resolve();
    s.closed?.resolve();
  }, (e) => {
    s.inFlightClose.reject(e);
    s.inFlightClose = undefined;
    s.abortRequest?.reject(e);
    s.abortRequest = undefined;
    dealWithRejection(s, e);
  });
}
function processWrite(c, chunk) {
  const s = c.stream;
  s.inFlightWrite = s.requests.shift();
  c.written ??= () => {
    // the request may write again at once, so it is settled while still in flight
    s.inFlightWrite.resolve();
    s.inFlightWrite = undefined;
    dequeueSized(c);
    if (!closing(s) && s.state === 'writable') updateBackpressure(c);
    advance(c);
  };
  c.writeFailed ??= (e) => {
    if (s.state === 'writable') clearAlgorithms(c);
    s.inFlightWrite.reject(e);
    s.inFlightWrite = undefined;
    dealWithRejection(s, e);
  };
  let result;
  try { result = c.write(chunk, c.self); } catch (e) { result = Promise.reject(e); }
  settle(result, c.written, c.writeFailed);
}

module.exports = {
  WritableStream, WritableStreamDefaultWriter, WritableStreamDefaultController, writableState: ws, writerState: (w) => writerOf(w), isWritableStream: (o) => ws(o) !== undefined,
  createWritableStream, started, startFailed, abortStream, closeStream, closeWithErrorPropagation, closing, errorIfNeeded, releaseWriter, writeChunk, closedRecord, desiredSize,
};
