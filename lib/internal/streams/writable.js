'use strict';
const EE = require('events');
const { Stream } = require('internal/streams/legacy');
const { Buffer } = require('buffer');
const destroyImpl = require('internal/streams/destroy');
const { WRITABLE_ENDED, OBJECT_MODE, CONSTRUCTED, ERROR_EMITTED, EMIT_CLOSE, AUTO_DESTROY, DESTROYED, CLOSED, CLOSE_EMITTED, HAS_ERROR, flag, rare, getHighWaterMark, getDefaultHighWaterMark } = require('internal/streams/state');
const { codes: { ERR_INVALID_ARG_TYPE, ERR_METHOD_NOT_IMPLEMENTED, ERR_MULTIPLE_CALLBACK, ERR_STREAM_ALREADY_FINISHED, ERR_STREAM_CANNOT_PIPE, ERR_STREAM_DESTROYED, ERR_STREAM_NULL_VALUES, ERR_STREAM_WRITE_AFTER_END, ERR_UNKNOWN_ENCODING }, AbortError } = require('internal/errors');
const { standardStreams } = require('internal/util');
const { errorOrDestroy } = destroyImpl;
const kOnFinished = Symbol('kOnFinished');
const nop = () => {};

module.exports = Writable;
Writable.WritableState = WritableState;
Object.setPrototypeOf(Writable.prototype, Stream.prototype);
Object.setPrototypeOf(Writable, Stream);

// As for readable streams, what is true or false is a bit of `state.bits`.
const FINAL_CALLED = 1 << 1, NEED_DRAIN = 1 << 2, ENDING = 1 << 3, FINISHED = 1 << 5, ENDED = WRITABLE_ENDED, DECODE_STRINGS = 1 << 7, WRITING = 1 << 8, SYNC = 1 << 9;
const PREFINISHED = 1 << 16, BUFFER_PROCESSING = 1 << 17, EXPECT_WRITE_CB = 1 << 18, AFTER_WRITE_PENDING = 1 << 19, ALL_BUFFERS = 1 << 20, ALL_NOOP = 1 << 21;
const HAS_DEFAULT_ENCODING = 1 << 22, HAS_TICK_INFO = 1 << 23;

function WritableState(options, stream, isDuplex) {
  isDuplex ??= stream instanceof Stream.Duplex;
  this.bits = DECODE_STRINGS | SYNC | ALL_BUFFERS | ALL_NOOP | CONSTRUCTED | EMIT_CLOSE | AUTO_DESTROY;
  if (options) {
    if (options.objectMode || (isDuplex && options.writableObjectMode)) this.bits |= OBJECT_MODE;
    if (options.decodeStrings === false) this.bits &= ~DECODE_STRINGS;
    if (options.emitClose === false) this.bits &= ~EMIT_CLOSE;
    if (options.autoDestroy === false) this.bits &= ~AUTO_DESTROY;
    this.highWaterMark = getHighWaterMark(this, options, 'writableHighWaterMark', isDuplex);
  } else this.highWaterMark = getDefaultHighWaterMark(false);
  this.length = 0;
  this.corked = 0;
  this.onwrite = (er) => onwrite(stream, er);
  this.writecb = null;
  this.writelen = 0;
  this[kBuffered] = NOTHING;
  this.bufferedIndex = 0;
  this.pendingcb = 0;
  this[kOnFinished] = null;
  const encoding = options?.defaultEncoding;
  if (encoding != null && encoding !== 'utf8') {
    if (!Buffer.isEncoding(encoding)) throw new ERR_UNKNOWN_ENCODING(encoding);
    this.defaultEncoding = encoding;
  }
}
/** The list of writes of every stream without any waiting: another one takes its place when something is added. */
const NOTHING = Object.freeze([]);
const kBuffered = Symbol('kBufferedValue'), kErrored = Symbol('kErroredValue'), kDefaultEncoding = Symbol('kDefaultEncodingValue'), kTickInfo = Symbol('kAfterWriteTickInfoValue');
function resetBuffer(state) { state[kBuffered] = NOTHING; state.bufferedIndex = 0; state.bits |= ALL_BUFFERS | ALL_NOOP; }
/** Takes the callbacks of `end()`. */
function takeOnFinished(state) { const list = state[kOnFinished]; state[kOnFinished] = null; return list ?? NOTHING; }
Object.defineProperties(WritableState.prototype, {
  objectMode: flag(OBJECT_MODE), finalCalled: flag(FINAL_CALLED), needDrain: flag(NEED_DRAIN), ending: flag(ENDING), ended: flag(ENDED), finished: flag(FINISHED), destroyed: flag(DESTROYED),
  decodeStrings: flag(DECODE_STRINGS), writing: flag(WRITING), sync: flag(SYNC), bufferProcessing: flag(BUFFER_PROCESSING),
  constructed: flag(CONSTRUCTED), prefinished: flag(PREFINISHED), errorEmitted: flag(ERROR_EMITTED), emitClose: flag(EMIT_CLOSE),
  autoDestroy: flag(AUTO_DESTROY), closed: flag(CLOSED), closeEmitted: flag(CLOSE_EMITTED), allBuffers: flag(ALL_BUFFERS), allNoop: flag(ALL_NOOP),
  errored: rare(HAS_ERROR, kErrored, null), defaultEncoding: rare(HAS_DEFAULT_ENCODING, kDefaultEncoding, 'utf8', 'utf-8'), afterWriteTickInfo: rare(HAS_TICK_INFO, kTickInfo, null),
  buffered: { __proto__: null, get() { return this[kBuffered] === NOTHING ? [] : this[kBuffered]; }, set(v) { this[kBuffered] = v; }, enumerable: false },
});
WritableState.prototype.getBuffer = function getBuffer() { return this[kBuffered].slice(this.bufferedIndex); };
Object.defineProperty(WritableState.prototype, 'bufferedRequestCount', { __proto__: null, get() { return this[kBuffered].length - this.bufferedIndex; } });

function Writable(options) {
  if (new.target !== Writable && !(this instanceof Writable)) return new Writable(options);
  this._events ??= { close: undefined, error: undefined, prefinish: undefined, finish: undefined, drain: undefined };
  this._writableState = new WritableState(options, this, false);
  applyOptions(this, options);
  Stream.call(this, options);
  if (this._construct != null) destroyImpl.construct(this, () => afterConstruct(this));
}
function afterConstruct(stream) {
  const state = stream._writableState;
  if ((state.bits & WRITING) === 0) clearBuffer(stream, state);
  finishMaybe(stream, state);
}
destroyImpl.afterConstruct = afterConstruct; // for Duplex
function applyOptions(stream, options) {
  if (!options) return;
  if (typeof options.write === 'function') stream._write = options.write;
  if (typeof options.writev === 'function') stream._writev = options.writev;
  if (typeof options.destroy === 'function') stream._destroy = options.destroy;
  if (typeof options.final === 'function') stream._final = options.final;
  if (typeof options.construct === 'function') stream._construct = options.construct;
  if (options.signal) require('internal/streams/add-abort-signal').addAbortSignalChecked(options.signal, stream);
}
Object.defineProperty(Writable, Symbol.hasInstance, { __proto__: null, value: { [Symbol.hasInstance](object) {
  if (Function.prototype[Symbol.hasInstance].call(this, object)) return true;
  if (this !== Writable) return false;
  return object && object._writableState instanceof WritableState;
} }[Symbol.hasInstance] });
Writable.prototype.pipe = function() { errorOrDestroy(this, new ERR_STREAM_CANNOT_PIPE()); };

function _write(stream, chunk, encoding, cb) {
  if (cb == null || typeof cb !== 'function') cb = nop;
  const state = stream._writableState;
  if (chunk === null) throw new ERR_STREAM_NULL_VALUES();
  if ((state.bits & OBJECT_MODE) === 0) {
    if (!encoding) encoding = (state.bits & HAS_DEFAULT_ENCODING) === 0 ? 'utf8' : state.defaultEncoding;
    else if (encoding !== 'buffer' && !Buffer.isEncoding(encoding)) throw new ERR_UNKNOWN_ENCODING(encoding);
    if (typeof chunk === 'string') { if (encoding === 'buffer') throw new ERR_UNKNOWN_ENCODING(encoding); if ((state.bits & DECODE_STRINGS) !== 0) { chunk = Buffer.from(chunk, encoding); encoding = 'buffer'; } } else if (chunk instanceof Buffer) encoding = 'buffer';
    else if (ArrayBuffer.isView(chunk)) { chunk = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength); encoding = 'buffer'; } else throw new ERR_INVALID_ARG_TYPE('chunk', ['string', 'Buffer', 'TypedArray', 'DataView'], chunk);
  }
  if ((state.bits & (ENDING | DESTROYED)) !== 0) {
    const err = (state.bits & ENDING) !== 0 ? new ERR_STREAM_WRITE_AFTER_END() : new ERR_STREAM_DESTROYED('write');
    process.nextTick(cb, err);
    errorOrDestroy(stream, err, true);
    return err;
  }
  state.pendingcb++;
  return writeOrBuffer(stream, state, chunk, encoding, cb);
}
Writable.prototype.write = function write(chunk, encoding, cb) {
  if (encoding != null && typeof encoding === 'function') { cb = encoding; encoding = null; }
  return _write(this, chunk, encoding, cb) === true;
};
Writable.prototype.cork = function() { this._writableState.corked++; };
Writable.prototype.uncork = function() { const state = this._writableState; if (state.corked) { state.corked--; if ((state.bits & WRITING) === 0) clearBuffer(this, state); } };
Writable.prototype.setDefaultEncoding = function setDefaultEncoding(encoding) {
  if (typeof encoding === 'string') encoding = encoding.toLowerCase();
  if (!Buffer.isEncoding(encoding)) throw new ERR_UNKNOWN_ENCODING(encoding);
  this._writableState.defaultEncoding = encoding;
  return this;
};
function writeOrBuffer(stream, state, chunk, encoding, callback) {
  const len = (state.bits & OBJECT_MODE) !== 0 ? 1 : chunk.length;
  state.length += len;
  if ((state.bits & (WRITING | HAS_ERROR | CONSTRUCTED)) !== CONSTRUCTED || state.corked) {
    if (state[kBuffered] === NOTHING) state[kBuffered] = [{ chunk, encoding, callback }]; else state[kBuffered].push({ chunk, encoding, callback });
    if (encoding !== 'buffer') state.bits &= ~ALL_BUFFERS;
    if (callback !== nop) state.bits &= ~ALL_NOOP;
    if (state.length > 1048576 && standardStreams.piled !== undefined) standardStreams.piled(stream, state);
  } else {
    state.writelen = len;
    state.writecb = callback;
    state.bits |= WRITING | SYNC | EXPECT_WRITE_CB;
    stream._write(chunk, encoding, state.onwrite);
    state.bits &= ~SYNC;
  }
  const ret = state.length < state.highWaterMark || state.length === 0;
  if (!ret) state.bits |= NEED_DRAIN;
  return ret && (state.bits & (HAS_ERROR | DESTROYED)) === 0;
}
function doWrite(stream, state, writev, len, chunk, encoding, cb) {
  state.writelen = len;
  state.writecb = cb;
  state.bits |= WRITING | SYNC | EXPECT_WRITE_CB;
  if ((state.bits & DESTROYED) !== 0) state.onwrite(new ERR_STREAM_DESTROYED('write'));
  else if (writev) stream._writev(chunk, state.onwrite);
  else stream._write(chunk, encoding, state.onwrite);
  state.bits &= ~SYNC;
}
function onwriteError(stream, state, er, cb) { --state.pendingcb; cb(er); errorBuffer(state); errorOrDestroy(stream, er); }
function onwrite(stream, er) {
  const state = stream._writableState;
  const cb = state.writecb, sync = (state.bits & SYNC) !== 0;
  if ((state.bits & EXPECT_WRITE_CB) === 0) { errorOrDestroy(stream, new ERR_MULTIPLE_CALLBACK()); return; }
  state.bits &= ~(WRITING | EXPECT_WRITE_CB); state.writecb = null; state.length -= state.writelen; state.writelen = 0;
  if (er) {
    er.stack; // eslint-disable-line no-unused-expressions
    state.errored ??= er;
    if (stream._readableState && !stream._readableState.errored) stream._readableState.errored = er;
    if (sync) process.nextTick(onwriteError, stream, state, er, cb); else onwriteError(stream, state, er, cb);
    return;
  }
  if (state[kBuffered].length > state.bufferedIndex) clearBuffer(stream, state);
  if (!sync) { afterWrite(stream, state, 1, cb); return; }
  // writes that end in the same tick with the same callback share one afterWrite()
  if (cb !== nop) {
    if ((state.bits & HAS_TICK_INFO) !== 0 && state[kTickInfo].cb === cb) { state[kTickInfo].count++; return; }
    state[kTickInfo] = { count: 1, cb, stream, state };
    state.bits |= HAS_TICK_INFO | AFTER_WRITE_PENDING;
    process.nextTick(afterWriteTick, state[kTickInfo]);
  } else if ((state.bits & AFTER_WRITE_PENDING) === 0 && (((state.bits & NEED_DRAIN) !== 0 && state.length === 0) || (state.bits & OBJECT_MODE) !== 0)) { // (Node has the bit of object mode here, though it means that of destroyed ones)
    state.bits |= AFTER_WRITE_PENDING;
    process.nextTick(afterWrite, stream, state, 1, cb);
  } else {
    state.pendingcb--;
    if ((state.bits & ENDING) !== 0) finishMaybe(stream, state, true);
  }
}
function afterWriteTick({ stream, state, count, cb }) { state.bits &= ~HAS_TICK_INFO; state[kTickInfo] = null; afterWrite(stream, state, count, cb); }
function afterWrite(stream, state, count, cb) {
  state.bits &= ~AFTER_WRITE_PENDING;
  if ((state.bits & (NEED_DRAIN | ENDING | DESTROYED)) === NEED_DRAIN && state.length === 0) { state.bits &= ~NEED_DRAIN; stream.emit('drain'); }
  while (count-- > 0) { state.pendingcb--; cb(null); }
  if ((state.bits & DESTROYED) !== 0) errorBuffer(state);
  if ((state.bits & ENDING) !== 0) finishMaybe(stream, state, true);
}
function errorBuffer(state) {
  if (state.writing) return;
  for (let n = state.bufferedIndex; n < state[kBuffered].length; ++n) {
    const { chunk, callback } = state[kBuffered][n];
    state.length -= state.objectMode ? 1 : chunk.length;
    callback(state.errored ?? new ERR_STREAM_DESTROYED('write'));
  }
  for (const f of takeOnFinished(state)) f(state.errored ?? new ERR_STREAM_DESTROYED('end'));
  resetBuffer(state);
}
function clearBuffer(stream, state) {
  if ((state.bits & (BUFFER_PROCESSING | DESTROYED | CONSTRUCTED)) !== CONSTRUCTED || state.corked) return;
  const { [kBuffered]: buffered, bufferedIndex, objectMode } = state;
  const n = buffered.length - bufferedIndex;
  if (!n) return;
  let i = bufferedIndex;
  state.bits |= BUFFER_PROCESSING;
  if (n > 1 && stream._writev) {
    state.pendingcb -= n - 1;
    let calls;
    const callback = state.allNoop ? nop : (err) => { if (calls !== undefined) { for (const call of calls) call(err); return; } for (let k = i; k < buffered.length; ++k) buffered[k].callback(err); };
    const chunks = state.allNoop && i === 0 ? buffered : buffered.slice(i);
    chunks.allBuffers = state.allBuffers;
    doWrite(stream, state, true, state.length, chunks, '', callback);
    // what was written already is not kept until the callbacks run: a program that only writes may have its next tick much later
    if (n > 256 && callback !== nop && (state.bits & WRITING) === 0) { calls = []; for (let k = i; k < buffered.length; ++k) calls.push(buffered[k].callback); }
    resetBuffer(state);
  } else {
    do {
      const { chunk, encoding, callback } = buffered[i];
      buffered[i++] = null;
      doWrite(stream, state, false, objectMode ? 1 : chunk.length, chunk, encoding, callback);
    } while (i < buffered.length && !state.writing);
    if (i === buffered.length) resetBuffer(state); else if (i > 256 && i * 2 >= buffered.length) { buffered.splice(0, i); state.bufferedIndex = 0; } else state.bufferedIndex = i;
  }
  state.bits &= ~BUFFER_PROCESSING;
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
  if (err) { /* reported below */ } else if ((state.bits & (HAS_ERROR | ENDING)) === 0) { state.bits |= ENDING; finishMaybe(this, state, true); state.bits |= ENDED; } else if (state.finished) err = new ERR_STREAM_ALREADY_FINISHED('end');
  else if (state.destroyed) err = new ERR_STREAM_DESTROYED('end');
  if (typeof cb === 'function') {
    if (err) process.nextTick(cb, err);
    else if (state.errored) process.nextTick(cb, state.errored);
    else if (state.finished) process.nextTick(cb, null);
    else if (state[kOnFinished] === null) state[kOnFinished] = [cb]; else state[kOnFinished].push(cb);
  }
  return this;
};
const needFinish = (state) => (state.bits & (ENDING | DESTROYED | CONSTRUCTED | HAS_ERROR | FINISHED | WRITING | ERROR_EMITTED | CLOSE_EMITTED)) === (ENDING | CONSTRUCTED)
  && state.length === 0 && state[kBuffered].length === 0;
function onFinish(stream, state, err) {
  if (state.prefinished) { errorOrDestroy(stream, err ?? new ERR_MULTIPLE_CALLBACK()); return; }
  state.pendingcb--;
  if (err) {
    for (const f of takeOnFinished(state)) f(err);
    errorOrDestroy(stream, err, state.sync);
  } else if (needFinish(state)) { state.prefinished = true; stream.emit('prefinish'); state.pendingcb++; process.nextTick(finish, stream, state); }
}
function prefinish(stream, state) {
  if ((state.bits & (PREFINISHED | FINAL_CALLED)) !== 0) return;
  state.bits |= FINAL_CALLED;
  if (typeof stream._final !== 'function' || (state.bits & DESTROYED) !== 0) { state.bits |= PREFINISHED; stream.emit('prefinish'); return; }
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
  state.bits |= FINISHED;
  for (const f of takeOnFinished(state)) f(null);
  stream.emit('finish');
  if (state.autoDestroy) {
    const r = stream._readableState;
    if (!r || (r.autoDestroy && (r.endEmitted || r.readable === false))) stream.destroy();
  }
}
// (these are asked several times for each request of a server. Of a state that somebody else made they say what Node's do, which look at bits as well)
Object.defineProperties(Writable.prototype, {
  closed: { __proto__: null, get() { return this._writableState ? this._writableState.closed : false; } },
  destroyed: { __proto__: null, get() { const w = this._writableState; return w ? (w.bits & DESTROYED) !== 0 : false; }, set(v) { if (this._writableState) this._writableState.destroyed = v; } },
  writable: {
    __proto__: null,
    set(val) { if (this._writableState) this._writableState.writable = !!val; },
    get() {
      const w = this._writableState;
      return !!w && w.writable !== false && (w.bits & (DESTROYED | HAS_ERROR | ENDING | ENDED)) === 0;
    },
  },
  writableFinished: { __proto__: null, get() { return this._writableState ? this._writableState.finished : false; } },
  writableObjectMode: { __proto__: null, get() { return this._writableState ? this._writableState.objectMode : false; } },
  writableBuffer: { __proto__: null, get() { return this._writableState && this._writableState.getBuffer(); } },
  writableEnded: { __proto__: null, get() { const w = this._writableState; return w ? (w.bits & ENDING) !== 0 : false; } },
  writableNeedDrain: { __proto__: null, get() { const w = this._writableState; return w ? (w.bits & (DESTROYED | ENDING | NEED_DRAIN)) === NEED_DRAIN : false; } },
  writableHighWaterMark: { __proto__: null, get() { return this._writableState?.highWaterMark; } },
  writableCorked: { __proto__: null, get() { return this._writableState ? this._writableState.corked : 0; } },
  writableLength: { __proto__: null, get() { return this._writableState?.length; } },
  errored: { __proto__: null, enumerable: false, get() { return this._writableState ? this._writableState.errored : null; } },
  writableAborted: { __proto__: null, enumerable: false, get() { const w = this._writableState; return !!(w.writable !== false && (w.destroyed || w.errored) && !w.finished); } },
});
Writable.prototype.destroy = function(err, cb) {
  const state = this._writableState;
  if (!state.destroyed && (state.bufferedIndex < state[kBuffered].length || state[kOnFinished] !== null)) process.nextTick(errorBuffer, state);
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
