'use strict';
const EE = require('events');
const { Stream } = require('internal/streams/legacy');
const { Buffer } = require('buffer');
const destroyImpl = require('internal/streams/destroy');
const { getHighWaterMark, getDefaultHighWaterMark } = require('internal/streams/state');
const { codes: { ERR_INVALID_ARG_TYPE, ERR_METHOD_NOT_IMPLEMENTED, ERR_MULTIPLE_CALLBACK, ERR_STREAM_ALREADY_FINISHED, ERR_STREAM_CANNOT_PIPE, ERR_STREAM_DESTROYED, ERR_STREAM_NULL_VALUES, ERR_STREAM_WRITE_AFTER_END, ERR_UNKNOWN_ENCODING }, AbortError } = require('internal/errors');
const { errorOrDestroy } = destroyImpl;
const kOnFinished = Symbol('kOnFinished');
const nop = () => {};

module.exports = Writable;
Writable.WritableState = WritableState;
Object.setPrototypeOf(Writable.prototype, Stream.prototype);
Object.setPrototypeOf(Writable, Stream);

function WritableState(options, stream, isDuplex) {
  isDuplex ??= stream instanceof Stream.Duplex;
  this.objectMode = !!(options?.objectMode || (isDuplex && options?.writableObjectMode));
  this.highWaterMark = options ? getHighWaterMark(this, options, 'writableHighWaterMark', isDuplex) : getDefaultHighWaterMark(false);
  Object.assign(this, {
    finalCalled: false, needDrain: false, ending: false, ended: false, finished: false, destroyed: false, decodeStrings: options?.decodeStrings !== false,
    defaultEncoding: options?.defaultEncoding || 'utf8', length: 0, writing: false, corked: 0, sync: true, bufferProcessing: false,
    onwrite: (er) => onwrite(stream, er), expectWriteCb: false, writecb: null, writelen: 0, afterWritePending: false, afterWriteTickInfo: null, buffered: [], bufferedIndex: 0, allBuffers: true, allNoop: true,
    pendingcb: 0, constructed: true, prefinished: false, errorEmitted: false, emitClose: options?.emitClose !== false, autoDestroy: options?.autoDestroy !== false,
    errored: null, closed: false, closeEmitted: false,
  });
  this[kOnFinished] = [];
  if (options?.defaultEncoding && !Buffer.isEncoding(options.defaultEncoding)) throw new ERR_UNKNOWN_ENCODING(options.defaultEncoding);
}
function resetBuffer(state) { state.buffered = []; state.bufferedIndex = 0; state.allBuffers = true; state.allNoop = true; }
WritableState.prototype.getBuffer = function getBuffer() { return this.buffered.slice(this.bufferedIndex); };
Object.defineProperty(WritableState.prototype, 'bufferedRequestCount', { __proto__: null, get() { return this.buffered.length - this.bufferedIndex; } });

function Writable(options) {
  if (!(this instanceof Writable)) return new Writable(options);
  this._events ??= { __proto__: null, close: undefined, error: undefined, prefinish: undefined, finish: undefined, drain: undefined };
  this._writableState = new WritableState(options, this, false);
  applyOptions(this, options);
  Stream.call(this, options);
  destroyImpl.construct(this, () => afterConstruct(this));
}
function afterConstruct(stream) {
  const state = stream._writableState;
  if (!state.writing) clearBuffer(stream, state);
  finishMaybe(stream, state);
}
function applyOptions(stream, options) {
  if (!options) return;
  if (typeof options.write === 'function') stream._write = options.write;
  if (typeof options.writev === 'function') stream._writev = options.writev;
  if (typeof options.destroy === 'function') stream._destroy = options.destroy;
  if (typeof options.final === 'function') stream._final = options.final;
  if (typeof options.construct === 'function') stream._construct = options.construct;
  if (options.signal) require('internal/streams/add-abort-signal').addAbortSignal(options.signal, stream);
}
Writable._afterConstruct = afterConstruct;
Object.defineProperty(Writable, '_afterConstruct', { enumerable: false });
Object.defineProperty(Writable, Symbol.hasInstance, { __proto__: null, value(object) {
  if (Function.prototype[Symbol.hasInstance].call(this, object)) return true;
  if (this !== Writable) return false;
  return object && object._writableState instanceof WritableState;
} });
Writable.prototype.pipe = function() { errorOrDestroy(this, new ERR_STREAM_CANNOT_PIPE()); };

function _write(stream, chunk, encoding, cb) {
  if (cb == null || typeof cb !== 'function') cb = nop;
  const state = stream._writableState;
  if (chunk === null) throw new ERR_STREAM_NULL_VALUES();
  if (!state.objectMode) {
    if (!encoding) encoding = state.defaultEncoding;
    else if (encoding !== 'buffer' && !Buffer.isEncoding(encoding)) throw new ERR_UNKNOWN_ENCODING(encoding);
    if (typeof chunk === 'string') { if (encoding === 'buffer') throw new ERR_UNKNOWN_ENCODING(encoding); if (state.decodeStrings !== false) { chunk = Buffer.from(chunk, encoding); encoding = 'buffer'; } } else if (chunk instanceof Buffer) encoding = 'buffer';
    else if (ArrayBuffer.isView(chunk)) { chunk = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength); encoding = 'buffer'; } else throw new ERR_INVALID_ARG_TYPE('chunk', ['string', 'Buffer', 'TypedArray', 'DataView'], chunk);
  }
  let err;
  if (state.ending) err = new ERR_STREAM_WRITE_AFTER_END();
  else if (state.destroyed) err = new ERR_STREAM_DESTROYED('write');
  if (err) { process.nextTick(cb, err); errorOrDestroy(stream, err, true); return err; }
  state.pendingcb++;
  return writeOrBuffer(stream, state, chunk, encoding, cb);
}
Writable.prototype.write = function(chunk, encoding, cb) {
  if (encoding != null && typeof encoding === 'function') { cb = encoding; encoding = null; }
  return _write(this, chunk, encoding, cb) === true;
};
Writable.prototype.cork = function() { this._writableState.corked++; };
Writable.prototype.uncork = function() { const state = this._writableState; if (state.corked) { state.corked--; if (!state.writing) clearBuffer(this, state); } };
Writable.prototype.setDefaultEncoding = function setDefaultEncoding(encoding) {
  if (typeof encoding === 'string') encoding = encoding.toLowerCase();
  if (!Buffer.isEncoding(encoding)) throw new ERR_UNKNOWN_ENCODING(encoding);
  this._writableState.defaultEncoding = encoding;
  return this;
};
function writeOrBuffer(stream, state, chunk, encoding, callback) {
  const len = state.objectMode ? 1 : chunk.length;
  state.length += len;
  if (state.writing || state.corked || state.errored || !state.constructed) {
    state.buffered.push({ chunk, encoding, callback });
    if (state.allBuffers && encoding !== 'buffer') state.allBuffers = false;
    if (state.allNoop && callback !== nop) state.allNoop = false;
  } else {
    state.writelen = len; state.writecb = callback; state.writing = state.sync = state.expectWriteCb = true;
    stream._write(chunk, encoding, state.onwrite);
    state.sync = false;
  }
  const ret = state.length < state.highWaterMark || state.length === 0;
  if (!ret) state.needDrain = true;
  return ret && !state.errored && !state.destroyed;
}
function doWrite(stream, state, writev, len, chunk, encoding, cb) {
  state.writelen = len; state.writecb = cb; state.writing = state.sync = state.expectWriteCb = true;
  if (state.destroyed) state.onwrite(new ERR_STREAM_DESTROYED('write'));
  else if (writev) stream._writev(chunk, state.onwrite);
  else stream._write(chunk, encoding, state.onwrite);
  state.sync = false;
}
function onwriteError(stream, state, er, cb) { --state.pendingcb; cb(er); errorBuffer(state); errorOrDestroy(stream, er); }
function onwrite(stream, er) {
  const state = stream._writableState;
  const { sync, writecb: cb } = state;
  if (!state.expectWriteCb) { errorOrDestroy(stream, new ERR_MULTIPLE_CALLBACK()); return; }
  state.writing = state.expectWriteCb = false; state.writecb = null; state.length -= state.writelen; state.writelen = 0;
  if (er) {
    er.stack; // eslint-disable-line no-unused-expressions
    state.errored ??= er;
    if (stream._readableState && !stream._readableState.errored) stream._readableState.errored = er;
    if (sync) process.nextTick(onwriteError, stream, state, er, cb); else onwriteError(stream, state, er, cb);
    return;
  }
  if (state.buffered.length > state.bufferedIndex) clearBuffer(stream, state);
  if (!sync) { afterWrite(stream, state, 1, cb); return; }
  // writes that end in the same tick with the same callback share one afterWrite()
  const needTick = (state.needDrain && state.length === 0) || state.destroyed || cb !== nop;
  if (cb !== nop && state.afterWriteTickInfo?.cb === cb) state.afterWriteTickInfo.count++;
  else if (needTick && cb === nop && !state.afterWritePending) { state.afterWritePending = true; process.nextTick(afterWrite, stream, state, 1, cb); } else if (needTick && cb !== nop) {
    state.afterWriteTickInfo = { count: 1, cb, stream, state };
    state.afterWritePending = true;
    process.nextTick(afterWriteTick, state.afterWriteTickInfo);
  } else {
    state.pendingcb--;
    if (state.ending) finishMaybe(stream, state, true);
  }
}
function afterWriteTick({ stream, state, count, cb }) { state.afterWriteTickInfo = null; afterWrite(stream, state, count, cb); }
function afterWrite(stream, state, count, cb) {
  state.afterWritePending = false;
  if (state.needDrain && !state.ending && !state.destroyed && state.length === 0) { state.needDrain = false; stream.emit('drain'); }
  while (count-- > 0) { state.pendingcb--; cb(null); }
  if (state.destroyed) errorBuffer(state);
  if (state.ending) finishMaybe(stream, state, true);
}
function errorBuffer(state) {
  if (state.writing) return;
  for (let n = state.bufferedIndex; n < state.buffered.length; ++n) {
    const { chunk, callback } = state.buffered[n];
    state.length -= state.objectMode ? 1 : chunk.length;
    callback(state.errored ?? new ERR_STREAM_DESTROYED('write'));
  }
  const list = state[kOnFinished].splice(0);
  for (const f of list) f(state.errored ?? new ERR_STREAM_DESTROYED('end'));
  resetBuffer(state);
}
function clearBuffer(stream, state) {
  if (state.corked || state.bufferProcessing || state.destroyed || !state.constructed) return;
  const { buffered, bufferedIndex, objectMode } = state;
  const n = buffered.length - bufferedIndex;
  if (!n) return;
  let i = bufferedIndex;
  state.bufferProcessing = true;
  if (n > 1 && stream._writev) {
    state.pendingcb -= n - 1;
    const callback = state.allNoop ? nop : (err) => { for (let k = i; k < buffered.length; ++k) buffered[k].callback(err); };
    const chunks = state.allNoop && i === 0 ? buffered : buffered.slice(i);
    chunks.allBuffers = state.allBuffers;
    doWrite(stream, state, true, state.length, chunks, '', callback);
    resetBuffer(state);
  } else {
    do {
      const { chunk, encoding, callback } = buffered[i];
      buffered[i++] = null;
      doWrite(stream, state, false, objectMode ? 1 : chunk.length, chunk, encoding, callback);
    } while (i < buffered.length && !state.writing);
    if (i === buffered.length) resetBuffer(state); else if (i > 256 && i * 2 >= buffered.length) { buffered.splice(0, i); state.bufferedIndex = 0; } else state.bufferedIndex = i;
  }
  state.bufferProcessing = false;
}
Writable.prototype._write = function(chunk, encoding, cb) {
  if (this._writev) this._writev([{ chunk, encoding }], cb); else throw new ERR_METHOD_NOT_IMPLEMENTED('_write()');
};
Writable.prototype._writev = null;
Writable.prototype.end = function(chunk, encoding, cb) {
  const state = this._writableState;
  if (typeof chunk === 'function') { cb = chunk; chunk = null; encoding = null; } else if (typeof encoding === 'function') { cb = encoding; encoding = null; }
  let err;
  if (chunk !== null && chunk !== undefined) { const ret = _write(this, chunk, encoding); if (ret instanceof Error) err = ret; }
  if (state.corked) { state.corked = 1; this.uncork(); }
  if (err) { /* reported below */ } else if (!state.errored && !state.ending) { state.ending = true; finishMaybe(this, state, true); state.ended = true; } else if (state.finished) err = new ERR_STREAM_ALREADY_FINISHED('end');
  else if (state.destroyed) err = new ERR_STREAM_DESTROYED('end');
  if (typeof cb === 'function') {
    if (err) process.nextTick(cb, err);
    else if (state.errored) process.nextTick(cb, state.errored);
    else if (state.finished) process.nextTick(cb, null);
    else state[kOnFinished].push(cb);
  }
  return this;
};
function needFinish(state) { return state.ending && !state.destroyed && state.constructed && state.length === 0 && !state.errored && state.buffered.length === 0 && !state.finished && !state.writing && !state.errorEmitted && !state.closeEmitted; }
function onFinish(stream, state, err) {
  if (state.prefinished) { errorOrDestroy(stream, err ?? new ERR_MULTIPLE_CALLBACK()); return; }
  state.pendingcb--;
  if (err) {
    for (const f of state[kOnFinished].splice(0)) f(err);
    errorOrDestroy(stream, err, state.sync);
  } else if (needFinish(state)) { state.prefinished = true; stream.emit('prefinish'); state.pendingcb++; process.nextTick(finish, stream, state); }
}
function prefinish(stream, state) {
  if (state.prefinished || state.finalCalled) return;
  state.finalCalled = true;
  if (typeof stream._final !== 'function' || state.destroyed) { state.prefinished = true; stream.emit('prefinish'); return; }
  state.sync = true;
  state.pendingcb++;
  try { stream._final((err) => onFinish(stream, state, err)); } catch (err) { onFinish(stream, state, err); }
  state.sync = false;
}
function finishMaybe(stream, state, sync) {
  if (!needFinish(state)) return;
  prefinish(stream, state);
  if (state.pendingcb === 0) {
    if (sync) { state.pendingcb++; process.nextTick((s, st) => { if (needFinish(st)) finish(s, st); else st.pendingcb--; }, stream, state); } else if (needFinish(state)) { state.pendingcb++; finish(stream, state); }
  }
}
function finish(stream, state) {
  state.pendingcb--;
  state.finished = true;
  for (const f of state[kOnFinished].splice(0)) f(null);
  stream.emit('finish');
  if (state.autoDestroy) {
    const r = stream._readableState;
    if (!r || (r.autoDestroy && (r.endEmitted || r.readable === false))) stream.destroy();
  }
}
Object.defineProperties(Writable.prototype, {
  closed: { __proto__: null, get() { return this._writableState ? this._writableState.closed : false; } },
  destroyed: { __proto__: null, get() { return this._writableState ? this._writableState.destroyed : false; }, set(v) { if (this._writableState) this._writableState.destroyed = v; } },
  writable: {
    __proto__: null,
    set(val) { if (this._writableState) this._writableState.writable = !!val; },
    get() { const w = this._writableState; return !!w && w.writable !== false && !w.destroyed && !w.errored && !w.ending && !w.ended; },
  },
  writableFinished: { __proto__: null, get() { return this._writableState ? this._writableState.finished : false; } },
  writableObjectMode: { __proto__: null, get() { return this._writableState ? this._writableState.objectMode : false; } },
  writableBuffer: { __proto__: null, get() { return this._writableState && this._writableState.getBuffer(); } },
  writableEnded: { __proto__: null, get() { return this._writableState ? this._writableState.ending : false; } },
  writableNeedDrain: { __proto__: null, get() { const w = this._writableState; return w ? !w.destroyed && !w.ending && w.needDrain : false; } },
  writableHighWaterMark: { __proto__: null, get() { return this._writableState?.highWaterMark; } },
  writableCorked: { __proto__: null, get() { return this._writableState ? this._writableState.corked : 0; } },
  writableLength: { __proto__: null, get() { return this._writableState?.length; } },
  errored: { __proto__: null, enumerable: false, get() { return this._writableState ? this._writableState.errored : null; } },
  writableAborted: { __proto__: null, enumerable: false, get() { const w = this._writableState; return !!(w.writable !== false && (w.destroyed || w.errored) && !w.finished); } },
});
Writable.prototype.destroy = function(err, cb) {
  const state = this._writableState;
  if (!state.destroyed && (state.bufferedIndex < state.buffered.length || state[kOnFinished].length)) process.nextTick(errorBuffer, state);
  destroyImpl.destroy.call(this, err, cb);
  return this;
};
Writable.prototype._undestroy = destroyImpl.undestroy;
Writable.prototype._destroy = function(err, cb) { cb(err); };
Writable.prototype[EE.captureRejectionSymbol] = function(err) { this.destroy(err); };
Writable.prototype[Symbol.asyncDispose] = async function() {
  let error;
  if (!this.destroyed) { error = this.writableFinished ? null : new AbortError(); this.destroy(error); }
  await new Promise((resolve, reject) => require('internal/streams/end-of-stream').eos(this, (err) => (err && err.name !== 'AbortError' ? reject(err) : resolve(null))));
};
Writable.fromWeb = (stream, options) => require('internal/webstreams/adapters').newStreamWritableFromWritableStream(stream, options);
Writable.toWeb = (stream) => require('internal/webstreams/adapters').newWritableStreamFromStreamWritable(stream);
