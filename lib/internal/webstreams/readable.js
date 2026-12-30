'use strict';
// ReadableStream, its readers and its controllers.
//
// stream state: { self, state, error, controller, reader, closed, disturbed }
// reader state: { self, stream, byob, requests, closed }; a request has chunk(value), close(value) and error(e).
// controller state: { self, stream, bytes, queue, total, hwm, size, started, closing, pulling, pullAgain, pull, cancel },
//   for byte streams also { pullIntos, request, autoAllocate }. A pull-into describes a buffer waiting to be filled:
//   { buffer, bufferLength, offset, length, filled, min, unit, ctor, type } with type 'byob', 'default' or 'none'.
const { AbortError, codes: { ERR_ARG_NOT_ITERABLE, ERR_ILLEGAL_CONSTRUCTOR, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_INVALID_STATE, ERR_OUT_OF_RANGE } } = require('internal/errors');
const { validateObject, validateAbortSignal, validateBuffer, validateNumber } = require('internal/validators');
const { customInspectSymbol, kEmptyObject } = require('internal/util');
const { kIsDisturbed, kIsErrored, kIsReadable, kIsClosedPromise, kControllerErrorFunction } = require('internal/streams/utils');
const { markTransferMode, kTransfer, kTransferList, kDeserialize } = require('internal/worker/js_transferable');
const { queueMicrotask } = require('internal/process/task_queues');
const { AsyncContextFrame } = require('internal/async_context');
const { nop, isObject, stateError, Queue, defaultSize, extractSize, extractHighWaterMark, enqueueSized, dequeueSized, resetQueue, resolved, record, resolvedRecord, rejectedRecord,
  handled, react, soon, Deferred, PARKED, DEFERRED, settle, callback, showStream, describe, sharedError, INTERNAL, wrongThis } = require('internal/webstreams/util');
const W = require('internal/webstreams/writable');

const releasedError = sharedError('Reader released'), releasingError = sharedError('Releasing reader');
let rs, readerOf, byobReaderOf, controllerOf, byteControllerOf, requestOf;
const locked = (s) => s.reader !== undefined;

class ReadableStream {
  #s;
  static { rs = (o) => (isObject(o) && #s in o ? o.#s : undefined); }
  constructor(source = kEmptyObject, strategy = kEmptyObject) {
    markTransferMode(this, false, true);
    this.#s = { self: this, state: 'readable', error: undefined, controller: undefined, reader: undefined, closed: undefined, disturbed: false };
    if (source === INTERNAL) return;
    validateObject(source, 'source', 6);
    validateObject(strategy, 'strategy', 7);
    const size = strategy?.size, highWaterMark = strategy?.highWaterMark, { type } = source;
    const bytes = `${type}` === 'bytes';
    if (bytes) { if (size !== undefined) throw new ERR_INVALID_ARG_VALUE.RangeError('strategy.size', size); } else if (type !== undefined) throw new ERR_INVALID_ARG_VALUE('source.type', type);
    const hwm = extractHighWaterMark(highWaterMark, bytes ? 0 : 1);
    const sizeFn = bytes ? undefined : extractSize(size);
    const { start, pull, cancel } = source;
    const autoAllocate = bytes ? source.autoAllocateChunkSize : undefined;
    const pullFn = pull ? callback('source.pull', pull, source) : nop;
    const cancelFn = cancel ? callback('source.cancel', cancel, source) : undefined;
    if (autoAllocate === 0) throw new ERR_INVALID_ARG_VALUE('source.autoAllocateChunkSize', autoAllocate);
    const c = newController(this.#s, bytes, { hwm, size: sizeFn, autoAllocate, pull: pullFn, cancel: cancelFn ? async (reason) => cancelFn(reason) : async () => {} });
    if (start && typeof start !== 'function') throw new TypeError('Bind must be called on a function');
    begin(c, start ? () => Reflect.apply(start, source, [c.self]) : nop);
  }
  get [kIsDisturbed]() { return this.#s.disturbed; }
  get [kIsErrored]() { return this.#s.state === 'errored'; }
  get [kIsReadable]() { return this.#s.state === 'readable'; }
  [kControllerErrorFunction](error) { if (!this.#s.controller.bytes) errorController(this.#s.controller, error); }
  get [kIsClosedPromise]() { return closedRecord(this.#s, this.#s); }
  static #check(o) { const s = rs(o); if (!s) throw wrongThis('ReadableStream'); return s; }
  static from(iterable) { return fromIterable(iterable); }
  get locked() { return locked(ReadableStream.#check(this)); }
  cancel(reason = undefined) {
    const s = rs(this);
    if (!s) return Promise.reject(wrongThis('ReadableStream'));
    return locked(s) ? Promise.reject(stateError('ReadableStream is locked')) : cancelStream(s, reason);
  }
  getReader(options = kEmptyObject) {
    ReadableStream.#check(this);
    validateObject(options, 'options', 7);
    const mode = options?.mode;
    if (mode === undefined) return new ReadableStreamDefaultReader(this);
    if (`${mode}` !== 'byob') throw new ERR_INVALID_ARG_VALUE('options.mode', mode);
    return new ReadableStreamBYOBReader(this);
  }
  pipeThrough(transform, options = kEmptyObject) {
    const s = ReadableStream.#check(this);
    const readable = transform?.readable;
    if (!rs(readable)) throw new ERR_INVALID_ARG_TYPE('transform.readable', 'ReadableStream', readable);
    const writable = transform?.writable;
    if (!W.isWritableStream(writable)) throw new ERR_INVALID_ARG_TYPE('transform.writable', 'WritableStream', writable);
    handled(pipeTo(s, W.writableState(writable), pipeOptions(s, writable, options)));
    return readable;
  }
  pipeTo(destination, options = kEmptyObject) {
    try {
      const s = ReadableStream.#check(this);
      if (!W.isWritableStream(destination)) throw new ERR_INVALID_ARG_TYPE('transform.writable', 'WritableStream', destination);
      return pipeTo(s, W.writableState(destination), pipeOptions(s, destination, options));
    } catch (e) { return Promise.reject(e); }
  }
  tee() { return tee(ReadableStream.#check(this)); }
  values(options = kEmptyObject) {
    ReadableStream.#check(this);
    validateObject(options, 'options', 7);
    const preventCancel = !!options?.preventCancel;
    return new ReadableStreamAsyncIterator(readerOf(new ReadableStreamDefaultReader(this)), preventCancel);
  }
  [kTransferList]() { return require('internal/webstreams/transfer').open(this); }
  [kTransfer]() { return require('internal/webstreams/transfer').sendReadable(this); }
  [kDeserialize]({ port }) { this.#s = rs(require('internal/webstreams/transfer').receiveReadable(port)); this.#s.self = this; }
  [customInspectSymbol](depth, options) { return showStream(this, depth, options, 'ReadableStream', { locked: this.locked, state: this.#s.state, supportsBYOB: this.#s.controller.bytes }); }
}
Object.defineProperty(ReadableStream, 'from', { __proto__: null, enumerable: true });
Object.defineProperty(ReadableStream.prototype, Symbol.asyncIterator, { __proto__: null, configurable: true, enumerable: false, writable: true, value: ReadableStream.prototype.values });
describe(ReadableStream, ['locked', 'cancel', 'getReader', 'pipeThrough', 'pipeTo', 'tee', 'values']);

function pipeOptions(s, dest, options) {
  validateObject(options, 'options', 7);
  const o = { preventAbort: !!options?.preventAbort, preventCancel: !!options?.preventCancel, preventClose: !!options?.preventClose, signal: options?.signal };
  if (o.signal !== undefined) validateAbortSignal(o.signal, 'options.signal');
  if (locked(s)) throw stateError('The ReadableStream is locked');
  if (dest.locked) throw stateError('The WritableStream is locked');
  return o;
}

class IteratorRequest extends Deferred {
  constructor(i) { super(); this.i = i; }
  chunk(value) { this.i.current = undefined; this.resolve({ value, done: false }); }
  close() { iteratorEnds(this.i); this.resolve({ value: undefined, done: true }); }
  error(e) { iteratorEnds(this.i); this.reject(e); }
}
function iteratorEnds(i) { i.current = undefined; i.done = true; releaseReader(i.reader, false); }
/** The iterator of a stream: each step waits for the one before it. */
class ReadableStreamAsyncIterator {
  #i;
  constructor(reader, preventCancel) { this.#i = { reader, preventCancel, done: false, started: false, current: undefined }; }
  static #next(i) {
    if (i.done) return Promise.resolve({ value: undefined, done: true });
    const request = new IteratorRequest(i);
    read(i.reader, request);
    return request.promise;
  }
  static #return(i, value) {
    if (i.done) return Promise.resolve({ value, done: true });
    i.done = true;
    if (!i.preventCancel) {
      const cancelled = cancelStream(i.reader.stream, value);
      releaseReader(i.reader, false);
      return react(cancelled, () => ({ value, done: true }));
    }
    releaseReader(i.reader, false);
    return Promise.resolve({ value, done: true });
  }
  next() {
    if (!isObject(this) || !(#i in this)) return Promise.reject(wrongThis('ReadableStreamAsyncIterator'));
    const i = this.#i, step = () => ReadableStreamAsyncIterator.#next(i);
    // the first read waits a microtask, for the stream to start and pull
    if (!i.started) { i.started = true; i.current = resolved; }
    if (i.current) return (i.current = react(i.current, step, step));
    // what is there already is given at once, and the next read need not wait for it
    const { stream } = i.reader, there = !i.done && stream.state === 'readable' && (stream.controller.bytes ? stream.controller.total : stream.controller.queue.length) > 0;
    const promise = step();
    if (!there) i.current = promise;
    return promise;
  }
  return(value) {
    if (!isObject(this) || !(#i in this)) return Promise.reject(wrongThis('ReadableStreamAsyncIterator'));
    const i = this.#i, step = () => ReadableStreamAsyncIterator.#return(i, value);
    i.started = true;
    return (i.current = i.current ? react(i.current, step, step) : step());
  }
}
delete ReadableStreamAsyncIterator.prototype.constructor;
Object.setPrototypeOf(ReadableStreamAsyncIterator.prototype, Object.getPrototypeOf(Object.getPrototypeOf(async function* () {}).prototype));
describe(ReadableStreamAsyncIterator, ['next', 'return'], 'ReadableStream AsyncIterator');

/** A read whose outcome is a promise. */
class ReadRequest extends Deferred {
  chunk(value) { this.resolve({ value, done: false }); }
  close(value) { this.resolve({ value, done: true }); }
  error(e) { this.reject(e); }
}
function newReader(self, stream, byob) {
  const s = rs(stream);
  if (!s) throw new ERR_INVALID_ARG_TYPE('stream', 'ReadableStream', stream);
  if (locked(s)) throw stateError('ReadableStream is locked');
  if (byob && !s.controller.bytes) throw new ERR_INVALID_ARG_VALUE('stream', stream, 'must be a byte stream');
  return (s.reader = { self, stream: s, byob, requests: new Queue(), closed: undefined });
}
/** The members both kinds of reader share. */
const readerMembers = (name, slot) => {
  const check = (o) => { const r = slot(o); if (!r) throw wrongThis(name); return r; };
  return {
    releaseLock() { const r = check(this); if (r.stream) releaseReader(r, true); },
    get closed() { try { const r = check(this); return closedRecord(r, r.stream).promise; } catch (e) { return Promise.reject(e); } },
    cancel(reason = undefined) {
      try {
        const r = check(this);
        if (!r.stream) throw stateError('The reader is not attached to a stream');
        return cancelStream(r.stream, reason);
      } catch (e) { return Promise.reject(e); }
    },
  };
};
class ReadableStreamDefaultReader {
  #r;
  static { readerOf = (o) => (isObject(o) && #r in o ? o.#r : undefined); }
  constructor(stream) { this.#r = newReader(this, stream, false); }
  read() {
    const r = readerOf(this);
    if (!r) return Promise.reject(wrongThis('ReadableStreamDefaultReader'));
    if (!r.stream) return Promise.reject(stateError('The reader is not attached to a stream'));
    const request = new ReadRequest();
    read(r, request);
    return request.promise;
  }
  [customInspectSymbol](depth, options) { return showStream(this, depth, options, 'ReadableStreamDefaultReader', { stream: this.#r.stream?.self, readRequests: this.#r.requests.length, close: this.closed }); }
}
class ReadableStreamBYOBReader {
  #r;
  static { byobReaderOf = (o) => (isObject(o) && #r in o ? o.#r : undefined); }
  constructor(stream) { this.#r = newReader(this, stream, true); }
  read(view, options = kEmptyObject) {
    try {
      const r = byobReaderOf(this);
      if (!r) throw wrongThis('ReadableStreamBYOBReader');
      validateBuffer(view, 'view');
      validateObject(options, 'options', 7);
      if (view.buffer instanceof SharedArrayBuffer) throw new ERR_INVALID_ARG_VALUE('view', view, 'must not be backed by a SharedArrayBuffer');
      if (view.byteLength === 0 || view.buffer.byteLength === 0) throw stateError('View or Viewed ArrayBuffer is zero-length or detached');
      const min = options?.min ?? 1;
      validateNumber(min, 'options.min');
      if (!Number.isInteger(min)) throw new ERR_INVALID_ARG_VALUE('options.min', min, 'must be an integer');
      if (min <= 0) throw new ERR_INVALID_ARG_VALUE('options.min', min, 'must be greater than 0');
      const isDataView = sys.kindOf(view) === 'DataView';
      if (min > (isDataView ? view.byteLength : view.length)) throw new ERR_OUT_OF_RANGE('options.min', isDataView ? '<= view.byteLength' : '<= view.length', min);
      if (!r.stream) throw stateError('The reader is not attached to a stream');
      const request = new ReadRequest();
      readInto(r, view, min, request);
      return request.promise;
    } catch (e) { return Promise.reject(e); }
  }
  [customInspectSymbol](depth, options) { return showStream(this, depth, options, 'ReadableStreamBYOBReader', { stream: this.#r.stream?.self, readIntoRequests: this.#r.requests.length, close: this.closed }); }
}
for (const [C, slot] of [[ReadableStreamDefaultReader, (o) => readerOf(o)], [ReadableStreamBYOBReader, (o) => byobReaderOf(o)]]) {
  Object.defineProperties(C.prototype, Object.getOwnPropertyDescriptors(readerMembers(C.name, slot)));
  describe(C, ['closed', 'read', 'releaseLock', 'cancel']);
}

class ReadableStreamDefaultController {
  #c;
  static { controllerOf = (o) => (isObject(o) && #c in o ? o.#c : undefined); }
  constructor(key = undefined, state = undefined) { if (key !== INTERNAL) throw new ERR_ILLEGAL_CONSTRUCTOR(); this.#c = state; state.self = this; }
  static #check(o) { const c = controllerOf(o); if (!c) throw wrongThis('ReadableStreamDefaultController'); return c; }
  static #open(o) { const c = ReadableStreamDefaultController.#check(o); if (!canEnqueue(c)) throw stateError('Controller is already closed'); return c; }
  get desiredSize() { return desiredSize(ReadableStreamDefaultController.#check(this)); }
  close() { closeDefault(ReadableStreamDefaultController.#open(this)); }
  enqueue(chunk = undefined) { enqueueDefault(ReadableStreamDefaultController.#open(this), chunk); }
  error(error = undefined) { errorController(ReadableStreamDefaultController.#check(this), error); }
  [customInspectSymbol](depth, options) { return showStream(this, depth, options, 'ReadableStreamDefaultController', {}); }
}
describe(ReadableStreamDefaultController, ['desiredSize', 'close', 'enqueue', 'error']);

class ReadableByteStreamController {
  #c;
  static { byteControllerOf = (o) => (isObject(o) && #c in o ? o.#c : undefined); }
  constructor(key = undefined, state = undefined) { if (key !== INTERNAL) throw new ERR_ILLEGAL_CONSTRUCTOR(); this.#c = state; state.self = this; }
  static #check(o) { const c = byteControllerOf(o); if (!c) throw wrongThis('ReadableByteStreamController'); return c; }
  static #open(o) {
    const c = ReadableByteStreamController.#check(o);
    if (c.closing) throw stateError('Controller is already closed');
    if (c.stream.state !== 'readable') throw stateError('ReadableStream is already closed');
    return c;
  }
  get byobRequest() { return byobRequest(ReadableByteStreamController.#check(this)); }
  get desiredSize() { return desiredSize(ReadableByteStreamController.#check(this)); }
  close() { closeBytes(ReadableByteStreamController.#open(this)); }
  enqueue(chunk) {
    ReadableByteStreamController.#check(this);
    validateBuffer(chunk);
    if (chunk.buffer instanceof SharedArrayBuffer) throw new ERR_INVALID_ARG_VALUE('chunk', chunk, 'must not be backed by a SharedArrayBuffer');
    const { byteLength } = chunk;
    if (byteLength === 0 || chunk.buffer.byteLength === 0) throw stateError('chunk ArrayBuffer is zero-length or detached');
    enqueueBytes(ReadableByteStreamController.#open(this), chunk);
  }
  error(error = undefined) { errorController(ReadableByteStreamController.#check(this), error); }
  [customInspectSymbol](depth, options) { return showStream(this, depth, options, 'ReadableByteStreamController', {}); }
}
describe(ReadableByteStreamController, ['byobRequest', 'desiredSize', 'close', 'enqueue', 'error']);

class ReadableStreamBYOBRequest {
  #q;
  static { requestOf = (o) => (isObject(o) && #q in o ? o.#q : undefined); }
  constructor(key = undefined, state = undefined) { if (key !== INTERNAL) throw new ERR_ILLEGAL_CONSTRUCTOR(); this.#q = state; }
  static #check(o) { const q = requestOf(o); if (!q) throw wrongThis('ReadableStreamBYOBRequest'); return q; }
  static #valid(o) { const q = ReadableStreamBYOBRequest.#check(o); if (!q.controller) throw stateError('This BYOB request has been invalidated'); return q; }
  get view() { return ReadableStreamBYOBRequest.#check(this).view; }
  respond(bytesWritten) {
    const { view, controller } = ReadableStreamBYOBRequest.#valid(this);
    if (view.buffer.detached) throw stateError('Viewed ArrayBuffer is detached');
    respond(controller, bytesWritten);
  }
  respondWithNewView(view) {
    const { controller } = ReadableStreamBYOBRequest.#valid(this);
    validateBuffer(view, 'view');
    if (view.buffer.detached) throw stateError('Viewed ArrayBuffer is detached');
    respondWithNewView(controller, view);
  }
  [customInspectSymbol](depth, options) { return showStream(this, depth, options, 'ReadableStreamBYOBRequest', { view: this.view, controller: this.#q.controller?.self }); }
}
describe(ReadableStreamBYOBRequest, ['view', 'respond', 'respondWithNewView']);

// ---- streams and readers

function closedRecord(owner, s) {
  return (owner.closed ??= !s ? rejectedRecord(releasedError()) : s.state === 'readable' ? record() : s.state === 'closed' ? resolvedRecord() : rejectedRecord(s.error));
}
function cancelStream(s, reason) {
  s.disturbed = true;
  if (s.state === 'closed') return Promise.resolve();
  if (s.state === 'errored') return Promise.reject(s.error);
  closeStream(s);
  const { reader, controller: c } = s;
  if (reader?.byob) while (reader.requests.length) reader.requests.shift().close(undefined);
  if (c.bytes) clearPullIntos(c);
  resetQueue(c);
  const done = c.cancel(reason);
  clearAlgorithms(c);
  return react(done, nop);
}
function closeStream(s) {
  s.state = 'closed';
  s.closed?.resolve();
  const r = s.reader;
  if (!r) return;
  r.closed?.resolve();
  if (!r.byob) while (r.requests.length) r.requests.shift().close(undefined);
}
function errorStream(s, e) {
  s.state = 'errored';
  s.error = e;
  const r = s.reader;
  for (const o of [s, r]) if (o?.closed) { if (o.closed.promise) handled(o.closed.promise); o.closed.reject(e); }
  if (r) while (r.requests.length) r.requests.shift().error(e);
}
/** Unlocks the stream. Pending reads fail, unless the caller knows there are none. */
function releaseReader(r, failReads) {
  const s = r.stream;
  if (s.state === 'readable') { if (r.closed) { if (r.closed.promise) handled(r.closed.promise); r.closed.reject(releasedError()); } } else r.closed = undefined;
  if (s.controller.bytes && s.controller.pullIntos.length > 0) {
    // the source still holds this buffer; whatever it puts there goes to the queue
    const first = s.controller.pullIntos.peek();
    first.type = 'none';
    s.controller.pullIntos = new Queue();
    s.controller.pullIntos.push(first);
  }
  s.reader = undefined;
  r.stream = undefined;
  if (failReads) while (r.requests.length) r.requests.shift().error(releasingError());
}
function read(r, request) {
  const s = r.stream;
  s.disturbed = true;
  if (s.state === 'closed') return request.close(undefined);
  if (s.state === 'errored') return request.error(s.error);
  const c = s.controller;
  if (c.bytes) return pullBytes(c, request);
  if (c.queue.length === 0) { r.requests.push(request); return pullIfNeeded(c); }
  const chunk = dequeueSized(c);
  if (c.closing && c.queue.length === 0) { clearAlgorithms(c); closeStream(s); } else pullIfNeeded(c);
  return request.chunk(chunk);
}

// ---- controllers

function newController(s, bytes, algorithms) {
  const c = { stream: s, bytes, queue: new Queue(), total: 0, started: false, closing: false, pulling: false, pullAgain: false, pulled: undefined, pullFailed: undefined, pullIntos: bytes ? new Queue() : undefined, request: null, ...algorithms };
  if (bytes) new ReadableByteStreamController(INTERNAL, c); else new ReadableStreamDefaultController(INTERNAL, c);
  s.controller = c;
  return c;
}
function begin(c, start) {
  const r = start();
  if (r === DEFERRED) return;
  if (!isObject(r)) { if (c.pull === nop) c.started = true; else queueMicrotask(() => started(c)); } else react(new Promise((resolve) => resolve(r)), () => started(c), (e) => errorController(c, e));
}
function started(c) { c.started = true; pullIfNeeded(c); }
const noOptions = { __proto__: null };
function createReadableStream(start, pull, cancel, { hwm = 1, size = defaultSize, bytes = false } = noOptions) {
  const s = rs(new ReadableStream(INTERNAL));
  begin(newController(s, bytes, { hwm: bytes ? 0 : hwm, size, pull, cancel }), start);
  return s;
}
function clearAlgorithms(c) { c.pull = c.cancel = c.size = undefined; }
const canEnqueue = (c) => !c.closing && c.stream.state === 'readable';
function desiredSize(c) { const { state } = c.stream; return state === 'errored' ? null : state === 'closed' ? 0 : c.hwm - c.total; }
function shouldPull(c) {
  if (c.closing || c.stream.state !== 'readable' || !c.started) return false;
  return (c.stream.reader !== undefined && c.stream.reader.requests.length > 0) || c.hwm - c.total > 0;
}
function pullIfNeeded(c) {
  if (!shouldPull(c) || c.pull === nop) return;
  if (c.pulling) { c.pullAgain = true; return; }
  c.pulling = true;
  c.pulled ??= () => { c.pulling = false; if (c.pullAgain) { c.pullAgain = false; pullIfNeeded(c); } };
  c.pullFailed ??= (e) => errorController(c, e);
  let result;
  try { result = c.pull(c.self); } catch (e) { result = Promise.reject(e); }
  settle(result, c.pulled, c.pullFailed);
}
function errorController(c, e) {
  if (c.stream.state !== 'readable') return;
  if (c.bytes) clearPullIntos(c);
  resetQueue(c);
  clearAlgorithms(c);
  errorStream(c.stream, e);
}
function closeDefault(c) {
  if (!canEnqueue(c)) return;
  c.closing = true;
  if (c.queue.length === 0) { clearAlgorithms(c); closeStream(c.stream); }
}
function enqueueDefault(c, chunk) {
  if (!canEnqueue(c)) return;
  const r = c.stream.reader;
  if (r && r.requests.length > 0) r.requests.shift().chunk(chunk);
  else if (c.size === defaultSize) { c.queue.push({ value: chunk, size: 1 }); c.total++; } else {
    try { enqueueSized(c, chunk, (0, c.size)(chunk)); } catch (e) { errorController(c, e); throw e; }
  }
  pullIfNeeded(c);
}

// ---- byte streams

const transfer = (buffer) => ArrayBuffer.prototype.transfer.call(buffer);
/** The view given to the reader once a pull-into is filled. */
function viewOf(p) {
  if (p.filled > p.length) throw new ERR_INVALID_STATE.RangeError('The buffer size is invalid');
  return p.ctor === Buffer ? Buffer.from(p.buffer, p.offset, p.filled) : new p.ctor(p.buffer, p.offset, p.filled / p.unit);
}
function byobRequest(c) {
  if (c.request === null && c.pullIntos.length > 0) {
    const p = c.pullIntos.peek();
    c.request = new ReadableStreamBYOBRequest(INTERNAL, { controller: c, view: new Uint8Array(p.buffer, p.offset + p.filled, p.length - p.filled) });
  }
  return c.request;
}
function invalidateRequest(c) {
  if (c.request === null) return;
  Object.assign(requestOf(c.request), { controller: undefined, view: null });
  c.request = null;
}
function clearPullIntos(c) { invalidateRequest(c); c.pullIntos = new Queue(); }
function queueBytes(c, buffer, offset, length) { c.queue.push({ buffer, offset, length }); c.total += length; }
function closeBytes(c) {
  if (!canEnqueue(c)) return;
  if (c.total > 0) { c.closing = true; return; }
  if (c.pullIntos.length > 0) {
    const p = c.pullIntos.peek();
    if (p.filled % p.unit !== 0) { const e = stateError('Partial read'); errorController(c, e); throw e; }
  }
  clearAlgorithms(c);
  closeStream(c.stream);
}
function afterDrain(c) { if (c.total === 0 && c.closing) { clearAlgorithms(c); closeStream(c.stream); } else pullIfNeeded(c); }
function shiftBytes(c) {
  const { buffer, offset, length } = c.queue.shift();
  c.total -= length;
  afterDrain(c);
  return new Uint8Array(buffer, offset, length);
}
function commit(s, p) {
  const done = s.state === 'closed';
  const view = viewOf(p), request = s.reader.requests.shift();
  if (done) request.close(p.type === 'default' ? undefined : view); else request.chunk(view);
}
/** Copies queued bytes into a pull-into; true when it has enough. */
function fill(c, p) {
  const max = p.filled + Math.min(c.total, p.length - p.filled);
  const aligned = max - max % p.unit;
  const ready = aligned >= p.min;
  let left = (ready ? aligned : max) - p.filled;
  while (left > 0) {
    const head = c.queue.peek();
    const n = Math.min(left, head.length);
    new Uint8Array(p.buffer, p.offset + p.filled, n).set(new Uint8Array(head.buffer, head.offset, n));
    if (head.length === n) c.queue.shift(); else { head.offset += n; head.length -= n; }
    c.total -= n;
    p.filled += n;
    left -= n;
  }
  return ready;
}
function fillPullIntos(c) {
  const out = [];
  while (c.pullIntos.length > 0 && c.total > 0) if (fill(c, c.pullIntos.peek())) out.push(c.pullIntos.shift());
  return out;
}
/** Moves what a released reader's buffer already holds to the queue. */
function requeueReleased(c, p) {
  if (p.filled > 0) {
    let copy;
    try { copy = p.buffer.slice(p.offset, p.offset + p.filled); } catch (e) { errorController(c, e); throw e; }
    queueBytes(c, copy, 0, p.filled);
  }
  c.pullIntos.shift();
}
function enqueueBytes(c, chunk) {
  if (!canEnqueue(c)) return;
  const s = c.stream;
  const { byteOffset, byteLength } = chunk;
  const buffer = transfer(chunk.buffer);
  if (c.pullIntos.length > 0) {
    const p = c.pullIntos.peek();
    if (p.buffer.detached) throw stateError('Destination ArrayBuffer is detached');
    if (c.request !== null) { invalidateRequest(c); p.buffer = transfer(p.buffer); }
    if (p.type === 'none') requeueReleased(c, p);
  }
  const r = s.reader;
  if (r && !r.byob) {
    while (r.requests.length > 0 && c.total > 0) r.requests.shift().chunk(shiftBytes(c));
    if (r.requests.length === 0) queueBytes(c, buffer, byteOffset, byteLength);
    else {
      if (c.pullIntos.length > 0) c.pullIntos.shift();
      r.requests.shift().chunk(new Uint8Array(buffer, byteOffset, byteLength));
    }
  } else {
    queueBytes(c, buffer, byteOffset, byteLength);
    if (r) for (const p of fillPullIntos(c)) commit(s, p);
  }
  pullIfNeeded(c);
}
function pullBytes(c, request) {
  if (c.total > 0) return request.chunk(shiftBytes(c));
  const n = c.autoAllocate;
  if (n !== undefined) {
    let buffer;
    try { buffer = new ArrayBuffer(n); } catch (e) { return request.error(e); }
    c.pullIntos.push({ buffer, bufferLength: n, offset: 0, length: n, filled: 0, min: 1, unit: 1, ctor: Uint8Array, type: 'default' });
  }
  c.stream.reader.requests.push(request);
  return pullIfNeeded(c);
}
/** Reads at least `min` elements into `view`, whose buffer is taken over. */
function readInto(r, view, min, request) {
  const s = r.stream, c = s.controller;
  s.disturbed = true;
  if (s.state === 'errored') return request.error(s.error);
  const isDataView = sys.kindOf(view) === 'DataView';
  const unit = isDataView ? 1 : view.BYTES_PER_ELEMENT, ctor = isDataView ? DataView : view.constructor;
  const { byteOffset: offset, byteLength: length } = view, bufferLength = view.buffer.byteLength;
  let buffer;
  try { buffer = transfer(view.buffer); } catch (e) { return request.error(e); }
  const p = { buffer, bufferLength, offset, length, filled: 0, min: min * unit, unit, ctor, type: 'byob' };
  if (c.pullIntos.length > 0) { c.pullIntos.push(p); r.requests.push(request); return undefined; }
  if (s.state === 'closed') return request.close(viewOf(p));
  if (c.total > 0) {
    if (fill(c, p)) { const v = viewOf(p); afterDrain(c); return request.chunk(v); }
    if (c.closing) { const e = stateError('ReadableStream closed'); errorController(c, e); return request.error(e); }
  }
  c.pullIntos.push(p);
  r.requests.push(request);
  return pullIfNeeded(c);
}
function respond(c, bytesWritten) {
  const p = c.pullIntos.peek();
  if (c.stream.state === 'closed') { if (bytesWritten !== 0) throw new ERR_INVALID_ARG_VALUE('bytesWritten', bytesWritten); } else {
    if (!bytesWritten) throw new ERR_INVALID_ARG_VALUE('bytesWritten', bytesWritten);
    if (p.filled + bytesWritten > p.length) throw new ERR_INVALID_ARG_VALUE.RangeError('bytesWritten', bytesWritten);
  }
  p.buffer = transfer(p.buffer);
  respondInternal(c, bytesWritten);
}
function respondWithNewView(c, view) {
  const p = c.pullIntos.peek();
  const { byteLength, byteOffset, buffer } = view;
  if (c.stream.state === 'closed') { if (byteLength !== 0) throw stateError('View is not zero-length'); } else if (byteLength === 0) throw stateError('View is zero-length');
  if (p.offset + p.filled !== byteOffset || p.filled + byteLength > p.length || p.bufferLength !== buffer.byteLength) throw new ERR_INVALID_ARG_VALUE.RangeError('view', view);
  p.buffer = transfer(buffer);
  respondInternal(c, byteLength);
}
function respondInternal(c, n) {
  const s = c.stream, p = c.pullIntos.peek();
  invalidateRequest(c);
  if (s.state === 'closed') {
    if (p.type === 'none') c.pullIntos.shift();
    if (s.reader?.byob) while (s.reader.requests.length > 0) commit(s, c.pullIntos.shift());
  } else {
    p.filled += n;
    if (p.type === 'none') { requeueReleased(c, p); for (const q of fillPullIntos(c)) commit(s, q); } else if (p.filled >= p.min) {
      c.pullIntos.shift();
      const extra = p.filled % p.unit;
      if (extra > 0) { const end = p.offset + p.filled; queueBytes(c, p.buffer.slice(end - extra, end), 0, extra); }
      p.filled -= extra;
      const more = fillPullIntos(c);
      commit(s, p);
      for (const q of more) commit(s, q);
    }
  }
  pullIfNeeded(c);
}

// ---- operations on whole streams

function fromIterable(iterable) {
  const getter = iterable[Symbol.asyncIterator] ?? iterable[Symbol.iterator];
  if (typeof getter !== 'function') throw new ERR_ARG_NOT_ITERABLE(iterable);
  const iterator = getter.call(iterable);
  if (!isObject(iterator)) throw stateError('The iterator method must return an object');
  const { next } = iterator;
  let c;
  const fail = (e) => errorController(c, e);
  const give = (value) => { try { enqueueDefault(c, value); } catch (e) { fail(e); return; } c.pulled(); };
  const take = (result) => {
    if (typeof result !== 'object' || result === null) { fail(stateError('The promise returned by the iterator.next() method must fulfill with an object')); return; }
    try {
      if (result.done) { closeDefault(c); c.pulled(); return; }
      const { value } = result;
      if (isObject(value)) react(Promise.resolve(value), give, fail); else give(value);
    } catch (e) { fail(e); }
  };
  const s = createReadableStream(nop, () => { settle(next.call(iterator), take, fail); return PARKED; }, async (reason) => {
    const close = iterator.return;
    if (close === undefined) return;
    const result = await close.call(iterator, reason);
    if (typeof result !== 'object' || result === null) throw stateError('The promise returned by the iterator.return() method must fulfill with an object');
  }, { __proto__: null, hwm: 0 });
  c = s.controller;
  return s.self;
}

/** Stands in for a `closed` promise record: runs the callbacks a microtask later, in the present async context. */
function closedHook(onClosed, onErrored) {
  const frame = AsyncContextFrame.current();
  const run = (fn) => { const prior = AsyncContextFrame.exchange(frame); soon(fn); AsyncContextFrame.exchange(prior); };
  return { promise: undefined, pending: true, resolve() { this.pending = false; if (onClosed) run(onClosed); }, reject(e) { this.pending = false; run(() => onErrored(e)); } };
}
function onReaderError(r, fn) {
  const s = r.stream;
  if (s.state === 'errored') soon(() => fn(s.error)); else r.closed = closedHook(undefined, fn);
}

function pipeTo(src, dest, { preventAbort, preventCancel, preventClose, signal }) {
  const reader = readerOf(new ReadableStreamDefaultReader(src.self)), writer = W.writerState(dest.self.getWriter());
  src.disturbed = true;
  const { promise, resolve, reject } = Promise.withResolvers();
  let shuttingDown = false, disposable, pending = 0, failure, onSettled;
  const settledWrite = (e) => { if (e) failure ??= e; if ((pending === 0 || failure) && onSettled) { const f = onSettled; onSettled = undefined; f(); } };
  const request = { queued() { pending++; }, resolve() { pending--; settledWrite(); }, reject(error) { if (pending > 0) pending--; settledWrite({ error }); } };
  const writesDone = () => new Promise((ok, fail) => { onSettled = () => (failure ? fail(failure.error) : ok()); if (pending === 0 || failure) settledWrite(); });

  function finalize(err) {
    writer.ready = writer.closed = reader.closed = undefined;
    W.releaseWriter(writer);
    releaseReader(reader, false);
    disposable?.[Symbol.dispose]();
    if (err) reject(err.error); else resolve();
  }
  const failWith = (error) => finalize({ error });
  /** Ends the pipe after `action`, once the chunks already read are written. */
  function shutdown(action, err) {
    if (shuttingDown) return;
    shuttingDown = true;
    const act = () => (action ? react(action(), () => finalize(err), failWith) : finalize(err));
    if (dest.state === 'writable' && !W.closing(dest)) react(writesDone(), act, failWith); else act();
  }
  function onAbort() {
    const error = signal.reason instanceof AbortError ? new DOMException(signal.reason.message, 'AbortError') : signal.reason;
    shutdown(async () => {
      const all = [];
      if (!preventAbort && dest.state === 'writable') all.push(W.abortStream(dest, error));
      if (!preventCancel && src.state === 'readable') all.push(cancelStream(src, error));
      await Promise.all(all);
    }, { error });
  }
  const onSourceError = (error) => shutdown(preventAbort ? undefined : () => W.abortStream(dest, error), { error });
  const onSourceClosed = () => shutdown(preventClose ? undefined : () => W.closeWithErrorPropagation(dest));
  const onDestError = (error) => shutdown(preventCancel ? undefined : () => cancelStream(src, error), { error });

  // Reading and writing all happen in the async context the pipe was started in.
  const frame = AsyncContextFrame.current();
  let chunk;
  const forward = () => { const value = chunk; chunk = undefined; if (writer.stream) { W.writeChunk(writer, value, request); pump(); } };
  const readRequest = { chunk(value) { chunk = value; soon(forward); }, close: nop, error: nop };
  const waitReady = { promise: undefined, pending: true, resolve: () => pump(), reject: nop };
  function pump() {
    if (shuttingDown) return;
    const prior = AsyncContextFrame.current();
    if (prior !== frame) { AsyncContextFrame.exchange(frame); try { pump(); } finally { AsyncContextFrame.exchange(prior); } return; }
    if (dest.backpressure) { writer.ready = waitReady; return; }
    const c = src.controller;
    if (src.state !== 'readable' || c.bytes || c.queue.length === 0) { read(reader, readRequest); return; }
    // move everything the source has queued
    do {
      const value = dequeueSized(c);
      if (c.closing && c.queue.length === 0) { clearAlgorithms(c); closeStream(src); }
      W.writeChunk(writer, value, request);
    } while (!shuttingDown && c.queue.length > 0 && !dest.backpressure && dest.state === 'writable' && !W.closing(dest));
    pullIfNeeded(c);
    if (src.state === 'closed') return;
    if (dest.backpressure) writer.ready = waitReady; else soon(pump);
  }

  if (signal !== undefined) {
    if (signal.aborted) { onAbort(); return promise; }
    disposable = require('events').addAbortListener(signal, onAbort);
  }
  pump();
  if (src.state === 'errored') onSourceError(src.error); else if (src.state !== 'closed') reader.closed = closedHook(onSourceClosed, onSourceError);
  if (dest.state === 'errored') onDestError(dest.error); else writer.closed = closedHook(undefined, onDestError);
  if (src.state === 'closed') onSourceClosed();
  if (W.closing(dest) || dest.state === 'closed') onDestError(stateError('Destination WritableStream is closed'));
  return promise;
}

function tee(s, clone = false) {
  return (s.controller.bytes ? teeBytes(s) : teeDefault(s, clone)).map((b) => b.self);
}
/** Cancelling both branches cancels the source with both reasons. */
function teeCancel(s) {
  const reasons = [], both = Promise.withResolvers();
  const cancelled = [false, false];
  return {
    cancelled, settle: () => both.resolve(), cancelSource: (e) => both.resolve(cancelStream(s, e)),
    cancel: (i) => (reason) => {
      cancelled[i] = true;
      reasons[i] = reason;
      if (cancelled[1 - i]) both.resolve(cancelStream(s, [reasons[0], reasons[1]]));
      return both.promise;
    },
  };
}
function teeDefault(s, clone) {
  const reader = readerOf(new ReadableStreamDefaultReader(s.self));
  const { cancelled, settle: settleCancel, cancel } = teeCancel(s);
  let reading = false, chunk;
  const eachOpen = (fn) => branches.forEach((b, i) => { if (!cancelled[i]) fn(b.controller, i); });
  const forward = () => { reading = false; const value = chunk; chunk = undefined; eachOpen((c, i) => enqueueDefault(c, clone && i === 1 ? structuredClone(value) : value)); };
  const request = {
    chunk(value) { chunk = value; soon(forward); },
    close() { process.nextTick(() => { reading = false; eachOpen((c) => closeDefault(c)); if (!cancelled[0] || !cancelled[1]) settleCancel(); }); },
    error() { reading = false; },
  };
  const pull = () => { if (!reading) { reading = true; read(reader, request); } };
  const branches = [0, 1].map((i) => createReadableStream(nop, pull, cancel(i)));
  onReaderError(reader, (e) => { for (const b of branches) errorController(b.controller, e); if (!cancelled[0] || !cancelled[1]) settleCancel(); });
  return branches;
}
function teeBytes(s) {
  let reader = readerOf(new ReadableStreamDefaultReader(s.self));
  const { cancelled, settle: settleCancel, cancelSource, cancel } = teeCancel(s);
  let reading = false, chunk;
  const again = [false, false];
  const watch = (r) => onReaderError(r, (e) => { if (r === reader) { for (const b of branches) errorController(b.controller, e); if (!cancelled[0] || !cancelled[1]) settleCancel(); } });
  const copy = (view) => new Uint8Array(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength));
  const failBoth = (e) => { for (const b of branches) errorController(b.controller, e); cancelSource(e); };
  const next = () => { reading = false; if (again[0]) pull(0); else if (again[1]) pull(1); };
  const forward = () => {
    again[0] = again[1] = false;
    const value = chunk;
    chunk = undefined;
    let second = value;
    if (!cancelled[0] && !cancelled[1]) { try { second = copy(value); } catch (e) { failBoth(e); return; } }
    if (!cancelled[0]) enqueueBytes(branches[0].controller, value);
    if (!cancelled[1]) enqueueBytes(branches[1].controller, second);
    next();
  };
  const request = {
    chunk(value) { chunk = value; soon(forward); },
    close() {
      reading = false;
      branches.forEach((b, i) => { if (!cancelled[i]) closeBytes(b.controller); });
      for (const b of branches) if (b.controller.pullIntos.length > 0) respond(b.controller, 0);
      if (!cancelled[0] || !cancelled[1]) settleCancel();
    },
    error() { reading = false; },
  };
  function swapReader(byob) {
    if (reader.byob === byob) return;
    releaseReader(reader, true);
    reader = byob ? byobReaderOf(new ReadableStreamBYOBReader(s.self)) : readerOf(new ReadableStreamDefaultReader(s.self));
    watch(reader);
  }
  /** Reads straight into the buffer that branch `i` was given. */
  function pullInto(view, i) {
    swapReader(true);
    const mine = branches[i].controller, other = branches[1 - i].controller;
    readInto(reader, view, 1, {
      chunk: (value) => queueMicrotask(() => {
        again[0] = again[1] = false;
        let cloned;
        if (!cancelled[1 - i]) { try { cloned = copy(value); } catch (e) { failBoth(e); return; } }
        if (!cancelled[i]) respondWithNewView(mine, value);
        if (cloned) enqueueBytes(other, cloned);
        next();
      }),
      close(value) {
        reading = false;
        if (!cancelled[i]) closeBytes(mine);
        if (!cancelled[1 - i]) closeBytes(other);
        if (value !== undefined) {
          if (!cancelled[i]) respondWithNewView(mine, value);
          if (!cancelled[1 - i] && other.pullIntos.length > 0) respond(other, 0);
        }
        if (!cancelled[0] || !cancelled[1]) settleCancel();
      },
      error() { reading = false; },
    });
  }
  function pull(i) {
    if (reading) { again[i] = true; return; }
    reading = true;
    const wanted = byobRequest(branches[i].controller);
    if (wanted !== null) pullInto(requestOf(wanted).view, i); else { swapReader(false); read(reader, request); }
  }
  const branches = [0, 1].map((i) => createReadableStream(nop, () => pull(i), cancel(i), { __proto__: null, bytes: true }));
  watch(reader);
  return branches;
}

module.exports = {
  ReadableStream, ReadableStreamDefaultReader, ReadableStreamBYOBReader, ReadableStreamBYOBRequest, ReadableByteStreamController, ReadableStreamDefaultController,
  readableState: rs, readerState: (r) => readerOf(r), isReadableStream: (o) => rs(o) !== undefined, createReadableStream, started, errorController, closeDefault, enqueueDefault,
  canEnqueue, shouldPull, desiredSize, cancelStream, read, releaseReader, pipeTo, tee, closedRecord,
};
