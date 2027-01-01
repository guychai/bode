'use strict';
// The WHATWG URL Standard: parser, URL and URLSearchParams, and file URL conversion.
const { codes: { ERR_ARG_NOT_ITERABLE, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_INVALID_FILE_URL_HOST, ERR_INVALID_FILE_URL_PATH, ERR_INVALID_THIS, ERR_INVALID_TUPLE, ERR_INVALID_URL, ERR_INVALID_URL_SCHEME, ERR_MISSING_ARGS } } = require('internal/errors');
const { customInspectSymbol: inspectCustom, kEnumerableProperty, toUSVString, trimOf } = require('internal/util');
const { validateFunction, validateString, validateObject } = require('internal/validators');
const { markClass } = require('internal/worker/js_transferable');
const path = require('path');
const { toASCII, toUnicode } = require('internal/idna');

const kControls = String.fromCharCode(...Array(33).keys()); // up to the space
const special = { '__proto__': null, 'http:': '80', 'https:': '443', 'ws:': '80', 'wss:': '443', 'ftp:': '21', 'file:': '' };

// ---- percent encoding

const table = (chars, from) => {
  const t = from ? from.slice() : new Uint8Array(128).fill(0);
  if (!from) { for (let i = 0; i < 32; i++) t[i] = 1; t[127] = 1; }
  for (const c of chars) t[c.charCodeAt(0)] = 1;
  return t;
};
const C0 = table('');
const fragmentSet = table(' "<>`', C0);
const querySet = table(' "#<>', C0);
const specialQuerySet = table("'", querySet);
const pathSet = table('?`{}^', querySet);
const userinfoSet = table('/:;=@[\\]|', pathSet);
const HEX = '0123456789ABCDEF';
const pct = (b) => `%${HEX[b >> 4]}${HEX[b & 15]}`;
function percentEncode(s, set) {
  let from = 0;
  const out = []; // joined at the end: a string that grows piece by piece is copied each time
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 128 && !set[c]) continue;
    if (from < i) out.push(s.slice(from, i));
    if (c < 128) out.push(pct(c));
    else {
      let end = i + 1;
      while (end < s.length && s.charCodeAt(end) >= 128) end++;
      for (const b of new Uint8Array(sys.encode(s.slice(i, end).toWellFormed(), 0))) out.push(pct(b));
      i = end - 1;
    }
    from = i + 1;
  }
  if (from === 0) return s;
  out.push(s.slice(from));
  return out.join('');
}
const hexDigit = (c) => (c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1);
const ASCII = Array.from({ length: 128 }, (_, i) => String.fromCharCode(i));
function percentDecode(s) {
  let at = s.indexOf('%');
  if (at === -1) return s;
  // characters of ASCII go one by one, all others by way of the bytes
  let out = '', from = 0;
  for (; at !== -1 && at + 2 < s.length; at = s.indexOf('%', at)) {
    const hi = hexDigit(s.charCodeAt(at + 1)), lo = hexDigit(s.charCodeAt(at + 2));
    if (hi < 0 || lo < 0) { at++; continue; }
    if (hi > 7) return decodeBytes(s);
    out += s.slice(from, at) + ASCII[hi * 16 + lo];
    from = at += 3;
  }
  return from === 0 ? s : out + s.slice(from);
}
function decodeBytes(s) { const bytes = bytesOf(s); return sys.decode(bytes, 0, 0, bytes.length); }
/** The bytes of a text with its escapes taken back. */
function bytesOf(s) {
  const src = new Uint8Array(sys.encode(s, 0));
  const out = new Uint8Array(src.length);
  let n = 0;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === 37 && i + 2 < src.length) {
      const hi = hexDigit(src[i + 1]), lo = hexDigit(src[i + 2]);
      if (hi >= 0 && lo >= 0) { out[n++] = hi * 16 + lo; i += 2; continue; }
    }
    out[n++] = c;
  }
  return n === out.length ? out : out.subarray(0, n);
}

// ---- hosts

function parseIPv4Number(s) {
  if (s === '') return NaN;
  let radix = 10;
  if (/^0[xX]/.test(s)) { s = s.slice(2); radix = 16; } else if (s.length > 1 && s[0] === '0') { s = s.slice(1); radix = 8; }
  if (s === '') return 0;
  if (!(radix === 10 ? /^[0-9]+$/ : radix === 16 ? /^[0-9a-fA-F]+$/ : /^[0-7]+$/).test(s)) return NaN;
  return parseInt(s, radix);
}
function endsInNumber(host) {
  const end = host.endsWith('.') ? host.length - 1 : host.length, last = host.slice(end === 0 ? 0 : host.lastIndexOf('.', end - 1) + 1, end);
  return /^[0-9]+$/.test(last) || (/^0[xX][0-9a-fA-F]*$/.test(last));
}
function parseIPv4(host) {
  const parts = host.split('.');
  if (parts.at(-1) === '' && parts.length > 1) parts.pop();
  if (parts.length > 4) return undefined;
  const nums = parts.map(parseIPv4Number);
  if (nums.some(Number.isNaN)) return undefined;
  for (let i = 0; i < nums.length - 1; i++) if (nums[i] > 255) return undefined;
  if (nums.at(-1) >= 256 ** (5 - nums.length)) return undefined;
  let ip = nums.at(-1);
  for (let i = 0; i < nums.length - 1; i++) ip += nums[i] * 256 ** (3 - i);
  return [ip / 16777216, ip / 65536, ip / 256, ip].map((x) => Math.floor(x) % 256).join('.');
}
function parseIPv6(input) {
  const address = [0, 0, 0, 0, 0, 0, 0, 0];
  let piece = 0, compress = null, p = 0;
  if (input[p] === ':') { if (input[p + 1] !== ':') return undefined; p += 2; compress = ++piece; }
  while (p < input.length) {
    if (piece === 8) return undefined;
    if (input[p] === ':') { if (compress !== null) return undefined; p++; compress = ++piece; continue; }
    let value = 0, length = 0;
    while (length < 4 && /[0-9a-fA-F]/.test(input[p] ?? '')) { value = value * 16 + parseInt(input[p], 16); p++; length++; }
    if (input[p] === '.') {
      if (length === 0) return undefined;
      p -= length;
      if (piece > 6) return undefined;
      let seen = 0;
      while (p < input.length) {
        let v = null;
        if (seen > 0) { if (input[p] === '.' && seen < 4) p++; else return undefined; }
        if (!/[0-9]/.test(input[p] ?? '')) return undefined;
        while (/[0-9]/.test(input[p] ?? '')) {
          const d = +input[p];
          if (v === null) v = d; else if (v === 0) return undefined; else v = v * 10 + d;
          if (v > 255) return undefined;
          p++;
        }
        address[piece] = address[piece] * 256 + v;
        seen++;
        if (seen === 2 || seen === 4) piece++;
      }
      if (seen !== 4) return undefined;
      break;
    } else if (input[p] === ':') { p++; if (p >= input.length) return undefined; } else if (p < input.length) return undefined;
    address[piece++] = value;
  }
  if (compress !== null) {
    let swaps = piece - compress;
    piece = 7;
    while (piece !== 0 && swaps > 0) { const o = compress + swaps - 1; [address[piece], address[o]] = [address[o], address[piece]]; piece--; swaps--; }
  } else if (piece !== 8) return undefined;
  // serialise, compressing the longest run of zeros
  let best = -1, bestLen = 1;
  for (let i = 0; i < 8; i++) { let j = i; while (j < 8 && address[j] === 0) j++; if (j - i > bestLen) { best = i; bestLen = j - i; } if (j > i) i = j; }
  let out = '';
  for (let i = 0; i < 8; i++) {
    if (i === best) { out += i === 0 ? '::' : ':'; i += bestLen - 1; continue; }
    out += address[i].toString(16);
    if (i !== 7) out += ':';
  }
  return `[${out}]`;
}
const forbiddenHost = /[\u0000\t\n\r #/:<>?@[\\\]^|]/;
const forbiddenDomain = /[\u0000-\u0020#%/:<>?@[\\\]^|\u007f]/;
/** Serialised host, or undefined for failure. */
function parseHost(input, isSpecial) {
  if (input[0] === '[') return input.at(-1) === ']' ? parseIPv6(input.slice(1, -1)) : undefined;
  if (!isSpecial) return forbiddenHost.test(input) ? undefined : percentEncode(input, C0);
  let domain = percentDecode(input);
  if (/[^\x00-\x7f]/.test(domain)) { domain = toASCII(domain); if (domain === undefined) return undefined; } else domain = domain.toLowerCase();
  if (domain === '' || forbiddenDomain.test(domain)) return undefined;
  if (endsInNumber(domain)) return parseIPv4(domain);
  return domain;
}

// ---- the basic URL parser

const isAlpha = (c) => (c >= 97 && c <= 122) || (c >= 65 && c <= 90);
const winLetter = /^[a-zA-Z][:|]$/;
const startsWithWinLetter = (s, p) => p + 1 < s.length && isAlpha(s.charCodeAt(p)) && (s[p + 1] === ':' || s[p + 1] === '|') && (p + 2 === s.length || '/\\?#'.includes(s[p + 2]));
function shorten(u) {
  if (u.scheme === 'file:' && u.path.length === 1 && /^[a-zA-Z]:$/.test(u.path[0])) return;
  u.path.pop();
}
const fresh = () => ({ scheme: '', username: '', password: '', host: null, port: '', path: [], text: null, opaque: false, query: null, fragment: null });
/** The path as a list of its segments. A plain one is kept as `text`, with its slashes, until somebody needs that. */
function listed(u) {
  if (u.text !== null) { u.path = u.text.slice(1).split('/'); u.text = null; }
  return u;
}

// Most URLs need nothing encoded or resolved, and one match tells: a plain host whose last label does not
// start with a digit (which could be an address), and a path without segments that begin with a `%` (which could be a dot).
// What does not match is not wrong, but left to the parser.
const tail = String.raw`((?:\/(?!\.{0,1}%)[!$-.0-;=@-\]_a-z|~]*)*)(?:\?([!$-&(-;=?-~]*))?(?:#([!#-;=?-_a-~]*))?$`;
const plainURL = new RegExp(String.raw`^(https?:|wss?:|ftp:)\/\/(?:([!$&-.0-9A-Z_a-z~%]*)(?::([!$&-.0-9A-Z_a-z~%]*))?@)?((?:[a-z0-9_-]+\.)*[a-z_-][a-z0-9_-]*)(?::([0-9]{1,5}))?${tail}`);
const plainFile = /^file:\/\/((?:\/(?![.%])[!$-.0-9;=@-\]_a-z~]*)+)$/;
const plainPath = new RegExp(`^${tail}`);
/** Begins with the name of a segment: nothing that could be a scheme, and not only a query. */
const relative = /^[^\u0000-\u0020:/\\?#]+(?:[/?#]|$)/;
// Of these even the text stays what it was, and the parts are only looked for when they are asked for. Ports are left
// to the parser unless they have four digits, as no scheme has such a port. `simple` ones may lack the path.
const authority = String.raw`^(?:https?|wss?|ftp):\/\/(?:(?!xn--)[a-z0-9_-]+\.)*(?!xn--)[a-z_-][a-z0-9_-]*(?::[1-9][0-9]{3})?`, segment = String.raw`(?:\/(?![.%])[!$-.0-;=@-[\]_a-z|~]*)`, after = String.raw`(?:\?[!$-&(-;=?-~]*)?(?:#[!#-;=?-_a-~]*)?$`;
const asWritten = new RegExp(`${authority}${segment}+${after}`), simple = new RegExp(`${authority}${segment}*${after}`);
/** The parts of a `simple` URL. */
function cut(input) {
  const start = input.indexOf(':') + 3, hash = input.indexOf('#', start), end = hash === -1 ? input.length : hash;
  let mark = input.indexOf('?', start), slash = input.indexOf('/', start), colon = input.indexOf(':', start);
  if (mark === -1 || mark > end) mark = end;
  if (slash === -1 || slash > mark) slash = mark;
  if (colon === -1 || colon > slash) colon = slash;
  return {
    scheme: input.slice(0, start - 2), username: '', password: '', host: input.slice(start, colon), port: colon === slash ? '' : input.slice(colon + 1, slash),
    path: [], text: slash === mark ? '/' : input.slice(slash, mark), opaque: false, query: mark === end ? null : input.slice(mark + 1, end), fragment: hash === -1 ? null : input.slice(hash + 1),
  };
}
/** The path of one of these expressions without its segments `.` and `..`. */
const resolved = (path) => (path === '' ? '/' : path.includes('/.') ? sys.urlPath('', path.slice(1), true, false) : path);
function parsePlain(input, base) {
  if (simple.test(input)) return cut(input);
  let m;
  const first = input.charCodeAt(0);
  if (first === 47 || (base !== undefined && relative.test(input))) {
    if (base === undefined || base.host === null || base.scheme === 'file:' || !(base.scheme in special) || input.charCodeAt(1) === 47) return undefined;
    if (first !== 47) { const path = serializePath(base); input = path.slice(0, path.lastIndexOf('/') + 1) + input; }
    m = plainPath.exec(input);
    if (m === null || m[1].includes('\\')) return undefined;
    return { scheme: base.scheme, username: base.username, password: base.password, host: base.host, port: base.port, path: [], text: resolved(m[1]), opaque: false, query: m[2] ?? null, fragment: m[3] ?? null };
  }
  m = plainURL.exec(input);
  if (m === null) {
    m = plainFile.exec(input);
    if (m === null || m[1].includes('\\')) return undefined;
    return { scheme: 'file:', username: '', password: '', host: '', port: '', path: [], text: m[1], opaque: false, query: null, fragment: null };
  }
  const { 1: scheme, 4: host, 6: path } = m;
  let port = '';
  if (m[5] !== undefined) {
    if (+m[5] > 65535) return undefined;
    port = `${+m[5]}`;
    if (port === special[scheme]) port = '';
  }
  if (host.includes('xn--') || path.includes('\\')) return undefined;
  return { scheme, username: m[2] ?? '', password: m[3] ?? '', host, port, path: [], text: resolved(path), opaque: false, query: m[7] ?? null, fragment: m[8] ?? null };
}

// Where a part of a URL ends: in one step, as some are long. Those of the special schemes know `\` too.
const authorityEnd = [/[/?#]/g, /[/?#\\]/g], hostEnd = [/[/?#:[\]]/g, /[/?#\\:[\]]/g], opaqueEnd = /[?#]/g;
function until(end, input, from) {
  end.lastIndex = from;
  return end.test(input) ? end.lastIndex - 1 : input.length;
}

/** Parses `input`; undefined on failure. With `override`, updates `url` for a setter. */
function basicParse(input, base, url, override) {
  if (!url) {
    const plain = parsePlain(input, base);
    if (plain !== undefined) return plain;
    if (base !== undefined) listed(base);
    url = fresh();
    input = trimOf(input, kControls);
  } else listed(url);
  if (/[\t\n\r]/.test(input)) input = input.replace(/[\t\n\r]/g, '');
  input = input.toWellFormed();
  let st = override || 'scheme start';
  let buffer = '', atSeen = false, inBrackets = false, tokenSeen = false;
  const isSpecial = () => url.scheme in special;
  const n = input.length;
  for (let p = 0; ; p++) {
    const c = p < n ? input[p] : undefined;
    switch (st) {
      case 'scheme start':
        if (c !== undefined && isAlpha(c.charCodeAt(0))) { buffer += c.toLowerCase(); st = 'scheme'; } else if (!override) { st = 'no scheme'; p--; } else return undefined;
        break;
      case 'scheme':
        if (c !== undefined && /[A-Za-z0-9+\-.]/.test(c)) buffer += c.toLowerCase();
        else if (c === ':') {
          const scheme = `${buffer}:`;
          if (override) {
            if ((url.scheme in special) !== (scheme in special)) return url;
            if ((url.username !== '' || url.password !== '' || url.port !== '') && scheme === 'file:') return url;
            if (url.scheme === 'file:' && url.host === '') return url;
          }
          url.scheme = scheme;
          if (override) { if (url.port === special[scheme]) url.port = ''; return url; }
          buffer = '';
          if (scheme === 'file:') st = 'file';
          else if (isSpecial() && base && base.scheme === scheme) st = 'special relative or authority';
          else if (isSpecial()) st = 'special authority slashes';
          else if (input[p + 1] === '/') { st = 'path or authority'; p++; } else { url.path = ''; url.opaque = true; st = 'opaque path'; }
        } else if (!override) { buffer = ''; st = 'no scheme'; p = -1; } else return undefined;
        break;
      case 'no scheme':
        if (!base || (base.opaque && c !== '#')) return undefined;
        if (base.opaque && c === '#') { Object.assign(url, { scheme: base.scheme, path: base.path, opaque: true, query: base.query, fragment: '' }); st = 'fragment'; } else if (base.scheme !== 'file:') { st = 'relative'; p--; } else { st = 'file'; p--; }
        break;
      case 'special relative or authority':
        if (c === '/' && input[p + 1] === '/') { st = 'special authority ignore slashes'; p++; } else { st = 'relative'; p--; }
        break;
      case 'path or authority':
        if (c === '/') st = 'authority'; else { st = 'path'; p--; }
        break;
      case 'relative':
        url.scheme = base.scheme;
        if (c === '/') st = 'relative slash';
        else if (isSpecial() && c === '\\') st = 'relative slash';
        else {
          Object.assign(url, { username: base.username, password: base.password, host: base.host, port: base.port, path: base.path.slice(), query: base.query });
          if (c === '?') { url.query = ''; st = 'query'; } else if (c === '#') { url.fragment = ''; st = 'fragment'; } else if (c !== undefined) { url.query = null; shorten(url); st = 'path'; p--; }
        }
        break;
      case 'relative slash':
        if (isSpecial() && (c === '/' || c === '\\')) st = 'special authority ignore slashes';
        else if (c === '/') st = 'authority';
        else { Object.assign(url, { username: base.username, password: base.password, host: base.host, port: base.port }); st = 'path'; p--; }
        break;
      case 'special authority slashes':
        if (c === '/' && input[p + 1] === '/') { st = 'special authority ignore slashes'; p++; } else { st = 'special authority ignore slashes'; p--; }
        break;
      case 'special authority ignore slashes':
        if (c !== '/' && c !== '\\') { st = 'authority'; p--; }
        break;
      case 'authority': {
        // everything up to the end of the authority at once
        const auth = input.slice(p, until(authorityEnd[+isSpecial()], input, p));
        const at = auth.lastIndexOf('@');
        if (at !== -1) {
          atSeen = true;
          const cred = auth.slice(0, at);
          const colon = cred.indexOf(':');
          tokenSeen = colon !== -1;
          url.username = percentEncode(tokenSeen ? cred.slice(0, colon) : cred, userinfoSet);
          url.password = tokenSeen ? percentEncode(cred.slice(colon + 1), userinfoSet) : '';
          if (at === auth.length - 1) return undefined;
        }
        p += at + 1 - 1;
        st = 'host';
        break;
      }
      case 'host': case 'hostname':
        if (override && url.scheme === 'file:') { p--; st = 'file host'; } else if (c === ':' && !inBrackets) {
          if (buffer === '') return undefined;
          if (override === 'hostname') return undefined;
          const host = parseHost(buffer, isSpecial());
          if (host === undefined) return undefined;
          url.host = host; buffer = ''; st = 'port';
        } else if (c === undefined || c === '/' || c === '?' || c === '#' || (isSpecial() && c === '\\')) {
          p--;
          if (isSpecial() && buffer === '') return undefined;
          if (override && buffer === '' && (url.username !== '' || url.password !== '' || url.port !== '')) return undefined;
          const host = parseHost(buffer, isSpecial());
          if (host === undefined) return undefined;
          url.host = host; buffer = ''; st = 'path start';
          if (override) return url;
        } else { if (c === '[') inBrackets = true; if (c === ']') inBrackets = false; const end = Math.max(p + 1, until(hostEnd[+isSpecial()], input, p)); buffer += input.slice(p, end); p = end - 1; }
        break;
      case 'port':
        if (c !== undefined && c >= '0' && c <= '9') buffer += c;
        else if (c === undefined || c === '/' || c === '?' || c === '#' || (isSpecial() && c === '\\') || override) {
          if (buffer !== '') {
            const port = parseInt(buffer, 10);
            if (port > 65535) return undefined;
            url.port = `${port}` === special[url.scheme] ? '' : `${port}`;
            buffer = '';
            if (override) return url;
          }
          if (override) return undefined;
          st = 'path start'; p--;
        } else return undefined;
        break;
      case 'file':
        url.scheme = 'file:';
        url.host = '';
        if (c === '/' || c === '\\') st = 'file slash';
        else if (base && base.scheme === 'file:') {
          Object.assign(url, { host: base.host, path: base.path.slice(), query: base.query });
          if (c === '?') { url.query = ''; st = 'query'; } else if (c === '#') { url.fragment = ''; st = 'fragment'; } else if (c !== undefined) {
            url.query = null;
            if (!startsWithWinLetter(input, p)) shorten(url); else url.path = [];
            st = 'path'; p--;
          }
        } else { st = 'path'; p--; }
        break;
      case 'file slash':
        if (c === '/' || c === '\\') st = 'file host';
        else {
          if (base && base.scheme === 'file:') {
            url.host = base.host;
            if (!startsWithWinLetter(input, p) && base.path.length > 0 && /^[a-zA-Z]:$/.test(base.path[0])) url.path.push(base.path[0]);
          }
          st = 'path'; p--;
        }
        break;
      case 'file host':
        if (c === undefined || c === '/' || c === '\\' || c === '?' || c === '#') {
          p--;
          if (!override && winLetter.test(buffer)) { p -= buffer.length; buffer = ''; st = 'path'; } // a drive, not a host
          else if (buffer === '') { url.host = ''; if (override) return url; st = 'path start'; } else {
            let host = parseHost(buffer, isSpecial());
            if (host === undefined) return undefined;
            if (host === 'localhost') host = '';
            url.host = host;
            if (override) return url;
            buffer = ''; st = 'path start';
          }
        } else buffer += c;
        break;
      case 'path start':
        if (isSpecial()) { st = 'path'; if (c !== '/' && c !== '\\') p--; } else if (!override && c === '?') { url.query = ''; st = 'query'; } else if (!override && c === '#') { url.fragment = ''; st = 'fragment'; } else if (c !== undefined) { st = 'path'; if (c !== '/') p--; } else if (override && url.host === null) url.path.push('');
        break;
      case 'path': {
        const end = override ? n : until(opaqueEnd, input, p);
        const path = sys.urlPath(serializePath(url), input.slice(p, end), isSpecial(), url.scheme === 'file:');
        // (an empty one is a list without segments)
        url.path = [];
        url.text = path === '' ? null : path;
        p = end;
        if (end === n) return url;
        if (input[end] === '?') { url.query = ''; st = 'query'; } else { url.fragment = ''; st = 'fragment'; }
        break;
      }
      case 'opaque path': {
        const end = until(opaqueEnd, input, p);
        url.path = percentEncode(input.slice(p, end), C0);
        if (end < n && url.path.endsWith(' ')) url.path = `${url.path.slice(0, -1)}%20`;
        p = end;
        if (input[end] === '?') { url.query = ''; st = 'query'; } else if (input[end] === '#') { url.fragment = ''; st = 'fragment'; } else return url;
        break;
      }
      case 'query': {
        const hash = override ? -1 : input.indexOf('#', p), end = hash === -1 ? n : hash;
        url.query += percentEncode(input.slice(p, end), isSpecial() ? specialQuerySet : querySet);
        p = end;
        if (end < n) { url.fragment = ''; st = 'fragment'; } else return url;
        break;
      }
      case 'fragment':
        url.fragment += percentEncode(input.slice(p), fragmentSet);
        return url;
      default: throw new Error(st);
    }
    if (c === undefined && p >= n) return url;
  }
}
const serializePath = (u) => (u.text !== null ? u.text : u.opaque ? u.path : u.path.length === 0 ? '' : `/${u.path.join('/')}`);
function serialize(u, noFragment) {
  let out = u.scheme;
  if (u.host !== null) {
    out += '//';
    if (u.username !== '' || u.password !== '') out += `${u.username}${u.password !== '' ? `:${u.password}` : ''}@`;
    out += u.host;
    if (u.port !== '') out += `:${u.port}`;
  } else if (!u.opaque && (u.text !== null ? u.text.startsWith('//') : u.path.length > 1 && u.path[0] === '')) out += '/.';
  out += serializePath(u);
  if (u.query !== null) out += `?${u.query}`;
  if (!noFragment && u.fragment !== null) out += `#${u.fragment}`;
  return out;
}

// ---- URLSearchParams

const formSet = (() => { const t = new Uint8Array(128).fill(1); for (const c of '*-._0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz') t[c.charCodeAt(0)] = 0; t[32] = 0; return t; })();
function formEncode(s) {
  let spaces = false;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (c >= 128 || formSet[c] !== 0) { s = percentEncode(s, formSet); spaces = spaces || s.includes(' ', i); break; } if (c === 32) spaces = true; }
  return spaces ? s.replaceAll(' ', '+') : s;
}
/** Takes the pairs out of the list that `keep` does not want, all in one walk. */
function keepPairs(list, keep) {
  let to = 0;
  for (let i = 0; i < list.length; i += 2) if (keep(i)) { list[to] = list[i]; list[to + 1] = list[i + 1]; to += 2; }
  list.length = to;
}
const serializeForm = (list) => { let out = ''; for (let i = 0; i < list.length; i += 2) out += `${i ? '&' : ''}${formEncode(list[i])}=${formEncode(list[i + 1])}`; return out; };
function formDecode(s) {
  if (s.includes('+')) s = s.replaceAll('+', ' ');
  if (!s.includes('%') || !/%[0-9A-Fa-f]{2}/.test(s)) return s;
  // a text with a wrong escape is read byte by byte as a whole: of each other character the low byte, as in Node
  try { return decodeURIComponent(s); } catch { return require('querystring').unescapeBuffer(s).toString(); }
}
function parseForm(s) {
  const list = [], n = s.length;
  for (let i = 0, eq = -1, end; i < n; i = end + 1) {
    end = s.indexOf('&', i);
    if (end === -1) end = n;
    if (end === i) continue;
    // looked for once, not in each part, when there is none
    if (eq < i) { eq = s.indexOf('=', i); if (eq === -1) eq = n; }
    if (eq < end) list.push(formDecode(s.slice(i, eq)), formDecode(s.slice(eq + 1, end))); else list.push(formDecode(s.slice(i, end)), '');
  }
  return list;
}
const { propertyIsEnumerable } = Object.prototype, isEnumerable = (o, key) => Reflect.apply(propertyIsEnumerable, o, [key]);
let listOf, attach;
class URLSearchParams {
  #list = [];
  #url = null;
  static { markClass((o) => #list in o); listOf = (p) => p.#list; attach = (p, url, list) => { p.#url = url; p.#list = list; }; }
  constructor(init = undefined) {
    if (init === undefined) return;
    if (init !== null && (typeof init === 'object' || typeof init === 'function')) {
      const method = init[Symbol.iterator];
      if (method === this[Symbol.iterator] && #list in init) this.#list = init.#list.slice();
      else if (method != null) {
        if (typeof method !== 'function') throw new ERR_ARG_NOT_ITERABLE('Query pairs');
        for (const pair of init) {
          if (pair == null) throw new ERR_INVALID_TUPLE('Each query pair', '[name, value]');
          if (Array.isArray(pair)) {
            if (pair.length !== 2) throw new ERR_INVALID_TUPLE('Each query pair', '[name, value]');
            this.#list.push(toUSVString(pair[0]), toUSVString(pair[1]));
          } else {
            if ((typeof pair !== 'object' && typeof pair !== 'function') || typeof pair[Symbol.iterator] !== 'function') throw new ERR_INVALID_TUPLE('Each query pair', '[name, value]');
            const items = [];
            for (const e of pair) items.push(toUSVString(e));
            if (items.length !== 2) throw new ERR_INVALID_TUPLE('Each query pair', '[name, value]');
            this.#list.push(...items);
          }
        }
      } else {
        // two keys can only be the same when one of them was no well-formed text
        const list = this.#list;
        let visited;
        for (const key of Reflect.ownKeys(init)) {
          if (!isEnumerable(init, key)) continue;
          const k = toUSVString(key), v = toUSVString(init[key]);
          if (visited === undefined && k !== key) { visited = new Map(); for (let i = 0; i < list.length; i += 2) visited.set(list[i], i + 1); }
          const at = visited?.get(k);
          if (at !== undefined) list[at] = v; else { list.push(k, v); visited?.set(k, list.length - 1); }
        }
      }
    } else {
      init = toUSVString(init);
      if (init[0] === '?') init = init.slice(1);
      this.#list = parseForm(init);
    }
  }
  static #check(o) { if (typeof o !== 'object' || o === null || !(#list in o)) throw new ERR_INVALID_THIS('URLSearchParams'); }
  #update() { if (this.#url) setQuery(this.#url, this.#list); }
  [inspectCustom](depth, ctx) {
    URLSearchParams.#check(this);
    if (typeof depth === 'number' && depth < 0) return ctx.stylize('[Object]', 'special');
    const { inspect } = require('internal/inspect');
    const inner = { ...ctx };
    if (depth !== null) inner.depth = depth - 1;
    const out = [];
    for (let i = 0; i < this.#list.length; i += 2) out.push(`${inspect(this.#list[i], inner)} => ${inspect(this.#list[i + 1], inner)}`);
    const length = out.reduce((a, b) => a + b.replace(/\u001b\[\d\d?m/g, '').length + 2, -2);
    if (length > ctx.breakLength) return `${this.constructor.name} {\n  ${out.join(',\n  ')} }`;
    return out.length ? `${this.constructor.name} { ${out.join(', ')} }` : `${this.constructor.name} {}`;
  }
  get size() { URLSearchParams.#check(this); return this.#list.length / 2; }
  append(name, value) {
    URLSearchParams.#check(this);
    if (arguments.length < 2) throw new ERR_MISSING_ARGS('name', 'value');
    this.#list.push(toUSVString(name), toUSVString(value));
    this.#update();
  }
  delete(name, value = undefined) {
    URLSearchParams.#check(this);
    if (arguments.length < 1) throw new ERR_MISSING_ARGS('name');
    name = toUSVString(name);
    if (value !== undefined) value = toUSVString(value);
    const l = this.#list;
    keepPairs(l, (i) => l[i] !== name || (value !== undefined && l[i + 1] !== value));
    this.#update();
  }
  get(name) {
    URLSearchParams.#check(this);
    if (arguments.length < 1) throw new ERR_MISSING_ARGS('name');
    name = toUSVString(name);
    for (let i = 0; i < this.#list.length; i += 2) if (this.#list[i] === name) return this.#list[i + 1];
    return null;
  }
  getAll(name) {
    URLSearchParams.#check(this);
    if (arguments.length < 1) throw new ERR_MISSING_ARGS('name');
    name = toUSVString(name);
    return this.#list.filter((_, i, l) => i % 2 === 1 && l[i - 1] === name);
  }
  has(name, value = undefined) {
    URLSearchParams.#check(this);
    if (arguments.length < 1) throw new ERR_MISSING_ARGS('name');
    name = toUSVString(name);
    if (value !== undefined) value = toUSVString(value);
    for (let i = 0; i < this.#list.length; i += 2) if (this.#list[i] === name && (value === undefined || this.#list[i + 1] === value)) return true;
    return false;
  }
  set(name, value) {
    URLSearchParams.#check(this);
    if (arguments.length < 2) throw new ERR_MISSING_ARGS('name', 'value');
    name = toUSVString(name); value = toUSVString(value);
    const l = this.#list;
    let found = false;
    keepPairs(l, (i) => {
      if (l[i] !== name) return true;
      if (found) return false;
      l[i + 1] = value;
      return found = true;
    });
    if (!found) l.push(name, value);
    this.#update();
  }
  sort() {
    URLSearchParams.#check(this);
    const pairs = [];
    for (let i = 0; i < this.#list.length; i += 2) pairs.push([this.#list[i], this.#list[i + 1]]);
    pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    for (let i = 0; i < pairs.length; i++) [this.#list[i * 2], this.#list[i * 2 + 1]] = pairs[i];
    this.#update();
  }
  entries() { URLSearchParams.#check(this); return createIterator(this, 2); }
  forEach(callback, thisArg = undefined) {
    URLSearchParams.#check(this);
    validateFunction(callback, 'callback');
    for (let i = 0; i < this.#list.length; i += 2) Reflect.apply(callback, thisArg, [this.#list[i + 1], this.#list[i], this]);
  }
  keys() { URLSearchParams.#check(this); return createIterator(this, 0); }
  values() { URLSearchParams.#check(this); return createIterator(this, 1); }
  toString() { URLSearchParams.#check(this); return serializeForm(this.#list); }
}
Object.defineProperties(URLSearchParams.prototype, {
  ...Object.fromEntries(['append', 'delete', 'get', 'getAll', 'has', 'set', 'sort', 'entries', 'forEach', 'keys', 'values', 'toString', 'size'].map((k) => [k, kEnumerableProperty])),
  [Symbol.toStringTag]: { __proto__: null, configurable: true, value: 'URLSearchParams' },
  [Symbol.iterator]: { __proto__: null, configurable: true, writable: true, value: URLSearchParams.prototype.entries },
});
let stateOf;
class Pairs {
  #params; #kind; #index = 0;
  static { stateOf = (o) => (o !== null && typeof o === 'object' && #params in o ? { params: o.#params, kind: o.#kind, index: o.#index } : undefined); }
  constructor(params, kind) { this.#params = params; this.#kind = kind; }
  next() {
    if (this === null || typeof this !== 'object' || !(#params in this)) throw new ERR_INVALID_THIS('URLSearchParamsIterator');
    const l = listOf(this.#params), i = this.#index;
    if (i >= l.length) return { value: undefined, done: true };
    this.#index = i + 2;
    return { value: this.#kind === 0 ? l[i] : this.#kind === 1 ? l[i + 1] : [l[i], l[i + 1]], done: false };
  }
}
const iterProto = Pairs.prototype;
delete iterProto.constructor;
Object.setPrototypeOf(iterProto, Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]())));
Object.defineProperties(iterProto, {
  [Symbol.toStringTag]: { __proto__: null, configurable: true, value: 'URLSearchParams Iterator' },
  next: kEnumerableProperty,
});
Object.defineProperty(iterProto, inspectCustom, { __proto__: null, enumerable: false, configurable: true, writable: true, value: function(depth, ctx) {
  const s = stateOf(this);
  if (s === undefined) throw new ERR_INVALID_THIS('URLSearchParamsIterator');
  if (typeof depth === 'number' && depth < 0) return ctx.stylize('[Object]', 'special');
  const { inspect } = require('internal/inspect');
  const inner = { ...ctx, depth: depth === null ? null : depth - 1 };
  const l = listOf(s.params), out = [];
  for (let i = s.index; i < l.length; i += 2) out.push(s.kind === 0 ? l[i] : s.kind === 1 ? l[i + 1] : [l[i], l[i + 1]]);
  const parts = out.map((o) => inspect(o, inner));
  const wide = inspect(out, inner).includes('\n');
  return `URLSearchParams Iterator {${wide ? '\n  ' : ' '}${parts.join(wide ? ',\n  ' : ', ')} }`;
} });
function createIterator(params, kind) { return new Pairs(params, kind); }

// ---- URL

let recordOf, setQuery;
/** Where the parts of a URL are; only for inspecting one with `showHidden`. */
class URLContext {
  constructor({ href, protocol, username, password, host, hostname, port, pathname, search, hash }) {
    const none = 0xffffffff, authority = href.startsWith('//', protocol.length) && !(pathname.startsWith('//') && href.length === protocol.length + pathname.length + search.length + hash.length);
    const start = protocol.length + (authority ? 2 : 0), userEnd = start + username.length, hostStart = userEnd + (password ? password.length + 1 : 0);
    this.href = href;
    this.protocol_end = protocol.length;
    this.username_end = userEnd;
    this.host_start = hostStart;
    this.host_end = hostStart + (username || password ? 1 : 0) + hostname.length;
    this.pathname_start = this.host_end + (host.length - hostname.length);
    this.search_start = search ? this.pathname_start + pathname.length : none;
    this.hash_start = hash ? href.length - hash.length : none;
    this.port = port ? +port : none;
    this.scheme_type = ['http:', '', 'https:', 'ws:', 'ftp:', 'wss:', 'file:'].indexOf(protocol);
    if (this.scheme_type === -1) this.scheme_type = 1;
  }
  get hasPort() { return this.port !== 0xffffffff; }
  get hasSearch() { return this.search_start !== 0xffffffff; }
  get hasHash() { return this.hash_start !== 0xffffffff; }
}
class URL {
  #u; #params = null; #href;
  static {
    markClass((o) => #u in o);
    recordOf = (o) => (o !== null && typeof o === 'object' && #u in o ? (o.#u ??= cut(o.#href)) : undefined); setQuery = (o, list) => { const q = serializeForm(list); o.#u.query = list.length ? q : null; o.#href = undefined; };
  }
  constructor(input, base = undefined) {
    if (arguments.length === 0) throw new ERR_MISSING_ARGS('url');
    input = `${input}`;
    if (base === undefined && asWritten.test(input)) { this.#href = input; return; }
    let b;
    if (base !== undefined) {
      const known = base?.toString === URL.prototype.toString ? recordOf(base) : undefined;
      b = known ?? basicParse(`${base}`);
      if (b === undefined) throw invalid(input, `${base}`);
    }
    const u = basicParse(input, b);
    if (u === undefined) throw invalid(input, base === undefined ? undefined : `${base}`);
    this.#u = u;
  }
  static #check(o) { if (typeof o !== 'object' || o === null || !(#u in o)) throw new TypeError('Cannot read private member #context from an object whose class did not declare it'); return (o.#u ??= cut(o.#href)); }
  /** `#u` is missing as long as nobody asked and `#href` is what was given. */
  static #href_(o) { if (typeof o !== 'object' || o === null || !(#u in o)) throw new TypeError('Receiver must be an instance of class URL'); return (o.#href ??= serialize(o.#u)); }
  static parse(input, base = undefined) {
    if (arguments.length === 0) throw new ERR_MISSING_ARGS('url');
    try { return new URL(input, base); } catch (e) { if (e.code === 'ERR_INVALID_URL') return null; throw e; }
  }
  static canParse(url, base = undefined) {
    if (arguments.length === 0) throw new ERR_MISSING_ARGS('url');
    let b;
    url = `${url}`;
    if (base === undefined && simple.test(url)) return true;
    if (base !== undefined) { b = basicParse(`${base}`); if (b === undefined) return false; }
    return basicParse(url, b) !== undefined;
  }
  static createObjectURL(obj) { return require('internal/blob').createObjectURL(obj); }
  static revokeObjectURL(url) { if (arguments.length === 0) throw new ERR_MISSING_ARGS('url'); return require('internal/blob').revokeObjectURL(url); }
  [inspectCustom](depth, opts) {
    URL.#check(this);
    if (typeof depth === 'number' && depth < 0) return this;
    const { constructor } = Object.getPrototypeOf(this) ?? {};
    const obj = { __proto__: { constructor: this.constructor === undefined ? URL : this.constructor } };
    void constructor;
    for (const k of ['href', 'origin', 'protocol', 'username', 'password', 'host', 'hostname', 'port', 'pathname', 'search', 'searchParams', 'hash']) obj[k] = this[k];
    if (opts.showHidden) obj[Symbol('context')] = new URLContext(this);
    const { inspect } = require('internal/inspect');
    return `${obj.constructor.name} ${inspect(obj, opts).replace(/^[^{]*/, '')}`;
  }
  #changed() { this.#href = undefined; if (this.#params) attach(this.#params, this, this.#u.query === null ? [] : parseForm(this.#u.query)); }
  toString() { return URL.#href_(this); }
  get href() { return URL.#href_(this); }
  set href(v) { URL.#check(this); v = `${v}`; const u = basicParse(v); if (u === undefined) throw invalid(v); this.#u = u; this.#changed(); }
  get origin() {
    const u = URL.#check(this);
    if (u.scheme === 'blob:') { const inner = typeof u.path === 'string' ? basicParse(u.path) : undefined; return inner && (inner.scheme === 'http:' || inner.scheme === 'https:') ? `${inner.scheme}//${inner.host}${inner.port ? `:${inner.port}` : ''}` : 'null'; }
    if (!(u.scheme in special) || u.scheme === 'file:') return 'null';
    return `${u.scheme}//${u.host}${u.port ? `:${u.port}` : ''}`;
  }
  get protocol() { return URL.#check(this).scheme; }
  set protocol(v) { const u = URL.#check(this); basicParse(`${v}:`, undefined, u, 'scheme start'); this.#href = undefined; }
  get username() { return URL.#check(this).username; }
  set username(v) { const u = URL.#check(this); v = `${v}`; if (!u.host || u.scheme === 'file:') return; u.username = percentEncode(v, userinfoSet); this.#href = undefined; }
  get password() { return URL.#check(this).password; }
  set password(v) { const u = URL.#check(this); v = `${v}`; if (!u.host || u.scheme === 'file:') return; u.password = percentEncode(v, userinfoSet); this.#href = undefined; }
  #setHost(v, state) {
    const u = this.#u;
    if (u.opaque) return;
    const copy = { ...u };
    const r = basicParse(v, undefined, copy, state);
    if (r === undefined && !(copy.host !== u.host && state === 'host')) return;
    u.host = copy.host; u.port = copy.port;
    this.#href = undefined;
  }
  get host() { const u = URL.#check(this); return u.host === null ? '' : u.host + (u.port ? `:${u.port}` : ''); }
  set host(v) { URL.#check(this); this.#setHost(`${v}`, 'host'); }
  get hostname() { return URL.#check(this).host ?? ''; }
  set hostname(v) { URL.#check(this); this.#setHost(`${v}`, 'hostname'); }
  get port() { return URL.#check(this).port; }
  set port(v) {
    const u = URL.#check(this);
    v = `${v}`;
    if (!u.host || u.scheme === 'file:') return;
    if (v === '') u.port = ''; else basicParse(v, undefined, u, 'port');
    this.#href = undefined;
  }
  get pathname() { return serializePath(URL.#check(this)); }
  set pathname(v) { const u = URL.#check(this); v = `${v}`; if (u.opaque) return; listed(u).path = []; basicParse(v, undefined, u, 'path start'); this.#href = undefined; }
  get search() { URL.#href_(this); const { query } = URL.#check(this); return query ? `?${query}` : ''; }
  set search(v) {
    const u = URL.#check(this);
    v = toUSVString(v);
    if (v === '') u.query = null;
    else { u.query = ''; basicParse(v[0] === '?' ? v.slice(1) : v, undefined, u, 'query'); }
    this.#changed();
  }
  get searchParams() {
    const u = URL.#check(this);
    if (this.#params === null) { this.#params = new URLSearchParams(); attach(this.#params, this, u.query === null ? [] : parseForm(u.query)); }
    return this.#params;
  }
  get hash() { const { fragment } = URL.#check(this); return fragment ? `#${fragment}` : ''; }
  set hash(v) {
    const u = URL.#check(this);
    v = `${v}`;
    if (v === '') u.fragment = null; else { u.fragment = ''; basicParse(v[0] === '#' ? v.slice(1) : v, undefined, u, 'fragment'); }
    this.#href = undefined;
  }
  toJSON() { return URL.#href_(this); }
}
function invalid(input, base) {
  const e = new TypeError('Invalid URL'); // without the code in its name, unlike other errors with codes
  e.code = 'ERR_INVALID_URL';
  e.input = input;
  if (base !== undefined) e.base = base;
  return e;
}
Object.defineProperties(URL.prototype, {
  [Symbol.toStringTag]: { __proto__: null, configurable: true, value: 'URL' },
  ...Object.fromEntries(['toString', 'href', 'origin', 'protocol', 'username', 'password', 'host', 'hostname', 'port', 'pathname', 'search', 'searchParams', 'hash', 'toJSON'].map((k) => [k, kEnumerableProperty])),
});
Object.defineProperties(URL, { canParse: { __proto__: null, configurable: true, writable: true, enumerable: true }, parse: kEnumerableProperty, createObjectURL: kEnumerableProperty, revokeObjectURL: kEnumerableProperty });

// ---- file URLs

const isURL = (self) => Boolean(self?.href && self.protocol && self.auth === undefined && self.path === undefined);
function fileURLToPath(input, options = undefined) {
  const windows = options?.windows;
  if (typeof input === 'string') input = new URL(input);
  else if (!isURL(input)) throw new ERR_INVALID_ARG_TYPE('path', ['string', 'URL'], input);
  if (input.protocol !== 'file:') throw new ERR_INVALID_URL_SCHEME('file');
  if (windows) {
    let { pathname } = input;
    if (/%2f|%5c/i.test(pathname)) throw new ERR_INVALID_FILE_URL_PATH('must not include encoded \\ or / characters', input);
    pathname = decodeURIComponent(pathname.replaceAll('/', '\\'));
    if (input.hostname !== '') return `\\\\${toUnicode(input.hostname)}${pathname}`;
    if (!/^\\[a-zA-Z]:/.test(pathname)) throw new ERR_INVALID_FILE_URL_PATH('must be absolute', input);
    return pathname.slice(1);
  }
  if (input.hostname !== '') throw new ERR_INVALID_FILE_URL_HOST('linux');
  const { pathname } = input;
  if (!pathname.includes('%')) return pathname;
  if (/%2f/i.test(pathname)) throw new ERR_INVALID_FILE_URL_PATH('must not include encoded / characters', input);
  return decodeURIComponent(pathname);
}
/** The bytes of the path, whatever they are. (Escaped separators are let through here, as in Node.) */
function fileURLToPathBuffer(input, options = undefined) {
  if (typeof input === 'string') input = new URL(input);
  else if (!isURL(input)) throw new ERR_INVALID_ARG_TYPE('path', ['string', 'URL'], input);
  if (input.protocol !== 'file:') throw new ERR_INVALID_URL_SCHEME('file');
  const { hostname } = input;
  if (!options?.windows) {
    if (hostname !== '') throw new ERR_INVALID_FILE_URL_HOST('linux');
    return Buffer.from(bytesOf(input.pathname));
  }
  const bytes = Buffer.from(bytesOf(input.pathname.replaceAll('/', '\\')));
  if (hostname !== '') return Buffer.concat([Buffer.from(`\\\\${toUnicode(hostname)}`), bytes]);
  const letter = bytes[1] | 32;
  if (!(letter >= 97 && letter <= 122 && bytes[2] === 58)) throw new ERR_INVALID_FILE_URL_PATH('must be absolute', input);
  return bytes.subarray(1);
}
const fileSet = table('%\\\n\r\t?#[]|~', pathSet);
fileSet[126] = 1;
function pathToFileURL(filepath, options) {
  validateString(filepath, 'path');
  if (options?.windows) {
    let resolved = filepath.startsWith('\\\\') ? filepath : path.win32.resolve(filepath);
    if (resolved.startsWith('\\\\')) {
      const isDevice = resolved.startsWith('\\\\?\\');
      if (isDevice && !resolved.startsWith('\\\\?\\UNC\\')) { // (a slash that resolving took from the end stays away)
        resolved = percentEncode(resolved.slice(4).replaceAll('\\', '/'), fileSet);
        return new URL(resolved[0] === '/' ? `file://${resolved}` : `file:///${resolved}`);
      }
      const start = isDevice ? 8 : 2;
      const end = resolved.indexOf('\\', start);
      if (end === -1) throw new ERR_INVALID_ARG_VALUE('path', resolved, 'Missing UNC resource path');
      if (end === 2) throw new ERR_INVALID_ARG_VALUE('path', resolved, 'Empty UNC servername');
      const u = new URL('file://');
      const server = resolved.slice(start, end);
      if (basicParse(server, undefined, { ...fresh(), scheme: 'file:', host: '' }, 'hostname') === undefined) throw new ERR_INVALID_URL(server); // (an empty one is none)
      u.hostname = server;
      u.pathname = percentEncode(resolved.slice(end).replaceAll('\\', '/'), table('%\n\r\t?#[]|', pathSet));
      return u;
    }
    // (looks for the separator of the system that it runs on, as Node does, so there may be two)
    if ((filepath.endsWith('/') || filepath.endsWith('\\')) && !resolved.endsWith('/')) resolved += '/';
    resolved = percentEncode(resolved.replaceAll('\\', '/'), fileSet);
    return new URL(resolved[0] === '/' ? `file://${resolved}` : `file:///${resolved}`);
  }
  let resolved = path.posix.resolve(filepath);
  if (filepath.endsWith('/') && !resolved.endsWith('/')) resolved += '/';
  return new URL(`file://${percentEncode(resolved, fileSet)}`);
}
/** pathToFileURL(file).href for an absolute path. */
const fileHref = (file) => sys.fileHref(file) ?? pathToFileURL(file).href;
function toPathIfFileURL(v) { return isURL(v) ? fileURLToPath(v) : v; }

/** Options for http.request() of a URL. Only a real one may bring others along, or an object that looks like it could redirect the request. */
const kEmptyObject = Object.freeze({ __proto__: null });
function urlToHttpOptions(url) {
  validateObject(url, 'url', 6);
  const { hostname, pathname, port, username, password, search } = url;
  const options = {
    __proto__: kEmptyObject,
    ...(recordOf(url) ? url : undefined), // an object that only looks like a URL must not bring options such as socketPath
    protocol: url.protocol,
    hostname: hostname && hostname[0] === '[' ? hostname.slice(1, -1) : hostname,
    hash: url.hash, search, pathname, path: `${pathname || ''}${search || ''}`, href: url.href,
  };
  if (port !== '') options.port = Number(port);
  if (username || password) options.auth = `${decodeURIComponent(username)}:${decodeURIComponent(password)}`;
  return options;
}
/** The host that a text names, up to what ends it, as if it were given to the setter `hostname`. */
function hostOf(text) {
  text = `${text}`.replace(/[\t\n\r]/g, '');
  const end = text.search(/[/?#\\]/);
  return parseHost(end === -1 ? text : text.slice(0, end), true);
}
function domainToASCII(domain) {
  if (arguments.length < 1) throw new ERR_MISSING_ARGS('domain');
  return hostOf(domain) ?? '';
}
function domainToUnicode(domain) {
  if (arguments.length < 1) throw new ERR_MISSING_ARGS('domain');
  const h = hostOf(domain);
  return h === undefined ? '' : toUnicode(h);
}
/** Formats a URL with parts left out, for url.format(). */
function formatURL(url, options) {
  const u = recordOf(url);
  let { hash = true, unicode = false, search = true, auth = true } = {};
  if (options) { validateObject(options, 'options'); if (options.fragment != null) hash = Boolean(options.fragment); if (options.unicode != null) unicode = Boolean(options.unicode); if (options.search != null) search = Boolean(options.search); if (options.auth != null) auth = Boolean(options.auth); }
  const copy = { ...u };
  if (!hash) copy.fragment = null;
  if (!search) copy.query = null;
  if (!auth) copy.username = copy.password = '';
  if (unicode && copy.host) copy.host = toUnicode(copy.host);
  return serialize(copy);
}
const { get: hrefGetter } = Object.getOwnPropertyDescriptor(URL.prototype, 'href');
module.exports = { URL, URLSearchParams, fileURLToPath, fileURLToPathBuffer, pathToFileURL, fileHref, toPathIfFileURL, urlToHttpOptions, isURLInstance: (o) => recordOf(o) !== undefined, hrefOf: (url) => Reflect.apply(hrefGetter, url, []), domainToASCII, domainToUnicode, isURL, formatURL, percentEncode, percentDecode, parseHost, basicParse, listed, serializePath, userinfoSet, special };
