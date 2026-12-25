'use strict';
// Punycode (RFC 3492) and the older domain helpers built on it.
if (!process.noDeprecation && !require('internal/util').isInsideNodeModules?.()) {
  process.emitWarning('The `punycode` module is deprecated. Please use a userland alternative instead.', 'DeprecationWarning', 'DEP0040');
}
const base = 36, tMin = 1, tMax = 26, skew = 38, damp = 700, initialBias = 72, initialN = 128, maxInt = 2147483647;
const errors = { 'overflow': 'Overflow: input needs wider integers to process', 'not-basic': 'Illegal input >= 0x80 (not a basic code point)', 'invalid-input': 'Invalid input' };
const fail = (type) => { throw new RangeError(errors[type]); };

function adapt(delta, points, first) {
  delta = first ? Math.floor(delta / damp) : delta >> 1;
  delta += Math.floor(delta / points);
  let k = 0;
  for (; delta > ((base - tMin) * tMax) >> 1; k += base) delta = Math.floor(delta / (base - tMin));
  return Math.floor(k + (base - tMin + 1) * delta / (delta + skew));
}
const threshold = (k, bias) => (k <= bias ? tMin : k >= bias + tMax ? tMax : k - bias);
const digitChar = (d) => String.fromCharCode(d + (d < 26 ? 97 : 22));
function digitValue(c) {
  if (c >= 48 && c < 58) return 26 + (c - 48);
  if (c >= 65 && c < 91) return c - 65;
  if (c >= 97 && c < 123) return c - 97;
  return base;
}

const ucs2 = {
  decode(string) {
    const out = [];
    for (let i = 0; i < string.length; i++) {
      const c = string.codePointAt(i);
      out.push(c);
      if (c > 0xffff) i++;
    }
    return out;
  },
  encode: (points) => String.fromCodePoint(...points),
};

function decode(input) {
  const out = [];
  const split = Math.max(0, input.lastIndexOf('-'));
  for (let j = 0; j < split; j++) {
    if (input.charCodeAt(j) >= 0x80) fail('not-basic');
    out.push(input.charCodeAt(j));
  }
  let n = initialN, i = 0, bias = initialBias;
  for (let index = split > 0 ? split + 1 : 0; index < input.length;) {
    const old = i;
    for (let w = 1, k = base; ; k += base) {
      if (index >= input.length) fail('invalid-input');
      const digit = digitValue(input.charCodeAt(index++));
      if (digit >= base) fail('invalid-input');
      if (digit > Math.floor((maxInt - i) / w)) fail('overflow');
      i += digit * w;
      const t = threshold(k, bias);
      if (digit < t) break;
      if (w > Math.floor(maxInt / (base - t))) fail('overflow');
      w *= base - t;
    }
    const length = out.length + 1;
    bias = adapt(i - old, length, old === 0);
    if (Math.floor(i / length) > maxInt - n) fail('overflow');
    n += Math.floor(i / length);
    i %= length;
    out.splice(i++, 0, n);
  }
  return String.fromCodePoint(...out);
}

function encode(input) {
  const points = ucs2.decode(input);
  let out = points.filter((c) => c < 0x80).map((c) => String.fromCharCode(c)).join('');
  const basic = out.length;
  let handled = basic, n = initialN, delta = 0, bias = initialBias;
  if (basic) out += '-';
  while (handled < points.length) {
    let m = maxInt;
    for (const c of points) if (c >= n && c < m) m = c;
    if (m - n > Math.floor((maxInt - delta) / (handled + 1))) fail('overflow');
    delta += (m - n) * (handled + 1);
    n = m;
    for (const c of points) {
      if (c < n && ++delta > maxInt) fail('overflow');
      if (c !== n) continue;
      let q = delta;
      for (let k = base; ; k += base) {
        const t = threshold(k, bias);
        if (q < t) break;
        out += digitChar(t + (q - t) % (base - t));
        q = Math.floor((q - t) / (base - t));
      }
      out += digitChar(q);
      bias = adapt(delta, handled + 1, handled === basic);
      delta = 0;
      handled++;
    }
    delta++;
    n++;
  }
  return out;
}

function mapDomain(domain, callback) {
  const parts = domain.split('@');
  let local = '';
  if (parts.length > 1) { local = `${parts[0]}@`; domain = parts[1]; }
  return local + domain.replace(/[\x2E\u3002\uFF0E\uFF61]/g, '.').split('.').map(callback).join('.');
}
const toUnicode = (input) => mapDomain(input, (s) => (s.startsWith('xn--') ? decode(s.slice(4).toLowerCase()) : s));
const toASCII = (input) => mapDomain(input, (s) => (/[^\0-\x7F]/.test(s) ? `xn--${encode(s)}` : s));
module.exports = { version: '2.1.0', ucs2, decode, encode, toASCII, toUnicode };
