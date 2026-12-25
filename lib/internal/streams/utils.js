'use strict';
// Questions about streams of any origin: our own, old-style, web streams, http messages.
const kIsDestroyed = Symbol.for('nodejs.stream.destroyed');
const kIsErrored = Symbol.for('nodejs.stream.errored');
const kIsReadable = Symbol.for('nodejs.stream.readable');
const kIsWritable = Symbol.for('nodejs.stream.writable');
const kIsDisturbed = Symbol.for('nodejs.stream.disturbed');
const kIsClosedPromise = Symbol.for('nodejs.webstream.isClosedPromise');
const kControllerErrorFunction = Symbol.for('nodejs.webstream.controllerErrorFunction');

const fn = (f) => typeof f === 'function';
const isReadableNodeStream = (obj, strict = false) => !!(obj && fn(obj.pipe) && fn(obj.on) && (!strict || (fn(obj.pause) && fn(obj.resume))) && (!obj._writableState || obj._readableState?.readable !== false) && (!obj._writableState || obj._readableState));
const isWritableNodeStream = (obj) => !!(obj && fn(obj.write) && fn(obj.on) && (!obj._readableState || obj._writableState?.writable !== false));
const isDuplexNodeStream = (obj) => !!(obj && fn(obj.pipe) && obj._readableState && fn(obj.on) && fn(obj.write));
const isNodeStream = (obj) => !!(obj && (obj._readableState || obj._writableState || (fn(obj.write) && fn(obj.on)) || (fn(obj.pipe) && fn(obj.on))));
const isReadableStream = (obj) => !!(obj && !isNodeStream(obj) && fn(obj.pipeThrough) && fn(obj.getReader) && fn(obj.cancel));
const isWritableStream = (obj) => !!(obj && !isNodeStream(obj) && fn(obj.getWriter) && fn(obj.abort));
const isTransformStream = (obj) => !!(obj && !isNodeStream(obj) && typeof obj.readable === 'object' && typeof obj.writable === 'object');
const isWebStream = (obj) => isReadableStream(obj) || isWritableStream(obj) || isTransformStream(obj);
function isIterable(obj, isAsync) {
  if (obj == null) return false;
  if (isAsync === true) return fn(obj[Symbol.asyncIterator]);
  if (isAsync === false) return fn(obj[Symbol.iterator]);
  return fn(obj[Symbol.asyncIterator]) || fn(obj[Symbol.iterator]);
}
function isDestroyed(stream) {
  if (!isNodeStream(stream)) return null;
  const state = stream._writableState || stream._readableState;
  return !!(stream.destroyed || stream[kIsDestroyed] || state?.destroyed);
}
function isWritableEnded(stream) {
  if (!isWritableNodeStream(stream)) return null;
  if (stream.writableEnded === true) return true;
  const w = stream._writableState;
  if (w?.errored) return false;
  if (typeof w?.ended !== 'boolean') return null;
  return w.ended;
}
function isWritableFinished(stream, strict) {
  if (!isWritableNodeStream(stream)) return null;
  if (stream.writableFinished === true) return true;
  const w = stream._writableState;
  if (w?.errored) return false;
  if (typeof w?.finished !== 'boolean') return null;
  return !!(w.finished || (strict === false && w.ended === true && w.length === 0));
}
function isReadableEnded(stream) {
  if (!isReadableNodeStream(stream)) return null;
  if (stream.readableEnded === true) return true;
  const r = stream._readableState;
  if (!r || r.errored) return false;
  if (typeof r?.ended !== 'boolean') return null;
  return r.ended;
}
function isReadableFinished(stream, strict) {
  if (!isReadableNodeStream(stream)) return null;
  const r = stream._readableState;
  if (r?.errored) return false;
  if (typeof r?.endEmitted !== 'boolean') return null;
  return !!(r.endEmitted || (strict === false && r.ended === true && r.length === 0));
}
function isReadable(stream) {
  if (stream && stream[kIsReadable] != null) return stream[kIsReadable];
  if (typeof stream?.readable !== 'boolean') return null;
  if (isDestroyed(stream)) return false;
  return isReadableNodeStream(stream) && stream.readable && !isReadableFinished(stream);
}
function isWritable(stream) {
  if (stream && stream[kIsWritable] != null) return stream[kIsWritable];
  if (typeof stream?.writable !== 'boolean') return null;
  if (isDestroyed(stream)) return false;
  return isWritableNodeStream(stream) && stream.writable && !isWritableEnded(stream);
}
function isFinished(stream, opts) {
  if (!isNodeStream(stream)) return null;
  if (isDestroyed(stream)) return true;
  if (opts?.readable !== false && isReadable(stream)) return false;
  if (opts?.writable !== false && isWritable(stream)) return false;
  return true;
}
function isWritableErrored(stream) { if (!isNodeStream(stream)) return null; if (stream.writableErrored) return stream.writableErrored; return stream._writableState?.errored ?? null; }
function isReadableErrored(stream) { if (!isNodeStream(stream)) return null; if (stream.readableErrored) return stream.readableErrored; return stream._readableState?.errored ?? null; }
function isOutgoingMessage(s) { return typeof s._closed === 'boolean' && typeof s._defaultKeepAlive === 'boolean' && typeof s._removedConnection === 'boolean' && typeof s._removedContLen === 'boolean'; }
function isServerResponse(s) { return typeof s._sent100 === 'boolean' && isOutgoingMessage(s); }
function isServerRequest(s) { return typeof s._consuming === 'boolean' && typeof s._dumped === 'boolean' && s.req?.upgradeOrConnect === undefined; }
function isClosed(stream) {
  if (!isNodeStream(stream)) return null;
  if (typeof stream.closed === 'boolean') return stream.closed;
  const w = stream._writableState, r = stream._readableState;
  if (typeof w?.closed === 'boolean' || typeof r?.closed === 'boolean') return w?.closed || r?.closed;
  if (typeof stream._closed === 'boolean' && isOutgoingMessage(stream)) return stream._closed;
  return null;
}
function willEmitClose(stream) {
  if (!isNodeStream(stream)) return null;
  const w = stream._writableState, r = stream._readableState, state = w || r;
  return (!state && isServerResponse(stream)) || !!(state?.autoDestroy && state.emitClose && state.closed === false);
}
const isDisturbed = (stream) => !!(stream && (stream[kIsDisturbed] ?? (stream.readableDidRead || stream.readableAborted)));
const isErrored = (stream) => !!(stream && (stream[kIsErrored] ?? stream.readableErrored ?? stream.writableErrored ?? stream._readableState?.errorEmitted ?? stream._writableState?.errorEmitted ?? stream._readableState?.errored ?? stream._writableState?.errored));

module.exports = {
  kIsDestroyed, kIsErrored, kIsReadable, kIsWritable, kIsDisturbed, kIsClosedPromise, kControllerErrorFunction,
  isReadableNodeStream, isWritableNodeStream, isDuplexNodeStream, isNodeStream, isReadableStream, isWritableStream, isTransformStream, isWebStream, isIterable, isDestroyed,
  isWritableEnded, isWritableFinished, isReadableEnded, isReadableFinished, isReadable, isWritable, isFinished, isWritableErrored, isReadableErrored, isClosed, isOutgoingMessage, isServerResponse, isServerRequest,
  willEmitClose, isDisturbed, isErrored,
};
