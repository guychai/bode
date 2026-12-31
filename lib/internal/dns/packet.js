'use strict';
// DNS messages (RFC 1035 and the records Node knows): writing queries, reading answers.
const { formatV6 } = require('internal/stream_handle');
const types = { __proto__: null, A: 1, NS: 2, CNAME: 5, SOA: 6, PTR: 12, MX: 15, TXT: 16, AAAA: 28, SRV: 33, NAPTR: 35, TLSA: 52, ANY: 255, CAA: 257 };
const kMaxPointers = 128;

/** The bytes of a query with one question, or undefined if `name` cannot be written. */
function writeQuery(id, name, type) {
  const labels = name === '' || name === '.' ? [] : splitLabels(name);
  if (labels === undefined) return undefined;
  const size = labels.reduce((n, l) => n + 1 + l.length, 1);
  if (size > 255) return undefined;
  const out = Buffer.alloc(12 + size + 4);
  out.writeUInt16BE(id, 0);
  out[2] = 1; // recursion desired
  out[5] = 1; // one question
  let at = 12;
  for (const l of labels) { out[at++] = l.length; for (const byte of l) out[at++] = byte; }
  at++;
  out.writeUInt16BE(types[type], at);
  out[at + 3] = 1; // class IN
  return out;
}

/** The characters that host names have, as in c-ares. (No pattern: with one tested for each character the first lookup of a program would have it compiled.) */
const allowed = new Set([...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-/*'].map((c) => c.charCodeAt(0)));
/** Labels as arrays of bytes; a backslash escapes the next character or three decimal digits. */
function splitLabels(name) {
  const labels = [];
  let label = [];
  for (let i = 0; i < name.length; i++) {
    if (name[i] === '.') {
      if (label.length === 0) return undefined;
      labels.push(label); label = [];
      continue;
    }
    let byte = name.charCodeAt(i);
    if (byte === 92) {
      const digits = /^\d{3}/.exec(name.slice(i + 1, i + 4));
      if (digits) { byte = Number(digits[0]); i += 3; } else { if (++i >= name.length) return undefined; byte = name.charCodeAt(i); }
    }
    if (label.length === 63 || !allowed.has(byte)) return undefined;
    label.push(byte);
  }
  if (label.length > 0) labels.push(label);
  return labels;
}

class Malformed extends Error {}

class Reader {
  constructor(bytes) { this.bytes = bytes; this.at = 0; this.end = bytes.length; }
  need(n) { if (this.at + n > this.end) throw new Malformed(); }
  u8() { this.need(1); return this.bytes[this.at++]; }
  u16() { this.need(2); this.at += 2; return this.bytes.readUInt16BE(this.at - 2); }
  u32() { this.need(4); this.at += 4; return this.bytes.readUInt32BE(this.at - 4); }
  slice(n) { this.need(n); this.at += n; return this.bytes.subarray(this.at - n, this.at); }
  /** A string of bytes after its length. */
  text() { return this.slice(this.u8()).latin1Slice(); }
  name() {
    const { bytes } = this;
    let at = this.at, after = -1, out = '', size = -1;
    for (let jumps = 0; ;) {
      if (at >= bytes.length) throw new Malformed();
      const n = bytes[at++];
      if (n === 0) break;
      if (n >= 0xc0) {
        if (at >= bytes.length || ++jumps > kMaxPointers) throw new Malformed();
        if (after === -1) after = at + 1;
        at = ((n & 0x3f) << 8) | bytes[at];
        continue;
      }
      // as in c-ares no name has more than 255 characters, dots included; without a limit one answer could name the same long one thousands of times
      if (n > 63 || at + n > bytes.length || (size += n + 1) > 255) throw new Malformed();
      if (out !== '') out += '.';
      const label = bytes.latin1Slice(at, at + n);
      if (/[^\w-]/.test(label)) for (let i = 0; i < n; i++) out += escaped(bytes[at + i]); else out += label;
      at += n;
    }
    this.at = after === -1 ? at : after;
    if (this.at > this.end) throw new Malformed();
    return out;
  }
}
function escaped(byte) {
  if (byte < 33 || byte > 126) return `\\${String(byte).padStart(3, '0')}`;
  const c = String.fromCharCode(byte);
  return '.\\";()@$'.includes(c) ? `\\${c}` : c;
}

/** What each type of record holds. */
const readers = {
  __proto__: null,
  1: (r) => r.slice(4).join('.'),
  28: (r) => formatV6(r.slice(16)),
  2: (r) => r.name(), 5: (r) => r.name(), 12: (r) => r.name(),
  15: (r) => { const priority = r.u16(); return { exchange: r.name(), priority }; },
  16(r) { const entries = []; while (r.at < r.end) entries.push(r.text()); return entries; },
  33: (r) => { const priority = r.u16(), weight = r.u16(), port = r.u16(); return { name: r.name(), port, priority, weight }; },
  35: (r) => { const order = r.u16(), preference = r.u16(), flags = r.text(), service = r.text(), regexp = r.text(); return { flags, service, regexp, replacement: r.name(), order, preference }; },
  6: (r) => ({ nsname: r.name(), hostmaster: r.name(), serial: r.u32(), refresh: r.u32(), retry: r.u32(), expire: r.u32(), minttl: r.u32() }),
  52: (r) => { const certUsage = r.u8(), selector = r.u8(), match = r.u8(); return { certUsage, selector, match, data: new Uint8Array(r.slice(r.end - r.at)).buffer }; },
  257: (r) => { const critical = r.u8(), tag = r.text(); return { critical, [tag]: r.slice(r.end - r.at).latin1Slice() }; },
};

/** The header of a message with its question, or undefined if there is none to read. */
function readHeader(bytes) {
  if (bytes.length < 12) return undefined;
  const r = new Reader(bytes);
  const id = r.u16(), flags = r.u16(), questions = r.u16(), answers = r.u16();
  r.at = 12;
  try {
    let name, type, klass;
    for (let i = 0; i < questions; i++) { name = r.name(); type = r.u16(); klass = r.u16(); }
    return { id, response: (flags & 0x8000) !== 0, truncated: (flags & 0x200) !== 0, rcode: flags & 15, questions, name, type, klass, answers, start: r.at };
  } catch { return undefined; }
}
/** The answers of a message as [{ type, ttl, value }], or undefined if it is malformed. */
function readAnswers(bytes, { answers, start }) {
  const r = new Reader(bytes), out = [];
  r.at = start;
  try {
    for (let i = 0; i < answers; i++) {
      r.name();
      const type = r.u16(), klass = r.u16(), ttl = r.u32(), size = r.u16();
      r.need(size);
      const next = r.at + size;
      if (klass === 1 && readers[type] !== undefined) {
        r.end = next;
        const value = readers[type](r);
        out.push({ type, ttl: ttl > 0x7fffffff ? 0 : ttl, value });
        r.end = bytes.length;
      }
      r.at = next;
    }
  } catch (err) {
    if (err instanceof Malformed) return undefined;
    throw err;
  }
  return out;
}

module.exports = { types, writeQuery, readHeader, readAnswers };
