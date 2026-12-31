'use strict';
// Reading and writing what TLS messages are made of. Every length is checked; what is left over is an error.
const { decodeError, badExtension, unsolicited, illegal } = require('internal/tls/errors');

/** Where an extension may be: in a ClientHello, a ServerHello up to TLS 1.2, EncryptedExtensions, a ServerHello of TLS 1.3, a HelloRetryRequest, beside a certificate, in a CertificateRequest, in a NewSessionTicket. */
const kIn = { __proto__: null, hello: 1, old: 2, encrypted: 4, new: 8, retry: 16, certificate: 32, request: 64, ticket: 128 };
const kPlaces = new Map([[0xff01, 3], [0, 7], [1, 7], [5, 99], [10, 7], [11, 3], [12, 1], [13, 65], [14, 7], [16, 7], [18, 99], [19, 7], [20, 7], [21, 1], [22, 3], [23, 3], [27, 65], [35, 3], [41, 9], [42, 133], [43, 25], [44, 17], [45, 1], [47, 65], [49, 1], [50, 65], [51, 25], [13172, 3]]);
const fits = (id, place) => ((kPlaces.get(id) ?? place) & place) !== 0;

class Reader {
  /** `bad` makes the error for what does not fit. */
  constructor(b, bad = decodeError) { this.b = b; this.at = 0; this.bad = bad; }
  get left() { return this.b.length - this.at; }
  take(n) { if (n > this.left) throw this.bad(); const r = this.b.subarray(this.at, this.at + n); this.at += n; return r; }
  uint(n) { const { b, at } = this; if (n > b.length - at) throw this.bad(); this.at = at + n; let v = 0; for (let i = 0; i < n; i++) v = v * 256 + b[at + i]; return v; }
  /** Bytes with their length before them, in `n` bytes. */
  vec(n, least = 0, most = Infinity) { const len = this.uint(n); if (len < least || len > most) throw this.bad(); return this.take(len); }
  /** Numbers of two bytes each. */
  list(n, least = 2) { const v = this.vec(n, least); if (v.length % 2) throw this.bad(); const r = []; for (let i = 0; i < v.length; i += 2) r.push(v.readUInt16BE(i)); return r; }
  /** A vector as a Reader of its own. */
  sub(n, least = 0) { return new Reader(this.vec(n, least), this.bad); }
  end() { if (this.left !== 0) throw this.bad(); }
  /** Extensions by number; none may come twice, or where it does not belong. In answers there are only those that were asked for: `sent`. */
  extensions(place, sent) {
    const r = new Map();
    if (this.left === 0) return r;
    const all = this.sub(2);
    all.bad = badExtension;
    while (all.left > 0) {
      const id = all.uint(2), body = all.vec(2);
      if (r.has(id) || !fits(id, place) || (id === 41 && place === kIn.hello && all.left > 0)) throw illegal();
      // the cookie of a server comes unasked
      if (sent !== undefined && !sent.has(id) && id !== 44) throw unsolicited();
      r.set(id, body);
    }
    return r;
  }
}

/** Once it is known what kind of ServerHello this is. */
function checkPlaces(extensions, place) { for (const id of extensions.keys()) if (!fits(id, place)) throw illegal(); }

const uint = (n, v) => { const b = Buffer.allocUnsafe(n); b.writeUIntBE(v, 0, n); return b; };
const u8 = (v) => Buffer.from([v]);
const u16 = (v) => Buffer.from([v >> 8, v & 255]);
/** `head` and then the parts behind their length, in `n` bytes. */
function join(head, n, parts) {
  let size = 0;
  for (const p of parts) size += p.length;
  const h = head.length, b = Buffer.allocUnsafe(h + n + size);
  for (let i = 0; i < h; i++) b[i] = head[i];
  b.writeUIntBE(size, h, n);
  let at = h + n;
  for (const p of parts) { b.set(p, at); at += p.length; }
  return b;
}
const vec = (n, ...parts) => join([], n, parts);
const list = (n, values) => vec(n, Buffer.from(values.flatMap((v) => [v >> 8, v & 255])));
const extension = (id, ...body) => join([id >> 8, id & 255], 2, body);
const message = (type, ...parts) => join([type], 3, parts);

module.exports = { Reader, kIn, checkPlaces, uint, u8, u16, vec, list, extension, message };
