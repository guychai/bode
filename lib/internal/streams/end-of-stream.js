'use strict';
const { AbortError, codes: { ERR_INVALID_ARG_TYPE, ERR_STREAM_PREMATURE_CLOSE } } = require('internal/errors');
const { once } = require('internal/util');
const { validateAbortSignal, validateFunction, validateObject, validateBoolean } = require('internal/validators');
const u = require('internal/streams/utils');
const isRequest = (stream) => stream.setHeader && typeof stream.abort === 'function';
const nop = () => {};

function eos(stream, options, callback) {
  if (arguments.length === 2) { callback = options; options = {}; } else if (options == null) options = {}; else validateObject(options, 'options');
  validateFunction(callback, 'callback');
  validateAbortSignal(options.signal, 'options.signal');
  const { AsyncContextFrame } = require('internal/async_context');
  const frame = AsyncContextFrame.current();
  if (frame !== undefined) { const inner = callback; callback = function(...a) { const p = AsyncContextFrame.exchange(frame); try { return Reflect.apply(inner, this, a); } finally { AsyncContextFrame.exchange(p); } }; }
  callback = once(callback);
  if (u.isReadableStream(stream) || u.isWritableStream(stream)) return eosWeb(stream, options, callback);
  if (!u.isNodeStream(stream)) throw new ERR_INVALID_ARG_TYPE('stream', ['ReadableStream', 'WritableStream', 'Stream'], stream);
  const readable = options.readable ?? u.isReadableNodeStream(stream);
  const writable = options.writable ?? u.isWritableNodeStream(stream);
  const w = stream._writableState, r = stream._readableState;
  const onlegacyfinish = () => { if (!stream.writable) onfinish(); };
  let willEmitClose = u.willEmitClose(stream) && u.isReadableNodeStream(stream) === readable && u.isWritableNodeStream(stream) === writable;
  let writableFinished = u.isWritableFinished(stream, false);
  const onfinish = () => {
    writableFinished = true;
    if (stream.destroyed) willEmitClose = false;
    if (willEmitClose && (!stream.readable || readable)) return;
    if (!readable || readableFinished) callback.call(stream);
  };
  let readableFinished = u.isReadableFinished(stream, false);
  const onend = () => {
    readableFinished = true;
    if (stream.destroyed) willEmitClose = false;
    if (willEmitClose && (!stream.writable || writable)) return;
    if (!writable || writableFinished) callback.call(stream);
  };
  const onerror = (err) => callback.call(stream, err);
  let closed = u.isClosed(stream);
  const onclose = () => {
    closed = true;
    const errored = u.isWritableErrored(stream) || u.isReadableErrored(stream);
    if (errored && typeof errored !== 'boolean') return callback.call(stream, errored);
    if (readable && !readableFinished && u.isReadableNodeStream(stream, true) && !u.isReadableFinished(stream, false)) return callback.call(stream, new ERR_STREAM_PREMATURE_CLOSE());
    if (writable && !writableFinished && !u.isWritableFinished(stream, false)) return callback.call(stream, new ERR_STREAM_PREMATURE_CLOSE());
    return callback.call(stream);
  };
  const onclosed = () => {
    closed = true;
    const errored = u.isWritableErrored(stream) || u.isReadableErrored(stream);
    if (errored && typeof errored !== 'boolean') return callback.call(stream, errored);
    return callback.call(stream);
  };
  const onrequest = () => stream.req.on('finish', onfinish);
  if (isRequest(stream)) {
    stream.on('complete', onfinish);
    if (!willEmitClose) stream.on('abort', onclose);
    if (stream.req) onrequest(); else stream.on('request', onrequest);
  } else if (writable && !w) { stream.on('end', onlegacyfinish); stream.on('close', onlegacyfinish); }
  if (!willEmitClose && typeof stream.aborted === 'boolean') stream.on('aborted', onclose);
  stream.on('end', onend);
  stream.on('finish', onfinish);
  if (options.error !== false) stream.on('error', onerror);
  stream.on('close', onclose);
  if (closed) process.nextTick(onclose);
  else if (w?.errorEmitted || r?.errorEmitted) { if (!willEmitClose) process.nextTick(onclosed); } else if (!readable && (!willEmitClose || u.isReadable(stream)) && (writableFinished || u.isWritable(stream) === false) && (w == null || w.pendingcb === undefined || w.pendingcb === 0)) process.nextTick(onclosed);
  else if (!writable && (!willEmitClose || u.isWritable(stream)) && (readableFinished || u.isReadable(stream) === false)) process.nextTick(onclosed);
  else if (r && stream.req && stream.aborted) process.nextTick(onclosed);
  const cleanup = () => {
    callback = nop;
    for (const [e, f] of [['aborted', onclose], ['complete', onfinish], ['abort', onclose], ['request', onrequest], ['end', onlegacyfinish], ['close', onlegacyfinish], ['finish', onfinish], ['end', onend], ['error', onerror], ['close', onclose]]) stream.removeListener(e, f);
    stream.req?.removeListener?.('finish', onfinish);
  };
  if (options.signal && !closed) {
    const abort = () => {
      const endCallback = callback;
      cleanup();
      endCallback.call(stream, new AbortError(undefined, { cause: options.signal.reason }));
    };
    if (options.signal.aborted) process.nextTick(abort);
    else {
      const disposable = require('events').addAbortListener(options.signal, abort);
      const original = callback;
      callback = once((...args) => { disposable[Symbol.dispose](); original.apply(stream, args); });
    }
  }
  return cleanup;
}
function eosWeb(stream, options, callback) {
  let aborted = false, abort = nop;
  if (options.signal) {
    abort = () => { aborted = true; callback.call(stream, new AbortError(undefined, { cause: options.signal.reason })); };
    if (options.signal.aborted) process.nextTick(abort);
    else {
      const disposable = require('events').addAbortListener(options.signal, abort);
      const original = callback;
      callback = once((...args) => { disposable[Symbol.dispose](); original.apply(stream, args); });
    }
  }
  const done = (...args) => { if (!aborted) process.nextTick(() => callback.apply(stream, args)); };
  stream[u.kIsClosedPromise].promise.then(() => done(), done);
  return nop;
}
function finished(stream, opts) {
  let autoCleanup = false;
  opts ??= {};
  if (opts?.cleanup) { validateBoolean(opts.cleanup, 'cleanup'); autoCleanup = opts.cleanup; }
  return new Promise((resolve, reject) => {
    const cleanup = eos(stream, opts, (err) => { if (autoCleanup) cleanup(); if (err) reject(err); else resolve(); });
  });
}
module.exports = { eos, finished };
