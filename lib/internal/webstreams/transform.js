'use strict';
// TransformStream: a writable side whose chunks a transformer turns into chunks of the readable side.
//
// state: { self, readable, writable, controller, backpressure, parked, pullPending, continueWrite }; the controller
// state holds the transformer's algorithms and `finish`, the promise of the flush or cancel that ended the stream.
const { codes: { ERR_ILLEGAL_CONSTRUCTOR, ERR_INVALID_ARG_VALUE } } = require('internal/errors');
const { validateObject, validateFunction } = require('internal/validators');
const { customInspectSymbol, kEmptyObject } = require('internal/util');
const { markTransferMode, kTransfer, kTransferList, kDeserialize } = require('internal/worker/js_transferable');
const { AsyncContextFrame } = require('internal/async_context');
const { isObject, stateError, extractSize, extractHighWaterMark, resolved, PARKED, DEFERRED, promiseCall, callback, showStream, describe, INTERNAL, wrongThis } = require('internal/webstreams/util');
const R = require('internal/webstreams/readable');
const W = require('internal/webstreams/writable');
let ts, controllerOf;

class TransformStream {
  #t;
  static { ts = (o) => (isObject(o) && #t in o ? o.#t : undefined); }
  constructor(transformer = kEmptyObject, writableStrategy = kEmptyObject, readableStrategy = kEmptyObject) {
    markTransferMode(this, false, true);
    if (transformer === INTERNAL) { this.#t = { self: this, readable: writableStrategy, writable: readableStrategy, backpressure: undefined }; return; }
    validateObject(transformer, 'transformer', 6);
    validateObject(writableStrategy, 'writableStrategy', 7);
    validateObject(readableStrategy, 'readableStrategy', 7);
    const readableType = transformer?.readableType, writableType = transformer?.writableType, start = transformer?.start;
    if (readableType !== undefined) throw new ERR_INVALID_ARG_VALUE.RangeError('transformer.readableType', readableType);
    if (writableType !== undefined) throw new ERR_INVALID_ARG_VALUE.RangeError('transformer.writableType', writableType);
    const rHwm = readableStrategy?.highWaterMark, rSize = readableStrategy?.size, wHwm = writableStrategy?.highWaterMark, wSize = writableStrategy?.size;
    const readable = { hwm: extractHighWaterMark(rHwm, 0), size: extractSize(rSize) }, writable = { hwm: extractHighWaterMark(wHwm, 1), size: extractSize(wSize) };
    const t = this.#t = { self: this, readable: undefined, writable: undefined, controller: undefined, backpressure: undefined, parked: undefined, pullPending: false, continueWrite: undefined };
    const deferred = () => DEFERRED;
    t.writable = W.createWritableStream(deferred, { ...writable, write: (chunk) => sinkWrite(t, chunk), close: () => sinkClose(t), abort: (reason) => sinkAbort(t, reason) });
    t.readable = R.createReadableStream(deferred, () => sourcePull(t), (reason) => sourceCancel(t, reason), readable);
    setBackpressure(t, true);
    const { transform, flush, cancel } = transformer;
    const transformFn = transform ? callback('transformer.transform', transform, transformer) : (chunk, c) => c.enqueue(chunk);
    if (flush) validateFunction(flush, 'transformer.flush');
    if (cancel) validateFunction(cancel, 'transformer.cancel');
    const c = t.controller = {
      self: undefined, stream: t, transform: transformFn, flush: flush ? (self) => promiseCall(flush, transformer, self) : async () => {},
      cancel: cancel ? (reason) => promiseCall(cancel, transformer, reason) : async () => {}, finish: undefined, failed: undefined,
    };
    new TransformStreamDefaultController(INTERNAL, c);
    begin(t, start === undefined ? undefined : Reflect.apply(start, transformer, [c.self]));
  }
  static #check(o) { const t = ts(o); if (!t) throw wrongThis('TransformStream'); return t; }
  get readable() { return TransformStream.#check(this).readable.self; }
  get writable() { return TransformStream.#check(this).writable.self; }
  [kTransferList]() { return [this.readable, this.writable]; }
  [kTransfer]() {
    const { readable, writable } = this;
    for (const s of [readable, writable]) if (s.locked) throw new DOMException(`Cannot transfer a locked ${s.constructor.name}`, 'DataCloneError');
    return { data: { readable, writable }, deserializeInfo: 'internal/webstreams/transfer:TransformStream' };
  }
  [kDeserialize]({ readable, writable }) { this.#t.readable = R.readableState(readable); this.#t.writable = W.writableState(writable); }
  [customInspectSymbol](depth, options) { return showStream(this, depth, options, 'TransformStream', { readable: this.readable, writable: this.writable, backpressure: this.#t.backpressure }); }
}
describe(TransformStream, ['readable', 'writable']);

class TransformStreamDefaultController {
  #c;
  static { controllerOf = (o) => (isObject(o) && #c in o ? o.#c : undefined); }
  constructor(key = undefined, state = undefined) { if (key !== INTERNAL) throw new ERR_ILLEGAL_CONSTRUCTOR(); this.#c = state; state.self = this; }
  static #check(o) { const c = controllerOf(o); if (!c) throw wrongThis('TransformStreamDefaultController'); return c; }
  get desiredSize() { return R.desiredSize(TransformStreamDefaultController.#check(this).stream.readable.controller); }
  enqueue(chunk = undefined) { enqueue(TransformStreamDefaultController.#check(this).stream, chunk); }
  error(reason = undefined) { errorBoth(TransformStreamDefaultController.#check(this).stream, reason); }
  terminate() {
    const t = TransformStreamDefaultController.#check(this).stream;
    R.closeDefault(t.readable.controller);
    errorWritable(t, stateError('TransformStream has been terminated'));
  }
  [customInspectSymbol](depth, options) { return showStream(this, depth, options, 'TransformStreamDefaultController', { stream: this.#c.stream.self }); }
}
describe(TransformStreamDefaultController, ['desiredSize', 'enqueue', 'error', 'terminate']);

function begin(t, result) {
  const started = () => { W.started(t.writable.controller); R.started(t.readable.controller); };
  // both sides start in the turn they would had each waited for the start promise itself
  if (!isObject(result)) { resolved.then().then().then(started); return; }
  new Promise((resolve) => resolve(result)).then().then(started, (e) => { W.startFailed(t.writable.controller, e); R.errorController(t.readable.controller, e); });
}
function clearAlgorithms(c) { c.transform = c.flush = c.cancel = undefined; }
function errorBoth(t, e) { R.errorController(t.readable.controller, e); errorWritable(t, e); }
function errorWritable(t, e) {
  clearAlgorithms(t.controller);
  W.errorIfNeeded(t.writable.controller, e);
  if (t.backpressure) setBackpressure(t, false);
}
function setBackpressure(t, on) {
  t.backpressure = on;
  if (on) { if (t.pullPending) { t.pullPending = false; resolved.then(t.readable.controller.pulled); } } else if (t.parked) resolved.then(t.continueWrite);
}
function enqueue(t, chunk) {
  const c = t.readable.controller;
  if (!R.canEnqueue(c)) throw stateError('Unable to enqueue');
  try { R.enqueueDefault(c, chunk); } catch (e) { errorWritable(t, e); throw t.readable.error; }
  if (!R.shouldPull(c) && !t.backpressure) setBackpressure(t, true);
}
function transformChunk(c, chunk) {
  if (c.transform === undefined) return resolved;
  let result;
  try { result = c.transform(chunk, c.self); } catch (e) { result = Promise.reject(e); }
  if (!isObject(result)) return resolved;
  c.failed ??= (e) => { errorBoth(c.stream, e); throw e; };
  return Promise.resolve(result).then(undefined, c.failed);
}
/** Transforms a chunk, or keeps it until the readable side wants more. */
function sinkWrite(t, chunk) {
  if (!t.backpressure) return transformChunk(t.controller, chunk);
  t.parked = { chunk, frame: AsyncContextFrame.current() };
  t.continueWrite ??= () => {
    const { chunk: value, frame } = t.parked;
    t.parked = undefined;
    const prior = AsyncContextFrame.exchange(frame);
    try {
      const c = t.writable.controller;
      if (t.writable.state === 'erroring') { const e = t.writable.error; resolved.then(() => c.writeFailed(e)); } else transformChunk(t.controller, value).then(c.written, c.writeFailed);
    } finally { AsyncContextFrame.exchange(prior); }
  };
  return PARKED;
}
/** Runs the flush or cancel algorithm once; every way of ending the stream shares its promise. */
function finish(t, run, done, failed) {
  const c = t.controller;
  if (c.finish !== undefined) return c.finish;
  const { promise, resolve, reject } = Promise.withResolvers();
  c.finish = promise;
  const ran = run(c);
  clearAlgorithms(c);
  ran.then(() => { const err = done(); if (err) reject(err.error); else resolve(); }, (e) => { failed(e); reject(e); });
  return promise;
}
const readableFailure = (t) => (t.readable.state === 'errored' ? { error: t.readable.error } : undefined);
const failReadable = (t) => (e) => R.errorController(t.readable.controller, e);
async function sinkAbort(t, reason) {
  return finish(t, (c) => c.cancel(reason), () => { const err = readableFailure(t); if (!err) failReadable(t)(reason); return err; }, failReadable(t));
}
function sinkClose(t) {
  return finish(t, (c) => c.flush(c.self), () => { const err = readableFailure(t); if (!err) R.closeDefault(t.readable.controller); return err; }, failReadable(t));
}
function sourcePull(t) { setBackpressure(t, false); t.pullPending = true; return PARKED; }
function sourceCancel(t, reason) {
  const stop = (e) => { W.errorIfNeeded(t.writable.controller, e); if (t.backpressure) setBackpressure(t, false); };
  return finish(t, (c) => c.cancel(reason), () => { if (t.writable.state === 'errored') return { error: t.writable.error }; stop(reason); return undefined; }, stop);
}

module.exports = { TransformStream, TransformStreamDefaultController, transformState: ts, isTransformStream: (o) => ts(o) !== undefined };
