'use strict';
// Conversions between Node streams and web streams.
const { AbortError, codes: { ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_STREAM_PREMATURE_CLOSE } } = require('internal/errors');
const { validateBoolean, validateObject, validateOneOf } = require('internal/validators');
const { kEmptyObject, normalizeEncoding, setOwnProperty } = require('internal/util');
const { AsyncContextFrame } = require('internal/async_context');
const { isDestroyed, isReadable, isWritable, isWritableEnded } = require('internal/streams/utils');
const { destroyer: destroy } = require('internal/streams/destroy');
const { eos, kSynchronousCallback } = require('internal/streams/end-of-stream');
const { nop, resolved, ByteLengthQueuingStrategy, CountQueuingStrategy } = require('internal/webstreams/util');
const { ReadableStream, isReadableStream, readerState, read } = require('internal/webstreams/readable');
const { WritableStream, isWritableStream, writerState, writeChunk } = require('internal/webstreams/writable');
const Readable = require('internal/streams/readable');
const Writable = require('internal/streams/writable');
const Duplex = require('internal/streams/duplex');

const kValidateChunk = Symbol('kValidateChunk'), kDestroyOnSyncError = Symbol('kDestroyOnSyncError');
const zlibFailures = new Set(['Z_NEED_DICT', 'Z_ERRNO', 'Z_STREAM_ERROR', 'Z_DATA_ERROR', 'Z_MEM_ERROR', 'Z_BUF_ERROR', 'Z_VERSION_ERROR']);
/** The error a web stream reports for a failed Node stream. */
function webError(cause) {
  const code = cause?.code;
  if (code === 'ERR_STREAM_PREMATURE_CLOSE') return new AbortError(undefined, { cause });
  if (zlibFailures.has(code) || `${code}`.startsWith('ERR__ERROR_')) { const e = new TypeError(undefined, { cause }); setOwnProperty(e, 'code', code); return e; }
  return cause;
}
const isArrayBuffer = (v) => v !== null && typeof v === 'object' && /^(Shared)?ArrayBuffer$/.test(sys.kindOf(v));

function newWritableStreamFromStreamWritable(writable, options = kEmptyObject) {
  if (typeof writable?.write !== 'function' || typeof writable.on !== 'function') throw new ERR_INVALID_ARG_TYPE('streamWritable', 'stream.Writable', writable);
  if (isDestroyed(writable) || !isWritable(writable)) { const closed = new WritableStream(); closed.close(); return closed; }
  const highWaterMark = writable.writableHighWaterMark;
  const strategy = writable.writableObjectMode ? new CountQueuingStrategy({ highWaterMark }) : { highWaterMark, size: (chunk) => chunk?.byteLength ?? chunk?.length ?? 1 };
  let controller, drained, closed;
  const cleanup = eos(writable, (error) => {
    error = webError(error);
    cleanup();
    // whatever is reported from here on is known already
    writable.on('error', () => {});
    if (error != null) {
      drained?.reject(error);
      closed?.reject(error);
      closed = undefined;
      controller?.error(error);
      controller = undefined;
    } else if (closed) { closed.resolve(); closed = undefined; } else { controller?.error(new AbortError()); controller = undefined; }
  });
  writable.on('drain', () => drained?.resolve());
  return new WritableStream({
    start(c) { controller = c; },
    write(chunk) {
      try {
        options[kValidateChunk]?.(chunk);
        if (!writable.writableObjectMode && isArrayBuffer(chunk)) chunk = new Uint8Array(chunk);
        if (writable.writableNeedDrain || !writable.write(chunk)) {
          drained = Promise.withResolvers();
          if (!writable.writableNeedDrain) drained.resolve();
          return drained.promise.finally(() => { drained = undefined; });
        }
        return undefined;
      } catch (error) {
        if (options[kDestroyOnSyncError]) destroy(writable, error);
        throw error;
      }
    },
    abort(reason) { destroy(writable, reason); },
    close() {
      if (closed === undefined && !isWritableEnded(writable)) { closed = Promise.withResolvers(); writable.end(); return closed.promise; }
      controller = undefined;
      return Promise.resolve();
    },
  }, strategy);
}

const callLater = (callback, error) => { try { callback(error); } catch (e) { process.nextTick(() => { throw e; }); } };
/** The write and writev methods of a Node stream that writes to `writer`; `target` gives that stream. */
function writeMethods(writer, target, { decodeStrings, objectMode }) {
  const w = writerState(writer);
  function writeAll(chunks, callback) {
    const frame = AsyncContextFrame.current();
    let pending = chunks.length, failure;
    const finish = () => {
      const report = () => { try { callback(failure?.error); } catch (e) { process.nextTick(() => destroy(target(), e)); } };
      const now = AsyncContextFrame.current();
      if (now === frame && !failure) { report(); return; }
      AsyncContextFrame.exchange(frame);
      resolved.then(report);
      AsyncContextFrame.exchange(now);
    };
    const settled = () => { if (--pending === 0) finish(); };
    const request = { resolve: settled, reject(error) { failure ??= { error }; settled(); } };
    const start = () => { for (const chunk of chunks) { if (w.stream) writeChunk(w, chunk, request); else request.reject(new ERR_STREAM_PREMATURE_CLOSE()); } };
    if (!w.stream || w.stream.controller.started) start(); else writer.ready.then(start, start);
  }
  return {
    writev(chunks, callback) { writeAll(chunks.map((c) => c.chunk), callback); },
    write(chunk, encoding, callback) {
      if (typeof chunk === 'string' && decodeStrings && !objectMode) {
        const b = Buffer.from(chunk, normalizeEncoding(encoding));
        chunk = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
      }
      writeAll([chunk], callback);
    },
  };
}
/** The read method of a Node stream that reads from `reader`. */
function readMethod(reader, target) {
  const r = readerState(reader);
  let chunk;
  const forward = () => { const value = chunk; chunk = undefined; target().push(value); };
  const request = { chunk(value) { chunk = value; resolved.then(forward); }, close() { target().push(null); }, error(e) { destroy(target(), e); } };
  return () => { if (r.stream) read(r, request); };
}

function newStreamWritableFromWritableStream(stream, options = kEmptyObject) {
  if (!isWritableStream(stream)) throw new ERR_INVALID_ARG_TYPE('writableStream', 'WritableStream', stream);
  validateObject(options, 'options');
  const { highWaterMark, decodeStrings = true, objectMode = false, signal } = options;
  validateBoolean(objectMode, 'options.objectMode');
  validateBoolean(decodeStrings, 'options.decodeStrings');
  const writer = stream.getWriter();
  let closed = false;
  const writable = new Writable({
    highWaterMark, objectMode, decodeStrings, signal, ...writeMethods(writer, () => writable, { decodeStrings, objectMode }),
    destroy(error, callback) {
      const done = () => callLater(callback, error);
      if (closed) done(); else (error != null ? writer.abort(error) : writer.close()).then(done, done);
    },
    final(callback) {
      const done = (error) => { try { callback(error); } catch (e) { process.nextTick(() => destroy(writable, e)); } };
      if (!closed) writer.close().then(done, done);
    },
  });
  writer.closed.then(() => { closed = true; if (!isWritableEnded(writable)) destroy(writable, new ERR_STREAM_PREMATURE_CLOSE()); }, (e) => { closed = true; destroy(writable, e); });
  return writable;
}

const kErrorHandled = Symbol('kErrorHandled');
function newReadableStreamFromStreamReadable(readable, options = kEmptyObject) {
  if (typeof readable?._readableState !== 'object') throw new ERR_INVALID_ARG_TYPE('streamReadable', 'stream.Readable', readable);
  validateObject(options, 'options');
  if (options.type !== undefined) validateOneOf(options.type, 'options.type', ['bytes', undefined]);
  const bytes = options.type === 'bytes';
  const live = isReadable(readable), objectMode = readable.readableObjectMode;
  let controller, over = false, strategy;
  const source = { __proto__: null, type: bytes ? 'bytes' : undefined, start(c) { controller = c; }, cancel(reason) { over = true; destroy(readable, reason); } };
  if (live) {
    source.pull = () => { readable.resume(); };
    const highWaterMark = readable.readableHighWaterMark;
    strategy = bytes ? { highWaterMark } : options.strategy ?? new (objectMode ? CountQueuingStrategy : ByteLengthQueuingStrategy)({ highWaterMark });
  }
  const stream = new ReadableStream(source, strategy);
  let cleanup = nop;
  cleanup = eos(readable, { __proto__: null, writable: false, [kSynchronousCallback]: true }, (error) => {
    error = webError(error);
    cleanup();
    if (!(kErrorHandled in readable)) { readable.on('error', nop); readable[kErrorHandled] = true; }
    if (over) return;
    over = true;
    if (error) { controller.error(error); return; }
    controller.close();
    if (bytes) controller.byobRequest?.respond(0);
  });
  if (over) cleanup();
  else if (live) {
    readable.pause();
    readable.on('data', (chunk) => {
      if (over) return;
      if (Buffer.isBuffer(chunk) && !objectMode) chunk = new Uint8Array(chunk);
      controller.enqueue(chunk);
      if (controller.desiredSize <= 0) readable.pause();
    });
  }
  return stream;
}

function newStreamReadableFromReadableStream(stream, options = kEmptyObject) {
  if (!isReadableStream(stream)) throw new ERR_INVALID_ARG_TYPE('readableStream', 'ReadableStream', stream);
  validateObject(options, 'options');
  const { highWaterMark, encoding, objectMode = false, signal } = options;
  if (encoding !== undefined && !Buffer.isEncoding(encoding)) throw new ERR_INVALID_ARG_VALUE('options.encoding', encoding);
  validateBoolean(objectMode, 'options.objectMode');
  const reader = stream.getReader();
  let closed = false;
  const readable = new Readable({
    objectMode, highWaterMark, encoding, signal, read: readMethod(reader, () => readable),
    destroy(error, callback) { const done = () => callLater(callback, error); if (closed) done(); else reader.cancel(error).then(done, done); },
  });
  reader.closed.then(() => { closed = true; }, (e) => { closed = true; destroy(readable, e); });
  return readable;
}

let warned = false;
function newReadableWritablePairFromDuplex(duplex, options = kEmptyObject) {
  if (typeof duplex?._writableState !== 'object' || typeof duplex?._readableState !== 'object') throw new ERR_INVALID_ARG_TYPE('duplex', 'stream.Duplex', duplex);
  validateObject(options, 'options');
  let type = options.readableType;
  if (type == null && options.type != null) {
    if (!warned) { warned = true; process.emitWarning("Passing 'options.type' to Duplex.toWeb() is deprecated. To specify the ReadableStream type, use 'options.readableType'.", 'DeprecationWarning', 'DEP0201'); }
    type = options.type;
  }
  const gone = isDestroyed(duplex);
  const canWrite = !gone && isWritable(duplex), canRead = !gone && isReadable(duplex);
  const writable = canWrite ? newWritableStreamFromStreamWritable(duplex, options) : new WritableStream();
  if (!canWrite) writable.close();
  const readable = canRead ? newReadableStreamFromStreamReadable(duplex, { __proto__: null, type }) : new ReadableStream({ type });
  if (!canRead) readable.cancel();
  return gone ? { readable, writable } : { writable, readable };
}

function newStreamDuplexFromReadableWritablePair(pair = kEmptyObject, options = kEmptyObject) {
  validateObject(pair, 'pair');
  if (!isReadableStream(pair.readable)) throw new ERR_INVALID_ARG_TYPE('pair.readable', 'ReadableStream', pair.readable);
  if (!isWritableStream(pair.writable)) throw new ERR_INVALID_ARG_TYPE('pair.writable', 'WritableStream', pair.writable);
  validateObject(options, 'options');
  const { allowHalfOpen = false, objectMode = false, encoding, decodeStrings = true, highWaterMark, signal } = options;
  validateBoolean(objectMode, 'options.objectMode');
  if (encoding !== undefined && !Buffer.isEncoding(encoding)) throw new ERR_INVALID_ARG_VALUE('options.encoding', encoding);
  const writer = pair.writable.getWriter(), reader = pair.readable.getReader();
  let writableClosed = false, readableClosed = false;
  const duplex = new Duplex({
    allowHalfOpen, highWaterMark, objectMode, encoding, decodeStrings, signal,
    ...writeMethods(writer, () => duplex, { decodeStrings, objectMode }), read: readMethod(reader, () => duplex),
    final(callback) {
      const done = (error) => { try { callback(error); } catch (e) { process.nextTick(() => destroy(duplex, e)); } };
      if (!writableClosed) writer.close().then(done, done);
    },
    destroy(error, callback) {
      const done = () => callLater(callback, error);
      if (writableClosed && readableClosed) { done(); return; }
      Promise.all([writableClosed ? undefined : writer.abort(error), readableClosed ? undefined : reader.cancel(error)]).then(done, done);
    },
  });
  const failed = (e) => { writableClosed = readableClosed = true; destroy(duplex, e); };
  writer.closed.then(() => { writableClosed = true; if (!isWritableEnded(duplex)) destroy(duplex, new ERR_STREAM_PREMATURE_CLOSE()); }, failed);
  reader.closed.then(() => { readableClosed = true; }, failed);
  return duplex;
}

module.exports = {
  newWritableStreamFromStreamWritable, newReadableStreamFromStreamReadable, newStreamWritableFromWritableStream, newStreamReadableFromReadableStream,
  newReadableWritablePairFromDuplex, newStreamDuplexFromReadableWritablePair, kValidateChunk, kDestroyOnSyncError,
};
