'use strict';
const { codes: { ERR_INVALID_URI } } = require('internal/errors');
const QueryString = module.exports = { unescapeBuffer, unescape: qsUnescape, escape: qsEscape, stringify, encode: stringify, parse, decode: parse };

const hexVal = (c) => (c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1);
const { indexOf } = String.prototype;
/** Percent-decodes to bytes, leaving malformed escapes alone. */
function unescapeBuffer(s, decodeSpaces) {
  if (indexOf.call(s, '%') === -1 && !(decodeSpaces && indexOf.call(s, '+') !== -1)) return Buffer.from(s, 'latin1');
  const out = Buffer.allocUnsafe(s.length);
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c === 43 && decodeSpaces) c = 32;
    else if (c === 37 && i + 2 < s.length) {
      const hi = hexVal(s.charCodeAt(i + 1)), lo = hexVal(s.charCodeAt(i + 2));
      if (hi >= 0 && lo >= 0) { c = hi * 16 + lo; i += 2; }
    }
    out[n++] = c;
  }
  return n === s.length ? out : out.slice(0, n);
}
function qsUnescape(s, decodeSpaces) { try { return decodeURIComponent(s); } catch { return QueryString.unescapeBuffer(s, decodeSpaces).toString(); } }
const plain = new Uint8Array(128);
for (const c of "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.!~*'()") plain[c.charCodeAt(0)] = 1;
function qsEscape(str) {
  if (typeof str !== 'string') { if (typeof str === 'object') str = String(str); else str += ''; }
  let i = 0;
  while (i < str.length && plain[str.charCodeAt(i)] === 1) i++;
  if (i === str.length) return str;
  try { return encodeURIComponent(str); } catch { /* it has halves of characters */ }
  // Node takes the unit after any surrogate for its other half, whatever it is
  str = str.replace(/[\ud800-\udfff]([^]?)/g, (pair, low) => { if (low === '') throw new ERR_INVALID_URI(); return String.fromCodePoint(65536 + (((pair.charCodeAt(0) & 0x3ff) << 10) | (low.charCodeAt(0) & 0x3ff))); });
  return encodeURIComponent(str);
}
function primitive(v) {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' && Number.isFinite(v)) return `${v}`;
  if (typeof v === 'bigint') return `${v}`;
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  return '';
}
function stringify(obj, sep, eq, options) {
  sep ||= '&';
  eq ||= '=';
  const encode = typeof options?.encodeURIComponent === 'function' ? options.encodeURIComponent : QueryString.escape;
  if (obj === null || typeof obj !== 'object') return '';
  const custom = encode !== qsEscape; // one that the program gave sees empty texts, too
  const conv = (v) => {
    if (!custom && typeof v === 'number' && v > -1e21 && v < 1e21) return `${v}`; // nothing in it is escaped
    const s = primitive(v);
    return custom || s !== '' ? encode(s) : '';
  };
  const keys = Object.keys(obj);
  let out = '';
  for (let i = 0; i < keys.length; i++) {
    const value = obj[keys[i]], ks = encode(keys[i]);
    if (!Array.isArray(value)) out += `${out === '' ? '' : sep}${ks}${eq}${conv(value)}`;
    else for (let k = 0; k < value.length; k++) out += `${out === '' ? '' : sep}${ks}${eq}${conv(value[k])}`;
  }
  return out;
}
function parse(qs, sep, eq, options) {
  const obj = { __proto__: null };
  if (typeof qs !== 'string' || qs.length === 0) return obj;
  sep = sep ? String(sep) : '&';
  eq = eq ? String(eq) : '=';
  let max = 1000;
  if (options && typeof options.maxKeys === 'number') max = options.maxKeys;
  const decode = typeof options?.decodeURIComponent === 'function' ? options.decodeURIComponent : QueryString.unescape;
  const custom = decode !== qsUnescape, asIs = !custom && !qs.includes('%') && !qs.includes('+');
  const dec = (s) => {
    if (asIs || s.length === 0) return s;
    if (s.includes('+')) s = s.replaceAll('+', custom ? '%20' : ' ');
    if (!custom && !(s.includes('%') && /%[0-9a-f]{2}/i.test(s))) return s;
    try { return decode(s); } catch { return QueryString.unescape(s, true); }
  };
  let equals = -1; // the first `eq` from here on: looked for again only behind it, as there may be many pairs without one
  // (an empty pair counts, too)
  for (let from = 0, count = 0; from <= qs.length && (!(max > 0) || count !== max); count++) {
    let to = sep === '' ? -1 : qs.indexOf(sep, from); // (an empty one is `[]`, which separates nothing)
    if (to === -1) to = qs.length;
    const start = from;
    from = to + (sep.length || 1);
    if (start === to) continue;
    if (equals < start) { equals = qs.indexOf(eq, start); if (equals === -1) equals = Infinity; }
    const none = equals + eq.length > to;
    const key = dec(qs.slice(start, none ? to : equals)), value = none ? '' : dec(qs.slice(equals + eq.length, to));
    const cur = obj[key];
    if (cur === undefined) obj[key] = value;
    else if (Array.isArray(cur)) cur.push(value);
    else obj[key] = [cur, value];
  }
  return obj;
}
