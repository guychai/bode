'use strict';
const { once } = require('internal/util');
const { eos } = require('internal/streams/end-of-stream');
const { destroyer: destroyStream } = require('internal/streams/destroy');
const { aggregateTwoErrors, AbortError, codes: { ERR_INVALID_ARG_TYPE, ERR_INVALID_RETURN_VALUE, ERR_MISSING_ARGS, ERR_STREAM_DESTROYED, ERR_STREAM_PREMATURE_CLOSE, ERR_STREAM_UNABLE_TO_PIPE } } = require('internal/errors');
const { validateFunction, validateAbortSignal } = require('internal/validators');
const u = require('internal/streams/utils');
let Readable, PassThrough;

function destroyer(stream, reading, writing) {
  let finished = false;
  stream.on('close', () => { finished = true; });
  const cleanup = eos(stream, { readable: reading, writable: writing }, (err) => { finished = !err; });
  return { destroy(err) { if (finished) return; finished = true; destroyStream(stream, err || new ERR_STREAM_DESTROYED('pipe')); }, cleanup };
}
function popCallback(streams) { validateFunction(streams[streams.length - 1], 'streams[stream.length - 1]'); return streams.pop(); }
/** Legacy streams are not iterable, and must not be touched before someone iterates. */
async function* fromReadable(val) {
  Readable ??= require('internal/streams/readable');
  yield* Readable.prototype[Symbol.asyncIterator].call(val);
}
function makeAsyncIterable(val) {
  if (u.isIterable(val)) return val;
  if (u.isReadableNodeStream(val)) return fromReadable(val);
  throw new ERR_INVALID_ARG_TYPE('val', ['Readable', 'Iterable', 'AsyncIterable'], val);
}
async function pumpToNode(iterable, writable, finish, { end }) {
  let error, onresolve = null;
  const resume = (err) => { if (err) error = err; if (onresolve) { const cb = onresolve; onresolve = null; cb(); } };
  const wait = () => new Promise((resolve, reject) => { if (error) reject(error); else onresolve = () => { if (error) reject(error); else resolve(); }; });
  writable.on('drain', resume);
  const cleanup = eos(writable, { readable: false }, resume);
  try {
    if (writable.writableNeedDrain) await wait();
    for await (const chunk of iterable) if (!writable.write(chunk)) await wait();
    if (end) { writable.end(); await wait(); }
    finish();
  } catch (err) { finish(error !== err ? aggregateTwoErrors(error, err) : err); } finally { cleanup(); writable.off('drain', resume); }
}
async function pumpToWeb(readable, writable, finish, { end }) {
  if (u.isTransformStream(writable)) writable = writable.writable;
  const writer = writable.getWriter();
  try {
    for await (const chunk of readable) { await writer.ready; writer.write(chunk).catch(() => {}); }
    await writer.ready;
    if (end) await writer.close();
    finish();
  } catch (err) { try { await writer.abort(err); finish(err); } catch (e) { finish(e); } }
}
function pipeline(...streams) { return pipelineImpl(streams, once(popCallback(streams))); }
function pipelineImpl(streams, callback, opts) {
  if (streams.length === 1 && Array.isArray(streams[0])) streams = streams[0];
  if (streams.length < 2) throw new ERR_MISSING_ARGS('streams');
  const ac = new AbortController();
  const { signal } = ac;
  const outerSignal = opts?.signal;
  const lastStreamCleanup = [];
  validateAbortSignal(outerSignal, 'options.signal');
  const abort = () => finishImpl(new AbortError(undefined, { cause: outerSignal?.reason }));
  let disposable;
  if (outerSignal) disposable = require('events').addAbortListener(outerSignal, abort);
  let error, value, finishCount = 0;
  const destroys = [];
  const finish = (err) => finishImpl(err, --finishCount === 0);
  const finishOnlyHandleError = (err) => finishImpl(err, false);
  function finishImpl(err, final) {
    if (err && (!error || error.code === 'ERR_STREAM_PREMATURE_CLOSE' || error.name === 'AbortError')) error = err;
    if (!error && !final) return;
    while (destroys.length) destroys.shift()(error);
    disposable?.[Symbol.dispose]();
    ac.abort();
    if (final) { if (!error) lastStreamCleanup.forEach((fn) => fn()); process.nextTick(callback, error, value); }
  }
  let ret;
  for (let i = 0; i < streams.length; i++) {
    const stream = streams[i];
    const reading = i < streams.length - 1, writing = i > 0;
    const next = streams[i + 1];
    const end = reading || opts?.end !== false;
    const isLastStream = i === streams.length - 1;
    if (u.isNodeStream(stream)) {
      if (next?.closed || next?.destroyed) throw new ERR_STREAM_UNABLE_TO_PIPE();
      if (end) { const { destroy, cleanup } = destroyer(stream, reading, writing); destroys.push(destroy); if (u.isReadable(stream) && isLastStream) lastStreamCleanup.push(cleanup); }
      const onError = (err) => { if (err && err.name !== 'AbortError' && err.code !== 'ERR_STREAM_PREMATURE_CLOSE') finishOnlyHandleError(err); };
      stream.on('error', onError);
      if (u.isReadable(stream) && isLastStream) lastStreamCleanup.push(() => stream.removeListener('error', onError));
    }
    if (i === 0) {
      if (typeof stream === 'function') { ret = stream({ signal }); if (!u.isIterable(ret)) throw new ERR_INVALID_RETURN_VALUE('Iterable, AsyncIterable or Stream', 'source', ret); } else if (u.isIterable(stream) || u.isReadableNodeStream(stream) || u.isTransformStream(stream)) ret = stream;
      else { require('internal/streams/duplex'); ret = require('internal/streams/duplex').from(stream); }
    } else if (typeof stream === 'function') {
      if (u.isTransformStream(ret)) ret = makeAsyncIterable(ret?.readable); else ret = makeAsyncIterable(ret);
      ret = stream(ret, { signal });
      if (reading) { if (!u.isIterable(ret, true)) throw new ERR_INVALID_RETURN_VALUE('AsyncIterable', `transform[${i - 1}]`, ret); } else {
        ({ PassThrough } = require('internal/streams/transform'));
        const pt = new PassThrough({ objectMode: true });
        const then = ret?.then;
        if (typeof then === 'function') {
          finishCount++;
          then.call(ret, (val) => { value = val; if (val != null) pt.write(val); if (end) pt.end(); process.nextTick(finish); }, (err) => { pt.destroy(err); process.nextTick(finish, err); });
        } else if (u.isIterable(ret, true)) { finishCount++; pumpToNode(ret, pt, finish, { end }); } else if (u.isReadableStream(ret) || u.isTransformStream(ret)) { finishCount++; pumpToNode(ret.readable || ret, pt, finish, { end }); } else throw new ERR_INVALID_RETURN_VALUE('AsyncIterable or Promise', 'destination', ret);
        ret = pt;
        const { destroy, cleanup } = destroyer(ret, false, true);
        destroys.push(destroy);
        if (isLastStream) lastStreamCleanup.push(cleanup);
      }
    } else if (u.isNodeStream(stream)) {
      if (u.isReadableNodeStream(ret)) {
        finishCount += 2;
        const cleanup = pipe(ret, stream, finish, finishOnlyHandleError, { end });
        if (u.isReadable(stream) && isLastStream) lastStreamCleanup.push(cleanup);
      } else if (u.isTransformStream(ret) || u.isReadableStream(ret)) { finishCount++; pumpToNode(ret.readable || ret, stream, finish, { end }); } else if (u.isIterable(ret)) { finishCount++; pumpToNode(ret, stream, finish, { end }); } else throw new ERR_INVALID_ARG_TYPE('val', ['Readable', 'Iterable', 'AsyncIterable', 'ReadableStream', 'TransformStream'], ret);
      ret = stream;
    } else if (u.isWebStream(stream)) {
      if (u.isReadableNodeStream(ret)) { finishCount++; pumpToWeb(makeAsyncIterable(ret), stream, finish, { end }); } else if (u.isReadableStream(ret) || u.isIterable(ret)) { finishCount++; pumpToWeb(ret, stream, finish, { end }); } else if (u.isTransformStream(ret)) { finishCount++; pumpToWeb(ret.readable, stream, finish, { end }); } else throw new ERR_INVALID_ARG_TYPE('val', ['Readable', 'Iterable', 'AsyncIterable', 'ReadableStream', 'TransformStream'], ret);
      ret = stream;
    } else ret = require('internal/streams/duplex').from(stream);
  }
  if (signal?.aborted || outerSignal?.aborted) process.nextTick(abort);
  return ret;
}
function pipe(src, dst, finish, finishOnlyHandleError, { end }) {
  let ended = false;
  dst.on('close', () => { if (!ended) finishOnlyHandleError(new ERR_STREAM_PREMATURE_CLOSE()); });
  src.pipe(dst, { end: false });
  if (end) {
    const endFn = () => { ended = true; dst.end(); };
    if (u.isReadableFinished(src)) process.nextTick(endFn); else src.once('end', endFn);
  } else finish();
  eos(src, { readable: true, writable: false }, (err) => {
    const r = src._readableState;
    if (err && err.code === 'ERR_STREAM_PREMATURE_CLOSE' && r?.ended && !r.errored && !r.errorEmitted) src.once('end', finish).once('error', finish);
    else finish(err);
  });
  return eos(dst, { readable: false, writable: true }, finish);
}
module.exports = { pipelineImpl, pipeline };
