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
  /** The elements of a SEQUENCE, of which there are as many as said: what nobody would look at must not be there. */
  seq(least = 0, most = least || Infinity) {
    const k = this.is(0x30).kids;
    if (k.length < least) throw asn1(142, 'not enough data');
    if (k.length > most) throw asn1(149, 'sequence length mismatch');
    return k;
  }
  /** The only element in this. */
  only() { const { kids } = this; if (kids.length !== 1) throw asn1(149, 'sequence length mismatch'); return kids[0]; }
  /** An INTEGER that is not negative, without leading zeros (a zero is one byte). */
  int() { if (this.tag === 2 && isPadded(this.body)) throw asn1(221, 'illegal padding'); return this.big(); }
  /** The same where OpenSSL reads into a BIGNUM, and takes more leading zeros than one. */
  big() {
    const b = this.is(2).body;
    if (b.length === 0) throw asn1(141, 'illegal zero content');
    if (b[0] & 0x80) throw asn1(143, 'integer is negative');
    return trim(b);
  }
  num() { const b = this.int(); if (b.length > 6) throw asn1(128, 'integer too large for long'); return b.readUIntBE(0, b.length); }
  oid() { return oidText(this.is(6).body); }
  octets() { return this.is(4).body; }
  /** The bytes of a BIT STRING. The bits of the last one that do not count are zero. */
  bits() {
    const b = this.is(3).body, n = b.length - 1;
    if (n < 0 || b[0] > 7) throw asn1(220, 'invalid bit string bits left');
    if (b[0] === 0 || n === 0) return b.subarray(1);
    const r = Buffer.from(b.subarray(1));
    r[n - 1] &= 0xff << b[0];
    return r;
  }
  /** The same for keys and signatures, which are whole bytes. */
  whole() { const b = this.bits(); if (this.body[0] !== 0) throw asn1(220, 'invalid bit string bits left'); return b; }
  text() {
    switch (this.tag) {
      case 0x1e: return Buffer.from(this.body).swap16().toString('utf16le');
      case 0x1c: { let s = ''; for (let i = 0; i + 4 <= this.body.length; i += 4) s += String.fromCodePoint(this.body.readUInt32BE(i)); return s; }
      case 0x0c: return this.body.toString('utf8');
      default: return this.body.latin1Slice();
    }
  }
}
const isPadded = (b) => b.length > 1 && ((b[0] === 0 && b[1] < 128) || (b[0] === 255 && b[1] > 127));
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
  if (tag === 5 && n !== 0) throw asn1(144, 'null is wrong length');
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
    // (a number that begins with 0x80 is padded, which is refused below)
    for (; i < b.length && size < 4 && (size > 0 || b[i] !== 0x80); i++) {
      n = n * 128 + (b[i] & 0x7f);
      if (b[i] < 0x80) { text += `.${n}`; n = size = 0; } else size++;
    }
    if (i === b.length && size === 0) return text;
  }
  const r = [];
  let n = 0n;
  let fresh = true;
  for (const x of b) { if (fresh && x === 0x80) throw asn1(216, 'invalid object encoding'); fresh = x < 0x80; n = (n << 7n) | BigInt(x & 0x7f); if (x < 0x80) { r.push(n); n = 0n; } }
  if (r.length === 0 || (b[b.length - 1] & 0x80)) throw asn1(116, 'invalid object encoding');
  const first = r[0] < 80n ? r[0] / 40n : 2n;
  r.splice(0, 1, first, r[0] - first * 40n);
  return r.join('.');
}

/** Where an element of DER ends, or -1 if BER has it in another form than DER: with an open-ended or a longer length, or a string in pieces. */
function endOfDer(b, at = 0) {
  const tag = b[at], n = b[at + 1];
  let end = at + 2 + n;
  at += 2;
  if (n === 0x80) return -1;
  if (n > 0x80) {
    const k = n & 0x7f;
    if (k > 4 || b[at] === 0) return -1;
    if (at + k > b.length) return b.length;
    const size = b.readUIntBE(at, k);
    if (size < 0x80) return -1;
    end = (at += k) + size;
  }
  if (tag & 0x20) {
    if (isInPieces(tag)) return -1;
    while (at < end && at < b.length) if ((at = endOfDer(b, at)) < 0) return -1;
  }
  return end;
}
const isInPieces = (tag) => tag > 0x20 && tag < 0x40 && tag !== 0x30 && tag !== 0x31;
/** An element of BER, its contents as DER; and where it ends. As in OpenSSL only strings can be in pieces, and no element is more than 30 deep. */
function readBer(b, at = 0, end = b.length, depth = 0) {
  if (at + 2 > end) throw depth ? asn1(137, 'missing eoc') : asn1(142, 'not enough data');
  if (depth > 30) throw asn1(201, 'nested too deep');
  const tag = b[at++], open = b[at] === 0x80;
  let n = b[at++];
  if ((tag & 0x1f) === 0x1f || (open && !(tag & 0x20))) throw asn1(102, 'bad object header');
  if (n > 0x80) {
    const k = n & 0x7f;
    if (at + k > end) throw asn1(142, 'not enough data');
    n = 0;
    for (let i = 0; i < k; i++) n = n * 256 + b[at++]; // (one that is too large for a number is too large for the bytes as well)
  }
  if (!open) { if (n > end - at) throw asn1(142, 'not enough data'); end = at + n; }
  if (!(tag & 0x20)) return { tag, body: b.subarray(at, end), end };
  const whole = isInPieces(tag);
  // (numbers, names and nulls are never in pieces)
  if ([0x21, 0x22, 0x25, 0x26, 0x2a].includes(tag)) throw asn1(195, 'type not primitive');
  const parts = [];
  for (;;) {
    if (!open && at === end) break;
    const from = at, d = readBer(b, at, end, depth + 1);
    at = d.end;
    if (d.tag === 0) { if (open && at === from + 2) break; throw asn1(d.body.length ? 102 : 159, d.body.length ? 'bad object header' : 'unexpected eoc'); }
    parts.push(whole ? d.body : tlv(d.tag, d.body));
  }
  return { tag: whole ? tag & ~0x20 : tag, body: Buffer.concat(parts), end: at };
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
  // (numbers, names and nulls are never in pieces)
  if ([0x21, 0x22, 0x25, 0x26, 0x2a].includes(tag)) fail(depth + 1, [195, 'type not primitive']);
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
const kCertificate = [[[0], 'int', kAlgorithm, 'any', 'any', 'any', kSpki, [1], [2], [3]], kAlgorithm, 'bits'];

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

const kBadEnd = [102, 'bad end line'], kBadText = [100, 'bad base64 decode'];
/**
 * The blocks of a text whose label is wanted, with their headers. As with OpenSSL a line that begins a block has nothing before or behind it, and the first
 * block that is broken ends the search, which then returns the number and the text of OpenSSL's error: whoever joined a good one to it meant something else.
 */
function* pemBlocks(data, wanted) {
  const text = typeof data === 'string' ? data : data.latin1Slice(0, data.length);
  let at = text.startsWith('\u00ef\u00bb\u00bf') ? 3 : text[0] === '\ufeff' ? 1 : 0;
  const next = () => {
    if (at >= text.length) return undefined;
    let end = text.indexOf('\n', at);
    if (end < 0) end = text.length;
    const from = at;
    at = end + 1;
    while (end > from && text.charCodeAt(end - 1) <= 32) end--;
    return text.slice(from, end);
  };
  for (let line; (line = next()) !== undefined;) {
    if (line.length < 16 || !line.startsWith('-----BEGIN ') || !line.endsWith('-----')) continue;
    const label = line.slice(11, -5), last = `-----END ${label}-----`;
    // 0: there may be headers; 1: in them; 2: after them, where lines have 64 characters but for the last
    let part = 0, head = [], lines = [], short = false;
    while ((line = next()) !== last) {
      if (line === undefined || line.startsWith('-----END ')) return kBadEnd;
      if (part === 0 && line.includes(':')) part = 1;
      if (line === '') {
        if (part === 2) return kBadEnd;
        part = 2; head = lines; lines = [];
        continue;
      }
      if (short) return kBadEnd;
      if (part === 2 && line.length > 64) return kBadText;
      short = part === 2 && line.length < 64;
      lines.push(line);
    }
    const headers = { __proto__: null }, body = lines.join('').replace(/[\r\t ]/g, '');
    if (part === 1 || (head.length > 0 && !head[0].startsWith('Proc-Type:')) || body.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(body)) return kBadText;
    for (const h of head) { const c = h.indexOf(':'); if (c > 0) headers[h.slice(0, c)] = h.slice(c + 1).trim(); }
    if (wanted.includes(label)) yield { label, headers, der: Buffer.from(body, 'base64') };
  }
}
function toPem(label, der, headers = '') {
  const b64 = der.toString('base64');
  let s = `-----BEGIN ${label}-----\n${headers}`;
  for (let i = 0; i < b64.length; i += 64) s += `${b64.slice(i, i + 64)}\n`;
  return `${s}-----END ${label}-----\n`;
}

module.exports = { Der, readDer, readAll, endOfDer, readBer, isPadded, trim, tlv, seq, int, octets, bits, ctx, kNull, oid, pemBlocks, toPem, wrongTag, asn1, checkShape, kSpki, kPkcs8, kCertificate, nativeError };
