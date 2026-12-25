'use strict';
// node:zlib/iter: compression as transforms for node:stream/iter. Behind --experimental-stream-iter.
require('internal/util').emitExperimentalWarning('zlib/iter');
require('zlib');
const { codes: { ERR_BROTLI_INVALID_PARAM, ERR_INVALID_ARG_TYPE, ERR_OUT_OF_RANGE, ERR_ZSTD_INVALID_PARAM }, genericNodeError } = require('internal/errors');
const { isAnyArrayBuffer } = require('util/types');
const { checkRangesOrGetDefault, kValidateObjectAllowArray, validateFiniteNumber, validateObject } = require('internal/validators');
const { kTrusted, nullOnce, noop, handled, closeIterator, sizeOf } = require('internal/streams/iter/common');
const binding = require('internal/zlib_handle');
const constants = require('internal/constants').zlib;
const c = constants;

const outputSize = 64 * 1024; // of the buffer output goes to, and of the batches given out
const nothing = new Uint8Array(0);

// ---- options and handles: each maker returns { handle, state, size }

function commonOptions(options) {
  let size = options.chunkSize;
  if (!validateFiniteNumber(size, 'options.chunkSize')) size = outputSize;
  else if (size < c.Z_MIN_CHUNK) throw new ERR_OUT_OF_RANGE('options.chunkSize', `>= ${c.Z_MIN_CHUNK}`, size);
  return size;
}
function dictionaryOf({ dictionary }) {
  if (dictionary === undefined || ArrayBuffer.isView(dictionary)) return dictionary;
  if (isAnyArrayBuffer(dictionary)) return Buffer.from(dictionary);
  throw new ERR_INVALID_ARG_TYPE('options.dictionary', ['Buffer', 'TypedArray', 'DataView', 'ArrayBuffer'], dictionary);
}
/** Parameters by number, -1 for those not given. */
function paramsOf(prefix, params, Invalid, defaults) {
  let last = 0;
  for (const name of Object.keys(constants)) if (name.startsWith(prefix) && constants[name] > last) last = constants[name];
  const out = new Uint32Array(last + 1).fill(-1);
  for (const key of Object.keys(defaults)) out[key] = defaults[key];
  if (params === undefined) return out;
  validateObject(params, 'options.params', kValidateObjectAllowArray);
  for (const key of Object.keys(params)) {
    if (!(+key >= 0 && +key <= last)) throw new Invalid(key);
    const value = params[key];
    if (typeof value !== 'number' && typeof value !== 'boolean') throw new ERR_INVALID_ARG_TYPE('options.params[key]', 'number', value);
    out[+key] = value;
  }
  return out;
}
const zlibMaker = (mode) => (options, done, failed) => {
  const size = commonOptions(options);
  const range = (name, low, high, initial) => checkRangesOrGetDefault(options[name], `options.${name}`, low, high, initial);
  const args = [
    range('windowBits', c.Z_MIN_WINDOWBITS, c.Z_MAX_WINDOWBITS, c.Z_DEFAULT_WINDOWBITS), range('level', c.Z_MIN_LEVEL, c.Z_MAX_LEVEL, 4),
    range('memLevel', c.Z_MIN_MEMLEVEL, c.Z_MAX_MEMLEVEL, 9), range('strategy', c.Z_DEFAULT_STRATEGY, c.Z_FIXED, c.Z_DEFAULT_STRATEGY),
  ];
  const dictionary = dictionaryOf(options);
  const handle = new binding.Zlib(mode);
  const state = new Uint32Array(2);
  handle.onerror = failed;
  handle.init(...args, state, done, dictionary);
  return { handle, state, size };
};
const brotliMaker = (mode) => (options, done, failed) => {
  const size = commonOptions(options);
  const dictionary = dictionaryOf(options);
  const compress = mode === c.BROTLI_ENCODE;
  const params = paramsOf('BROTLI_PARAM_', options.params, ERR_BROTLI_INVALID_PARAM, compress ? { [c.BROTLI_PARAM_QUALITY]: 6, [c.BROTLI_PARAM_LGWIN]: 20 } : {});
  const handle = new binding[compress ? 'BrotliEncoder' : 'BrotliDecoder'](mode);
  const state = new Uint32Array(2);
  handle.onerror = failed;
  handle.init(params, state, done, dictionary);
  return { handle, state, size };
};
const zstdMaker = (compress) => (options, done, failed) => {
  const size = commonOptions(options);
  const dictionary = dictionaryOf(options);
  const params = paramsOf(compress ? 'ZSTD_c_' : 'ZSTD_d_', options.params, ERR_ZSTD_INVALID_PARAM, {});
  const handle = new binding[compress ? 'ZstdCompress' : 'ZstdDecompress']();
  const state = new Uint32Array(2);
  handle.onerror = failed;
  handle.init(params, options.pledgedSrcSize, state, done, dictionary);
  return { handle, state, size };
};

// ---- running them

function zlibError(message, errno, code) {
  const err = genericNodeError(message, { __proto__: null, errno, code });
  err.errno = errno;
  err.code = code;
  return err;
}

/** A compressor, its output so far, and how far it is with the input it was given. */
class Engine {
  #made; #flush; #input; #at; #left; #room;
  #buffer; #used = 0;       // output goes to #buffer, which is used up to #used
  #ready = []; bytes = 0;   // chunks that were not given out yet, and their size
  constructor(make, options, done, failed) { this.#made = make(options, done, failed); this.#buffer = Buffer.allocUnsafe(this.#made.size); }
  start(input, flush) { this.#input = input; this.#flush = flush; this.#at = 0; this.#left = sizeOf(input); }
  /** One step, by write() or writeSync(). finish() has to follow. */
  step(method) {
    this.#room = this.#made.size - this.#used;
    this.#made.handle[method](this.#flush, this.#input, this.#at, this.#left, this.#buffer, this.#used, this.#room);
  }
  /** Takes the output of a step; says whether another one is needed. */
  finish() {
    const [room, left] = this.#made.state;
    const from = this.#used;
    const to = this.#used += this.#room - room;
    const full = room === 0 || to >= this.#made.size;
    // What is given out must not change when more goes to the same buffer.
    if (to > from) { this.#ready.push(full ? this.#buffer.subarray(from, to) : Uint8Array.prototype.slice.call(this.#buffer, from, to)); this.bytes += to - from; }
    if (full) { this.#buffer = Buffer.allocUnsafe(this.#made.size); this.#used = 0; }
    this.#at += this.#left - left;
    this.#left = left;
    return room === 0;
  }
  get full() { return this.bytes >= outputSize; }
  /** A batch of what is there, not much over 64 KiB. */
  batch() {
    let n = 0; let size = 0;
    while (n < this.#ready.length && size < outputSize) size += this.#ready[n++].byteLength;
    this.bytes -= size;
    return this.#ready.splice(0, n);
  }
  close() { this.#made.handle.close(); }
}

const transformer = (make, process, finish) => (options = {}) => {
  validateObject(options, 'options');
  return {
    __proto__: null,
    [kTrusted]: true,
    async *transform(source, { signal }) {
      signal.throwIfAborted();
      let waiting = null;
      const settle = (how, value) => { const w = waiting; waiting = null; w?.[how](value); };
      const engine = new Engine(make, options, () => settle('resolve'), (...args) => settle('reject', zlibError(...args)));
      const onAbort = () => settle('reject', signal.reason);
      signal.addEventListener('abort', onAbort, nullOnce);
      const run = async function* (input, flush) {
        engine.start(input, flush);
        for (;;) {
          waiting = Promise.withResolvers();
          const { promise } = waiting;
          engine.step('write');
          await promise;
          if (!engine.finish()) return;
          while (engine.full) yield engine.batch();
          signal.throwIfAborted();
        }
      };
      const it = source[Symbol.asyncIterator]();
      // The next batch is asked for before this one is worked on.
      const read = () => handled(Promise.resolve(it.next()));
      try {
        let next = read();
        let finished = false;
        for (;;) {
          const { value: chunks, done } = await next;
          if (done) break;
          signal.throwIfAborted();
          next = read();
          // null asks for the end; pull() sends it to transforms it does not know.
          if (chunks !== null) for (const chunk of chunks) yield* run(chunk, process);
          else if (!finished) { finished = true; yield* run(nothing, finish); }
          while (engine.bytes > 0) yield engine.batch();
        }
        if (signal.aborted) return;
        if (!finished) yield* run(nothing, finish);
        while (engine.bytes > 0) yield engine.batch();
      } finally {
        signal.removeEventListener('abort', onAbort);
        engine.close();
        closeIterator(it, true);
      }
    },
  };
};
const syncTransformer = (make, process, finish) => (options = {}) => {
  validateObject(options, 'options');
  return {
    __proto__: null,
    *transform(source) {
      let error = null;
      const engine = new Engine(make, options, noop, (...args) => { error = zlibError(...args); });
      const run = (input, flush) => {
        engine.start(input, flush);
        do { engine.step('writeSync'); if (error !== null) throw error; } while (engine.finish());
      };
      try {
        for (const chunks of source) {
          if (chunks === null) run(nothing, finish); else for (const chunk of chunks) run(chunk, process);
          while (engine.bytes > 0) yield engine.batch();
        }
      } finally { engine.close(); }
    },
  };
};

const zlibOps = [c.Z_NO_FLUSH, c.Z_FINISH];
const brotliOps = [c.BROTLI_OPERATION_PROCESS, c.BROTLI_OPERATION_FINISH];
const zstdOps = [c.ZSTD_e_continue, c.ZSTD_e_end];
const kinds = {
  compressGzip: [zlibMaker(c.GZIP), ...zlibOps], compressDeflate: [zlibMaker(c.DEFLATE), ...zlibOps],
  compressBrotli: [brotliMaker(c.BROTLI_ENCODE), ...brotliOps], compressZstd: [zstdMaker(true), ...zstdOps],
  decompressGzip: [zlibMaker(c.GUNZIP), ...zlibOps], decompressDeflate: [zlibMaker(c.INFLATE), ...zlibOps],
  decompressBrotli: [brotliMaker(c.BROTLI_DECODE), ...brotliOps], decompressZstd: [zstdMaker(false), ...zstdOps],
};
/** Gives `f` the name it is exported under. */
const named = (name, f) => Object.defineProperty(f, 'name', { __proto__: null, configurable: true, value: name });
for (const [name, args] of Object.entries(kinds)) {
  exports[name] = named(name, transformer(...args));
  exports[`${name}Sync`] = named(`${name}Sync`, syncTransformer(...args));
}
