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

function pointsOf(s) {
  const points = [];
  for (let i = 0; i < s.length; i++) {
    const c = s.codePointAt(i);
    points.push(c);
    if (c > 0xffff) i++;
  }
  return points;
}
const encode = (input) => encodePoints(pointsOf(input));
function encodePoints(points) {
  let n = initialN, delta = 0, bias = initialBias, out = '';
  for (const c of points) if (c < 128) out += String.fromCharCode(c);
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
const decode = (input) => String.fromCodePoint(...decodePoints(input));
function decodePoints(input) {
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
  return out;
}

// ---- the table: a run of code points with the same properties begins at starts[i]

const kStatus = 3, kValid = 1, kIgnored = 2, kMapped = 3; // 0 is disallowed
const R = 1, AN = 2, EN = 3, OTHER = 4, NSM = 5; // bidi classes, 0 is L
const kTransparent = 4, kVirama = 8; // joining: bit 0 to what follows, bit 1 to what comes before
let starts, props, mapped, last = 0; // (the run that was looked for last: the next character is often of the same)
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
  let lo = last, hi = starts.length - 1;
  if (starts[lo] <= code && (lo === hi || code < starts[lo + 1])) return props[lo];
  lo = 0;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= code) lo = mid; else hi = mid - 1; }
  last = lo;
  return props[lo];
}
/** Whether a text of such characters alone is in the normal form C: letters before the first combining mark, Cyrillic, Hiragana, Chinese characters and Korean syllables. */
const isNormal = (c) => c < 0x300 || (c >= 0x400 && c < 0x483) || (c >= 0x3041 && c < 0x3097) || (c >= 0x4e00 && c < 0xa000) || (c >= 0xac00 && c < 0xd7a4);
/** Mapping step; undefined when a character is not allowed. */
function mapHost(s) {
  let out = '', normal = true;
  for (let i = 0; i < s.length; i++) {
    const code = s.codePointAt(i);
    if (code < 128) { out += code >= 65 && code <= 90 ? String.fromCharCode(code + 32) : s[i]; continue; }
    if (code > 0xffff) i++;
    const status = code === 0x200c || code === 0x200d ? kValid : propsOf(code) & kStatus; // whether a joiner may stand there is seen later
    if (status === 0) return undefined;
    if (status === kIgnored) continue;
    if (status === kValid) {
      normal &&= isNormal(code);
      out += code > 0xffff ? String.fromCodePoint(code) : s[i];
    } else {
      const to = mapped.get(code);
      normal &&= to.length === 1 && isNormal(to.charCodeAt(0));
      out += to;
    }
  }
  return normal ? out : out.normalize('NFC');
}
const has = (seen, kind) => (seen >> kind & 1) === 1;
/** RFC 5893, section 2, for a label in a host with characters that are written from right to left. `seen` has a bit for each class. */
function validBidi(all, seen) {
  const kind = (i) => all[i] >> 2 & 7;
  let end = all.length - 1;
  while (end > 0 && kind(end) === NSM) end--;
  if (kind(0) !== R) return kind(0) === 0 && !has(seen, R) && !has(seen, AN) && (kind(end) === 0 || kind(end) === EN);
  return !has(seen, 0) && !(has(seen, EN) && has(seen, AN)) && kind(end) !== OTHER;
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
/** Whether a label with other characters than ASCII, in the normal form, is valid; `all` has what is known of each. */
function validLabel(points, all) {
  if (points[0] >= 0x300 && /^[\p{M}\u05c8\u05c9\u0b53\u0b54\u1ade\u1adf\u1aec-\u1af0]/u.test(String.fromCodePoint(points[0]))) return false;
  for (let i = 0; i < points.length; i++) {
    if (points[i] === 0x200c || points[i] === 0x200d) { if (!validJoiner(points, i)) return false; } else if ((all[i] & kStatus) !== kValid) return false;
  }
  return true;
}
/** Puts what is known of each character into `all`; gives a bit for each class of them. */
function knownOf(points, all) {
  let kinds = 0;
  for (const c of points) {
    const p = c === 0x200c || c === 0x200d ? OTHER << 2 : propsOf(c);
    all.push(p);
    kinds |= 1 << (p >> 2 & 7);
  }
  return kinds;
}
/** One label that is written from right to left puts all of them under the rule. */
function bidiFits(any, known, seen) {
  if (has(any, R) || has(any, AN)) for (let i = 0; i < known.length; i++) if (known[i].length > 0 && !validBidi(known[i], seen[i])) return false;
  return true;
}
/** ASCII form of a host, or undefined when a label is invalid. */
function toASCII(host) {
  // as much as Node takes: what follows costs more than a look at each letter
  if (host.length > 5461 && require('buffer').Buffer.byteLength(host) > 16384) return undefined;
  if (starts === undefined) load();
  const text = mapHost(host);
  if (text === undefined) return undefined;
  const labels = text.split('.'), known = [], seen = [];
  let any = 0;
  for (let i = 0; i < labels.length; i++) {
    const label = labels[i], packed = label.startsWith('xn--');
    let points, u, wide = false, kinds = 0;
    if (packed) { try { points = decodePoints(label.slice(4)); u = String.fromCodePoint(...points); } catch { return undefined; } } else points = pointsOf(label);
    const all = [];
    for (const c of points) wide ||= c >= 128;
    kinds = knownOf(points, all);
    if (packed) {
      if (!wide) return undefined;
      if (u !== u.normalize('NFC') || !validLabel(points, all) || `xn--${encodePoints(points)}` !== label) return undefined;
    } else if (wide) {
      if (!validLabel(points, all)) return undefined;
      labels[i] = `xn--${encodePoints(points)}`;
    }
    known.push(all);
    seen.push(kinds);
    any |= kinds;
  }
  return bidiFits(any, known, seen) ? labels.join('.') : undefined;
}
/** What an ASCII label that begins with xn-- stands for, or undefined if it is not valid. */
function unpacked(label) {
  let points, u;
  try { points = decodePoints(label.slice(4).toLowerCase()); u = String.fromCodePoint(...points); } catch { return undefined; }
  if (!points.some((c) => c >= 128) || u.startsWith('xn--') || u !== u.normalize('NFC') || !validLabel(points, points.map(propsOf))) return undefined;
  return encodePoints(points) === label.slice(4).toLowerCase() ? u : undefined;
}
const toUnicode = (host) => {
  if (!/xn--/i.test(host)) return host;
  if (starts === undefined) load();
  const labels = host.split('.').map((l) => (/^xn--/i.test(l) && unpacked(l)) || l), known = [], seen = [];
  let any = 0;
  for (const l of labels) {
    const all = [], kinds = knownOf(pointsOf(l), all);
    known.push(all);
    seen.push(kinds);
    any |= kinds;
  }
  return bidiFits(any, known, seen) ? labels.join('.') : host;
};
module.exports = { encode, decode, toASCII, toUnicode };
