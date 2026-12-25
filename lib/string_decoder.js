'use strict';
const { codes: { ERR_INVALID_ARG_TYPE, ERR_INVALID_THIS, ERR_UNKNOWN_ENCODING } } = require('internal/errors');
const { normalizeEncoding } = require('internal/util');
const kState = Symbol('kNativeDecoder');
const ids = { __proto__: null, utf8: 0, latin1: 1, ascii: 2, utf16le: 3, hex: 4, base64: 5, base64url: 6 };

function StringDecoder(encoding) {
  const enc = normalizeEncoding(encoding);
  if (enc === undefined) throw new ERR_UNKNOWN_ENCODING(encoding);
  this.encoding = enc;
  Object.defineProperty(this, kState, { value: { id: ids[enc], pending: [], need: 0 }, enumerable: true });
}
/** Bytes at the end of `b` that start a character which is not complete yet: [count, total]. */
function incomplete(id, b) {
  const n = b.length;
  if (id === 5 || id === 6) return [n % 3, 3];
  if (id === 3) {
    if (n % 2) { const hi = n >= 3 && (b[n - 2] & 0xfc) === 0xd8; return hi ? [3, 4] : [1, 2]; }
    return n >= 2 && (b[n - 1] & 0xfc) === 0xd8 ? [2, 4] : [0, 0];
  }
  for (let back = 1; back <= 3 && back <= n; back++) {
    const c = b[n - back];
    if (c < 0x80) return [0, 0];
    if (c >= 0xc0) {
      const total = c >= 0xf5 || c < 0xc2 ? 0 : c >= 0xf0 ? 4 : c >= 0xe0 ? 3 : 2;
      if (total <= back) return [0, 0];
      if (back > 1) {
        const d = b[n - back + 1];
        if (d < (c === 0xe0 ? 0xa0 : c === 0xf0 ? 0x90 : 0x80) || d > (c === 0xed ? 0x9f : c === 0xf4 ? 0x8f : 0xbf)) return [0, 0];
      }
      return [back, total];
    }
  }
  return [0, 0];
}
StringDecoder.prototype.write = function write(buf) {
  if (typeof buf === 'string') return buf;
  if (!ArrayBuffer.isView(buf)) throw new ERR_INVALID_ARG_TYPE('buf', ['Buffer', 'TypedArray', 'DataView'], buf);
  const s = this[kState];
  if (!s) throw new ERR_INVALID_THIS('StringDecoder');
  let b = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  if (s.pending.length > 0) {
    const joined = new Uint8Array(s.pending.length + b.length);
    joined.set(s.pending);
    joined.set(b, s.pending.length);
    b = joined;
    s.pending = [];
    s.need = 0;
  }
  if (b.length === 0) return '';
  if (s.id === 0 || s.id === 3 || s.id >= 5) {
    const [count, total] = incomplete(s.id, b);
    if (count > 0) { s.pending = [...b.subarray(b.length - count)]; s.need = total - count; b = b.subarray(0, b.length - count); }
  }
  return sys.decode(b, s.id, 0, b.length);
};
StringDecoder.prototype.end = function end(buf) {
  const s = this[kState];
  if (!s) throw new ERR_INVALID_THIS('StringDecoder');
  let out = buf === undefined ? '' : this.write(buf);
  if (s.pending.length > 0) {
    const rest = new Uint8Array(s.pending);
    out += sys.decode(rest, s.id, 0, s.id === 3 ? rest.length & ~1 : rest.length);
    s.pending = []; s.need = 0;
  }
  return out;
};
StringDecoder.prototype.text = function text(buf, offset) { this[kState].pending = []; this[kState].need = 0; return this.write(buf.slice(offset)); };
Object.defineProperties(StringDecoder.prototype, {
  lastChar: { __proto__: null, configurable: true, enumerable: true, get() { const b = Buffer.alloc(4); b.set(this[kState].pending); return b; } },
  lastNeed: { __proto__: null, configurable: true, enumerable: true, get() { return this[kState].need; } },
  lastTotal: { __proto__: null, configurable: true, enumerable: true, get() { return this[kState].need ? this[kState].need + this[kState].pending.length : 0; } },
});
module.exports = { StringDecoder };
