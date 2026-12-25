'use strict';
// Reports the requests of http, http2, fetch and WebSocket to clients of the Network domain.
const dc = require('diagnostics_channel');
const EventEmitter = require('events');
const { emitProtocolEvent } = require('internal/inspector/network');

const tell = (name, params) => emitProtocolEvent(`Network.${name}`, params);
const ids = new WeakMap(); // request, stream or socket -> { requestId, url }
let last = 0;
const begin = (key, url) => { const it = { requestId: `node-network-event-${++last}`, url }; ids.set(key, it); return it; };
const now = () => performance.now() / 1000;

function typeOf(value) {
  let type;
  try { type = new (require('util').MIMEType)(`${value}`); } catch { return { mimeType: '', charset: '' }; }
  return { mimeType: type.essence.toLowerCase(), charset: (type.params.get('charset') ?? '').toLowerCase() };
}
/** Headers as text, from pairs of names and values. */
function dictionary(pairs) {
  const headers = {};
  let type = { mimeType: undefined, charset: undefined };
  for (const [name, value] of pairs) {
    const key = `${name}`.toLowerCase(), joint = key === 'cookie' ? '; ' : key === 'set-cookie' ? '\n' : ', ';
    if (key === 'content-type') type = typeOf(value);
    const text = Array.isArray(value) ? value.join(joint) : `${value}`;
    headers[name] = Object.hasOwn(headers, name) ? `${headers[name]}${joint}${text}` : text;
  }
  return { headers, ...type };
}
const pairsOf = (list) => { const out = []; for (let i = 0; i < list.length; i += 2) out.push([`${list[i]}`, `${list[i + 1]}`]); return out; };

function started(key, url, method, { headers, charset }, hasPostData) {
  const { requestId } = begin(key, url);
  tell('requestWillBeSent', { requestId, timestamp: now(), wallTime: Date.now(), charset, request: { url, method, headers, hasPostData } });
}
function responded(key, type, status, statusText, { headers, mimeType, charset }) {
  const it = ids.get(key);
  if (it !== undefined) tell('responseReceived', { requestId: it.requestId, timestamp: now(), type, response: { url: it.url, status, statusText, headers, mimeType, charset } });
}
const known = (fn) => (key, ...args) => { const it = ids.get(key); if (it !== undefined) fn(it.requestId, ...args); };
const failed = known((requestId, type, error) => tell('loadingFailed', { requestId, timestamp: now(), type, errorText: error.message }));
const finished = known((requestId) => tell('loadingFinished', { requestId, timestamp: now() }));
const received = known((requestId, data) => tell('dataReceived', { requestId, timestamp: now(), dataLength: data.byteLength, encodedDataLength: data.byteLength, data }));
const sent = known((requestId, data) => { const bytes = Buffer.from(data); tell('dataSent', { requestId, timestamp: now(), dataLength: bytes.byteLength, data: bytes }); });
const sentAll = known((requestId) => tell('dataSent', { requestId, finished: true }));
/** Hears of data without making the stream flow. */
const listen = (stream, key) => { Reflect.apply(EventEmitter.prototype.on, stream, ['data', (chunk) => received(key, chunk)]); };

const listeners = {
  'http.client.request.created'({ request }) {
    const all = dictionary(Object.entries(request.getHeaders())), { path } = request;
    started(request, /^https?:\/\//.test(path) ? path : `${request.protocol}//${request.getHeader('host')}${path}`, request.method, all);
  },
  'http.client.request.error'({ request, error }) { failed(request, 'Other', error); },
  'http.client.response.finish'({ request, response }) {
    if (!ids.has(request)) return;
    responded(request, 'Other', response.statusCode, response.statusMessage ?? '', dictionary(Object.entries(response.headers)));
    listen(response, request);
    response.once('end', () => finished(request));
  },
  'http2.client.stream.created'({ stream, headers }) { started(stream, `${headers[':scheme']}://${headers[':authority']}${headers[':path']}`, headers[':method'], dictionary(Object.entries(headers)), !stream.writableEnded); },
  'http2.client.stream.error'({ stream, error }) { failed(stream, 'Other', error); },
  'http2.client.stream.finish'({ stream, headers }) {
    if (!ids.has(stream)) return;
    responded(stream, 'Other', headers[':status'], '', dictionary(Object.entries(headers)));
    listen(stream, stream);
  },
  'http2.client.stream.close'({ stream }) { if (stream.rstCode === 0) finished(stream); },
  'http2.client.stream.bodyChunkSent'({ stream, writev, data, encoding }) {
    const bytes = (chunk, enc) => (typeof chunk === 'string' ? Buffer.from(chunk, enc) : chunk);
    sent(stream, writev ? Buffer.concat(data.map((d) => (data.allBuffers ? d : bytes(d.chunk, d.encoding)))) : bytes(data, encoding));
  },
  'http2.client.stream.bodySent'({ stream }) { sentAll(stream); },
  'undici:request:create'({ request }) { started(request, `${request.origin}${request.path}`, request.method, dictionary(pairsOf(request.headers)), request.body != null); },
  'undici:request:error'({ request, error }) { failed(request, 'Fetch', error); },
  'undici:request:headers'({ request, response }) { responded(request, 'Fetch', response.statusCode, response.statusText, dictionary(pairsOf(response.headers))); },
  'undici:request:trailers'({ request }) { finished(request); },
  'undici:request:bodyChunkSent'({ request, chunk }) { sent(request, chunk); },
  'undici:request:bodySent'({ request }) { sentAll(request); },
  'undici:request:bodyChunkReceived'({ request, chunk }) { received(request, chunk); },
  'undici:websocket:open'({ websocket, handshakeResponse }) {
    const url = `${websocket.url}`, { requestId } = begin(websocket, url);
    tell('webSocketCreated', { requestId, url });
    tell('webSocketHandshakeResponseReceived', { requestId, timestamp: now(), response: handshakeResponse });
  },
  'undici:websocket:close'({ websocket }) { const it = ids.get(websocket); if (it !== undefined) tell('webSocketClosed', { requestId: it.requestId, timestamp: now() }); },
};
module.exports = {
  enable() { for (const [name, fn] of Object.entries(listeners)) dc.subscribe(name, fn); },
  disable() { for (const [name, fn] of Object.entries(listeners)) dc.unsubscribe(name, fn); },
};
