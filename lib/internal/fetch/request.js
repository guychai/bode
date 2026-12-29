'use strict';
const { customInspectSymbol } = require('internal/util');
const { validateAbortSignal } = require('internal/validators');
const { URL } = require('internal/url');
const { HeaderList, makeHeaders, fill, token, fail, wrongThis, needArgs, show, expose } = require('internal/fetch/headers');
const { markTransferMode } = require('internal/worker/js_transferable');
const { extract, clone, mixBody, isUsed } = require('internal/fetch/body');

const enums = {
  __proto__: null,
  referrerPolicy: ['', 'no-referrer', 'no-referrer-when-downgrade', 'same-origin', 'origin', 'strict-origin', 'origin-when-cross-origin', 'strict-origin-when-cross-origin', 'unsafe-url'],
  mode: ['navigate', 'same-origin', 'no-cors', 'cors'], credentials: ['omit', 'same-origin', 'include'],
  cache: ['default', 'no-store', 'reload', 'no-cache', 'force-cache', 'only-if-cached'], redirect: ['follow', 'error', 'manual'], duplex: ['half'],
};
const where = 'Request constructor';
/** Reads a RequestInit, whose members WebIDL takes in alphabetical order. */
function toInit(value) {
  if (value === undefined || value === null) return { __proto__: null };
  if (typeof value !== 'object' && typeof value !== 'function') throw fail(where, `expected init ("${String(value)}") to be an object.`);
  const init = { __proto__: null };
  for (const k of ['body', 'cache', 'credentials', 'dispatcher', 'duplex', 'headers', 'integrity', 'keepalive', 'method', 'mode', 'priority', 'redirect', 'referrer', 'referrerPolicy', 'signal', 'window']) {
    const v = value[k];
    if (v === undefined) continue;
    if (k === 'keepalive') init[k] = Boolean(v);
    else if (['body', 'headers', 'signal', 'window', 'dispatcher', 'priority'].includes(k)) init[k] = v;
    else init[k] = `${v}`;
    if (enums[k] && !enums[k].includes(init[k])) throw new TypeError(`${where}: init.${k} ("${init[k]}") is not one of ${enums[k].join(', ')}.`);
  }
  return init;
}

let stateOf;
class Request {
  #s;
  static { stateOf = (r) => { if (r === null || typeof r !== 'object' || !(#s in r)) throw wrongThis(); return r.#s; }; }
  constructor(input, init = undefined) {
    needArgs(where, arguments.length, 1);
    markTransferMode(this, false, false);
    if (input === kState) { this.#s = init; return; }
    const from = input !== null && typeof input === 'object' && #s in input ? input.#s : undefined;
    const url = from ? undefined : `${input}`;
    init = toInit(init);
    const s = from ? { ...from, headerList: new HeaderList(from.headerList), body: null } : {
      method: 'GET', url: undefined, headerList: new HeaderList(), body: null, mode: 'cors', credentials: 'same-origin', cache: 'default', redirect: 'follow',
      referrer: 'about:client', referrerPolicy: '', integrity: '', keepalive: false, signal: undefined, dispatcher: undefined,
    };
    if (!from) {
      try { s.url = new URL(url); } catch (err) { throw new TypeError(`Failed to parse URL from ${url}`, { cause: err }); }
      if (s.url.protocol === 'blob:') s.blob = require('internal/blob').resolveObjectURL(s.url.href.replace(/#.*$/, '')); // kept even when the URL is revoked
      if (s.url.username || s.url.password) throw new TypeError(`Request cannot be constructed from a URL that includes credentials: ${url}`);
    }
    if (init.window !== undefined && init.window !== null) throw new TypeError(`'window' option '${String(init.window)}' must be null`);
    if (init.referrer !== undefined) {
      if (init.referrer === '') s.referrer = 'no-referrer';
      else { let r; try { r = new URL(init.referrer); } catch (err) { throw new TypeError(`Referrer "${init.referrer}" is not a valid URL.`, { cause: err }); } s.referrer = r.href; }
    }
    if (init.mode === 'navigate') throw fail(where, 'invalid request mode navigate.');
    for (const k of ['mode', 'credentials', 'cache', 'redirect', 'referrerPolicy', 'integrity', 'keepalive']) if (init[k] !== undefined) s[k] = init[k];
    if (s.cache === 'only-if-cached' && s.mode !== 'same-origin') throw new TypeError("'only-if-cached' can be set only with 'same-origin' mode");
    if (init.method !== undefined) {
      if (!token.test(init.method)) throw new TypeError(`'${init.method}' is not a valid HTTP method.`);
      const upper = init.method.toUpperCase();
      if (['CONNECT', 'TRACE', 'TRACK'].includes(upper)) throw new TypeError(`'${init.method}' HTTP method is unsupported.`);
      s.method = ['DELETE', 'GET', 'HEAD', 'OPTIONS', 'POST', 'PUT'].includes(upper) ? upper : init.method;
    }
    const signal = init.signal !== undefined ? init.signal : from?.signal;
    if (signal !== undefined && signal !== null) { try { validateAbortSignal(signal, 'signal'); } catch { throw new TypeError("Failed to construct 'Request': member signal is not of type AbortSignal."); } }
    s.signal = AbortSignal.any(signal ? [signal] : []);
    if (init.dispatcher !== undefined) s.dispatcher = init.dispatcher || from?.dispatcher || init.dispatcher;
    this.#s = s;
    s.headers = makeHeaders(s.headerList, 'request');
    if (init.headers !== undefined) { const list = s.headerList; list.map.clear(); list.cookies = []; list.sorted = undefined; fill(s.headers, init.headers, where); }
    const given = init.body !== undefined && init.body !== null;
    if ((given || from?.body) && (s.method === 'GET' || s.method === 'HEAD')) throw new TypeError('Request with GET/HEAD method cannot have body.');
    if (given) {
      const { body, type } = extract(init.body, where);
      s.body = body;
      if (type !== null && !s.headerList.has('content-type')) s.headerList.append('content-type', type);
      if (body.source === null && init.duplex === undefined) throw new TypeError('RequestInit: duplex option is required when sending a body.');
    } else if (from?.body) {
      if (unusable(from)) throw new TypeError('Cannot construct a Request with a Request object that has already been used.');
      // the body moves here, and the other request counts as used
      const through = new TransformStream();
      const { stream } = from.body;
      stream.pipeThrough(through);
      s.body = { ...from.body, stream: through.readable };
    }
  }
  get method() { return stateOf(this).method; }
  get url() { return stateOf(this).url.href; }
  get headers() { return stateOf(this).headers; }
  get destination() { stateOf(this); return ''; }
  get referrer() { const { referrer } = stateOf(this); return referrer === 'no-referrer' ? '' : referrer; }
  get referrerPolicy() { return stateOf(this).referrerPolicy; }
  get mode() { return stateOf(this).mode; }
  get credentials() { return stateOf(this).credentials; }
  get cache() { return stateOf(this).cache; }
  get redirect() { return stateOf(this).redirect; }
  get integrity() { return stateOf(this).integrity; }
  get keepalive() { return stateOf(this).keepalive; }
  get isReloadNavigation() { stateOf(this); return false; }
  get isHistoryNavigation() { stateOf(this); return false; }
  get signal() { return stateOf(this).signal; }
  get body() { return stateOf(this).body?.stream ?? null; }
  get bodyUsed() { return isUsed(stateOf(this)); }
  get duplex() { stateOf(this); return 'half'; }
  clone() {
    const s = stateOf(this);
    if (unusable(s)) throw new TypeError('unusable');
    const headerList = new HeaderList(s.headerList);
    return new Request(kState, { ...s, headerList, headers: makeHeaders(headerList, 'request'), body: s.body && clone(s.body), signal: AbortSignal.any([s.signal]) });
  }
  [customInspectSymbol](depth, options) {
    const names = ['method', 'url', 'headers', 'destination', 'referrer', 'referrerPolicy', 'mode', 'credentials', 'cache', 'redirect', 'integrity', 'keepalive', 'isReloadNavigation', 'isHistoryNavigation', 'signal'];
    return show('Request', Object.fromEntries(names.map((k) => [k, this[k]])), depth, options);
  }
}
const kState = Symbol('kState'); // new Request(kState, state) copies nothing
const unusable = mixBody(Request, (r) => stateOf(r));
expose(Request, 'method', 'url', 'headers', 'destination', 'referrer', 'referrerPolicy', 'mode', 'credentials', 'cache', 'redirect', 'integrity', 'keepalive', 'isReloadNavigation', 'isHistoryNavigation', 'signal', 'body', 'bodyUsed', 'duplex', 'clone');

module.exports = { Request, requestStateOf: (r) => stateOf(r) };
