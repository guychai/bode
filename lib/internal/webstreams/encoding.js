'use strict';
const { codes: { ERR_INVALID_ARG_TYPE, ERR_INVALID_THIS } } = require('internal/errors');
const { TextEncoder, TextDecoder } = require('internal/encoding');
const { customInspectSymbol, kEmptyObject, kEnumerableProperty } = require('internal/util');
const { TransformStream } = require('internal/webstreams/transform');
const { showStream } = require('internal/webstreams/util');

class TextEncoderStream {
  #encoder = new TextEncoder(); #transform; #high = '';
  constructor() {
    this.#transform = new TransformStream({
      transform: (chunk, controller) => {
        // a surrogate pair may be split between two chunks
        chunk = this.#high + String(chunk);
        const last = chunk.charCodeAt(chunk.length - 1);
        this.#high = last >= 0xd800 && last <= 0xdbff ? chunk.slice(-1) : '';
        if (this.#high) chunk = chunk.slice(0, -1);
        if (chunk) controller.enqueue(this.#encoder.encode(chunk));
      },
      flush: (controller) => { if (this.#high) controller.enqueue(new Uint8Array([0xef, 0xbf, 0xbd])); },
    });
  }
  get encoding() { return this.#encoder.encoding; }
  get readable() { return this.#transform.readable; }
  get writable() { return this.#transform.writable; }
  [customInspectSymbol](depth, options) { if (this == null) throw new ERR_INVALID_THIS('TextEncoderStream'); return showStream(this, depth, options, 'TextEncoderStream', { encoding: this.encoding, readable: this.readable, writable: this.writable }); }
}
class TextDecoderStream {
  #decoder; #transform;
  constructor(encoding = 'utf-8', options = kEmptyObject) {
    this.#decoder = new TextDecoder(encoding, options);
    const give = (controller, text) => { if (text) controller.enqueue(text); };
    this.#transform = new TransformStream({
      transform: (chunk, controller) => {
        if (chunk === undefined) throw new ERR_INVALID_ARG_TYPE('chunk', 'string', chunk);
        give(controller, this.#decoder.decode(chunk, { stream: true }));
      },
      flush: (controller) => { give(controller, this.#decoder.decode()); controller.terminate(); },
    });
  }
  get encoding() { return this.#decoder.encoding; }
  get fatal() { return this.#decoder.fatal; }
  get ignoreBOM() { return this.#decoder.ignoreBOM; }
  get readable() { return this.#transform.readable; }
  get writable() { return this.#transform.writable; }
  [customInspectSymbol](depth, options) {
    if (this == null) throw new ERR_INVALID_THIS('TextDecoderStream');
    return showStream(this, depth, options, 'TextDecoderStream', { encoding: this.encoding, fatal: this.fatal, ignoreBOM: this.ignoreBOM, readable: this.readable, writable: this.writable });
  }
}
for (const n of ['encoding', 'readable', 'writable']) Object.defineProperty(TextEncoderStream.prototype, n, kEnumerableProperty);
for (const n of ['encoding', 'fatal', 'ignoreBOM', 'readable', 'writable']) Object.defineProperty(TextDecoderStream.prototype, n, kEnumerableProperty);
module.exports = { TextEncoderStream, TextDecoderStream };
