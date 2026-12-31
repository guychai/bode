'use strict';
// Compression streams and one-shot helpers: zlib, gzip, Brotli and Zstandard.
const { codes: { ERR_BROTLI_INVALID_PARAM, ERR_BUFFER_TOO_LARGE, ERR_INVALID_ARG_TYPE, ERR_OUT_OF_RANGE, ERR_TRAILING_JUNK_AFTER_STREAM_END, ERR_ZSTD_INVALID_PARAM }, genericNodeError } = require('internal/errors');
const { Transform, finished } = require('stream');
const { defineLazy, reserve, fixedValues, deprecateInstantiation } = require('internal/util');
const { isAnyArrayBuffer, isUint8Array } = require('util/types');
const { checkRangesOrGetDefault, validateBoolean, validateFiniteNumber, validateFunction, validateUint32 } = require('internal/validators');
let { kMaxLength } = require('buffer');
// (the library's image has loaded this before the program could change it)
module.refresh = () => { ({ kMaxLength } = require('buffer')); };
const binding = require('internal/zlib_handle');
const loop = require('internal/loop'), { enabledHooksExist } = require('internal/async_hooks');
const constants = fixedValues({ ...require('internal/constants').zlib, Z_MAX_CHUNK: Infinity });
const {
  Z_NO_FLUSH, Z_BLOCK, Z_PARTIAL_FLUSH, Z_SYNC_FLUSH, Z_FULL_FLUSH, Z_FINISH, Z_MIN_CHUNK, Z_DEFAULT_CHUNK, Z_MIN_WINDOWBITS, Z_MAX_WINDOWBITS, Z_DEFAULT_WINDOWBITS,
  Z_MIN_LEVEL, Z_MAX_LEVEL, Z_DEFAULT_COMPRESSION, Z_MIN_MEMLEVEL, Z_MAX_MEMLEVEL, Z_DEFAULT_MEMLEVEL, Z_DEFAULT_STRATEGY, Z_FIXED,
  DEFLATE, INFLATE, GZIP, GUNZIP, DEFLATERAW, INFLATERAW, UNZIP, BROTLI_DECODE, BROTLI_ENCODE, ZSTD_COMPRESS, ZSTD_DECOMPRESS,
} = constants;

const codes = {};
for (const name of ['Z_OK', 'Z_STREAM_END', 'Z_NEED_DICT', 'Z_ERRNO', 'Z_STREAM_ERROR', 'Z_DATA_ERROR', 'Z_MEM_ERROR', 'Z_BUF_ERROR', 'Z_VERSION_ERROR']) codes[name] = constants[name];
for (const name of Object.keys(codes)) codes[codes[name]] = name;

const kOwner = Symbol('owner_symbol'), kFlushFlag = Symbol('kFlushFlag'), kError = Symbol('kError'), kBufferResult = Symbol('kBufferResult');
/** Flush operations by family: allowed range, then the default, finishing and full ones. */
const kZlibFlush = { min: Z_NO_FLUSH, max: Z_BLOCK, flush: Z_NO_FLUSH, finish: Z_FINISH, full: Z_FULL_FLUSH };
const kBrotliFlush = { min: 0, max: 3, flush: 0, finish: 2, full: 1 };
const kZstdFlush = { min: 0, max: 2, flush: 0, finish: 2, full: 1 };
const kFlushKinds = [kZlibFlush, kBrotliFlush, kZstdFlush];

function zlibError(message, errno, code) {
  if (code === 'ERR_TRAILING_JUNK_AFTER_STREAM_END') return new ERR_TRAILING_JUNK_AFTER_STREAM_END();
  return genericNodeError(message, { errno, code });
}
function zlibOnError(message, errno, code) {
  const self = this[kOwner];
  const error = zlibError(message, errno, code);
  self.destroy(error);
  self[kError] = error;
}

/** A dictionary option as a view; `null` counts as given. */
function dictionaryOption(opts) {
  const dictionary = opts?.dictionary;
  if (dictionary === undefined || ArrayBuffer.isView(dictionary)) return dictionary;
  if (isAnyArrayBuffer(dictionary)) return Buffer.from(dictionary);
  throw new ERR_INVALID_ARG_TYPE('options.dictionary', ['Buffer', 'TypedArray', 'DataView', 'ArrayBuffer'], dictionary);
}

// ---- the stream classes

function ZlibBase(opts, mode, handle, ops) {
  let chunkSize = Z_DEFAULT_CHUNK, maxOutputLength = kMaxLength, { flush, finish } = ops;
  if (opts) {
    chunkSize = opts.chunkSize;
    if (!validateFiniteNumber(chunkSize, 'options.chunkSize')) chunkSize = Z_DEFAULT_CHUNK;
    else if (chunkSize < Z_MIN_CHUNK) throw new ERR_OUT_OF_RANGE('options.chunkSize', `>= ${Z_MIN_CHUNK}`, chunkSize);
    flush = checkRangesOrGetDefault(opts.flush, 'options.flush', ops.min, ops.max, flush);
    finish = checkRangesOrGetDefault(opts.finishFlush, 'options.finishFlush', ops.min, ops.max, finish);
    maxOutputLength = checkRangesOrGetDefault(opts.maxOutputLength, 'options.maxOutputLength', 1, kMaxLength, kMaxLength);
    if (opts.rejectGarbageAfterEnd !== undefined) validateBoolean(opts.rejectGarbageAfterEnd, 'options.rejectGarbageAfterEnd');
    if (opts.encoding || opts.objectMode || opts.writableObjectMode || opts.decodeStrings === false) {
      opts = { ...opts, encoding: null, objectMode: false, writableObjectMode: false, decodeStrings: true };
    }
  }
  Transform.call(this, { autoDestroy: true, ...opts });
  this[kError] = null;
  this.bytesWritten = 0;
  this._handle = handle;
  handle[kOwner] = this;
  handle.onerror = zlibOnError;
  this._outBuffer = Buffer.allocUnsafe(chunkSize);
  this._outOffset = 0;
  this._chunkSize = chunkSize;
  this._defaultFlushFlag = flush;
  this._finishFlushFlag = finish;
  this._defaultFullFlushFlag = ops.full;
  this._flushBoundIdx = kFlushKinds.indexOf(ops);
  this._info = opts?.info;
  this._maxOutputLength = maxOutputLength;
  this._rejectGarbageAfterEnd = opts?.rejectGarbageAfterEnd === true;
}
Object.setPrototypeOf(ZlibBase.prototype, Transform.prototype);
Object.setPrototypeOf(ZlibBase, Transform);
Object.defineProperty(ZlibBase.prototype, '_closed', { __proto__: null, configurable: true, enumerable: true, get() { return !this._handle; } });

ZlibBase.prototype.reset = function() {
  if (!this._handle) throw new (require('internal/errors').codes.ERR_INTERNAL_ASSERTION)('zlib binding closed');
  return this._handle.reset();
};
ZlibBase.prototype._flush = function(callback) { this._transform(Buffer.alloc(0), '', callback); };
ZlibBase.prototype._final = function(callback) { callback(); };

// From weak to strong: a chunk that both flushes and ends the stream uses the stronger one.
const kFlushOrder = [Z_NO_FLUSH, Z_BLOCK, Z_PARTIAL_FLUSH, Z_SYNC_FLUSH, Z_FULL_FLUSH, Z_FINISH];
const maxFlush = (a, b) => (kFlushOrder.indexOf(a) > kFlushOrder.indexOf(b) ? a : b);
// flush() writes one of these empty chunks, so flushes keep their place among writes.
const kFlushBuffers = [];
for (const flag of kFlushOrder) { kFlushBuffers[flag] = Buffer.from(new ArrayBuffer()); kFlushBuffers[flag][kFlushFlag] = flag; }

ZlibBase.prototype.flush = function(kind, callback) {
  if (typeof kind === 'function' || (kind === undefined && !callback)) { callback = kind; kind = this._defaultFullFlushFlag; }
  kind = checkRangesOrGetDefault(kind, 'kind', kFlushKinds[this._flushBoundIdx].min, kFlushKinds[this._flushBoundIdx].max, this._defaultFullFlushFlag);
  if (this.writableFinished) { if (callback) process.nextTick(callback); }
  else if (this.writableEnded) { if (callback) this.once('end', callback); }
  else this.write(kFlushBuffers[kind], '', callback);
};
ZlibBase.prototype.close = function(callback) {
  if (callback) finished(this, callback);
  this.destroy();
};
ZlibBase.prototype._destroy = function(err, callback) { closeHandle(this); callback(err); };
ZlibBase.prototype._transform = function(chunk, encoding, cb) {
  let flag = typeof chunk[kFlushFlag] === 'number' ? chunk[kFlushFlag] : this._defaultFlushFlag;
  if (this.writableEnded && this.writableLength === chunk.byteLength) flag = maxFlush(flag, this._finishFlushFlag);
  processChunk(this, chunk, flag, cb);
};
ZlibBase.prototype._processChunk = function(chunk, flushFlag, cb) {
  if (typeof cb === 'function') processChunk(this, chunk, flushFlag, cb);
  else return processChunkSync(this, chunk, flushFlag);
};
function closeHandle(engine) {
  engine._handle?.close();
  engine._handle = null;
}

function processChunkSync(self, chunk, flushFlag) {
  const { _writeState: state, _handle: handle, _chunkSize: chunkSize } = self;
  let { _outBuffer: buffer, _outOffset: offset } = self;
  let left = chunk.byteLength, room = chunkSize - offset, inOff = 0, nread = 0, error;
  const buffers = [];
  self.on('error', (err) => { error = err; });
  for (;;) {
    handle.writeSync(flushFlag, chunk, inOff, left, buffer, offset, room);
    if (error || self[kError]) throw error || self[kError];
    const [roomAfter, leftAfter] = state;
    const have = room - roomAfter;
    inOff += left - leftAfter;
    left = leftAfter;
    if (have > 0) {
      const part = buffer.slice(offset, offset + have);
      buffers.push(part);
      offset += have;
      nread += part.byteLength;
      if (nread > self._maxOutputLength) { closeHandle(self); throw new ERR_BUFFER_TOO_LARGE(self._maxOutputLength); }
    }
    if (roomAfter !== 0) break;
    room = chunkSize;
    offset = 0;
    buffer = Buffer.allocUnsafe(chunkSize);
  }
  closeHandle(self);
  if (left > 0 && self._rejectGarbageAfterEnd) throw new ERR_TRAILING_JUNK_AFTER_STREAM_END();
  self.bytesWritten = inOff;
  return nread === 0 ? Buffer.alloc(0) : buffers.length === 1 ? buffers[0] : Buffer.concat(buffers, nread);
}

function processChunk(self, chunk, flushFlag, cb) {
  const handle = self._handle;
  if (!handle) { process.nextTick(cb); return; }
  Object.assign(handle, { buffer: chunk, cb, availOutBefore: self._chunkSize - self._outOffset, availInBefore: chunk.byteLength, inOff: 0, flushFlag });
  handle.write(flushFlag, chunk, 0, handle.availInBefore, self._outBuffer, self._outOffset, handle.availOutBefore);
}

/** Called on the handle when a write is done. */
function processCallback() {
  const self = this[kOwner];
  const [roomAfter, leftAfter] = self._writeState;
  const done = (err) => { this.buffer = null; this.cb(err); };
  if (self.destroyed) { done(); return; }
  const taken = this.availInBefore - leftAfter, have = this.availOutBefore - roomAfter;
  self.bytesWritten += taken;
  let full = false;
  if (have > 0) {
    const out = self._outBuffer.slice(self._outOffset, self._outOffset + have);
    self._outOffset += have;
    if (self[kBufferResult]) addChunk(self, out); else full = !self.push(out);
  }
  if (self.destroyed) { this.cb(); return; }
  if (roomAfter === 0 || self._outOffset >= self._chunkSize) {
    // only the joined result of a one-shot call is visible, so its chunks may grow
    if (roomAfter === 0 && self[kBufferResult]) self._chunkSize = Math.max(self._chunkSize, Math.min(self._chunkSize * 2, 1048576, self._maxOutputLength - self.nread + 1));
    this.availOutBefore = self._chunkSize;
    self._outOffset = 0;
    self._outBuffer = Buffer.allocUnsafe(self._chunkSize);
  }
  if (roomAfter === 0) {
    this.inOff += taken;
    this.availInBefore = leftAfter;
    const again = () => this.write(this.flushFlag, this.buffer, this.inOff, this.availInBefore, self._outBuffer, self._outOffset, self._chunkSize);
    if (!full) { again(); return; }
    const oldRead = self._read;
    self._read = (n) => { self._read = oldRead; again(); self._read(n); };
    return;
  }
  if (leftAfter > 0) {
    // input after the end of the compressed data
    if (self._rejectGarbageAfterEnd) {
      const err = new ERR_TRAILING_JUNK_AFTER_STREAM_END();
      self.destroy(err);
      this.cb(err);
      return;
    }
    if (!self[kBufferResult]) self.push(null);
  }
  done();
}

function Zlib(opts, mode) {
  let windowBits = Z_DEFAULT_WINDOWBITS, level = Z_DEFAULT_COMPRESSION, memLevel = Z_DEFAULT_MEMLEVEL, strategy = Z_DEFAULT_STRATEGY, dictionary;
  if (opts) {
    // 0 lets a decompressor take the size from the stream's header
    if ((opts.windowBits == null || opts.windowBits === 0) && (mode === INFLATE || mode === GUNZIP || mode === UNZIP)) windowBits = 0;
    else windowBits = checkRangesOrGetDefault(opts.windowBits, 'options.windowBits', Z_MIN_WINDOWBITS + (mode === GZIP ? 1 : 0), Z_MAX_WINDOWBITS, Z_DEFAULT_WINDOWBITS);
    level = checkRangesOrGetDefault(opts.level, 'options.level', Z_MIN_LEVEL, Z_MAX_LEVEL, Z_DEFAULT_COMPRESSION);
    memLevel = checkRangesOrGetDefault(opts.memLevel, 'options.memLevel', Z_MIN_MEMLEVEL, Z_MAX_MEMLEVEL, Z_DEFAULT_MEMLEVEL);
    strategy = checkRangesOrGetDefault(opts.strategy, 'options.strategy', Z_DEFAULT_STRATEGY, Z_FIXED, Z_DEFAULT_STRATEGY);
    dictionary = dictionaryOption(opts);
  }
  const handle = new binding.Zlib(mode);
  this._writeState = new Uint32Array(2);
  handle.init(windowBits, level, memLevel, strategy, this._writeState, processCallback, dictionary, opts?.rejectGarbageAfterEnd === true);
  ZlibBase.call(this, opts, mode, handle, kZlibFlush);
  this._level = level;
  this._strategy = strategy;
  this._mode = mode;
}
Object.setPrototypeOf(Zlib.prototype, ZlibBase.prototype);
Object.setPrototypeOf(Zlib, ZlibBase);

Zlib.prototype.params = function params(level, strategy, callback) {
  checkRangesOrGetDefault(level, 'level', Z_MIN_LEVEL, Z_MAX_LEVEL);
  checkRangesOrGetDefault(strategy, 'strategy', Z_DEFAULT_STRATEGY, Z_FIXED);
  if (this._level === level && this._strategy === strategy) { process.nextTick(callback); return; }
  this.flush(Z_SYNC_FLUSH, (err) => {
    if (err) { callback?.(err); return; }
    if (!this.destroyed && this._handle) {
      this._handle.params(level, strategy);
      this._level = level;
      this._strategy = strategy;
    }
    callback?.();
  });
};

/** Reads `params` of the options into an array indexed by parameter number; -1 when not given. */
function readParams(opts, highest, InvalidParam) {
  const params = new Uint32Array(highest + 1).fill(-1);
  for (const name of Object.keys(opts?.params ?? {})) {
    const key = +name, value = opts.params[name];
    if (Number.isNaN(key) || key < 0 || key > highest || (params[key] | 0) !== -1) throw new InvalidParam(name);
    if (typeof value !== 'number' && typeof value !== 'boolean') throw new ERR_INVALID_ARG_TYPE('options.params[key]', 'number', value);
    params[key] = value;
  }
  return params;
}
const highestParam = (prefix) => Math.max(...Object.keys(constants).map((k) => (k.startsWith(prefix) ? constants[k] : 0)));
const kMaxBrotliParam = highestParam('BROTLI_PARAM_'), kMaxZstdCParam = highestParam('ZSTD_c_'), kMaxZstdDParam = highestParam('ZSTD_d_');

function Brotli(opts, mode) {
  const params = readParams(opts, kMaxBrotliParam, ERR_BROTLI_INVALID_PARAM);
  const dictionary = dictionaryOption(opts);
  const handle = mode === BROTLI_DECODE ? new binding.BrotliDecoder() : new binding.BrotliEncoder();
  this._writeState = new Uint32Array(2);
  handle.init(params, this._writeState, processCallback, dictionary);
  ZlibBase.call(this, opts, mode, handle, kBrotliFlush);
}
Object.setPrototypeOf(Brotli.prototype, Zlib.prototype);
Object.setPrototypeOf(Brotli, Zlib);

class Zstd extends ZlibBase {
  constructor(opts, mode, highest) {
    const params = readParams(opts, highest, ERR_ZSTD_INVALID_PARAM);
    const dictionary = dictionaryOption(opts);
    const handle = mode === ZSTD_COMPRESS ? new binding.ZstdCompress() : new binding.ZstdDecompress();
    const writeState = new Uint32Array(2);
    handle.init(params, opts?.pledgedSrcSize, writeState, processCallback, dictionary, opts?.rejectGarbageAfterEnd === true);
    super(opts, mode, handle, kZstdFlush);
    this._writeState = writeState;
  }
}
class ZstdCompress extends Zstd { constructor(opts) { super(opts, ZSTD_COMPRESS, kMaxZstdCParam); } }
class ZstdDecompress extends Zstd { constructor(opts) { super(opts, ZSTD_DECOMPRESS, kMaxZstdDParam); } }

/** A stream class that may still be called without `new`. */
function defineEngine(name, Base, mode, fix) {
  const Engine = { [name]: function(opts) {
    fix?.(opts);
    if (!(this instanceof Engine)) return deprecateInstantiation(Engine, 'DEP0184', opts);
    Base.call(this, opts, mode);
  } }[name];
  Object.setPrototypeOf(Engine.prototype, Base.prototype);
  Object.setPrototypeOf(Engine, Base);
  return Engine;
}
const Deflate = defineEngine('Deflate', Zlib, DEFLATE), Inflate = defineEngine('Inflate', Zlib, INFLATE);
const Gzip = defineEngine('Gzip', Zlib, GZIP), Gunzip = defineEngine('Gunzip', Zlib, GUNZIP), Unzip = defineEngine('Unzip', Zlib, UNZIP);
const DeflateRaw = defineEngine('DeflateRaw', Zlib, DEFLATERAW, (opts) => { if (opts && opts.windowBits === 8) opts.windowBits = 9; });
const InflateRaw = defineEngine('InflateRaw', Zlib, INFLATERAW);
const BrotliCompress = defineEngine('BrotliCompress', Brotli, BROTLI_ENCODE), BrotliDecompress = defineEngine('BrotliDecompress', Brotli, BROTLI_DECODE);

// ---- one-shot helpers

function addChunk(engine, chunk) {
  (engine.buffers ??= []).push(chunk);
  engine.nread += chunk.length;
  if (engine.nread > engine._maxOutputLength) {
    engine.close();
    engine.removeAllListeners('end');
    engine.cb(new ERR_BUFFER_TOO_LARGE(engine._maxOutputLength));
  }
}
function finishBuffer(engine) {
  const { buffers, nread } = engine;
  const buffer = nread === 0 ? Buffer.alloc(0) : buffers.length === 1 ? buffers[0] : Buffer.concat(buffers, nread);
  engine.close();
  engine.cb(null, engine._info ? { buffer, engine } : buffer);
}

function zlibBuffer(engine, buffer, callback, inOneWrite) {
  validateFunction(callback, 'callback');
  if (ArrayBuffer.isView(buffer) && !isUint8Array(buffer)) buffer = Buffer.from(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  else if (isAnyArrayBuffer(buffer)) buffer = Buffer.from(buffer);
  engine.buffers = null;
  engine.nread = 0;
  engine.cb = callback;
  engine.on('error', function(err) { this.removeAllListeners('end'); this.cb(err); });
  if (inOneWrite && !engine._info && engine._defaultFlushFlag === 0) {
    // the whole input is here: finish in the first write
    if (typeof buffer === 'string') buffer = Buffer.from(buffer, engine._writableState.defaultEncoding);
    if (isUint8Array(buffer)) {
      engine[kBufferResult] = true;
      processChunk(engine, buffer, engine._finishFlushFlag, (err) => { if (err === undefined && !engine.destroyed) finishBuffer(engine); });
      return;
    }
  }
  engine.on('data', function(chunk) { addChunk(this, chunk); });
  engine.on('end', function() { finishBuffer(this); });
  engine.end(buffer);
}

function zlibBufferSync(engine, buffer) {
  if (typeof buffer === 'string' || isAnyArrayBuffer(buffer)) buffer = Buffer.from(buffer);
  else if (!ArrayBuffer.isView(buffer)) throw new ERR_INVALID_ARG_TYPE('buffer', ['string', 'Buffer', 'TypedArray', 'DataView', 'ArrayBuffer'], buffer);
  buffer = processChunkSync(engine, buffer, engine._finishFlushFlag);
  return engine._info ? { buffer, engine } : buffer;
}

/** zstdCompress() writes and ends separately: tell the compressor the size it will get. */
function withPledgedSize(buffer, opts) {
  if (opts?.pledgedSrcSize !== undefined) return opts;
  let pledgedSrcSize;
  if (typeof buffer === 'string') {
    const encoding = opts?.defaultEncoding;
    if (encoding != null && encoding !== 'utf8' && encoding !== 'utf-8') return opts;
    pledgedSrcSize = Buffer.byteLength(buffer);
  } else if (ArrayBuffer.isView(buffer) || isAnyArrayBuffer(buffer)) pledgedSrcSize = buffer.byteLength;
  else return opts;
  return { __proto__: null, ...opts, pledgedSrcSize };
}
function asyncMethod(Engine, prepare, inOneWrite = true) {
  return function asyncBufferWrapper(buffer, opts, callback) {
    if (typeof opts === 'function') { callback = opts; opts = {}; }
    if (prepare) opts = prepare(buffer, opts);
    return zlibBuffer(new Engine(opts), buffer, callback, inOneWrite);
  };
}
/** What the stream of an engine with the usual options would give, without one: errors come from there, and whoever watches streams sees them. */
function atOnce(mode, buffer) {
  if (kMaxLength < 0x2000000 || loop.traceSync || enabledHooksExist()) return undefined;
  if (typeof buffer === 'string') buffer = Buffer.from(buffer);
  return ArrayBuffer.isView(buffer) ? sys.zlibOnce(Buffer.prototype, mode, buffer, buffer.byteLength) : undefined;
}
const syncMethod = (Engine, mode) => function syncBufferWrapper(buffer, opts) {
  if (opts === undefined && mode !== undefined) { const all = atOnce(mode, buffer); if (all !== undefined) return all; }
  return zlibBufferSync(new Engine(opts), buffer);
};

const checksum = (name, native) => ({ [name](data, value = 0) {
  if (typeof data !== 'string' && !ArrayBuffer.isView(data)) throw new ERR_INVALID_ARG_TYPE('data', ['Buffer', 'TypedArray', 'DataView', 'string'], data);
  validateUint32(value, 'value');
  return native(data, value);
} }[name]);

module.exports = {
  crc32: checksum('crc32', sys.crc32), crc32c: checksum('crc32c', sys.crc32c),
  Deflate, Inflate, Gzip, Gunzip, DeflateRaw, InflateRaw, Unzip, BrotliCompress, BrotliDecompress, ZstdCompress, ZstdDecompress,
};
const kMethods = [['deflate', Deflate, DEFLATE], ['gzip', Gzip, GZIP], ['deflateRaw', DeflateRaw, DEFLATERAW], ['unzip', Unzip, UNZIP], ['inflate', Inflate, INFLATE], ['gunzip', Gunzip, GUNZIP],
  ['inflateRaw', InflateRaw, INFLATERAW], ['brotliCompress', BrotliCompress], ['brotliDecompress', BrotliDecompress, BROTLI_DECODE], ['zstdCompress', ZstdCompress], ['zstdDecompress', ZstdDecompress]];
for (const [name, Engine, mode] of kMethods) {
  module.exports[name] = Engine === ZstdCompress ? asyncMethod(Engine, withPledgedSize, false) : asyncMethod(Engine);
  module.exports[`${name}Sync`] = syncMethod(Engine, mode);
}
for (const Engine of [Deflate, Inflate, DeflateRaw, InflateRaw, Gzip, Gunzip, Unzip, BrotliCompress, BrotliDecompress, ZstdCompress, ZstdDecompress]) {
  const name = `create${Engine.name}`;
  Object.defineProperty(module.exports, name, { __proto__: null, configurable: true, enumerable: true, value: { [name]: function(options) { return new Engine(options); } }[name] });
}
Object.defineProperty(module.exports, 'constants', { __proto__: null, enumerable: true, value: constants });
Object.defineProperty(module.exports, 'codes', { __proto__: null, enumerable: true, value: Object.freeze(codes) });
reserve(module.exports, 'ZipEntry ZipFile ZipBuffer createZipArchive createZipArchiveSync zipFiles getMaxZipContentSize setMaxZipContentSize');
for (const [id, names] of [['entry', ['ZipEntry', 'getMaxZipContentSize', 'setMaxZipContentSize']], ['archive', ['ZipFile', 'ZipBuffer', 'createZipArchive', 'createZipArchiveSync', 'zipFiles']]]) {
  for (const name of names) defineLazy(module.exports, name, () => require(`internal/zip/${id}`).experimental[name], true, false);
}
// the constants directly on the module are deprecated
for (const name of Object.keys(constants)) {
  if (!name.startsWith('BROTLI')) Object.defineProperty(module.exports, name, { __proto__: null, enumerable: false, writable: false, value: constants[name] });
}
