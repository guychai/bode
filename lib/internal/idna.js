'use strict';
// Punycode (RFC 3492) and the parts of UTS #46 that host names need.
const base = 36, tMin = 1, tMax = 26, skew = 38, damp = 700, initialBias = 72, initialN = 128, maxInt = 0x7fffffff;

function adapt(delta, count, first) {
  let k = 0;
  delta = first ? Math.floor(delta / damp) : delta >> 1;
  delta += Math.floor(delta / count);
  for (; delta > ((base - tMin) * tMax) >> 1; k += base) delta = Math.floor(delta / (base - tMin));
  return Math.floor(k + (base - tMin + 1) * delta / (delta + skew));
}
const digit = (d) => String.fromCharCode(d + (d < 26 ? 97 : 22));
const threshold = (k, bias) => (k <= bias ? tMin : k >= bias + tMax ? tMax : k - bias);

function encode(input) {
  const points = Array.from(input, (c) => c.codePointAt(0));
  let n = initialN, delta = 0, bias = initialBias;
  let out = String.fromCharCode(...points.filter((c) => c < 128));
  const basic = out.length;
  let handled = basic;
  if (basic) out += '-';
  while (handled < points.length) {
    let m = maxInt;
    for (const c of points) if (c >= n && c < m) m = c;
    if (m - n > Math.floor((maxInt - delta) / (handled + 1))) throw new RangeError('Overflow: input needs wider integers to process');
    delta += (m - n) * (handled + 1);
    n = m;
    for (const c of points) {
      if (c < n && ++delta > maxInt) throw new RangeError('Overflow: input needs wider integers to process');
      if (c === n) {
        let q = delta;
        for (let k = base; ; k += base) {
          const t = threshold(k, bias);
          if (q < t) break;
          out += digit(t + (q - t) % (base - t));
          q = Math.floor((q - t) / (base - t));
        }
        out += digit(q);
        bias = adapt(delta, handled + 1, handled === basic);
        delta = 0;
        ++handled;
      }
    }
    ++delta;
    ++n;
  }
  return out;
}
function decode(input) {
  const out = [];
  const cut = Math.max(input.lastIndexOf('-'), 0);
  for (let j = 0; j < cut; ++j) {
    if (input.charCodeAt(j) >= 128) throw new RangeError('Illegal input >= 0x80 (not a basic code point)');
    out.push(input.charCodeAt(j));
  }
  let i = 0, n = initialN, bias = initialBias;
  for (let index = cut > 0 ? cut + 1 : 0; index < input.length;) {
    const old = i;
    for (let w = 1, k = base; ; k += base) {
      if (index >= input.length) throw new RangeError('Invalid input');
      const c = input.charCodeAt(index++);
      const d = c >= 48 && c < 58 ? c - 22 : c >= 65 && c < 91 ? c - 65 : c >= 97 && c < 123 ? c - 97 : base;
      if (d >= base) throw new RangeError('Invalid input');
      if (d > Math.floor((maxInt - i) / w)) throw new RangeError('Overflow: input needs wider integers to process');
      i += d * w;
      const t = threshold(k, bias);
      if (d < t) break;
      w *= base - t;
    }
    const size = out.length + 1;
    bias = adapt(i - old, size, old === 0);
    if (Math.floor(i / size) > maxInt - n) throw new RangeError('Overflow: input needs wider integers to process');
    n += Math.floor(i / size);
    i %= size;
    out.splice(i++, 0, n);
  }
  return String.fromCodePoint(...out);
}

// ---- the table: a run of code points with the same properties begins at starts[i]

const kStatus = 3, kValid = 1, kIgnored = 2, kMapped = 3; // 0 is disallowed
const R = 1, AN = 2, EN = 3, OTHER = 4, NSM = 5; // bidi classes, 0 is L
const kTransparent = 4, kVirama = 8; // joining: bit 0 to what follows, bit 1 to what comes before
let starts, props, mapped;
function load() {
  const { inflateRawSync } = require('zlib');
  const table = require('internal/idna_table'), text = (s) => `${inflateRawSync(Buffer.from(s, 'base64'))}`;
  const runs = text(table.runs).split(' ');
  starts = new Int32Array(runs.length + 1);
  props = new Uint16Array(runs.length + 1);
  props[0] = kValid;
  const to = text(table.mapped).split('\n');
  mapped = new Map();
  let at = 0;
  runs.forEach((run, i) => {
    const [distance, p] = run.split(',');
    starts[i + 1] = at += parseInt(distance, 36);
    props[i + 1] = parseInt(p, 36);
  });
  let next = 0;
  for (let i = 1; i < starts.length; i++) if ((props[i] & kStatus) === kMapped) for (let c = starts[i]; c < starts[i + 1]; c++) mapped.set(c, to[next++]);
}
function propsOf(code) {
  if (code < 128) return code >= 48 && code <= 57 ? kValid | EN << 2 : (code | 32) >= 97 && (code | 32) <= 122 ? kValid : kValid | OTHER << 2;
  let lo = 0, hi = starts.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= code) lo = mid; else hi = mid - 1; }
  return props[lo];
}
/** Mapping step; undefined when a character is not allowed. */
function mapHost(s) {
  let out = '';
  for (const ch of s) {
    const code = ch.codePointAt(0);
    if (code < 128) { out += code >= 65 && code <= 90 ? ch.toLowerCase() : ch; continue; }
    const status = code === 0x200c || code === 0x200d ? kValid : propsOf(code) & kStatus; // whether a joiner may stand there is seen later
    if (status === 0) return undefined;
    if (status !== kIgnored) out += status === kMapped ? mapped.get(code) : ch;
  }
  return out.normalize('NFC');
}
/** RFC 5893, section 2, for a label with characters that are written from right to left. */
function validBidi(classes) {
  let end = classes.length - 1;
  while (end > 0 && classes[end] === NSM) end--;
  if (classes[0] !== R) return classes[0] === 0 && !classes.includes(R) && !classes.includes(AN) && (classes[end] === 0 || classes[end] === EN);
  return !classes.includes(0) && !(classes.includes(EN) && classes.includes(AN)) && classes[end] !== OTHER;
}
function validJoiner(points, i) {
  const joining = (k) => propsOf(points[k]) >> 5;
  if (i > 0 && joining(i - 1) === kVirama) return true;
  if (points[i] === 0x200d) return false;
  let before = i - 1, after = i + 1;
  while (before >= 0 && joining(before) === kTransparent) before--;
  while (after < points.length && joining(after) === kTransparent) after++;
  return before >= 0 && after < points.length && (joining(before) & 9) === 1 && (joining(after) & 10) === 2;
}
const bidiOf = (ch) => (ch === '\u200c' || ch === '\u200d' ? OTHER : propsOf(ch.codePointAt(0)) >> 2 & 7);
function validLabel(label) {
  if (label !== label.normalize('NFC') || /^[\p{M}\u05c8\u05c9\u0b53\u0b54\u1ade\u1adf\u1aec-\u1af0]/u.test(label)) return false;
  const points = Array.from(label, (c) => c.codePointAt(0));
  const all = points.map(propsOf);
  for (let i = 0; i < points.length; i++) {
    if (points[i] === 0x200c || points[i] === 0x200d) { if (!validJoiner(points, i)) return false; } else if ((all[i] & kStatus) !== kValid) return false;
  }
  return true;
}
/** ASCII form of a host, or undefined when a label is invalid. */
function toASCII(host) {
  if (starts === undefined) load();
  const text = mapHost(host);
  if (text === undefined) return undefined;
  const out = [], bidi = [];
  for (const label of text.split('.')) {
    if (label.startsWith('xn--')) {
      let u;
      try { u = decode(label.slice(4)); } catch { return undefined; }
      if (!/[^\x00-\x7f]/.test(u) || !validLabel(u) || `xn--${encode(u)}` !== label) return undefined;
      out.push(label);
      bidi.push(Array.from(u, bidiOf));
    } else if (/[^\x00-\x7f]/.test(label)) {
      if (!validLabel(label)) return undefined;
      out.push(`xn--${encode(label)}`);
      bidi.push(Array.from(label, bidiOf));
    } else { out.push(label); bidi.push(Array.from(label, bidiOf)); }
  }
  // one label that is written from right to left puts all of them under the rule
  if (bidi.some((b) => b.includes(R) || b.includes(AN)) && !bidi.every((b) => b.length === 0 || validBidi(b))) return undefined;
  return out.join('.');
}
/** The label that a punycode one stands for, or the same if it stands for none that is valid. */
function readable(label) {
  if (!/^xn--/i.test(label)) return label;
  let u;
  try { u = decode(label.slice(4).toLowerCase()); } catch { return label; }
  if (!/[^\x00-\x7f]/.test(u) || !validLabel(u)) return label;
  const bidi = Array.from(u, bidiOf);
  return (bidi.includes(R) || bidi.includes(AN)) && !validBidi(bidi) ? label : u;
}
function toUnicode(host) {
  if (starts === undefined) load();
  return host.split('.').map(readable).join('.');
}
module.exports = { encode, decode, toASCII, toUnicode };
