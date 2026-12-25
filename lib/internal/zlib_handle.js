'use strict';
// Native compression streams (src/node_zlib.blood) behind the interface zlib.js works with:
// init, write, writeSync, params, reset and close. Asynchronous writes run at once; only their
// callback waits for the event loop.
const { codes: { ERR_OUT_OF_RANGE, ERR_INVALID_ARG_TYPE } } = require('internal/errors');
const loop = require('internal/loop');
const { queueIn } = loop;
const { AsyncWrap } = require('internal/async_hooks');

const kIncomplete = {
  gzip: ['Cannot reset a gzip stream with an incomplete member; end the stream or start a new gzip compressor', -2],
  zstd: ['Cannot reset a zstd stream with an incomplete frame; end the frame or discard the output produced so far', 60],
};
const viewLength = (v) => (v instanceof DataView ? Reflect.get(DataView.prototype, 'byteLength', v) : Reflect.get(Object.getPrototypeOf(Uint8Array.prototype), 'byteLength', v));
const leaked = new FinalizationRegistry((id) => sys.zlibClose(id));

function outOfBounds(what) {
  const err = new RangeError(`${what} buffer is out of bounds`);
  err.code = 'ERR_OUT_OF_RANGE';
  return err;
}
function initFailed(message) {
  const err = new Error(message);
  err.code = 'ERR_ZLIB_INITIALIZATION_FAILED';
  return err;
}

class CompressionHandle {
  #id;
  #state;
  #done;
  #writing = false;
  #closing = false;
  onerror;
  #wrap = new AsyncWrap('ZLIB', this);

  _open(id, state, done) {
    this.#id = id;
    this.#state = state;
    this.#done = done;
    leaked.register(this, id, this);
  }
  /** Runs one step; the lengths left go to the shared state array. */
  #run(flush, input, inOff, inLen, out, outOff, outLen) {
    if (this.#id === undefined) throw new Error('zlib binding closed');
    if (inLen < 0 || inOff + inLen > viewLength(input)) throw outOfBounds('input');
    if (outLen < 0 || outOff + outLen > viewLength(out)) throw outOfBounds('output');
    const r = sys.zlibWrite(this.#id, flush, input, inOff, inLen, out, outOff, outLen);
    this.#state[0] = r[0];
    this.#state[1] = r[1];
    return r.length > 2 ? r : undefined;
  }
  writeSync(...args) {
    if (loop.traceSync) loop.noteSync();
    const failure = this.#run(...args);
    if (failure) this.#wrap.run(this.onerror, this, [failure[2], failure[4], failure[3]]);
  }
  write(...args) {
    const failure = this.#run(...args);
    this.#writing = true;
    queueIn(this.#wrap, () => {
      this.#writing = false;
      if (failure) this.onerror(failure[2], failure[4], failure[3]);
      else Reflect.apply(this.#done, this, []);
      if (this.#closing) this.close();
    });
  }
  params(level, strategy) { sys.zlibParams(this.#id, level, strategy); }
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
  __proto__: null, 100: [-131072, Infinity], 101: [10, 31], 102: [6, 30], 103: [6, 30], 104: [1, 30], 105: [3, 7], 106: [0, 131072], 107: [1, 9],
  160: [0, 2], 161: [6, 30], 162: [4, 4096], 163: [1, 8], 164: [0, 25], 200: [-Infinity, Infinity], 201: [-Infinity, Infinity], 202: [-Infinity, Infinity],
  400: [-Infinity, Infinity], 401: [-Infinity, Infinity], 402: [-Infinity, Infinity],
};
class ZstdCompress extends CompressionHandle {
  init(params, pledged, state, done, dictionary) {
    for (let i = 0; i < params.length; i++) {
      const v = params[i] | 0;
      if (v === -1 || (v === 0 && i in kZstdBounds)) continue;
      const bounds = kZstdBounds[i];
      if (!bounds || v < bounds[0] || v > bounds[1]) throw initFailed('Setting parameter failed');
    }
    if (pledged !== undefined) {
      if (typeof pledged !== 'number') throw new ERR_INVALID_ARG_TYPE('pledgedSrcSize', 'number', pledged);
      if (!Number.isSafeInteger(pledged) || pledged < 0) throw new ERR_OUT_OF_RANGE('pledgedSrcSize', 'a non-negative safe integer', pledged);
    }
    const id = sys.zlibNewZstd(10, given(params, 100, 3) || 3, given(params, 101, 0), given(params, 201, 0) ? 1 : 0, given(params, 200, 1) ? 1 : 0, pledged, dictionary);
    this._open(id, state, done);
  }
}
class ZstdDecompress extends CompressionHandle {
  init(params, pledged, state, done, dictionary) {
    const window = given(params, 100, 0);
    if (window !== 0 && (window < 10 || window > 31)) throw initFailed('Setting parameter failed');
    for (let i = 0; i < params.length; i++) if (i !== 100 && (params[i] | 0) !== -1) throw initFailed('Setting parameter failed');
    this._open(sys.zlibNewZstd(11, 0, window, 0, 0, undefined, dictionary), state, done);
  }
}

module.exports = { Zlib, BrotliEncoder, BrotliDecoder, ZstdCompress, ZstdDecompress };
