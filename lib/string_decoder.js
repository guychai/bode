'use strict';
const { codes: { ERR_INVALID_ARG_TYPE, ERR_INVALID_THIS, ERR_UNKNOWN_ENCODING }, genericNodeError } = require('internal/errors');
const { normalizeEncoding } = require('internal/util');
const bufferProto = require('buffer').Buffer.prototype;
const kStringMaxLength = 2 ** 29 - 24;
const kState = Symbol('kNativeDecoder');
const ids = { __proto__: null, utf8: 0, latin1: 1, ascii: 2, utf16le: 3, hex: 4, base64: 5, base64url: 6 };

function StringDecoder(encoding) {
  const enc = normalizeEncoding(encoding);
  if (enc === undefined) throw new ERR_UNKNOWN_ENCODING(encoding);
  this.encoding = enc;
  this[kState] = { id: ids[enc], pending: [], need: 0 };
}
/** Bytes at the end of `b` that start a character which is not complete yet: [count, total]. */
function incomplete(id, b) {
  const n = b.length;
  if (id === 5 || id === 6) return [n % 3, 3];
  if (id === 3) {
    if (n % 2) return [1, 2];
    return n >= 2 && (b[n - 1] & 0xfc) === 0xd8 ? [2, 4] : [0, 0];
  }
  for (let back = 1; back <= 3 && back <= n; back++) {
    const c = b[n - back];
    if (c < 0x80) return [0, 0];
    if (c >= 0xc0) {
      // whether the bytes can be valid shows once there are enough of them
      const total = c >= 0xf8 ? 0 : c >= 0xf0 ? 4 : c >= 0xe0 ? 3 : 2;
      return total <= back ? [0, 0] : [back, total];
    }
  }
  return [0, 0];
}
StringDecoder.prototype.write = function write(buf) {
  if (typeof buf === 'string') return buf;
  if (!ArrayBuffer.isView(buf)) throw new ERR_INVALID_ARG_TYPE('buf', ['Buffer', 'TypedArray', 'DataView'], buf);
  const s = this[kState];
  if (!s) throw new ERR_INVALID_THIS('StringDecoder');
  let b = Object.getPrototypeOf(buf) === bufferProto ? buf : new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  let first = '';
  if (s.id === 3 && s.need > 0) {
    // what is kept from before is completed on its own, and comes out even if it is half a pair
    const more = b.subarray(0, s.need);
    s.pending.push(...more);
    s.need -= more.length;
    if (s.need > 0) return '';
    first = sys.decode(new Uint8Array(s.pending), 3, 0, s.pending.length);
    s.pending = [];
    b = b.subarray(more.length);
  } else if (s.pending.length > 0) {
    const joined = new Uint8Array(s.pending.length + b.length);
    joined.set(s.pending);
    joined.set(b, s.pending.length);
    b = joined;
    s.pending = [];
    s.need = 0;
  }
  if (b.length === 0) return first;
  if (s.id === 0 || s.id === 3 || s.id >= 5) {
    const [count, total] = incomplete(s.id, b);
    if (count > 0) { s.pending = [...b.subarray(b.length - count)]; s.need = total - count; b = b.subarray(0, b.length - count); }
  }
  if (b.length > kStringMaxLength && s.id !== 3) throw genericNodeError(`Cannot create a string longer than 0x${kStringMaxLength.toString(16)} characters`, { code: 'ERR_STRING_TOO_LONG' });
  return first + sys.decode(b, s.id, 0, b.length);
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
