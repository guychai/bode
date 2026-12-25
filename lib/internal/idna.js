'use strict';
// Punycode (RFC 3492) and the parts of UTS #46 that host names need.
const { isMark } = { isMark: /^\p{M}/u };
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

const ignored = /[\u00ad\u034f\u180b-\u180d\u180f\u200b\u2060\u2064\ufe00-\ufe0f\ufeff\u{e0100}-\u{e01ef}]/gu;
// a joiner is allowed after a virama, and a non-joiner also between letters that join
const virama = '[\\u094d\\u09cd\\u0a4d\\u0acd\\u0b4d\\u0bcd\\u0c4d\\u0ccd\\u0d4d\\u0dca\\u0e3a\\u0eba\\u0f84\\u1039\\u103a\\u1714\\u1734\\u17d2]';
const strayJoiner = new RegExp(`(?<!${virama})\\u200d|(?<!${virama}|[\\p{Script=Arabic}\\p{Script=Syriac}]\\p{M}*)\\u200c`, 'u');
const hiddenDot = /[\u2024-\u2026\u2488-\u249b\ufe19\ufe30\ufe52\u{1f100}]/u; // compatibility forms with a full stop in them
/** Mapping step: case folding, compatibility forms, ideographic full stops. */
const mapHost = (s) => s.replace(ignored, '').normalize('NFKC').replace(/\u03a3/g, '\u03c3').toLowerCase().replace(/[\u3002\uff0e\uff61]/g, '.').normalize('NFKC');
function validLabel(l) {
  return l === l.normalize('NFC') && !strayJoiner.test(l) && !isMark.test(l) && !/[\u0000-\u002c\u002f\u003a-\u0060\u007b-\u00a0\p{Cn}\p{Co}\p{Cs}\u200e\u200f\u2028-\u202f\u2061-\u206f\ufffc\ufffd]/u.test(l.replace(/[\x00-\x7f]/g, '')) && l === mapHost(l);
}
/** ASCII form of a host, or undefined when a label is invalid. */
function toASCII(host) {
  if (hiddenDot.test(host)) return undefined;
  const out = [];
  for (const label of mapHost(host).split('.')) {
    if (label.startsWith('xn--')) {
      let u;
      try { u = decode(label.slice(4)); } catch { return undefined; }
      if (u === '' || !/[^\x00-\x7f]/.test(u) || !validLabel(u) || `xn--${encode(u)}` !== label) return undefined;
      out.push(label);
    } else if (/[^\x00-\x7f]/.test(label)) {
      if (!validLabel(label)) return undefined;
      out.push(`xn--${encode(label)}`);
    } else out.push(label);
  }
  return out.join('.');
}
const toUnicode = (host) => host.split('.').map((l) => { if (!/^xn--/i.test(l)) return l; try { return decode(l.slice(4).toLowerCase()); } catch { return l; } }).join('.');
module.exports = { encode, decode, toASCII, toUnicode };
