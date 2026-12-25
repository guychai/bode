'use strict';
const EE = require('events');
const { Stream, prependListener } = require('internal/streams/legacy');
const { Buffer } = require('buffer');
const destroyImpl = require('internal/streams/destroy');
const { getHighWaterMark, getDefaultHighWaterMark } = require('internal/streams/state');
const { aggregateTwoErrors, codes: { ERR_INVALID_ARG_TYPE, ERR_METHOD_NOT_IMPLEMENTED, ERR_OUT_OF_RANGE, ERR_STREAM_ITER_MISSING_FLAG, ERR_STREAM_PUSH_AFTER_EOF, ERR_STREAM_UNSHIFT_AFTER_END_EVENT, ERR_UNKNOWN_ENCODING }, AbortError } = require('internal/errors');
const { validateObject, validateAbortSignal } = require('internal/validators');
const { StringDecoder } = require('string_decoder');
const { getOption } = require('internal/options');
const { errorOrDestroy } = destroyImpl;

module.exports = Readable;
Readable.ReadableState = ReadableState;
Object.setPrototypeOf(Readable.prototype, Stream.prototype);
Object.setPrototypeOf(Readable, Stream);
const nop = () => {};
const isView = ArrayBuffer.isView;

function ReadableState(options, stream, isDuplex) {
  isDuplex ??= stream instanceof Stream.Duplex;
  this.objectMode = !!(options?.objectMode || (isDuplex && options?.readableObjectMode));
  this.highWaterMark = options ? getHighWaterMark(this, options, 'readableHighWaterMark', isDuplex) : getDefaultHighWaterMark(false);
  Object.assign(this, {
    buffer: [], bufferIndex: 0, length: 0, pipes: [], flowing: null, ended: false, endEmitted: false, reading: false, constructed: true, sync: true, needReadable: false, emittedReadable: false,
    readableListening: false, resumeScheduled: false, errorEmitted: false, emitClose: options?.emitClose !== false, autoDestroy: options?.autoDestroy !== false, destroyed: false, errored: null, closed: false, closeEmitted: false,
    defaultEncoding: options?.defaultEncoding ?? 'utf8', awaitDrainWriters: null, multiAwaitDrain: false, readingMore: false, dataEmitted: false, decoder: null, encoding: null,
    // `dataListening` stays set while there is a 'data' listener; an end seen before anyone listens waits as `eofPending`
    dataListening: false, endScheduled: false, eofPending: false,
  });
  if (!Buffer.isEncoding(this.defaultEncoding)) throw new ERR_UNKNOWN_ENCODING(options.defaultEncoding);
  Object.defineProperty(this, 'paused', { __proto__: null, configurable: true, get() { return this[kPaused] === true; }, set(v) { this[kPaused] = v; } });
  this[kPaused] = null;
  if (options?.encoding) { this.decoder = new StringDecoder(options.encoding); this.encoding = options.encoding; }
}
const kPaused = Symbol('kPaused');
Object.defineProperty(ReadableState.prototype, 'pipesCount', { __proto__: null, configurable: true, get() { return this.pipes.length; } });

function Readable(options) {
  if (!(this instanceof Readable)) return new Readable(options);
  // the usual events come first in eventNames(), in this order
  this._events ??= { __proto__: null, close: undefined, error: undefined, data: undefined, end: undefined, readable: undefined };
  const isDuplex = this instanceof Stream.Duplex;
  this._readableState = new ReadableState(options, this, isDuplex);
  if (options) {
    if (typeof options.read === 'function') this._read = options.read;
    if (typeof options.destroy === 'function') this._destroy = options.destroy;
    if (typeof options.construct === 'function') this._construct = options.construct;
    if (options.signal && !isDuplex) require('internal/streams/add-abort-signal').addAbortSignal(options.signal, this);
  }
  Stream.call(this, options);
  if (this._construct != null) destroyImpl.construct(this, () => onConstructed(this));
}
function onConstructed(stream) {
  const state = stream._readableState;
  if (!state.needReadable) return;
  if (state.highWaterMark === 0) process.nextTick(readNothing, stream); else maybeReadMore(stream, state);
}
Readable._onConstructed = onConstructed;
Object.defineProperty(Readable, '_onConstructed', { __proto__: null, enumerable: false });
const readNothing = (stream) => { stream.read(0); };
Readable.prototype.destroy = destroyImpl.destroy;
Readable.prototype._undestroy = destroyImpl.undestroy;
Readable.prototype._destroy = function(err, cb) { cb(err); };
Readable.prototype[EE.captureRejectionSymbol] = function(err) { this.destroy(err); };
Readable.prototype[Symbol.asyncDispose] = async function() {
  let error;
  if (!this.destroyed) { error = this.readableEnded ? null : new AbortError(); this.destroy(error); }
  await new Promise((resolve, reject) => require('internal/streams/end-of-stream').eos(this, (err) => (err && err !== error ? reject(err) : resolve(null))));
};

Readable.prototype.push = function(chunk, encoding) { return addChunkTo(this, chunk, encoding, false); };
Readable.prototype.unshift = function(chunk, encoding) { return addChunkTo(this, chunk, encoding, true); };

function addChunkTo(stream, chunk, encoding, front) {
  const state = stream._readableState;
  if (chunk === null) { state.reading = false; onEofChunk(stream, state); return false; }
  if (!state.objectMode) {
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
      state.reading = false;
      maybeReadMore(stream, state);
      return canPushMore(state);
    }
  }
  if (front) {
    if (state.endEmitted) { errorOrDestroy(stream, new ERR_STREAM_UNSHIFT_AFTER_END_EVENT()); return canPushMore(state); }
    if (state.destroyed || state.errored) return false;
    addChunk(stream, state, chunk, true);
    return canPushMore(state);
  }
  if (state.ended) { errorOrDestroy(stream, new ERR_STREAM_PUSH_AFTER_EOF()); return false; }
  if (state.destroyed || state.errored) return false;
  state.reading = false;
  if (state.decoder && !encoding) {
    chunk = state.decoder.write(chunk);
    if (state.objectMode || chunk.length !== 0) addChunk(stream, state, chunk, false); else maybeReadMore(stream, state);
  } else addChunk(stream, state, chunk, false);
  return canPushMore(state);
}
const canPushMore = (state) => !state.ended && (state.length < state.highWaterMark || state.length === 0);
function addChunk(stream, state, chunk, front) {
  if (state.flowing && state.length === 0 && !state.sync && state.dataListening) {
    if (state.multiAwaitDrain) state.awaitDrainWriters.clear(); else state.awaitDrainWriters = null;
    state.dataEmitted = true;
    stream.emit('data', chunk);
  } else {
    state.length += state.objectMode ? 1 : chunk.length;
    if (front) { if (state.bufferIndex > 0) state.buffer[--state.bufferIndex] = chunk; else state.buffer.unshift(chunk); } else state.buffer.push(chunk);
    if (state.needReadable) emitReadable(stream);
  }
  maybeReadMore(stream, state);
}
Readable.prototype.isPaused = function() { const s = this._readableState; return s.paused === true || s.flowing === false; };
Readable.prototype.setEncoding = function(enc) {
  const state = this._readableState;
  const decoder = new StringDecoder(enc);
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
  if (n <= 0 || (state.length === 0 && state.ended)) return 0;
  if (state.objectMode) return 1;
  if (Number.isNaN(n)) {
    if ((state.flowing || !state.decoder) && state.length) return state.buffer[state.bufferIndex].length;
    return state.length;
  }
  if (n <= state.length) return n;
  return state.ended ? state.length : 0;
}
Readable.prototype.read = function(n) {
  if (n === undefined) n = NaN;
  else if (!Number.isInteger(n)) n = Number.parseInt(n, 10);
  const state = this._readableState;
  const nOrig = n;
  if (n > state.highWaterMark) {
    if (n > 0x40000000) throw new ERR_OUT_OF_RANGE('size', '<= 1GiB', n);
    let p = 1;
    while (p < n) p *= 2;
    state.highWaterMark = p;
  }
  if (n !== 0) state.emittedReadable = state.eofPending = false;
  if (n === 0 && state.needReadable && ((state.highWaterMark !== 0 ? state.length >= state.highWaterMark : state.length > 0) || state.ended)) {
    if (state.length === 0 && state.ended) endReadable(this); else emitReadable(this);
    return null;
  }
  n = howMuchToRead(n, state);
  if (n === 0 && state.ended) { if (state.length === 0) endReadable(this); return null; }
  let doRead = state.needReadable;
  if (state.length === 0 || state.length - n < state.highWaterMark) doRead = true;
  if (state.ended || state.reading || state.destroyed || state.errored || !state.constructed) doRead = false;
  else if (doRead) {
    state.reading = true;
    state.sync = true;
    if (state.length === 0) state.needReadable = true;
    try { this._read(state.highWaterMark); } catch (err) { errorOrDestroy(this, err); }
    state.sync = false;
    if (!state.reading) n = howMuchToRead(nOrig, state);
  }
  let ret = n > 0 ? fromList(n, state) : null;
  if (ret === null) { state.needReadable = state.length <= state.highWaterMark; n = 0; } else {
    state.length -= n;
    if (state.multiAwaitDrain) state.awaitDrainWriters.clear(); else state.awaitDrainWriters = null;
  }
  if (state.length === 0) {
    if (!state.ended) state.needReadable = true;
    if (nOrig !== n && state.ended) endReadable(this);
  }
  if (ret !== null && !state.errorEmitted && !state.closeEmitted) { state.dataEmitted = true; this.emit('data', ret); }
  return ret;
};
function onEofChunk(stream, state) {
  if (state.ended) return;
  const decoder = state.decoder;
  if (decoder) {
    const chunk = decoder.end();
    if (chunk?.length) { state.buffer.push(chunk); state.length += state.objectMode ? 1 : chunk.length; }
  }
  state.ended = true;
  if (state.sync) { if (state.flowing || state.needReadable || stream.listenerCount('readable') > 0) emitReadable(stream); else state.eofPending = true; }
  else { state.needReadable = false; state.emittedReadable = true; emitReadable_(stream); }
}
function emitReadable(stream) {
  const state = stream._readableState;
  state.needReadable = false;
  if (!state.emittedReadable) { state.emittedReadable = true; process.nextTick(emitReadable_, stream); }
}
function emitReadable_(stream) {
  const state = stream._readableState;
  if (!state.destroyed && !state.errored && (state.length || state.ended)) { stream.emit('readable'); state.emittedReadable = false; }
  state.needReadable = !state.flowing && !state.ended && state.length <= state.highWaterMark;
  flow(stream);
}
function maybeReadMore(stream, state) { if (!state.readingMore && !state.reading && state.constructed) { state.readingMore = true; process.nextTick(maybeReadMore_, stream, state); } }
function maybeReadMore_(stream, state) {
  while (!state.reading && !state.ended && (state.length < state.highWaterMark || (state.flowing && state.length === 0))) {
    const len = state.length;
    stream.read(0);
    if (len === state.length) break;
  }
  state.readingMore = false;
}
Readable.prototype._read = function() { throw new ERR_METHOD_NOT_IMPLEMENTED('_read()'); };

Readable.prototype.pipe = function(dest, pipeOpts) {
  const src = this;
  const state = this._readableState;
  if (state.pipes.length === 1 && !state.multiAwaitDrain) { state.multiAwaitDrain = true; state.awaitDrainWriters = new Set(state.awaitDrainWriters ? [state.awaitDrainWriters] : []); }
  state.pipes.push(dest);
  const doEnd = (!pipeOpts || pipeOpts.end !== false) && dest !== process.stdout && dest !== process.stderr;
  const endFn = doEnd ? onend : unpipe;
  if (state.endEmitted) process.nextTick(endFn); else src.once('end', endFn);
  dest.on('unpipe', onunpipe);
  function onunpipe(readable, unpipeInfo) { if (readable === src && unpipeInfo && unpipeInfo.hasUnpiped === false) { unpipeInfo.hasUnpiped = true; cleanup(); } }
  function onend() { dest.end(); }
  let ondrain, cleanedUp = false;
  function cleanup() {
    dest.removeListener('close', onclose); dest.removeListener('finish', onfinish);
    if (ondrain) dest.removeListener('drain', ondrain);
    dest.removeListener('error', onerror); dest.removeListener('unpipe', onunpipe);
    src.removeListener('end', onend); src.removeListener('end', unpipe); src.removeListener('data', ondata);
    cleanedUp = true;
    if (ondrain && state.awaitDrainWriters) ondrain();
  }
  function pause() {
    if (!cleanedUp) {
      if (state.pipes.length === 1 && state.pipes[0] === dest) { state.awaitDrainWriters = dest; state.multiAwaitDrain = false; } else if (state.pipes.length > 1 && state.pipes.includes(dest)) state.awaitDrainWriters.add(dest);
      src.pause();
    }
    if (!ondrain) {
      ondrain = () => {
        if (state.awaitDrainWriters === dest) state.awaitDrainWriters = null; else if (state.multiAwaitDrain) state.awaitDrainWriters.delete(dest);
        if ((!state.awaitDrainWriters || state.awaitDrainWriters.size === 0) && state.dataListening) src.resume();
      };
      dest.on('drain', ondrain);
    }
  }
  src.on('data', ondata);
  function ondata(chunk) { try { if (dest.write(chunk) === false) pause(); } catch (error) { dest.destroy(error); } }
  function onerror(er) {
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
  function onfinish() { dest.removeListener('close', onclose); unpipe(); }
  dest.once('finish', onfinish);
  function unpipe() { src.unpipe(dest); }
  dest.emit('pipe', src);
  if (dest.writableNeedDrain === true) pause(); else if (!state.flowing) src.resume();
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
    state.dataListening = true;
    if (this.listenerCount('readable') > 0) state.readableListening = true;
    if (state.flowing !== false) this.resume();
  } else if (ev === 'readable') {
    if (!state.endEmitted && !state.readableListening) {
      state.readableListening = state.needReadable = true;
      state.flowing = false;
      state.emittedReadable = false;
      if (state.length) emitReadable(this); else {
        if (state.eofPending) { state.eofPending = false; emitReadable(this); }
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
  else if (ev === 'data' && this.listenerCount('data') === 0) state.dataListening = false;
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
  if (state.resumeScheduled && state.paused === false) state.flowing = true;
  else if (state.dataListening) self.resume();
  else if (!state.readableListening) state.flowing = null;
}
Readable.prototype.resume = function() {
  const state = this._readableState;
  if (state.destroyed) return this;
  if (!state.flowing) {
    state.flowing = !state.readableListening;
    if (!state.resumeScheduled) { state.resumeScheduled = true; process.nextTick(resume_, this, state); }
  }
  state.paused = false;
  return this;
};
function resume_(stream, state) {
  if (!state.reading) stream.read(0);
  state.resumeScheduled = false;
  stream.emit('resume');
  flow(stream);
  if (state.flowing && !state.reading) stream.read(0);
}
Readable.prototype.pause = function() {
  if (this._readableState.destroyed) return this;
  if (this._readableState.flowing !== false) { this._readableState.flowing = false; this.emit('pause'); }
  this._readableState.paused = true;
  return this;
};
function flow(stream) { const state = stream._readableState; while (state.flowing && (flowChunk(stream, state) || stream.read() !== null)); }
/**
 * Delivers the only chunk of a byte stream after asking for the next one, without going through the
 * buffer: what _read() does there (unshift, setEncoding) does not reach the chunk being delivered.
 */
function flowChunk(stream, state) {
  if (state.objectMode || state.decoder || state.ended || state.destroyed || state.errored || state.paused || state.reading || state.sync) return false;
  if (!state.constructed || !state.dataListening || !(state.highWaterMark > 0) || state.buffer.length !== state.bufferIndex + 1) return false;
  const chunk = state.buffer[state.bufferIndex];
  state.buffer.length = state.bufferIndex = state.length = 0;
  state.reading = state.sync = true;
  try { stream._read(state.highWaterMark); } catch (err) { errorOrDestroy(stream, err); return true; } finally { state.sync = false; }
  if (!state.errorEmitted && !state.closeEmitted) { state.dataEmitted = true; stream.emit('data', chunk); }
  return true;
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
  function pump(resolve, reject) {
    const chunk = stream.destroyed ? null : stream.read();
    if (chunk === null && error === undefined) { new Promise(wakeup).then(() => pump(resolve, reject)); return; }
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
    next: () => enqueue((resolve, reject) => {
      if (completed) { resolve({ value: undefined, done: true }); return; }
      if (!started) start();
      inFlight = true;
      pump(resolve, reject);
    }),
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
const rs = (name) => ({ __proto__: null, enumerable: false, get() { return this._readableState?.[name]; } });
Object.defineProperties(Readable.prototype, {
  readable: {
    __proto__: null,
    get() { const r = this._readableState; return !!r && r.readable !== false && !r.destroyed && !r.errorEmitted && !r.endEmitted; },
    set(val) { if (this._readableState) this._readableState.readable = !!val; },
  },
  readableDidRead: { __proto__: null, enumerable: false, get() { return this._readableState.dataEmitted; } },
  readableAborted: { __proto__: null, enumerable: false, get() { const s = this._readableState; return !!(s.readable !== false && (s.destroyed || s.errored) && !s.endEmitted); } },
  readableHighWaterMark: rs('highWaterMark'),
  readableBuffer: { __proto__: null, enumerable: false, get() { return this._readableState?.buffer; } },
  readableFlowing: { __proto__: null, enumerable: false, get() { return this._readableState.flowing; }, set(v) { if (this._readableState) this._readableState.flowing = v; } },
  readableLength: rs('length'), readableObjectMode: { __proto__: null, enumerable: false, get() { return this._readableState ? this._readableState.objectMode : false; } },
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
  if (state.objectMode) ret = list[i++];
  else if (!n || n >= state.length) {
    if (state.decoder) ret = list.slice(i).join('');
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
  if (!state.endEmitted && !state.endScheduled) { state.ended = state.endScheduled = true; process.nextTick(endReadableNT, state, stream); }
}
function endReadableNT(state, stream) {
  state.endScheduled = false;
  if (state.errored || state.closeEmitted || state.endEmitted || state.length !== 0) return;
  state.endEmitted = true;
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
