'use strict';
const { AbortError, codes: { ERR_INVALID_ARG_TYPE, ERR_STREAM_PREMATURE_CLOSE } } = require('internal/errors');
const { once } = require('internal/util');
const { validateAbortSignal, validateFunction, validateObject, validateBoolean } = require('internal/validators');
const u = require('internal/streams/utils');
const isRequest = (stream) => stream.setHeader && typeof stream.abort === 'function';
const nop = () => {};
/** Option for internal callers: a stream that is over already is reported before eos() returns. */
const kSynchronousCallback = Symbol('kSynchronousCallback');

/** Makes a callback run in the async context of now. */
function inContext(fn) {
  const { AsyncContextFrame } = require('internal/async_context');
  if (require('internal/async_hooks').enabledHooksExist()) {
    const resource = new (require('async_hooks').AsyncResource)('STREAM_END_OF_STREAM');
    return function(...args) { return resource.runInAsyncScope(fn, this, ...args); };
  }
  const frame = AsyncContextFrame.current();
  if (frame === undefined) return fn;
  return function(...args) { const prior = AsyncContextFrame.exchange(frame); try { return Reflect.apply(fn, this, args); } finally { AsyncContextFrame.exchange(prior); } };
}

function eos(stream, options, callback) {
  if (arguments.length === 2) { callback = options; options = {}; } else if (options == null) options = {}; else validateObject(options, 'options');
  validateFunction(callback, 'callback');
  validateAbortSignal(options.signal, 'options.signal');
  if (u.isReadableStream(stream) || u.isWritableStream(stream)) return eosWeb(stream, options, once(inContext(callback)));
  if (!u.isNodeStream(stream)) throw new ERR_INVALID_ARG_TYPE('stream', ['ReadableStream', 'WritableStream', 'Stream'], stream);
  const readable = options.readable ?? u.isReadableNodeStream(stream);
  const writable = options.writable ?? u.isWritableNodeStream(stream);
  const w = stream._writableState, r = stream._readableState;
  let willEmitClose = u.willEmitClose(stream) && u.isReadableNodeStream(stream) === readable && u.isWritableNodeStream(stream) === writable;
  let writableFinished = u.isWritableFinished(stream, false), readableFinished = u.isReadableFinished(stream, false);

  // Streams that are over already: undefined while there is something to wait for, else the error or null.
  const errored = () => { const e = u.isWritableErrored(stream) || u.isReadableErrored(stream); return (e && typeof e !== 'boolean') ? e : null; };
  const closeError = () => {
    const e = errored();
    if (e) return e;
    if (readable && !readableFinished && u.isReadableNodeStream(stream, true) && !u.isReadableFinished(stream, false)) return new ERR_STREAM_PREMATURE_CLOSE();
    if (writable && !writableFinished && !u.isWritableFinished(stream, false)) return new ERR_STREAM_PREMATURE_CLOSE();
    return null;
  };
  // closed as far as the protocol goes, while the rest of the data waits to be read
  const endPending = () => !stream.destroyed && readable && !readableFinished && r?.ended === true && !r.errored && (!writable || writableFinished);
  let result;
  if (u.isClosed(stream)) { if (!endPending()) result = closeError(); } else if (w?.errorEmitted || r?.errorEmitted) { if (!willEmitClose) result = errored(); } else if ((
    !readable && (!willEmitClose || u.isReadable(stream)) && (writableFinished || u.isWritable(stream) === false) && (w == null || w.pendingcb === undefined || w.pendingcb === 0)) ||
    (!writable && (!willEmitClose || u.isWritable(stream)) && (readableFinished || u.isReadable(stream) === false)) || (r && stream.req && stream.aborted)) result = errored();
  if (result !== undefined || options.signal?.aborted) {
    const ignoreErrors = result !== undefined && options.error !== false;
    result = result === undefined ? new AbortError(undefined, { cause: options.signal.reason }) : result;
    if (ignoreErrors) stream.on('error', nop);
    const report = () => Reflect.apply(callback, stream, result === null ? [] : [result]);
    if (options[kSynchronousCallback]) report(); else { callback = inContext(callback); process.nextTick(report); }
    return () => { callback = nop; if (ignoreErrors) stream.removeListener('error', nop); };
  }
  callback = once(inContext(callback));

  const onlegacyfinish = () => { if (!stream.writable) onfinish(); };
  const onfinish = () => {
    writableFinished = true;
    if (stream.destroyed) willEmitClose = false;
    if (willEmitClose && (!stream.readable || readable)) return;
    if (!readable || readableFinished) callback.call(stream);
  };
  const onend = () => {
    readableFinished = true;
    if (stream.destroyed) willEmitClose = false;
    if (willEmitClose && (!stream.writable || writable)) return;
    if (!writable || writableFinished) callback.call(stream);
  };
  const onerror = (err) => callback.call(stream, err);
  const onclose = () => { const e = closeError(); if (e === null) callback.call(stream); else callback.call(stream, e); };
  const onaborted = () => { if (!endPending()) onclose(); };
  const onrequest = () => stream.req.on('finish', onfinish);
  if (isRequest(stream)) {
    stream.on('complete', onfinish);
    if (!willEmitClose) stream.on('abort', onclose);
    if (stream.req) onrequest(); else stream.on('request', onrequest);
  } else if (writable && !w) { stream.on('end', onlegacyfinish); stream.on('close', onlegacyfinish); }
  if (!willEmitClose && typeof stream.aborted === 'boolean') stream.on('aborted', onaborted);
  stream.on('end', onend);
  stream.on('finish', onfinish);
  if (options.error !== false) stream.on('error', onerror);
  stream.on('close', onclose);
  const cleanup = () => {
    callback = nop;
    for (const [e, f] of [['aborted', onaborted], ['complete', onfinish], ['abort', onclose], ['request', onrequest], ['end', onlegacyfinish], ['close', onlegacyfinish], ['finish', onfinish], ['end', onend], ['error', onerror], ['close', onclose]]) stream.removeListener(e, f);
    stream.req?.removeListener?.('finish', onfinish);
  };
  if (options.signal) {
    const abort = () => {
      const endCallback = callback;
      cleanup();
      endCallback.call(stream, new AbortError(undefined, { cause: options.signal.reason }));
    };
    const disposable = require('events').addAbortListener(options.signal, abort);
    const original = callback;
    callback = once((...args) => { disposable[Symbol.dispose](); original.apply(stream, args); });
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
module.exports = { eos, finished, kSynchronousCallback };
