'use strict';
// Reading and writing what TLS messages are made of. Every length is checked; what is left over is an error.
const { decodeError, illegal } = require('internal/tls/errors');

class Reader {
  constructor(b) { this.b = b; this.at = 0; }
  get left() { return this.b.length - this.at; }
  take(n) { if (n > this.left) throw decodeError(); const r = this.b.subarray(this.at, this.at + n); this.at += n; return r; }
  uint(n) { return this.take(n).readUIntBE(0, n); }
  /** Bytes with their length before them, in `n` bytes. */
  vec(n, least = 0, most = Infinity) { const len = this.uint(n); if (len < least || len > most) throw decodeError(); return this.take(len); }
  /** Numbers of two bytes each. */
  list(n, least = 2) { const v = this.vec(n, least); if (v.length % 2) throw decodeError(); const r = []; for (let i = 0; i < v.length; i += 2) r.push(v.readUInt16BE(i)); return r; }
  /** A vector as a Reader of its own. */
  sub(n, least = 0) { return new Reader(this.vec(n, least)); }
  end() { if (this.left !== 0) throw decodeError(); }
  /** Extensions by number; none may come twice. */
  extensions() {
    const r = new Map();
    if (this.left === 0) return r;
    const all = this.sub(2);
    while (all.left > 0) { const id = all.uint(2), body = all.vec(2); if (r.has(id)) throw illegal(); r.set(id, body); }
    return r;
  }
}

const uint = (n, v) => { const b = Buffer.allocUnsafe(n); b.writeUIntBE(v, 0, n); return b; };
const u8 = (v) => Buffer.from([v]);
const u16 = (v) => Buffer.from([v >> 8, v & 255]);
const vec = (n, ...parts) => { const body = parts.length === 1 ? parts[0] : Buffer.concat(parts); return Buffer.concat([uint(n, body.length), body]); };
const list = (n, values) => vec(n, Buffer.concat(values.map(u16)));
const extension = (id, ...body) => Buffer.concat([u16(id), vec(2, ...body)]);
const message = (type, ...parts) => Buffer.concat([u8(type), vec(3, ...parts)]);

module.exports = { Reader, uint, u8, u16, vec, list, extension, message };
