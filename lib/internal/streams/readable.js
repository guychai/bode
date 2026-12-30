'use strict';
const EE = require('events');
const { Stream, prependListener } = require('internal/streams/legacy');
const { Buffer } = require('buffer');
const destroyImpl = require('internal/streams/destroy');
const { READABLE_ENDED, flag, rare, getHighWaterMark, getDefaultHighWaterMark } = require('internal/streams/state');
const { aggregateTwoErrors, codes: { ERR_INVALID_ARG_TYPE, ERR_METHOD_NOT_IMPLEMENTED, ERR_OUT_OF_RANGE, ERR_STREAM_ITER_MISSING_FLAG, ERR_STREAM_PUSH_AFTER_EOF, ERR_STREAM_UNSHIFT_AFTER_END_EVENT, ERR_UNKNOWN_ENCODING }, AbortError } = require('internal/errors');
const { validateObject, validateAbortSignal } = require('internal/validators');
const { StringDecoder } = require('string_decoder');
const { getOption } = require('internal/options');
const { whenDebugged } = require('internal/util');
const { errorOrDestroy } = destroyImpl;

module.exports = Readable;
Readable.ReadableState = ReadableState;
Object.setPrototypeOf(Readable.prototype, Stream.prototype);
Object.setPrototypeOf(Readable, Stream);
const nop = () => {};
const settled = Promise.resolve.bind(Promise);
const isView = ArrayBuffer.isView;

// What is true or false of a stream is a bit of `state.bits`, so that making one is cheap; the usual names are accessors on the prototype.
const OBJECT_MODE = 1, ENDED = READABLE_ENDED, END_EMITTED = 1 << 2, READING = 1 << 3, CONSTRUCTED = 1 << 4, SYNC = 1 << 5, NEED_READABLE = 1 << 6, EMITTED_READABLE = 1 << 7, READABLE_LISTENING = 1 << 8;
const RESUME_SCHEDULED = 1 << 9, ERROR_EMITTED = 1 << 10, EMIT_CLOSE = 1 << 11, AUTO_DESTROY = 1 << 12, DESTROYED = 1 << 13, CLOSED = 1 << 14, CLOSE_EMITTED = 1 << 15, MULTI_AWAIT_DRAIN = 1 << 16;
const READING_MORE = 1 << 17, DATA_EMITTED = 1 << 18;
// `flowing` is null until it is known; `resume()` or `pause()` was called
const FLOWING = 1 << 19, FLOWING_KNOWN = 1 << 20, PAUSED = 1 << 21, PAUSE_KNOWN = 1 << 22;
// there is a 'data' listener; the end has been scheduled; an end seen before anyone listens waits
const DATA_LISTENING = 1 << 23, END_SCHEDULED = 1 << 24, EOF_PENDING = 1 << 25;
// these have a value in a property of their own
const HAS_ERROR = 1 << 26, HAS_DECODER = 1 << 27, HAS_ENCODING = 1 << 28, HAS_DEFAULT_ENCODING = 1 << 29;
// a stream that flows waits in _read() for one buffer; see flow()
const ONE_WANTED = 1 << 30;
// NODE_DEBUG names streams: a bit too, since the short ways through push() and read() look at several at once, and at this one for nothing
const TRACED = 1 << 31, FRESH = CONSTRUCTED | SYNC | EMIT_CLOSE | AUTO_DESTROY;
let debug, fresh = FRESH;
whenDebugged('stream', (log) => { debug = log; fresh = log === undefined ? FRESH : FRESH | TRACED; });

function ReadableState(options, stream, isDuplex) {
  isDuplex ??= stream instanceof Stream.Duplex;
  this.bits = fresh;
  if (options) {
    if (options.objectMode || (isDuplex && options.readableObjectMode)) this.bits |= OBJECT_MODE;
    if (options.emitClose === false) this.bits &= ~EMIT_CLOSE;
    if (options.autoDestroy === false) this.bits &= ~AUTO_DESTROY;
    this.highWaterMark = getHighWaterMark(this, options, 'readableHighWaterMark', isDuplex);
  } else this.highWaterMark = getDefaultHighWaterMark(false);
  this.buffer = [];
  this.bufferIndex = 0;
  this.length = 0;
  this.pipes = [];
  this.awaitDrainWriters = null;
  const encoding = options?.defaultEncoding;
  if (encoding != null && encoding !== 'utf8') {
    if (!Buffer.isEncoding(encoding)) throw new ERR_UNKNOWN_ENCODING(encoding);
    this.defaultEncoding = encoding;
  }
  if (options?.encoding) { this.decoder = new StringDecoder(options.encoding); this.encoding = options.encoding; }
}
const kErrored = Symbol('kErroredValue'), kDecoder = Symbol('kDecoderValue'), kEncoding = Symbol('kEncodingValue'), kDefaultEncoding = Symbol('kDefaultEncodingValue');
Object.defineProperties(ReadableState.prototype, {
  objectMode: flag(OBJECT_MODE), ended: flag(ENDED), endEmitted: flag(END_EMITTED), reading: flag(READING), constructed: flag(CONSTRUCTED), sync: flag(SYNC), needReadable: flag(NEED_READABLE),
  emittedReadable: flag(EMITTED_READABLE), readableListening: flag(READABLE_LISTENING), resumeScheduled: flag(RESUME_SCHEDULED), errorEmitted: flag(ERROR_EMITTED), emitClose: flag(EMIT_CLOSE),
  autoDestroy: flag(AUTO_DESTROY), destroyed: flag(DESTROYED), closed: flag(CLOSED), closeEmitted: flag(CLOSE_EMITTED), multiAwaitDrain: flag(MULTI_AWAIT_DRAIN), readingMore: flag(READING_MORE),
  dataEmitted: flag(DATA_EMITTED), errored: rare(HAS_ERROR, kErrored, null), defaultEncoding: rare(HAS_DEFAULT_ENCODING, kDefaultEncoding, 'utf8'), decoder: rare(HAS_DECODER, kDecoder, null),
  encoding: rare(HAS_ENCODING, kEncoding, null),
  flowing: {
    __proto__: null, enumerable: false,
    get() { return (this.bits & FLOWING_KNOWN) !== 0 ? (this.bits & FLOWING) !== 0 : null; },
    set(v) { this.bits &= ~(FLOWING | FLOWING_KNOWN); if (v != null) this.bits |= v ? FLOWING | FLOWING_KNOWN : FLOWING_KNOWN; },
  },
  pipesCount: { __proto__: null, get() { return this.pipes.length; } },
  paused: flag(PAUSED),
});

function Readable(options) {
  if (!(this instanceof Readable)) return new Readable(options);
  // the usual events come first in eventNames(), in this order
  this._events ??= { close: undefined, error: undefined, data: undefined, end: undefined, readable: undefined };
  const isDuplex = this instanceof Stream.Duplex;
  this._readableState = new ReadableState(options, this, isDuplex);
  if (options) {
    if (typeof options.read === 'function') this._read = options.read;
    if (typeof options.destroy === 'function') this._destroy = options.destroy;
    if (typeof options.construct === 'function') this._construct = options.construct;
    if (options.signal && !isDuplex) require('internal/streams/add-abort-signal').addAbortSignalChecked(options.signal, this);
  }
  Stream.call(this, options);
  if (this._construct != null) destroyImpl.construct(this, () => onConstructed(this));
}
function onConstructed(stream) {
  const state = stream._readableState;
  if (!state.needReadable) return;
  if (state.highWaterMark === 0) process.nextTick(() => { stream.read(0); }); else maybeReadMore(stream, state);
}
destroyImpl.onConstructed = onConstructed; // for Duplex
const readNothing = (stream) => { if ((stream._readableState.bits & TRACED) !== 0) debug('readable nexttick read 0'); stream.read(0); };
Readable.prototype.destroy = destroyImpl.destroy;
Readable.prototype._undestroy = destroyImpl.undestroy;
Readable.prototype._destroy = function(err, cb) { cb(err); };
Readable.prototype[EE.captureRejectionSymbol] = function(err) { this.destroy(err); };
Readable.prototype[Symbol.asyncDispose] = async function() {
  let error;
  if (!this.destroyed) { error = this.readableEnded ? null : new AbortError(); this.destroy(error); }
  await new Promise((resolve, reject) => require('internal/streams/end-of-stream').eos(this, (err) => (err && err !== error ? reject(err) : resolve(null))));
};

// Bytes for a stream without a decoder that has not ended are the common case, and this is small enough to become a part of the code that calls it.
Readable.prototype.push = function(chunk, encoding) {
  const state = this._readableState;
  if ((state.bits & ONE_WANTED) !== 0) {
    const none = state.buffer.length === 0;
    if (none && encoding == null && chunk instanceof Buffer && chunk.length > 0) {
      state.bits &= ~READING;
      state.buffer.push(chunk);
      state.length = chunk.length;
      return chunk.length < state.highWaterMark;
    }
    // there is more, or something else: the first one is taken in the usual way too
    state.bits &= ~ONE_WANTED;
    if (!none) { const first = state.buffer[0]; state.buffer.length = state.length = 0; addChunk(this, state, first, false); }
  }
  if ((state.bits & (OBJECT_MODE | ENDED | DESTROYED | HAS_ERROR | HAS_DECODER | TRACED)) !== 0 || !(chunk instanceof Buffer) || !(chunk.length > 0)) return addChunkTo(this, chunk, encoding, false);
  state.bits &= ~READING;
  addChunk(this, state, chunk, false);
  return canPushMore(state);
};
Readable.prototype.unshift = function(chunk, encoding) { this._readableState.bits &= ~ONE_WANTED; return addChunkTo(this, chunk, encoding, true); };

function addChunkTo(stream, chunk, encoding, front) {
  const state = stream._readableState;
  if ((state.bits & TRACED) !== 0) debug(front ? 'unshift' : 'push', chunk);
  if (chunk === null) { state.bits &= ~READING; onEofChunk(stream, state); return false; }
  if ((state.bits & OBJECT_MODE) === 0) {
    if (typeof chunk === 'string') {
      encoding ||= state.defaultEncoding;
      if (state.encoding !== encoding) {
        if (front && state.encoding) chunk = Buffer.from(chunk, encoding).toString(state.encoding);
        else { chunk = Buffer.from(chunk, encoding); encoding = ''; }
      }
    } else if (chunk instanceof Buffer) encoding = '';
    else if (isView(chunk)) { chunk = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength); encoding = ''; } else if (chunk !== undefined) {
      errorOrDestroy(stream, new ERR_INVALID_ARG_TYPE('chunk', ['string', 'Buffer', 'TypedArray', 'DataView'], chunk));
      return false;
    }
    if (!chunk || chunk.length <= 0) {
      if (front) return canPushMore(state);
      state.bits &= ~READING;
      maybeReadMore(stream, state);
      return canPushMore(state);
    }
  }
  if (front) {
    if (state.endEmitted) { errorOrDestroy(stream, new ERR_STREAM_UNSHIFT_AFTER_END_EVENT()); return canPushMore(state); }
    if ((state.bits & (DESTROYED | HAS_ERROR)) !== 0) return false;
    addChunk(stream, state, chunk, true);
    return canPushMore(state);
  }
  if ((state.bits & (ENDED | DESTROYED | HAS_ERROR)) !== 0) {
    if ((state.bits & ENDED) !== 0) errorOrDestroy(stream, new ERR_STREAM_PUSH_AFTER_EOF());
    return false;
  }
  state.bits &= ~READING;
  if ((state.bits & HAS_DECODER) !== 0 && !encoding) {
    chunk = state.decoder.write(chunk);
    if (state.objectMode || chunk.length !== 0) addChunk(stream, state, chunk, false); else maybeReadMore(stream, state);
  } else addChunk(stream, state, chunk, false);
  return canPushMore(state);
}
const canPushMore = (state) => (state.bits & ENDED) === 0 && (state.length < state.highWaterMark || state.length === 0);
function addChunk(stream, state, chunk, front) {
  if ((state.bits & (FLOWING | SYNC | DATA_LISTENING)) === (FLOWING | DATA_LISTENING) && state.length === 0) {
    if ((state.bits & MULTI_AWAIT_DRAIN) !== 0) state.awaitDrainWriters.clear(); else state.awaitDrainWriters = null;
    state.bits |= DATA_EMITTED;
    stream.emit('data', chunk);
  } else {
    state.length += (state.bits & OBJECT_MODE) !== 0 ? 1 : chunk.length;
    if (front) { if (state.bufferIndex > 0) state.buffer[--state.bufferIndex] = chunk; else state.buffer.unshift(chunk); } else state.buffer.push(chunk);
    if ((state.bits & NEED_READABLE) !== 0) emitReadable(stream);
  }
  maybeReadMore(stream, state);
}
Readable.prototype.isPaused = function() { const s = this._readableState; return (s.bits & PAUSED) !== 0 || (s.bits & (FLOWING | FLOWING_KNOWN)) === FLOWING_KNOWN; };
Readable.prototype.setEncoding = function(enc) {
  const state = this._readableState;
  const decoder = new StringDecoder(enc);
  state.bits &= ~ONE_WANTED;
  state.decoder = decoder;
  state.encoding = decoder.encoding;
  let content = '';
  for (const data of state.buffer.slice(state.bufferIndex)) content += decoder.write(data);
  if (state.ended) content += decoder.end();
  state.buffer.length = 0;
  state.bufferIndex = 0;
  if (content !== '') state.buffer.push(content);
  state.length = content.length;
  return this;
};

function howMuchToRead(n, state) {
  if (n <= 0 || (state.length === 0 && (state.bits & ENDED) !== 0)) return 0;
  if ((state.bits & OBJECT_MODE) !== 0) return 1;
  if (Number.isNaN(n)) {
    if ((state.bits & (FLOWING | HAS_DECODER)) !== HAS_DECODER && state.length) return state.buffer[state.bufferIndex].length;
    return state.length;
  }
  if (n <= state.length) return n;
  return (state.bits & ENDED) !== 0 ? state.length : 0;
}
Readable.prototype.read = function(n) {
  const state = this._readableState, traced = (state.bits & TRACED) !== 0;
  if (traced) debug('read', n);
  if (n === undefined) {
    // nothing is there and more was asked for already: that is how most reads of a flowing stream end
    if (state.length === 0 && (state.bits & (READING | ENDED | TRACED)) === READING) { state.bits = (state.bits & ~(EMITTED_READABLE | EOF_PENDING)) | NEED_READABLE; return null; }
    n = NaN;
  } else if (!Number.isInteger(n)) n = Number.parseInt(n, 10);
  const nOrig = n;
  if (n > state.highWaterMark) {
    if (n > 0x40000000) throw new ERR_OUT_OF_RANGE('size', '<= 1GiB', n);
    let p = 1;
    while (p < n) p *= 2;
    state.highWaterMark = p;
  }
  if (n !== 0) state.bits &= ~(EMITTED_READABLE | EOF_PENDING);
  if (n === 0 && (state.bits & NEED_READABLE) !== 0 && ((state.highWaterMark !== 0 ? state.length >= state.highWaterMark : state.length > 0) || state.ended)) {
    if (traced) debug('read: emitReadable');
    if (state.length === 0 && state.ended) endReadable(this); else emitReadable(this);
    return null;
  }
  n = howMuchToRead(n, state);
  if (n === 0 && (state.bits & ENDED) !== 0) { if (state.length === 0) endReadable(this); return null; }
  let doRead = (state.bits & NEED_READABLE) !== 0;
  if (traced) debug('need readable', doRead);
  if (state.length === 0 || state.length - n < state.highWaterMark) { doRead = true; if (traced) debug('length less than watermark', true); }
  if (traced) { if ((state.bits & (ENDED | READING | DESTROYED | HAS_ERROR | CONSTRUCTED)) !== CONSTRUCTED) debug('reading, ended or constructing', false); else if (doRead) debug('do read'); }
  if (doRead && (state.bits & (ENDED | READING | DESTROYED | HAS_ERROR | CONSTRUCTED)) === CONSTRUCTED) {
    state.bits |= state.length === 0 ? READING | SYNC | NEED_READABLE : READING | SYNC;
    try { this._read(state.highWaterMark); } catch (err) { errorOrDestroy(this, err); }
    state.bits &= ~SYNC;
    if ((state.bits & READING) === 0) n = howMuchToRead(nOrig, state);
  }
  let ret = n > 0 ? fromList(n, state) : null;
  if (ret === null) { if (state.length <= state.highWaterMark) state.bits |= NEED_READABLE; else state.bits &= ~NEED_READABLE; n = 0; } else {
    state.length -= n;
    if ((state.bits & MULTI_AWAIT_DRAIN) !== 0) state.awaitDrainWriters.clear(); else state.awaitDrainWriters = null;
  }
  if (state.length === 0) {
    if ((state.bits & ENDED) === 0) state.bits |= NEED_READABLE; else if (nOrig !== n) endReadable(this);
  }
  if (ret !== null && (state.bits & (ERROR_EMITTED | CLOSE_EMITTED)) === 0) { state.bits |= DATA_EMITTED; this.emit('data', ret); }
  return ret;
};
function onEofChunk(stream, state) {
  if ((state.bits & TRACED) !== 0) debug('onEofChunk');
  if (state.ended) return;
  const decoder = state.decoder;
  if (decoder) {
    const chunk = decoder.end();
    if (chunk?.length) { state.buffer.push(chunk); state.length += state.objectMode ? 1 : chunk.length; }
  }
  state.ended = true;
  if (state.sync) { if (state.flowing || state.needReadable || stream.listenerCount('readable') > 0) emitReadable(stream); else state.bits |= EOF_PENDING; }
  else { state.bits = (state.bits & ~NEED_READABLE) | EMITTED_READABLE; emitReadable_(stream); }
}
function emitReadable(stream) {
  const state = stream._readableState;
  if ((state.bits & TRACED) !== 0) traceReadable(state);
  state.bits &= ~NEED_READABLE;
  if ((state.bits & EMITTED_READABLE) === 0) { state.bits |= EMITTED_READABLE; process.nextTick(emitReadable_, stream); }
}
function traceReadable(state) { debug('emitReadable'); if ((state.bits & EMITTED_READABLE) === 0) debug('emitReadable', state.flowing === true); }
function emitReadable_(stream) {
  const state = stream._readableState;
  if ((state.bits & TRACED) !== 0) debug('emitReadable_');
  if ((state.bits & (DESTROYED | HAS_ERROR)) === 0 && (state.length || (state.bits & ENDED) !== 0)) { stream.emit('readable'); state.bits &= ~EMITTED_READABLE; }
  if ((state.bits & (FLOWING | ENDED)) === 0 && state.length <= state.highWaterMark) state.bits |= NEED_READABLE; else state.bits &= ~NEED_READABLE;
  flow(stream);
}
function maybeReadMore(stream, state) { if ((state.bits & (READING_MORE | READING | CONSTRUCTED)) === CONSTRUCTED) { state.bits |= READING_MORE; process.nextTick(maybeReadMore_, stream, state); } }
function maybeReadMore_(stream, state) {
  while ((state.bits & (READING | ENDED)) === 0 && (state.length < state.highWaterMark || ((state.bits & FLOWING) !== 0 && state.length === 0))) {
    const len = state.length;
    if ((state.bits & TRACED) !== 0) debug('maybeReadMore read 0');
    stream.read(0);
    if (len === state.length) break;
  }
  state.bits &= ~READING_MORE;
}
Readable.prototype._read = function(n) { void n; throw new ERR_METHOD_NOT_IMPLEMENTED('_read()'); };

Readable.prototype.pipe = function(dest, pipeOpts) {
  const src = this;
  const state = this._readableState;
  if (state.pipes.length === 1 && !state.multiAwaitDrain) { state.multiAwaitDrain = true; state.awaitDrainWriters = new Set(state.awaitDrainWriters ? [state.awaitDrainWriters] : []); }
  state.pipes.push(dest);
  const trace = (state.bits & TRACED) !== 0 ? debug : nop;
  trace('pipe count=%d opts=%j', state.pipes.length, pipeOpts);
  const doEnd = (!pipeOpts || pipeOpts.end !== false) && dest !== process.stdout && dest !== process.stderr;
  const endFn = doEnd ? onend : unpipe;
  if (state.endEmitted) process.nextTick(endFn); else src.once('end', endFn);
  dest.on('unpipe', onunpipe);
  function onunpipe(readable, unpipeInfo) { trace('onunpipe'); if (readable === src && unpipeInfo && unpipeInfo.hasUnpiped === false) { unpipeInfo.hasUnpiped = true; cleanup(); } }
  function onend() { trace('onend'); dest.end(); }
  let ondrain, cleanedUp = false;
  function cleanup() {
    trace('cleanup');
    dest.removeListener('close', onclose); dest.removeListener('finish', onfinish);
    if (ondrain) dest.removeListener('drain', ondrain);
    dest.removeListener('error', onerror); dest.removeListener('unpipe', onunpipe);
    src.removeListener('end', onend); src.removeListener('end', unpipe); src.removeListener('data', ondata);
    cleanedUp = true;
    if (ondrain && state.awaitDrainWriters) ondrain();
  }
  function pause() {
    if (!cleanedUp) {
      if (state.pipes.length === 1 && state.pipes[0] === dest) { trace('false write response, pause', 0); state.awaitDrainWriters = dest; state.multiAwaitDrain = false; } else if (state.pipes.length > 1 && state.pipes.includes(dest)) { trace('false write response, pause', state.awaitDrainWriters.size); state.awaitDrainWriters.add(dest); }
      src.pause();
    }
    if (!ondrain) {
      ondrain = () => {
        if (state.awaitDrainWriters === dest) { trace('pipeOnDrain', 1); state.awaitDrainWriters = null; } else if (state.multiAwaitDrain) { trace('pipeOnDrain', state.awaitDrainWriters.size); state.awaitDrainWriters.delete(dest); }
        if ((!state.awaitDrainWriters || state.awaitDrainWriters.size === 0) && (state.bits & DATA_LISTENING) !== 0) src.resume();
      };
      dest.on('drain', ondrain);
    }
  }
  const ondata = trace === nop ? pass : tracedData;
  src.on('data', ondata);
  function pass(chunk) { try { if (dest.write(chunk) === false) pause(); } catch (error) { dest.destroy(error); } }
  function tracedData(chunk) { trace('ondata'); try { const ret = dest.write(chunk); trace('dest.write', ret); if (ret === false) pause(); } catch (error) { dest.destroy(error); } }
  function onerror(er) {
    trace('onerror', er);
    unpipe();
    dest.removeListener('error', onerror);
    if (dest.listenerCount('error') === 0) {
      const s = dest._writableState || dest._readableState;
      if (s && !s.errorEmitted) errorOrDestroy(dest, er); else dest.emit('error', er);
    }
  }
  prependListener(dest, 'error', onerror);
  function onclose() { dest.removeListener('finish', onfinish); unpipe(); }
  dest.once('close', onclose);
  function onfinish() { trace('onfinish'); dest.removeListener('close', onclose); unpipe(); }
  dest.once('finish', onfinish);
  function unpipe() { trace('unpipe'); src.unpipe(dest); }
  dest.emit('pipe', src);
  if (dest.writableNeedDrain === true) pause(); else if (!state.flowing) { trace('pipe resume'); src.resume(); }
  return dest;
};
Readable.prototype.unpipe = function(dest) {
  const state = this._readableState;
  const info = { hasUnpiped: false };
  if (state.pipes.length === 0) return this;
  if (!dest) {
    const dests = state.pipes;
    state.pipes = [];
    this.pause();
    for (const d of dests) d.emit('unpipe', this, { hasUnpiped: false });
    return this;
  }
  const index = state.pipes.indexOf(dest);
  if (index === -1) return this;
  state.pipes.splice(index, 1);
  if (state.pipes.length === 0) this.pause();
  dest.emit('unpipe', this, info);
  return this;
};
Readable.prototype.on = function(ev, fn) {
  const res = Stream.prototype.on.call(this, ev, fn);
  const state = this._readableState;
  if (ev === 'data') {
    state.bits |= DATA_LISTENING;
    if (this.listenerCount('readable') > 0) state.bits |= READABLE_LISTENING;
    if ((state.bits & (FLOWING | FLOWING_KNOWN)) !== FLOWING_KNOWN) this.resume();
  } else if (ev === 'readable') {
    if (!state.endEmitted && !state.readableListening) {
      state.readableListening = state.needReadable = true;
      state.flowing = false;
      state.emittedReadable = false;
      if ((state.bits & TRACED) !== 0) debug('on readable');
      if (state.length) emitReadable(this); else {
        if ((state.bits & EOF_PENDING) !== 0) { state.bits &= ~EOF_PENDING; emitReadable(this); }
        if (!state.reading) process.nextTick(readNothing, this);
      }
    }
  }
  return res;
};
Readable.prototype.addListener = Readable.prototype.on;
Readable.prototype.removeListener = function(ev, fn) {
  const state = this._readableState;
  const res = Stream.prototype.removeListener.call(this, ev, fn);
  if (ev === 'readable') process.nextTick(updateReadableListening, this);
  else if (ev === 'data' && this.listenerCount('data') === 0) state.bits &= ~DATA_LISTENING;
  return res;
};
Readable.prototype.off = Readable.prototype.removeListener;
Readable.prototype.removeAllListeners = function(ev) {
  const res = Stream.prototype.removeAllListeners.apply(this, arguments);
  if (ev === 'readable' || ev === undefined) process.nextTick(updateReadableListening, this);
  return res;
};
function updateReadableListening(self) {
  const state = self._readableState;
  state.readableListening = self.listenerCount('readable') > 0;
  if ((state.bits & (RESUME_SCHEDULED | PAUSE_KNOWN | PAUSED)) === (RESUME_SCHEDULED | PAUSE_KNOWN)) state.flowing = true;
  else if ((state.bits & DATA_LISTENING) !== 0) self.resume();
  else if (!state.readableListening) state.flowing = null;
}
Readable.prototype.resume = function() {
  const state = this._readableState;
  if ((state.bits & DESTROYED) !== 0) return this;
  if ((state.bits & FLOWING) === 0) {
    if ((state.bits & TRACED) !== 0) debug('resume');
    state.bits |= (state.bits & READABLE_LISTENING) === 0 ? FLOWING | FLOWING_KNOWN : FLOWING_KNOWN;
    if ((state.bits & RESUME_SCHEDULED) === 0) { state.bits |= RESUME_SCHEDULED; process.nextTick(resume_, this, state); }
  }
  state.bits = (state.bits & ~PAUSED) | PAUSE_KNOWN;
  return this;
};
function resume_(stream, state) {
  if ((state.bits & TRACED) !== 0) debug('resume', (state.bits & READING) !== 0);
  if ((state.bits & READING) === 0) stream.read(0);
  state.bits &= ~RESUME_SCHEDULED;
  stream.emit('resume');
  flow(stream);
  if ((state.bits & (FLOWING | READING)) === FLOWING) stream.read(0);
}
Readable.prototype.pause = function() {
  const state = this._readableState;
  if ((state.bits & DESTROYED) !== 0) return this;
  if ((state.bits & TRACED) !== 0) tracePause(state);
  if ((state.bits & (FLOWING | FLOWING_KNOWN)) !== FLOWING_KNOWN) { state.bits = (state.bits & ~FLOWING) | FLOWING_KNOWN; this.emit('pause'); }
  state.bits |= PAUSED | PAUSE_KNOWN;
  return this;
};
function tracePause(state) { debug('call pause'); if ((state.bits & (FLOWING | FLOWING_KNOWN)) !== FLOWING_KNOWN) debug('pause'); }
function flow(stream) {
  const state = stream._readableState;
  if ((state.bits & TRACED) !== 0) debug('flow');
  while ((state.bits & FLOWING) !== 0 && flowChunk(stream, state));
  while ((state.bits & FLOWING) !== 0 && stream.read() !== null);
}
/**
 * Delivers the only chunk of a byte stream after asking for the next one, without going through the
 * buffer: what _read() does there (unshift, setEncoding) does not reach the chunk being delivered.
 * Whether it can go on so: if _read() gave one buffer at once, and nothing else has touched it.
 */
function flowChunk(stream, state) {
  if ((state.bits & (OBJECT_MODE | HAS_DECODER | ENDED | DESTROYED | HAS_ERROR | PAUSED | READING | SYNC | CONSTRUCTED | DATA_LISTENING | TRACED)) !== (CONSTRUCTED | DATA_LISTENING)) return false;
  if (!(state.highWaterMark > 0) || state.buffer.length !== state.bufferIndex + 1) return false;
  const chunk = state.buffer[state.bufferIndex];
  state.buffer.length = state.bufferIndex = state.length = 0;
  state.bits |= READING | SYNC | ONE_WANTED;
  let single = false;
  try { stream._read(state.highWaterMark); single = (state.bits & ONE_WANTED) !== 0 && state.length > 0; } catch (err) { state.bits &= ~(SYNC | ONE_WANTED); errorOrDestroy(stream, err); return false; }
  state.bits &= ~(SYNC | ONE_WANTED);
  if ((state.bits & (ERROR_EMITTED | CLOSE_EMITTED)) === 0) { state.bits |= DATA_EMITTED; stream.emit('data', chunk); }
  return single;
}
Readable.prototype.wrap = function(stream) {
  let paused = false;
  stream.on('data', (chunk) => { if (!this.push(chunk) && stream.pause) { paused = true; stream.pause(); } });
  stream.on('end', () => this.push(null));
  stream.on('error', (err) => errorOrDestroy(this, err));
  stream.on('close', () => this.destroy());
  stream.on('destroy', () => this.destroy());
  this._read = () => { if (paused && stream.resume) { paused = false; stream.resume(); } };
  for (const key of Object.keys(stream)) if (this[key] === undefined && typeof stream[key] === 'function') this[key] = stream[key].bind(stream);
  return this;
};
Readable.prototype[Symbol.asyncIterator] = function() { return streamToAsyncIterator(this); };
/** The stream as a source of node:stream/iter: batches of what is buffered. */
Readable.prototype[Symbol.for('Stream.toAsyncStreamable')] = function() {
  if (!getOption('--experimental-stream-iter')) throw new ERR_STREAM_ITER_MISSING_FLAG();
  return require('internal/streams/iter/classic').batches(this);
};
Readable.prototype.iterator = function(options) { if (options !== undefined) validateObject(options, 'options'); return streamToAsyncIterator(this, options); };
function streamToAsyncIterator(stream, options) {
  if (typeof stream.read !== 'function') stream = Readable.wrap(stream, { objectMode: true });
  const iter = createAsyncIterator(stream, options);
  iter.stream = stream;
  return iter;
}
/**
 * The stream's async iterator. Written out rather than as an async generator, so that a step whose
 * chunk is already there takes one promise; requests made while another waits are queued.
 */
function createAsyncIterator(stream, options) {
  let callback = nop, cleanup, started = false, completed = false, inFlight = false, draining = false;
  let error; // undefined while the stream is open, null once it ended well
  const queue = [];
  function wakeup(resolve) { if (this === stream) { callback(); callback = nop; } else callback = resolve; }
  function start() {
    started = true;
    stream.on('readable', wakeup);
    cleanup = require('internal/streams/end-of-stream').eos(stream, { writable: false }, (err) => { error = err ? aggregateTwoErrors(error, err) : null; callback(); callback = nop; });
  }
  function finalize() {
    completed = true;
    if ((error || options?.destroyOnReturn !== false) && (error === undefined || stream._readableState.autoDestroy)) destroyImpl.destroyer(stream, null);
    else { stream.off('readable', wakeup); cleanup(); }
  }
  function fail(err, reject) { error = aggregateTwoErrors(error, err); finalize(); reject(error); }
  function drain() {
    if (draining) return;
    draining = true;
    try { while (!inFlight && queue.length > 0) queue.shift()(); } finally { draining = false; }
  }
  /** Runs one step now, or after the steps before it. */
  const enqueue = (step) => new Promise((resolve, reject) => { const run = () => step(resolve, reject); if (inFlight) queue.push(run); else run(); });
  const take = () => (stream.destroyed ? null : stream.read());
  function pump(chunk, resolve, reject) {
    if (chunk === null && error === undefined) { new Promise(wakeup).then(() => pump(take(), resolve, reject)); return; }
    if (typeof chunk?.then === 'function') {
      chunk.then((value) => { inFlight = false; resolve({ value, done: false }); drain(); }, (err) => { inFlight = false; fail(err, reject); drain(); });
      return;
    }
    inFlight = false;
    if (chunk !== null) resolve({ value: chunk, done: false }); else if (error) fail(error, reject); else { finalize(); resolve({ value: undefined, done: true }); }
    drain();
  }
  return {
    __proto__: AsyncIteratorPrototype,
    next() {
      if (inFlight || completed) {
        return enqueue((resolve, reject) => {
          if (completed) { resolve({ value: undefined, done: true }); return; }
          inFlight = true;
          pump(take(), resolve, reject);
        });
      }
      if (!started) start();
      inFlight = true;
      let value;
      try { value = take(); } catch (err) { inFlight = false; return Promise.reject(err); }
      if (value === null || typeof value?.then === 'function') return new Promise((resolve, reject) => pump(value, resolve, reject));
      inFlight = false;
      const step = settled({ value, done: false });
      if (queue.length > 0) drain();
      return step;
    },
    return: (value) => enqueue((resolve) => {
      if (!completed) { if (started) finalize(); else completed = true; }
      resolve({ value, done: true });
    }),
    throw: (err) => enqueue((resolve, reject) => { if (completed || !started) { completed = true; reject(err); } else fail(err, reject); }),
  };
}
const AsyncIteratorPrototype = Object.getPrototypeOf(Object.getPrototypeOf(async function* () {}).prototype);
Readable.prototype.compose = function compose(stream, options) {
  if (options != null) validateObject(options, 'options');
  if (options?.signal != null) validateAbortSignal(options.signal, 'options.signal');
  const composed = require('internal/streams/compose')(this, stream);
  if (options?.signal) require('internal/streams/add-abort-signal').addAbortSignal(options.signal, composed);
  return composed;
};
Object.defineProperties(Readable.prototype, {
  readable: {
    __proto__: null,
    get() { const r = this._readableState; return !!r && r.readable !== false && !r.destroyed && !r.errorEmitted && !r.endEmitted; },
    set(val) { if (this._readableState) this._readableState.readable = !!val; },
  },
  readableDidRead: { __proto__: null, enumerable: false, get() { return this._readableState.dataEmitted; } },
  readableAborted: { __proto__: null, enumerable: false, get() { const s = this._readableState; return !!(s.readable !== false && (s.destroyed || s.errored) && !s.endEmitted); } },
  readableHighWaterMark: { __proto__: null, enumerable: false, get() { return this._readableState?.highWaterMark; } },
  readableBuffer: { __proto__: null, enumerable: false, get() { return this._readableState?.buffer; } },
  readableFlowing: { __proto__: null, enumerable: false, get() { return this._readableState.flowing; }, set(v) { if (this._readableState) this._readableState.flowing = v; } },
  readableLength: { __proto__: null, enumerable: false, get() { return this._readableState?.length; } },
  readableObjectMode: { __proto__: null, enumerable: false, get() { return this._readableState ? this._readableState.objectMode : false; } },
  readableEncoding: { __proto__: null, enumerable: false, get() { return this._readableState ? this._readableState.encoding : null; } },
  errored: { __proto__: null, enumerable: false, get() { return this._readableState ? this._readableState.errored : null; } },
  closed: { __proto__: null, get() { return this._readableState ? this._readableState.closed : false; } },
  destroyed: { __proto__: null, enumerable: false, get() { return this._readableState ? this._readableState.destroyed : false; }, set(v) { if (this._readableState) this._readableState.destroyed = v; } },
  readableEnded: { __proto__: null, enumerable: false, get() { return this._readableState ? this._readableState.endEmitted : false; } },
});
Readable._fromList = fromList;
function fromList(n, state) {
  if (state.length === 0) return null;
  const list = state.buffer;
  let i = state.bufferIndex, ret;
  if ((state.bits & OBJECT_MODE) !== 0) ret = list[i++];
  else if (!n || n >= state.length) {
    if ((state.bits & HAS_DECODER) !== 0) ret = list.slice(i).join('');
    else if (list.length - i === 0) ret = Buffer.alloc(0);
    else if (list.length - i === 1) ret = list[i];
    else ret = Buffer.concat(list.slice(i), state.length);
    i = list.length;
  } else if (n < list[i].length) { ret = list[i].slice(0, n); list[i] = list[i].slice(n); } else if (n === list[i].length) ret = list[i++];
  else {
    const parts = [];
    let need = n;
    while (need > 0) {
      const c = list[i];
      if (c.length <= need) { parts.push(c); need -= c.length; i++; } else { parts.push(c.slice(0, need)); list[i] = c.slice(need); need = 0; }
    }
    ret = state.decoder ? parts.join('') : Buffer.concat(parts, n);
  }
  if (i === list.length) { list.length = 0; i = 0; } else if (i > 1024) { list.splice(0, i); i = 0; }
  state.bufferIndex = i;
  return ret;
}
function endReadable(stream) {
  const state = stream._readableState;
  if ((state.bits & TRACED) !== 0) debug('endReadable');
  if ((state.bits & (END_EMITTED | END_SCHEDULED)) === 0) { state.bits |= ENDED | END_SCHEDULED; process.nextTick(endReadableNT, state, stream); }
}
function endReadableNT(state, stream) {
  if ((state.bits & TRACED) !== 0) debug('endReadableNT');
  state.bits &= ~END_SCHEDULED;
  if ((state.bits & (HAS_ERROR | CLOSE_EMITTED | END_EMITTED)) !== 0 || state.length !== 0) return;
  state.bits |= END_EMITTED;
  stream.emit('end');
  if (stream.writable && stream.allowHalfOpen === false) process.nextTick((s) => { if (s.writable && !s.writableEnded && !s.destroyed) s.end(); }, stream);
  else if (state.autoDestroy) {
    const w = stream._writableState;
    if (!w || (w.autoDestroy && (w.finished || w.writable === false))) stream.destroy();
  }
}
Readable.from = function(iterable, opts) { return require('internal/streams/from')(Readable, iterable, opts); };
Readable.fromWeb = (stream, options) => require('internal/webstreams/adapters').newStreamReadableFromReadableStream(stream, options);
Readable.toWeb = (stream, options) => require('internal/webstreams/adapters').newReadableStreamFromStreamReadable(stream, options);
Readable.wrap = function(src, options) { return new Readable({ objectMode: src.readableObjectMode ?? src.objectMode ?? true, ...options, destroy(err, callback) { destroyImpl.destroyer(src, err); callback(err); } }).wrap(src); };
