'use strict';
// The Network, IO, DOMStorage and Storage domains, which programs and Node's own clients report to with
// inspector.Network.requestWillBeSent() and the like. The clients are watched from internal/inspector/requests.
const agent = require('internal/inspector/agent');
const { ProtocolError } = require('internal/inspector/protocol');
const { getOption } = require('internal/options');

const { sessions } = agent;
const fail = (message, code = -32000) => { throw new ProtocolError(code, message); };

// ---- events: what each has to have, and what clients get of it

const need = (o, name, type, where = 'event', shown = name) => { const v = o[name]; if (type === 'object' ? typeof v !== 'object' || v === null : typeof v !== type) throw new TypeError(`Missing ${shown} in ${where}`); return v; };
const optional = (o, name, type, otherwise) => (typeof o[name] === type ? o[name] : otherwise);
function headersOf(o) {
  const headers = need(o, 'headers', 'object', 'event', o === undefined ? 'headers' : `${o.kind}.headers`), out = {};
  for (const k of Object.keys(headers)) { if (typeof headers[k] !== 'string') throw new TypeError('Invalid header value in event'); out[k] = headers[k]; }
  return out;
}
const part = (o, name) => ({ ...need(o, name, 'object'), kind: name });
const inPart = (o, name, type) => need(o, name, type, 'event', `${o.kind}.${name}`);
const bytes = (p) => { need(p, 'data', 'object'); if (!(p.data instanceof Uint8Array)) throw new TypeError('Expected data to be Uint8Array in event'); return Buffer.from(p.data); };
/** Where the program made the request. Scripts have their names here, not URLs. */
const initiator = () => ({ type: 'script', stack: { callFrames: agent.stackOf().filter((f) => !/^node:(?:inspector|internal\/inspector\/.*|diagnostics_channel)$/.test(f.url)).map((f) => ({ ...f, url: agent.scriptOf(f.scriptId)?.name ?? f.url })) } });

const requests = new Map(); // request id -> { sent, received, charsets, finished, streaming }
const kMaxRequests = 1000;
const isUtf8 = (charset) => /^utf-?8$/i.test(charset);

const events = {
  __proto__: null,
  'Network.requestWillBeSent'(p) {
    const requestId = need(p, 'requestId', 'string'), timestamp = need(p, 'timestamp', 'number'), wallTime = need(p, 'wallTime', 'number'), r = part(p, 'request');
    const request = { url: inPart(r, 'url', 'string'), method: inPart(r, 'method', 'string'), headers: headersOf(r), hasPostData: optional(r, 'hasPostData', 'boolean', false) };
    if (!requests.has(requestId)) {
      requests.set(requestId, { sent: [], sentAll: !request.hasPostData, received: [], receivedAll: false, requestCharset: optional(p, 'charset', 'string', ''), charset: '', streaming: new Set() });
      if (requests.size > kMaxRequests) requests.delete(requests.keys().next().value);
    }
    return { requestId, request, initiator: initiator(), timestamp, wallTime };
  },
  'Network.responseReceived'(p) {
    const requestId = need(p, 'requestId', 'string'), timestamp = need(p, 'timestamp', 'number'), type = need(p, 'type', 'string'), r = part(p, 'response');
    const response = { url: inPart(r, 'url', 'string'), status: inPart(r, 'status', 'number'), statusText: inPart(r, 'statusText', 'string'), headers: headersOf(r), mimeType: optional(r, 'mimeType', 'string', ''), charset: optional(r, 'charset', 'string', '') };
    if (requests.has(requestId)) requests.get(requestId).charset = response.charset;
    return { requestId, timestamp, type, response };
  },
  'Network.loadingFailed': (p) => ({ requestId: need(p, 'requestId', 'string'), timestamp: need(p, 'timestamp', 'number'), type: need(p, 'type', 'string'), errorText: need(p, 'errorText', 'string') }),
  'Network.loadingFinished'(p) {
    const out = { requestId: need(p, 'requestId', 'string'), timestamp: need(p, 'timestamp', 'number') }, known = requests.get(out.requestId);
    if (known !== undefined) known.receivedAll = true;
    return out;
  },
  'Network.dataSent'(p) {
    const known = requests.get(need(p, 'requestId', 'string'));
    if (known === undefined) return undefined;
    if (p.finished === true) { known.sentAll = true; return undefined; }
    need(p, 'timestamp', 'number');
    need(p, 'dataLength', 'number');
    known.sent.push(bytes(p));
    return undefined;
  },
  'Network.dataReceived'(p, session) {
    const requestId = need(p, 'requestId', 'string'), known = requests.get(requestId), timestamp = need(p, 'timestamp', 'number'), dataLength = need(p, 'dataLength', 'number'), encodedDataLength = need(p, 'encodedDataLength', 'number'), data = bytes(p);
    if (known === undefined) return undefined;
    if (known.streaming.has(session)) return { requestId, timestamp, dataLength, encodedDataLength, data: data.toString('base64') };
    if (known.last !== p) known.received.push(data);
    known.last = p;
    return undefined;
  },
  'Network.webSocketCreated': (p) => ({ requestId: need(p, 'requestId', 'string'), url: need(p, 'url', 'string'), initiator: initiator() }),
  'Network.webSocketClosed': (p) => ({ requestId: need(p, 'requestId', 'string'), timestamp: need(p, 'timestamp', 'number') }),
  'Network.webSocketHandshakeResponseReceived'(p) {
    const requestId = need(p, 'requestId', 'string'), timestamp = need(p, 'timestamp', 'number'), r = part(p, 'response');
    return { requestId, timestamp, response: { status: inPart(r, 'status', 'number'), statusText: inPart(r, 'statusText', 'string'), headers: headersOf(r) } };
  },
  'DOMStorage.domStorageItemAdded': (p) => ({ storageId: storageId(p), key: need(p, 'key', 'string'), newValue: need(p, 'newValue', 'string') }),
  'DOMStorage.domStorageItemRemoved': (p) => ({ storageId: storageId(p), key: need(p, 'key', 'string') }),
  'DOMStorage.domStorageItemUpdated': (p) => ({ storageId: storageId(p), key: need(p, 'key', 'string'), oldValue: need(p, 'oldValue', 'string'), newValue: need(p, 'newValue', 'string') }),
  'DOMStorage.domStorageItemsCleared': (p) => ({ storageId: storageId(p) }),
  'DOMStorage.registerStorage'(p, session) {
    const isLocalStorage = need(p, 'isLocalStorage', 'boolean'), map = need(p, 'storageMap', 'object'), items = [];
    let keys;
    try { keys = Object.keys(map); } catch { throw new TypeError('Failed to get property names from storageMap'); }
    for (const key of keys) { let value; try { value = `${map[key]}`; } catch { throw new TypeError('Failed to get value from storageMap'); } items.push([key, value]); }
    session.storages.set(isLocalStorage, items);
    return undefined;
  },
};
function storageId(p) {
  const id = need(p, 'storageId', 'object');
  return { securityOrigin: need(id, 'securityOrigin', 'string', 'storageId'), isLocalStorage: need(id, 'isLocalStorage', 'boolean', 'storageId'), storageKey: need(id, 'storageKey', 'string', 'storageId') };
}
/** What inspector.Network and inspector.DOMStorage call. */
function emitProtocolEvent(name, params) {
  if (name.startsWith('Network.') && !getOption('--experimental-network-inspection')) return;
  const flag = name.startsWith('Network.') ? 'networkEnabled' : 'storageEnabled';
  for (const s of sessions) {
    if (!s[flag]) continue;
    const out = events[name](params, s);
    if (out !== undefined) s.notify(name, out);
  }
}

// ---- commands

const resources = new Map(); // url -> text
const putNetworkResource = (url, text) => { resources.set(url, text); };
const streams = new Map(); // handle -> { text, at }
let nextStream = 1;
const requestOf = (id) => requests.get(id) ?? fail('Request not found', -32602);
const watching = (on) => { const n = [...sessions].filter((s) => s.networkEnabled).length; if (n === (on ? 1 : 0)) require('internal/inspector/requests')[on ? 'enable' : 'disable'](); };

const network = {
  enable() {
    if (this.networkEnabled) return;
    this.networkEnabled = true;
    this.disposers.set('Network', () => { this.networkEnabled = false; watching(false); });
    watching(true);
  },
  disable() { if (this.networkEnabled) { this.disposers.get('Network')(); this.disposers.delete('Network'); } },
  getRequestPostData({ requestId }) {
    const r = requestOf(requestId);
    if (!r.sentAll) fail('Request data is not finished yet');
    if (!isUtf8(r.requestCharset) && r.requestCharset !== '' || (r.requestCharset === '' && r.sent.length > 0)) fail('Unable to serialize binary request body');
    return { postData: Buffer.concat(r.sent).toString() };
  },
  getResponseBody({ requestId }) {
    const r = requestOf(requestId);
    if (!r.receivedAll) fail('Response data is not finished yet');
    if (r.streaming.size > 0) fail('Response body of the request is been streamed');
    const body = Buffer.concat(r.received);
    return isUtf8(r.charset) ? { body: body.toString(), base64Encoded: false } : { body: body.toString('base64'), base64Encoded: true };
  },
  streamResourceContent({ requestId }) {
    const r = requestOf(requestId), data = Buffer.concat(r.received);
    if (!r.receivedAll) { r.streaming.add(this); r.received = []; }
    return { bufferedData: data.toString('base64') };
  },
  loadNetworkResource({ url }) {
    if (!getOption('--experimental-inspector-network-resource')) fail('Network resource loading is not enabled. This feature is experimental and requires --experimental-inspector-network-resource flag to be set.');
    if (!resources.has(url)) return { resource: { success: false } };
    const stream = `${nextStream++}`;
    streams.set(stream, { data: resources.get(url), at: 0 });
    return { resource: { success: true, stream } };
  },
};
const io = {
  read({ handle, offset, size }) {
    const s = streams.get(handle);
    if (s === undefined) return { data: '', eof: true };
    if (offset !== undefined) s.at = offset;
    const data = s.data.slice(s.at, size === undefined ? undefined : s.at + size);
    s.at += data.length;
    return { data, eof: data === '' };
  },
  close({ handle }) { streams.delete(handle); },
};

const storageKey = () => { const file = getOption('--localstorage-file'); return file ? `file://${require('path').resolve(file)}` : ''; };
function storageFor({ isLocalStorage }) {
  if (isLocalStorage && storageKey() === '') fail('Could not read DOM storage items: storage is unavailable');
  let storage, why = '';
  try { const w = require('internal/webstorage'); storage = isLocalStorage ? w.localStorage : w.sessionStorage; storage?.length; } catch (err) { why = `Uncaught ${err.name}: ${err.message}`; } // eslint-disable-line no-unused-expressions
  if (storage === undefined || why !== '') fail(`Could not read DOM storage items: ${why || 'storage is unavailable'}`);
  return storage;
}
const reporting = () => { require('internal/webstorage').events.report = [...sessions].some((s) => s.storageEnabled) ? (isLocalStorage, name, more) => emitProtocolEvent(`DOMStorage.${name}`, { storageId: { securityOrigin: '', isLocalStorage, storageKey: storageKey() }, ...more }) : undefined; };
const domStorage = {
  enable() { this.storageEnabled = true; this.storages = new Map(); this.disposers.set('DOMStorage', () => { this.storageEnabled = false; reporting(); }); reporting(); },
  disable() { this.disposers.get('DOMStorage')?.(); this.disposers.delete('DOMStorage'); },
  getDOMStorageItems({ storageId: id }) {
    if (!this.storageEnabled) fail('DOMStorage domain is not enabled');
    if (this.storages.has(id.isLocalStorage === true)) return { entries: this.storages.get(id.isLocalStorage === true) };
    const storage = storageFor(id), entries = [];
    try { for (let i = 0; i < storage.length; i++) entries.push([storage.key(i), storage.getItem(storage.key(i))]); } catch { fail('Could not read DOM storage items: the backing file is malformed'); }
    return { entries };
  },
  setDOMStorageItem({ storageId: id, key, value }) { storageFor(id).setItem(key, value); },
  removeDOMStorageItem({ storageId: id, key }) { storageFor(id).removeItem(key); },
  clear({ storageId: id }) { storageFor(id).clear(); },
};
const storage = { getStorageKey: () => ({ storageKey: storageKey() || fail('Could not resolve the storage key path') }) };

module.exports = { emitProtocolEvent, putNetworkResource, network, io, domStorage, storage };
