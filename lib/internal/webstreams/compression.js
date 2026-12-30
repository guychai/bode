'use strict';
const { codes: { ERR_INVALID_ARG_TYPE } } = require('internal/errors');
const { customInspectSymbol, kEnumerableProperty } = require('internal/util');
const { createEnumConverter } = require('internal/webidl');
const { newReadableWritablePairFromDuplex, kValidateChunk, kDestroyOnSyncError } = require('internal/webstreams/adapters');
const { showStream } = require('internal/webstreams/util');

function validateChunk(chunk) {
  if ((ArrayBuffer.isView(chunk) ? chunk.buffer : chunk) instanceof SharedArrayBuffer) throw new ERR_INVALID_ARG_TYPE('chunk', ['ArrayBuffer', 'Buffer', 'TypedArray', 'DataView'], chunk);
}
/** The zlib stream of a format, as [compressor, decompressor] method names. */
const methods = {
  __proto__: null, 'deflate': ['createDeflate', 'createInflate'], 'deflate-raw': ['createDeflateRaw', 'createInflateRaw'],
  'gzip': ['createGzip', 'createGunzip'], 'brotli': ['createBrotliCompress', 'createBrotliDecompress'],
};
const formatOf = createEnumConverter('CompressionFormat', Object.keys(methods));
function pairFor(name, format, i) {
  format = formatOf(format, { prefix: `Failed to construct '${name}'`, context: '1st argument' });
  const stream = require('zlib')[methods[format][i]](i === 1 ? { rejectGarbageAfterEnd: true } : undefined);
  return newReadableWritablePairFromDuplex(stream, { [kValidateChunk]: validateChunk, [kDestroyOnSyncError]: true });
}
class CompressionStream {
  #pair;
  constructor(format) { this.#pair = pairFor('CompressionStream', format, 0); }
  get readable() { return this.#pair.readable; }
  get writable() { return this.#pair.writable; }
  [customInspectSymbol](depth, options) { return showStream(this, depth, options, 'CompressionStream', { readable: this.readable, writable: this.writable }); }
}
class DecompressionStream {
  #pair;
  constructor(format) { this.#pair = pairFor('DecompressionStream', format, 1); }
  get readable() { return this.#pair.readable; }
  get writable() { return this.#pair.writable; }
  [customInspectSymbol](depth, options) { return showStream(this, depth, options, 'DecompressionStream', { readable: this.readable, writable: this.writable }); }
}
for (const C of [CompressionStream, DecompressionStream]) {
  Object.defineProperties(C.prototype, { readable: kEnumerableProperty, writable: kEnumerableProperty, [Symbol.toStringTag]: { __proto__: null, configurable: true, value: C.name } });
}
module.exports = { CompressionStream, DecompressionStream };
