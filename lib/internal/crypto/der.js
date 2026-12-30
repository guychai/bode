'use strict';
// DER and PEM: what keys and certificates are written in.
const { nativeError, osslError, osslText } = require('internal/crypto/util');

// ---- reading

const asn1 = (number, reason) => osslError('ASN1', number, reason, [osslText('ASN1', number, reason)]);
const wrongTag = () => osslError('ASN1', 168, 'wrong tag', [osslText('ASN1', 0x8010A, 'nested asn1 error'), osslText('ASN1', 168, 'wrong tag')]);

/** One element: its first byte, its contents, and all its bytes. Lengths must be definite and fit. */
class Der {
  constructor(tag, body, raw) { this.tag = tag; this.body = body; this.raw = raw; }
  get constructed() { return (this.tag & 0x20) !== 0; }
  /** The elements inside. */
  get kids() { return this._kids ??= readAll(this.body); }
  /** Checks the tag and gives this. */
  is(tag) { if (this.tag !== tag) throw wrongTag(); return this; }
  seq(least = 0) { const k = this.is(0x30).kids; if (k.length < least) throw asn1(142, 'not enough data'); return k; }
  /** An INTEGER that is not negative, without leading zeros (a zero is one byte). */
  int() {
    const b = this.is(2).body;
    if (b.length === 0) throw asn1(141, 'illegal zero content');
    if (b[0] & 0x80) throw asn1(143, 'integer is negative');
    return trim(b);
  }
  num() { const b = this.int(); if (b.length > 6) throw asn1(128, 'integer too large for long'); return b.readUIntBE(0, b.length); }
  oid() { return oidText(this.is(6).body); }
  octets() { return this.is(4).body; }
  /** A BIT STRING of whole bytes. */
  bits() { const b = this.is(3).body; if (b.length === 0 || b[0] > 7) throw asn1(149, 'invalid bit string bits left'); return b.subarray(1); }
  text() {
    switch (this.tag) {
      case 0x1e: return Buffer.from(this.body).swap16().toString('utf16le');
      case 0x1c: { let s = ''; for (let i = 0; i + 4 <= this.body.length; i += 4) s += String.fromCodePoint(this.body.readUInt32BE(i)); return s; }
      case 0x0c: return this.body.toString('utf8');
      default: return this.body.latin1Slice();
    }
  }
}
/** Leading zeros off, but for the last byte. */
function trim(b) { let i = 0; while (i < b.length - 1 && b[i] === 0) i++; return i === 0 ? b : b.subarray(i); }

/** The element at the start of some bytes; what follows it is left alone. BER's open-ended lengths are read only where asked for. */
function readDer(b, at = 0, ber = false) {
  if (at + 2 > b.length) throw asn1(142, 'not enough data');
  const start = at, tag = b[at++];
  if ((tag & 0x1f) === 0x1f) throw asn1(102, 'bad object header');
  let n = b[at++];
  if (n === 0x80) {
    if (!ber || !(tag & 0x20)) throw asn1(102, 'bad object header');
    const kids = [], from = at;
    for (;;) {
      const d = readDer(b, at, true);
      if (d.tag === 0 && d.body.length === 0) { const r = new Der(tag, b.subarray(from, at), b.subarray(start, at + 2)); r._kids = kids; return r; }
      kids.push(d);
      at += d.raw.length;
    }
  }
  if (n > 0x80) {
    const k = n & 0x7f;
    if (k > 4) throw asn1(155, 'too long');
    if (at + k > b.length) throw asn1(142, 'not enough data');
    n = b.readUIntBE(at, k);
    at += k;
  }
  if (at + n > b.length) throw asn1(142, 'not enough data');
  return new Der(tag, b.subarray(at, at + n), b.subarray(start, at + n));
}
function readAll(b) {
  const r = [];
  for (let at = 0; at < b.length;) { const d = readDer(b, at); r.push(d); at += d.raw.length; }
  return r;
}
function oidText(b) {
  // as a rule each number has at most four bytes
  if (b.length > 0 && b[0] < 0x80) {
    const first = b[0] < 80 ? Math.floor(b[0] / 40) : 2;
    let text = `${first}.${b[0] - 40 * first}`, n = 0, size = 0, i = 1;
    for (; i < b.length && size < 4; i++) {
      n = n * 128 + (b[i] & 0x7f);
      if (b[i] < 0x80) { text += `.${n}`; n = size = 0; } else size++;
    }
    if (i === b.length && size === 0) return text;
  }
  const r = [];
  let n = 0n;
  for (const x of b) { n = (n << 7n) | BigInt(x & 0x7f); if (x < 0x80) { r.push(n); n = 0n; } }
  if (r.length === 0 || (b[b.length - 1] & 0x80)) throw asn1(116, 'invalid object encoding');
  const first = r[0] < 80n ? r[0] / 40n : 2n;
  r.splice(0, 1, first, r[0] - first * 40n);
  return r.join('.');
}

// ---- writing

function tlv(tag, ...parts) {
  let n = 0;
  for (let i = 0; i < parts.length; i++) n += parts[i].length;
  const more = n < 0x80 ? 0 : n < 0x100 ? 1 : n < 0x10000 ? 2 : 3, r = Buffer.allocUnsafe(2 + more + n);
  let at = 2;
  r[0] = tag;
  r[1] = more === 0 ? n : 0x80 | more;
  for (let shift = 8 * (more - 1); shift >= 0; shift -= 8) r[at++] = n >> shift;
  for (let i = 0; i < parts.length; i++) { if (sys.copyBytes(parts[i], r, at) === undefined) r.set(parts[i], at); at += parts[i].length; }
  return r;
}
const seq = (...parts) => tlv(0x30, ...parts);
/** An INTEGER from big-endian bytes or a small number. */
function int(v) {
  if (typeof v === 'number') { const b = Buffer.alloc(6); b.writeUIntBE(v, 0, 6); v = b; }
  const b = trim(v);
  return b.length === 0 ? tlv(2, Buffer.alloc(1)) : b[0] & 0x80 ? tlv(2, Buffer.alloc(1), b) : tlv(2, b);
}
const octets = (b) => tlv(4, b);
const bits = (b) => tlv(3, Buffer.alloc(1), b);
const ctx = (n, ...parts) => tlv(0xa0 + n, ...parts);
const kNull = Buffer.from([5, 0]);
function oid(text) {
  const n = text.split('.').map(BigInt), out = [];
  n.splice(0, 2, n[0] * 40n + n[1]);
  for (let v of n) { const part = [Number(v & 127n)]; while ((v >>= 7n) > 0n) part.unshift(Number(v & 127n) | 128); out.push(...part); }
  return tlv(6, Buffer.from(out));
}

// ---- PEM

const kBegin = /-----BEGIN ([^\r\n]*?)-----[ \t]*\r?\n?/g;
/** The blocks of a text whose label is wanted, with their headers. Broken ones are passed over. */
function* pemBlocks(data, wanted) {
  const text = typeof data === 'string' ? data : data.latin1Slice(0, data.length);
  kBegin.lastIndex = 0;
  for (let m; (m = kBegin.exec(text)) !== null;) {
    const [, label] = m, at = kBegin.lastIndex;
    const end = text.indexOf(`-----END ${label}-----`, at);
    if (end < 0) continue;
    if (wanted.includes(label)) {
      let body = text.slice(at, end);
      const headers = { __proto__: null };
      if (/^[\w-]+:/.test(body)) {
        const cut = /\r?\n[ \t]*\r?\n/.exec(body);
        if (cut === null) continue;
        for (const line of body.slice(0, cut.index).split(/\r?\n/)) { const c = line.indexOf(':'); if (c > 0) headers[line.slice(0, c)] = line.slice(c + 1).trim(); }
        body = body.slice(cut.index);
      }
      body = body.replace(/[\r\n\t ]/g, '');
      if (/^[A-Za-z0-9+/]+={0,2}$/.test(body) && body.length % 4 === 0) { const der = Buffer.from(body, 'base64'); yield { label, headers, der }; }
    }
    kBegin.lastIndex = end;
  }
}
function toPem(label, der, headers = '') {
  const b64 = der.toString('base64');
  let s = `-----BEGIN ${label}-----\n${headers}`;
  for (let i = 0; i < b64.length; i += 64) s += `${b64.slice(i, i + 64)}\n`;
  return `${s}-----END ${label}-----\n`;
}

module.exports = { Der, readDer, readAll, trim, tlv, seq, int, octets, bits, ctx, kNull, oid, pemBlocks, toPem, wrongTag, asn1, nativeError };
