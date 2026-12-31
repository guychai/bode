'use strict';
// Native compression streams (src/node_zlib.blood) behind the interface zlib.js works with:
// init, write, writeSync, params, reset and close. Asynchronous writes are done by the thread pool: until their callback, nothing
// else may touch the stream.
const { codes: { ERR_OUT_OF_RANGE, ERR_INVALID_ARG_TYPE } } = require('internal/errors');
const loop = require('internal/loop');
const pool = require('internal/pool');
const { AsyncWrap } = require('internal/async_hooks');
const { tracing, beginWork } = require('internal/trace_events');
const { register } = require('internal/natives');

const kIncomplete = {
  gzip: ['Cannot reset a gzip stream with an incomplete member; end the stream or start a new gzip compressor', -2],
  zstd: ['Cannot reset a zstd stream with an incomplete frame; end the frame or discard the output produced so far', 60],
};
const typedLength = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array).prototype, 'byteLength').get, dataLength = Object.getOwnPropertyDescriptor(DataView.prototype, 'byteLength').get;
const viewLength = (v) => Reflect.apply(v instanceof DataView ? dataLength : typedLength, v, []);
const leaked = new FinalizationRegistry((id) => sys.zlibClose(id));

function outOfBounds(what) {
  const err = new RangeError(`${what} buffer is out of bounds`);
  err.code = 'ERR_OUT_OF_RANGE';
  return err;
}
/** As Node's native code makes them: with a code, but not in the name. */
const nativeError = (Base, code, message) => Object.assign(new Base(message), { code });
const initFailed = (message) => nativeError(Error, 'ERR_ZLIB_INITIALIZATION_FAILED', message);

class CompressionHandle {
  #id;
  #state;
  #done;
  #writing = false;
  #closing = false;
  onerror;
  #wrap = new AsyncWrap('ZLIB', this);

  /** Its node in a heap snapshot; the prototypes and a closed stream have none. */
  _describe() {
    if (!(#id in this) || this.#id === undefined) return undefined;
    const bytes = sys.zlibMemory(this.#id), kind = /^[A-Z][a-z]+/.exec(this.constructor.name)[0];
    return [`Node / ${kind}Stream`, 0, 'context', [`Node / ${kind}Context`, 0], ...(bytes > 0 ? ['zlib_memory', ['Node / zlib_memory', bytes]] : [])];
  }
  _open(id, state, done) {
    this.#id = id;
    this.#state = state;
    this.#done = done;
    leaked.register(this, id, this);
  }
  /** The number of a closed stream may be that of another one by now, and while a step is at work its stream is not there. */
  #check() {
    if (this.#id === undefined) throw new Error('zlib binding closed');
    if (this.#writing) throw new Error('A write is already in progress');
  }
  /** Offsets and lengths are whole numbers of 32 bits here, as Node's native half takes them: `chunkSize` may be 100.5. */
  #bounds(input, inOff, inLen, out, outOff, outLen) {
    if (inOff + inLen > viewLength(input)) throw outOfBounds('input');
    if (outOff + outLen > viewLength(out)) throw outOfBounds('output');
  }
  /** The lengths left go to the shared state array; gives what went wrong. */
  #result(r) {
    this.#state[0] = r[0];
    this.#state[1] = r[1];
    return r.length > 2 ? r : undefined;
  }
  writeSync(flush, input, inOff, inLen, out, outOff, outLen) {
    if (loop.traceSync) loop.noteSync();
    inOff >>>= 0; inLen >>>= 0; outOff >>>= 0; outLen >>>= 0;
    this.#check();
    const r = sys.zlibWrite(this.#id, flush, input, inOff, inLen, out, outOff, outLen);
    if (r === undefined) this.#bounds(input, inOff, inLen, out, outOff, outLen);
    const failure = this.#result(r);
    if (failure) this.#wrap.run(this.onerror, this, [failure[2], failure[4], failure[3]]);
  }
  write(flush, input, inOff, inLen, out, outOff, outLen) {
    inOff >>>= 0; inLen >>>= 0; outOff >>>= 0; outLen >>>= 0;
    this.#check();
    this.#bounds(input, inOff, inLen, out, outOff, outLen);
    const work = tracing.on ? beginWork('zlib') : undefined;
    this.#writing = true;
    pool.submit([sys.zlibWrite, this.#id, flush, input, inOff, inLen, out, outOff, outLen], (result, from, to) => loop.endStep(this.#wrap, () => {
      // (undefined where a buffer was given away in the meantime: nothing came out)
      const failure = this.#result(result ?? [outLen, 0]);
      this.#writing = false;
      work?.ran(from, to);
      work?.over(0);
      if (failure) this.onerror(failure[2], failure[4], failure[3]);
      else Reflect.apply(this.#done, this, []);
      if (this.#closing) this.close();
    }));
  }
  params(level, strategy) { this.#check(); sys.zlibParams(this.#id, level, strategy); }
  reset() {
    if (this.#writing) throw new Error('Cannot reset zlib stream while a write is in progress');
    if (this.#id === undefined || sys.zlibReset(this.#id) === 0) return;
    const [message, errno] = kIncomplete[this.constructor.name === 'ZstdCompress' ? 'zstd' : 'gzip'];
    this.onerror(message, errno, 'ERR_ZLIB_INCOMPLETE_FRAME');
  }
  close() {
    if (this.#writing) { this.#closing = true; return; }
    if (this.#id === undefined) return;
    leaked.unregister(this);
    this.#wrap.destroy();
    sys.zlibClose(this.#id);
    this.#id = undefined;
  }
}

register(CompressionHandle.prototype, (h) => h._describe?.());

class Zlib extends CompressionHandle {
  constructor(mode) { super(); this.#mode = mode; }
  #mode;
  init(windowBits, level, memLevel, strategy, state, done, dictionary, rejectGarbage) {
    this._open(sys.zlibNew(this.#mode, windowBits, level, memLevel, strategy, dictionary, rejectGarbage), state, done);
  }
}

const given = (params, key, fallback) => { const v = params[key] | 0; return v === -1 ? fallback : v; };
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

class BrotliEncoder extends CompressionHandle {
  init(params, state, done, dictionary) {
    if (given(params, 4, 0) >>> 0 > 1) throw initFailed('Initialization failed');
    this._open(sys.zlibNewBrotli(9, clamp(given(params, 1, 11), 0, 11), clamp(given(params, 2, 22), 10, 24), dictionary), state, done);
  }
}
class BrotliDecoder extends CompressionHandle {
  init(params, state, done, dictionary) {
    for (let i = 2; i < params.length; i++) if ((params[i] | 0) !== -1) throw initFailed('Initialization failed');
    this._open(sys.zlibNewBrotli(8, 0, 0, dictionary), state, done);
  }
}

// ZSTD_c_* parameters: [lowest, highest] value accepted; 0 always means "default".
const kZstdBounds = {
  __proto__: null, 100: [-Infinity, Infinity], 101: [10, 31], 102: [6, 30], 103: [6, 30], 104: [1, 30], 105: [3, 7], 106: [0, 131072], 107: [1, 9],
  160: [0, 2], 161: [6, 30], 162: [4, 4096], 163: [1, 8], 164: [0, 25], 200: [-Infinity, Infinity], 201: [-Infinity, Infinity], 202: [-Infinity, Infinity],
  400: [-Infinity, Infinity], 401: [-Infinity, Infinity], 402: [-Infinity, Infinity],
};
// What the encoder knows, in the order that it wants: level, window, hash, chain, search, match length, target, strategy,
// checksum, content size, and long distance matching: whether, hash, match length, bucket, rate; then dictionary number.
const kZstdParameters = [100, 101, 102, 103, 104, 105, 106, 107, 201, 200, 160, 161, 162, 163, 164, 202];
function checkPledged(pledged) {
  if (pledged === undefined) return;
  if (typeof pledged !== 'number') throw nativeError(TypeError, 'ERR_INVALID_ARG_TYPE', 'pledgedSrcSize must be a number');
  if (!Number.isSafeInteger(pledged)) throw nativeError(RangeError, 'ERR_OUT_OF_RANGE', 'pledgedSrcSize must be a safe integer');
  if (pledged < 0) throw nativeError(RangeError, 'ERR_OUT_OF_RANGE', 'pledgedSrcSize must be non-negative');
}
class ZstdCompress extends CompressionHandle {
  init(params, pledged, state, done, dictionary) {
    checkPledged(pledged);
    for (let i = 0; i < params.length; i++) {
      const v = params[i] | 0;
      if (v === -1 || (v === 0 && i in kZstdBounds)) continue;
      const bounds = kZstdBounds[i];
      if (!bounds || v < bounds[0] || v > bounds[1]) throw initFailed('Setting parameter failed');
    }
    const values = kZstdParameters.map((key) => given(params, key, key === 200 || key === 202 ? 1 : 0));
    const id = sys.zlibNewZstd(10, values, pledged, dictionary);
    this._open(id, state, done);
  }
}
class ZstdDecompress extends CompressionHandle {
  init(params, pledged, state, done, dictionary, rejectGarbage) {
    checkPledged(pledged);
    const window = given(params, 100, 0);
    if (window !== 0 && (window < 10 || window > 31)) throw initFailed('Setting parameter failed');
    for (let i = 0; i < params.length; i++) if (i !== 100 && (params[i] | 0) !== -1) throw initFailed('Setting parameter failed');
    const id = sys.zlibNewZstd(11, window, undefined, dictionary, rejectGarbage);
    if (id < 0) throw initFailed('Failed to load zstd dictionary');
    this._open(id, state, done);
  }
}

module.exports = { Zlib, BrotliEncoder, BrotliDecoder, ZstdCompress, ZstdDecompress };
