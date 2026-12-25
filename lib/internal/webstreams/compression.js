'use strict';
const { codes: { ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_MISSING_ARGS } } = require('internal/errors');
const { customInspectSymbol, kEnumerableProperty } = require('internal/util');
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
function pairFor(name, args, i) {
  const prefix = `Failed to construct '${name}'`;
  if (args.length === 0) throw Object.assign(new TypeError(`${prefix}: 1 argument required, but only 0 present.`), { code: new ERR_MISSING_ARGS('format').code });
  const format = `${args[0]}`;
  if (!methods[format]) throw Object.assign(new TypeError(`${prefix}: 1st argument value '${format}' is not a valid enum value of type CompressionFormat.`), { code: new ERR_INVALID_ARG_VALUE('format', format).code });
  const stream = require('zlib')[methods[format][i]](i === 1 ? { rejectGarbageAfterEnd: true } : undefined);
  return newReadableWritablePairFromDuplex(stream, { [kValidateChunk]: validateChunk, [kDestroyOnSyncError]: true });
}
class CompressionStream {
  #pair;
  constructor(format) { void format; this.#pair = pairFor('CompressionStream', arguments, 0); }
  get readable() { return this.#pair.readable; }
  get writable() { return this.#pair.writable; }
  [customInspectSymbol](depth, options) { return showStream(this, depth, options, 'CompressionStream', { readable: this.readable, writable: this.writable }); }
}
class DecompressionStream {
  #pair;
  constructor(format) { void format; this.#pair = pairFor('DecompressionStream', arguments, 1); }
  get readable() { return this.#pair.readable; }
  get writable() { return this.#pair.writable; }
  [customInspectSymbol](depth, options) { return showStream(this, depth, options, 'DecompressionStream', { readable: this.readable, writable: this.writable }); }
}
for (const C of [CompressionStream, DecompressionStream]) {
  Object.defineProperties(C.prototype, { readable: kEnumerableProperty, writable: kEnumerableProperty, [Symbol.toStringTag]: { __proto__: null, configurable: true, value: C.name } });
}
module.exports = { CompressionStream, DecompressionStream };
