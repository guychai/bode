'use strict';
// fetch() and WebSocket report on the diagnostics channels that undici has, for the inspector and for programs.
const dc = require('diagnostics_channel');

const kQuiet = Symbol.for('nodejs.http.quiet'); // see _http_client
const names = ['create', 'bodyChunkSent', 'bodySent', 'headers', 'bodyChunkReceived', 'trailers', 'error'];
const request = Object.fromEntries(names.map((name) => [name, dc.channel(`undici:request:${name}`)]));
const websocket = Object.fromEntries(['open', 'close'].map((name) => [name, dc.channel(`undici:websocket:${name}`)]));

/** Tells of a request that is about to be sent, and of its answer. `headers` is a flat list of names and values. */
function watch(req, url, headers, body) {
  if (!names.some((name) => request[name].hasSubscribers)) return;
  const about = { origin: url.origin, path: `${url.pathname}${url.search}`, method: req.method, headers, body, completed: false, aborted: false };
  const tell = (name, more) => { if (request[name].hasSubscribers) request[name].publish({ request: about, ...more }); };
  tell('create');
  const { write, end } = req;
  req.write = function(chunk, ...rest) { tell('bodyChunkSent', { chunk }); return write.call(this, chunk, ...rest); };
  req.end = function(chunk, ...rest) { if (chunk != null) tell('bodyChunkSent', { chunk }); const r = end.call(this, chunk, ...rest); tell('bodySent'); return r; };
  req.on('error', (error) => { about.aborted = true; tell('error', { error }); });
  req.on('response', (message) => {
    tell('headers', { response: { statusCode: message.statusCode, headers: message.rawHeaders.map((h) => Buffer.from(h, 'latin1')), statusText: message.statusMessage } });
    // what comes counts, whether or not the program reads it
    const { push } = message;
    message.push = function(chunk, encoding) {
      if (about.completed) return push.call(this, chunk, encoding);
      if (chunk === null) { about.completed = true; tell('trailers', { trailers: message.rawTrailers }); } else tell('bodyChunkReceived', { chunk });
      return push.call(this, chunk, encoding);
    };
  });
}

module.exports = {
  kQuiet, watch,
  opened(socket, { statusCode, statusMessage, headers }) { if (websocket.open.hasSubscribers) websocket.open.publish({ address: undefined, protocol: headers['sec-websocket-protocol'] ?? '', extensions: '', websocket: socket, handshakeResponse: { status: statusCode, statusText: statusMessage, headers } }); },
  closed(socket, code, reason) { if (websocket.close.hasSubscribers) websocket.close.publish({ websocket: socket, code, reason }); },
};
