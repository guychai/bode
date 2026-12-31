'use strict';
// The legacy url.parse() API on top of the WHATWG module.
const { codes: { ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_INVALID_URL } } = require('internal/errors');
const { validateString } = require('internal/validators');
const { isInsideNodeModules } = require('internal/util');
const W = require('internal/url');
const { toASCII } = require('internal/idna');
const querystring = require('querystring'), { escape } = querystring;

function Url() {
  this.protocol = null;
  this.slashes = null;
  this.auth = null;
  this.host = null;
  this.port = null;
  this.hostname = null;
  this.hash = null;
  this.search = null;
  this.query = null;
  this.pathname = null;
  this.path = null;
  this.href = null;
}
const slashed = new Set(['http', 'http:', 'https', 'https:', 'ftp', 'ftp:', 'gopher', 'gopher:', 'file', 'file:', 'ws', 'ws:', 'wss', 'wss:']);
const hostless = new Set(['javascript', 'javascript:']);
let warned = false;

function urlParse(url, parseQueryString, slashesDenoteHost) {
  if (!warned && !isInsideNodeModules()) { warned = true; process.emitWarning('`url.parse()` behavior is not standardized and prone to errors that have security implications. Use the WHATWG URL API instead. CVEs are not issued for `url.parse()` vulnerabilities.', 'DeprecationWarning', 'DEP0169'); }
  if (url instanceof Url) return url;
  const u = new Url();
  u.parse(url, parseQueryString, slashesDenoteHost);
  return u;
}
const escapes = { '\t': '%09', '\n': '%0A', '\r': '%0D', ' ': '%20', '"': '%22', "'": '%27', '<': '%3C', '>': '%3E', '\\': '%5C', '^': '%5E', '`': '%60', '{': '%7B', '|': '%7C', '}': '%7D' };
const escaped = /[\t\n\r "'<>\\^`{|}]/;
const autoEscape = (s) => (escaped.test(s) ? s.replace(/[\t\n\r "'<>\\^`{|}]/g, (c) => escapes[c]) : s);
const isSpace = (c) => c <= 32 || c === 0xa0 || c === 0xfeff;
/** Without white space around it. */
function trimmed(s) {
  let from = 0, to = s.length;
  while (from < to && isSpace(s.charCodeAt(from))) from++;
  while (to > from && isSpace(s.charCodeAt(to - 1))) to--;
  return from === 0 && to === s.length ? s : s.slice(from, to);
}
/** What a character means for the end of the host: 1 white space that is dropped, 2 no part of a host, 3 the end, 4 the end of the credentials. */
const inHost = new Uint8Array(128);
for (const [kind, chars] of ['', '\t\n\r', ' "%\';<>\\^`{|}', '#/?', '@'].entries()) for (const c of chars) inHost[c.charCodeAt(0)] = kind;

Url.prototype.parse = function parse(url, parseQueryString, slashesDenoteHost) {
  validateString(url, 'url');
  // backslashes before the query count as slashes; surrounding white space is dropped
  let rest = trimmed(url);
  if (rest.includes('\\')) {
    const cut = rest.search(/[?#]/);
    rest = (cut === -1 ? rest : rest.slice(0, cut)).replace(/\\/g, '/') + (cut === -1 ? '' : rest.slice(cut));
  }
  // (a path, with an @ only in what is asked for)
  if (!slashesDenoteHost && rest.charCodeAt(0) === 47 && !rest.includes('#') && !/^[^?]*@/.test(rest)) {
    const simple = /^(\/\/?(?!\/)[^?\s]*)(\?[^\s]*)?$/.exec(rest);
    if (simple) {
      this.path = rest; this.href = rest; this.pathname = simple[1];
      if (simple[2]) { this.search = simple[2]; this.query = parseQueryString ? querystring.parse(this.search.slice(1)) : this.search.slice(1); } else if (parseQueryString) { this.search = null; this.query = { __proto__: null }; }
      return this;
    }
  }
  const proto = /^[a-z0-9.+-]+:/i.exec(rest);
  let lower;
  if (proto) { lower = proto[0].toLowerCase(); this.protocol = lower; rest = rest.slice(proto[0].length); }
  let slashes;
  if (slashesDenoteHost || proto || /^\/\/[^@/]+@[^@/]+/.test(rest)) {
    slashes = rest.startsWith('//');
    if (slashes && !(lower && hostless.has(lower))) { rest = rest.slice(2); this.slashes = true; }
  }
  if (!hostless.has(lower) && (slashes || (proto && !slashed.has(proto[0])))) {
    // the host ends at the first separator; the last @ before it ends the credentials
    let hostEnd = -1, atSign = -1, nonHost = -1, kept = '', from = 0;
    for (let i = 0; i < rest.length; ++i) {
      const c = rest.charCodeAt(i), kind = c < 128 ? inHost[c] : 0;
      if (kind === 0) continue;
      if (kind === 1) { kept += rest.slice(from, i); from = i + 1; continue; } // as the WHATWG's parser does
      // (its place without what is dropped)
      const at = kept.length + i - from;
      if (kind === 4) { atSign = at; nonHost = -1; } else { if (nonHost === -1) nonHost = at; if (kind === 3) hostEnd = at; }
      if (hostEnd !== -1) break;
    }
    if (from > 0) rest = kept + rest.slice(from);
    let start = 0;
    if (atSign !== -1) { this.auth = decodeURIComponent(rest.slice(0, atSign)); start = atSign + 1; }
    if (nonHost === -1) { this.host = rest.slice(start); rest = ''; } else { this.host = rest.slice(start, nonHost); rest = rest.slice(nonHost); }
    const port = /:([0-9]*)$/.exec(this.host);
    if (port) { if (port[1] !== '') this.port = port[1]; this.host = this.host.slice(0, -port[0].length); }
    this.hostname = this.host;
    if (typeof this.hostname !== 'string') this.hostname = '';
    let { hostname } = this;
    const ipv6 = hostname[0] === '[' && hostname.at(-1) === ']';
    if (!ipv6) {
      const bad = hostname.search(/[/\\#?:]/);
      if (bad !== -1) { if (hostname[bad] === ':') throw new ERR_INVALID_ARG_VALUE('url', 'Invalid port in url', url); rest = hostname.slice(bad) + rest; if (rest[0] !== '/') rest = `/${rest}`; hostname = hostname.slice(0, bad); }
    }
    if (hostname.length > 255) hostname = ''; else hostname = hostname.toLowerCase();
    if (hostname !== '') {
      if (ipv6) { if (/[\0\t\n\r #%/<>?@\\^|]/.test(hostname)) throw new ERR_INVALID_URL(url); } else {
        const ascii = /[^\x00-\x7f]/.test(hostname) ? toASCII(hostname) : hostname;
        if (!ascii || /[\0\t\n\r #%/:<>?@[\\\]^|]/.test(ascii)) throw new ERR_INVALID_URL(url);
        hostname = ascii;
      }
    }
    this.hostname = hostname;
    this.host = hostname + (this.port ? `:${this.port}` : '');
    if (ipv6) { this.hostname = hostname.slice(1, -1); if (rest[0] !== '/') rest = `/${rest}`; }
  }
  if (!hostless.has(lower)) rest = autoEscape(rest);
  const hash = rest.indexOf('#');
  if (hash !== -1) { this.hash = rest.slice(hash); rest = rest.slice(0, hash); }
  const q = rest.indexOf('?');
  if (q !== -1) { this.search = rest.slice(q); this.query = this.search.slice(1); if (parseQueryString) this.query = querystring.parse(this.query); rest = rest.slice(0, q); } else if (parseQueryString) { this.search = null; this.query = { __proto__: null }; }
  if (rest) this.pathname = rest;
  if (slashed.has(lower) && this.hostname && !this.pathname) this.pathname = '/';
  if (this.pathname || this.search) this.path = (this.pathname || '') + (this.search || '');
  this.href = this.format();
  return this;
};
function urlFormat(urlObject, options) {
  if (typeof urlObject === 'string') urlObject = urlParse(urlObject);
  else if (typeof urlObject !== 'object' || urlObject === null) throw new ERR_INVALID_ARG_TYPE('urlObject', ['Object', 'string'], urlObject);
  else if (urlObject instanceof W.URL) return W.formatURL(urlObject, options);
  return Url.prototype.format.call(urlObject);
}
Url.prototype.format = function format() {
  let auth = this.auth || '';
  if (auth) auth = `${escape(auth).replaceAll('%3A', ':')}@`;
  let protocol = this.protocol || '', pathname = this.pathname || '', hash = this.hash || '', host = '', query = '';
  if (this.host) host = auth + this.host;
  else if (this.hostname) { host = auth + (this.hostname.includes(':') && !/^\[.*\]$/.test(this.hostname) ? `[${this.hostname}]` : this.hostname); if (this.port) host += `:${this.port}`; }
  if (this.query !== null && typeof this.query === 'object') query = querystring.stringify(this.query);
  let search = this.search || (query && `?${query}`) || '';
  if (protocol && !protocol.endsWith(':')) protocol += ':';
  if (pathname.includes('#') || pathname.includes('?')) pathname = pathname.replace(/[#?]/g, (c) => (c === '#' ? '%23' : '%3F'));
  if (this.slashes || slashed.has(protocol)) {
    if (this.slashes || host) { if (pathname && pathname[0] !== '/') pathname = `/${pathname}`; host = `//${host}`; } else if (/^file:?$/.test(protocol)) host = '//';
  }
  if (search.includes('#')) search = search.replace(/#/g, '%23');
  if (hash && hash[0] !== '#') hash = `#${hash}`;
  if (search && search[0] !== '?') search = `?${search}`;
  return protocol + host + pathname + search + hash;
};
const urlResolve = (source, relative) => urlParse(source, false, true).resolve(relative);
Url.prototype.resolve = function resolve(relative) { return this.resolveObject(urlParse(relative, false, true)).format(); };
function urlResolveObject(source, relative) { if (!source) return relative; return urlParse(source, false, true).resolveObject(relative); }
Url.prototype.resolveObject = function resolveObject(relative) {
  if (typeof relative === 'string') { const r = new Url(); r.parse(relative, false, true); relative = r; }
  const result = Object.assign(new Url(), this);
  result.hash = relative.hash;
  if (relative.href === '') { result.href = result.format(); return result; }
  if (relative.slashes && !relative.protocol) {
    for (const k of Object.keys(relative)) if (k !== 'protocol') result[k] = relative[k];
    if (slashed.has(result.protocol) && result.hostname && !result.pathname) result.path = result.pathname = '/';
    result.href = result.format();
    return result;
  }
  if (relative.protocol && relative.protocol !== result.protocol) {
    if (!slashed.has(relative.protocol)) { Object.assign(result, relative); result.href = result.format(); return result; }
    result.protocol = relative.protocol;
    if (!relative.host && !/^file:?$/.test(relative.protocol) && !hostless.has(relative.protocol)) {
      const relPath = (relative.pathname || '').split('/');
      while (relPath.length && !(relative.host = relPath.shift()));
      relative.host ||= ''; relative.hostname ||= '';
      if (relPath[0] !== '') relPath.unshift('');
      if (relPath.length < 2) relPath.unshift('');
      result.pathname = relPath.join('/');
    } else result.pathname = relative.pathname;
    Object.assign(result, { search: relative.search, query: relative.query, host: relative.host || '', auth: relative.auth, hostname: relative.hostname || relative.host, port: relative.port });
    if (result.pathname || result.search) result.path = (result.pathname || '') + (result.search || '');
    result.slashes ||= relative.slashes;
    result.href = result.format();
    return result;
  }
  const isSourceAbs = result.pathname && result.pathname[0] === '/';
  const isRelAbs = relative.host || (relative.pathname && relative.pathname[0] === '/');
  let mustEndAbs = isRelAbs || isSourceAbs || (result.host && relative.pathname);
  const removeAllDots = mustEndAbs;
  let srcPath = (result.pathname && result.pathname.split('/')) || [];
  const relPath = (relative.pathname && relative.pathname.split('/')) || [];
  const noLeadingSlashes = result.protocol && !slashed.has(result.protocol);
  if (noLeadingSlashes) {
    result.hostname = ''; result.port = null;
    if (result.host) { if (srcPath[0] === '') srcPath[0] = result.host; else srcPath.unshift(result.host); }
    result.host = '';
    if (relative.protocol) { relative.hostname = null; relative.port = null; result.auth = null; if (relative.host) { if (relPath[0] === '') relPath[0] = relative.host; else relPath.unshift(relative.host); } relative.host = null; }
    mustEndAbs &&= relPath[0] === '' || srcPath[0] === '';
  }
  if (isRelAbs) {
    if (relative.host || relative.host === '') { if (result.host !== relative.host) result.auth = null; result.host = relative.host; result.port = relative.port; }
    if (relative.hostname || relative.hostname === '') { if (result.hostname !== relative.hostname) result.auth = null; result.hostname = relative.hostname; }
    result.search = relative.search; result.query = relative.query;
    srcPath = relPath;
  } else if (relPath.length) { srcPath.pop(); srcPath = srcPath.concat(relPath); result.search = relative.search; result.query = relative.query; } else if (relative.search !== null && relative.search !== undefined) {
    if (noLeadingSlashes) { result.hostname = result.host = srcPath.shift(); const auth = result.host && result.host.indexOf('@') > 0 && result.host.split('@'); if (auth) { result.auth = auth.shift(); result.host = result.hostname = auth.shift(); } }
    result.search = relative.search; result.query = relative.query;
    if (result.pathname !== null || result.search !== null) result.path = (result.pathname || '') + (result.search || '');
    result.href = result.format();
    return result;
  }
  if (!srcPath.length) { result.pathname = null; result.path = result.search ? `/${result.search}` : null; result.href = result.format(); return result; }
  let last = srcPath.at(-1);
  const trailing = ((result.host || relative.host || srcPath.length > 1) && (last === '.' || last === '..')) || last === '';
  let up = 0;
  for (let i = srcPath.length - 1; i >= 0; i--) {
    last = srcPath[i];
    if (last === '.') srcPath.splice(i, 1); else if (last === '..') { srcPath.splice(i, 1); up++; } else if (up) { srcPath.splice(i, 1); up--; }
  }
  if (!mustEndAbs && !removeAllDots) while (up--) srcPath.unshift('..');
  if (mustEndAbs && srcPath[0] !== '' && (!srcPath[0] || srcPath[0][0] !== '/')) srcPath.unshift('');
  if (trailing && srcPath.join('/').at(-1) !== '/') srcPath.push('');
  const isAbs = srcPath[0] === '' || (srcPath[0] && srcPath[0][0] === '/');
  if (noLeadingSlashes) { result.hostname = result.host = isAbs ? '' : srcPath.length ? srcPath.shift() : ''; const auth = result.host && result.host.indexOf('@') > 0 ? result.host.split('@') : false; if (auth) { result.auth = auth.shift(); result.host = result.hostname = auth.shift(); } }
  mustEndAbs ||= result.host && srcPath.length;
  if (mustEndAbs && !isAbs) srcPath.unshift('');
  if (!srcPath.length) { result.pathname = null; result.path = null; } else result.pathname = srcPath.join('/');
  if (result.pathname !== null || result.search !== null) result.path = (result.pathname || '') + (result.search || '');
  result.auth = relative.auth || result.auth;
  result.slashes ||= relative.slashes;
  result.href = result.format();
  return result;
};
Url.prototype.parseHost = function parseHost() { let { host } = this; const port = /:([0-9]*)$/.exec(host); if (port) { if (port[1] !== '') this.port = port[1]; host = host.slice(0, -port[0].length); } if (host) this.hostname = host; };
module.exports = {
  Url, parse: urlParse, resolve: urlResolve, resolveObject: urlResolveObject, format: urlFormat, URL: W.URL, URLPattern: undefined, URLSearchParams: W.URLSearchParams, domainToASCII: W.domainToASCII, domainToUnicode: W.domainToUnicode,
  pathToFileURL: W.pathToFileURL, fileURLToPath: W.fileURLToPath, fileURLToPathBuffer: W.fileURLToPathBuffer, urlToHttpOptions: W.urlToHttpOptions,
};
require('internal/util').defineLazyProperties(module.exports, 'internal/urlpattern', ['URLPattern']);
