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
  bits() { const b = this.is(3).body; if (b.length === 0 || b[0] > 7) throw asn1(220, 'invalid bit string bits left'); return b.subarray(1); }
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
  const r = [];
  let n = 0n;
  for (const x of b) { n = (n << 7n) | BigInt(x & 0x7f); if (x < 0x80) { r.push(n); n = 0n; } }
  if (r.length === 0 || (b[b.length - 1] & 0x80)) throw asn1(116, 'invalid object encoding');
  const first = r[0] < 80n ? r[0] / 40n : 2n;
  r.splice(0, 1, first, r[0] - first * 40n);
  return r.join('.');
}

/**
 * Throws what OpenSSL says of bytes that do not have a shape: 'int', 'oid', 'bits', 'octets', 'any', a list for a SEQUENCE of these, or [n] for a tagged
 * element that is passed over; all of a list from `least` on may be missing. The errors tell how deep the parser was.
 */
function checkShape(b, shape, least = shape.length, depth = 0, at = 0, end = b.length) {
  const fail = (level, ...errors) => { const [number, reason] = errors.at(-1); throw osslError('ASN1', number, reason, [...Array(level).fill([0x8010A, 'nested asn1 error']), ...errors].map((e) => osslText('ASN1', ...e))); };
  const badHeader = (...e) => fail(depth + 1, [102, 'bad object header'], e);
  if (at >= end) fail(0, [224, 'too small']);
  const tag = b[at++];
  if ((tag & 0x1f) === 0x1f) { while (at < end && b[at] & 0x80) at++; at++; }
  if (at >= end) badHeader(123, 'header too long');
  let n = b[at++], open = false;
  if (n === 0x80) { if (!(tag & 0x20)) badHeader(123, 'header too long'); open = true; n = end - at; } else if (n > 0x80) {
    const k = n & 0x7f;
    if (k > end - at) badHeader(123, 'header too long');
    n = 0;
    for (let i = 0; i < k; i++) n = n * 256 + b[at++];
    if (n > 2 ** 53) badHeader(123, 'header too long');
  }
  if (n > end - at) badHeader(155, 'too long');
  const want = Array.isArray(shape) ? 0x30 : { int: 2, bits: 3, octets: 4, oid: 6 }[shape];
  if (want !== undefined && tag !== want) fail(depth + 1, [168, 'wrong tag']);
  const stop = at + n;
  if (want === 0x30) {
    shape.forEach((part, i) => {
      if (Array.isArray(part) && typeof part[0] === 'number') { if (at < stop && (b[at] & 0xdf) === 0x80 + part[0]) at = checkShape(b, 'any', 0, depth + 1, at, stop); return; }
      if (at === stop) { if (i < least) fail(depth, [121, 'field missing']); return; }
      at = checkShape(b, part, part === kAlgorithm ? 1 : part.length, depth + 1, at, stop);
    });
    if (open) { if (b[at] !== 0 || b[at + 1] !== 0) fail(depth, [137, 'missing eoc']); return at + 2; }
    if (at !== stop) fail(depth, [149, 'sequence length mismatch']);
  } else if (tag === 6) {
    let first = true;
    for (let i = at; i < stop; i++) { if (first && b[i] === 0x80) n = 0; first = b[i] < 0x80; }
    if (n === 0 || !first) fail(depth, [216, 'invalid object encoding']);
  } else if (tag === 2) {
    if (n === 0) fail(depth, [222, 'illegal zero content']);
    if (n > 1 && ((b[at] === 0 && b[at + 1] < 0x80) || (b[at] === 0xff && b[at + 1] >= 0x80))) fail(depth, [221, 'illegal padding']);
  } else if (want === 3) {
    if (n === 0) fail(depth, [152, 'string too short']);
    if (b[at] > 7) fail(depth, [220, 'invalid bit string bits left']);
  }
  return stop;
}
const kAlgorithm = ['oid', 'any'];
const kSpki = [kAlgorithm, 'bits'], kPkcs8 = ['int', kAlgorithm, 'octets', [0], [1]];

// ---- writing

function tlv(tag, ...parts) {
  const body = Buffer.concat(parts), n = body.length;
  const head = n < 0x80 ? [tag, n] : n < 0x100 ? [tag, 0x81, n] : n < 0x10000 ? [tag, 0x82, n >> 8, n & 255] : [tag, 0x83, n >> 16, (n >> 8) & 255, n & 255];
  return Buffer.concat([Buffer.from(head), body]);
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

module.exports = { Der, readDer, readAll, trim, tlv, seq, int, octets, bits, ctx, kNull, oid, pemBlocks, toPem, wrongTag, asn1, checkShape, kSpki, kPkcs8, nativeError };
