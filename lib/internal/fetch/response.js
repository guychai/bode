'use strict';
const { customInspectSymbol } = require('internal/util');
const { URL } = require('internal/url');
const { HeaderList, makeHeaders, fill, fail, wrongThis, needArgs, show, expose } = require('internal/fetch/headers');
const { markTransferMode } = require('internal/worker/js_transferable');
const { extract, clone, mixBody, isUsed } = require('internal/fetch/body');

const kState = Symbol('kState');
const nullBody = [101, 204, 205, 304];
/** Applies a ResponseInit and an extracted body to a new response. */
function initialize(s, init, extracted, where) {
  if (init !== undefined && init !== null) {
    if (typeof init !== 'object' && typeof init !== 'function') throw fail(where, 'expected init to be an object.');
    const { headers, status, statusText } = init;
    if (status !== undefined) {
      s.status = Number(status) & 0xffff;
      if (s.status < 200 || s.status > 599) throw new RangeError('init["status"] must be in the range of 200 to 599, inclusive.');
    }
    if (statusText !== undefined) { s.statusText = `${statusText}`; if (/[^\t\x20-\x7e\x80-\xff]/.test(s.statusText)) throw new TypeError('Invalid statusText'); }
    if (headers !== undefined) fill(s.headers, headers, where);
  }
  if (extracted === undefined) return;
  if (nullBody.includes(s.status)) throw fail(where, `Invalid response status code ${s.status}`);
  s.body = extracted.body;
  if (extracted.type !== null && !s.headerList.has('content-type')) s.headerList.append('content-type', extracted.type);
}
/** The state of a response: { type, status, statusText, url, redirected, headerList, headers, body }. */
function stateFor(guard, values) {
  const headerList = values?.headerList ?? new HeaderList();
  return { type: 'default', status: 200, statusText: '', url: '', redirected: false, body: null, ...values, headerList, headers: makeHeaders(headerList, guard) };
}

let stateOf;
class Response {
  #s;
  static { stateOf = (r) => { if (r === null || typeof r !== 'object' || !(#s in r)) throw wrongThis(); return r.#s; }; }
  constructor(body = null, init = undefined) {
    markTransferMode(this, false, false);
    if (body === kState) { this.#s = init; return; }
    const s = stateFor('response');
    initialize(s, init, body === null ? undefined : extract(body, 'Response constructor'), 'Response constructor');
    this.#s = s;
  }
  static error() { return new Response(kState, stateFor('immutable', { type: 'error', status: 0 })); }
  static json(data, init = undefined) {
    needArgs('Response.json', arguments.length, 1);
    const text = JSON.stringify(data);
    if (text === undefined) throw new TypeError('Value is not JSON serializable');
    const s = stateFor('response');
    initialize(s, init, { ...extract(text, 'Response.json'), type: 'application/json' }, 'Response.json');
    return new Response(kState, s);
  }
  static redirect(url, status = 302) {
    needArgs('Response.redirect', arguments.length, 1);
    status = Number(status) & 0xffff;
    let to;
    try { to = new URL(`${url}`); } catch (err) { throw new TypeError(`Failed to parse URL from ${url}`, { cause: err }); }
    if (![301, 302, 303, 307, 308].includes(status)) throw new RangeError(`Invalid status code ${status}`);
    const headerList = new HeaderList();
    headerList.append('location', to.href);
    return new Response(kState, stateFor('immutable', { status, headerList }));
  }
  get type() { return stateOf(this).type; }
  get url() { return stateOf(this).url; }
  get redirected() { return stateOf(this).redirected; }
  get status() { return stateOf(this).status; }
  get ok() { const { status } = stateOf(this); return status >= 200 && status <= 299; }
  get statusText() { return stateOf(this).statusText; }
  get headers() { return stateOf(this).headers; }
  get body() { return stateOf(this).body?.stream ?? null; }
  get bodyUsed() { return isUsed(stateOf(this)); }
  clone() {
    const s = stateOf(this);
    if (unusable(s)) throw new TypeError('Response.clone: Body has already been consumed.');
    return new Response(kState, stateFor(s.type === 'default' ? 'response' : 'immutable', { ...s, headerList: new HeaderList(s.headerList), body: s.body && clone(s.body) }));
  }
  [customInspectSymbol](depth, options) {
    return show('Response', Object.fromEntries(['status', 'statusText', 'headers', 'body', 'bodyUsed', 'ok', 'redirected', 'type', 'url'].map((k) => [k, this[k]])), depth, options);
  }
}
const unusable = mixBody(Response, (r) => stateOf(r));
expose(Response, 'type', 'url', 'redirected', 'status', 'ok', 'statusText', 'headers', 'body', 'bodyUsed', 'clone');
for (const k of ['error', 'json', 'redirect']) Object.defineProperty(Response, k, { __proto__: null, enumerable: true });

module.exports = { Response, makeResponse: (values) => new Response(kState, stateFor('immutable', values)) };
