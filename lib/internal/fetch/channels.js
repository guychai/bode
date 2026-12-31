'use strict';
// The diagnostics channels of undici, over which the inspector and programs follow fetch() and WebSocket, and what NODE_DEBUG shows of them.
const dc = require('diagnostics_channel');

const names = {
  __proto__: null,
  client: ['beforeConnect', 'connected', 'connectError', 'sendHeaders'],
  request: ['create', 'bodySent', 'bodyChunkSent', 'bodyChunkReceived', 'headers', 'trailers', 'error'],
  websocket: ['open', 'close', 'socket_error', 'ping', 'pong'],
  proxy: ['connected'],
};
const channels = { __proto__: null };
for (const area in names) for (const name of names[area]) channels[area === 'proxy' ? 'proxyConnected' : name === 'socket_error' ? 'socketError' : name] = dc.channel(`undici:${area}:${name}`);

/** Writes what comes over some channels to a debug log, unless someone listens to one of them already. */
function follow(log, texts) {
  if (Object.keys(texts).some((name) => channels[name].hasSubscribers)) return;
  for (const name of Object.keys(texts)) channels[name].subscribe((event) => log(...texts[name](event)));
}
const server = ({ connectParams: { host, port, protocol, version } }) => [host, port ? `:${port}` : '', protocol, version];
const client = {
  beforeConnect: (e) => ['connecting to %s%s using %s%s', ...server(e)],
  connected: (e) => ['connected to %s%s using %s%s', ...server(e)],
  connectError: (e) => ['connection to %s%s using %s%s errored - %s', ...server(e), e.error.message],
  sendHeaders: ({ request: r }) => ['sending request to %s %s%s', r.method, r.origin, r.path],
};
const debuglog = (name) => require('util').debuglog(name);
function followForLogs() {
  if (!process.env.NODE_DEBUG) return;
  const forAll = debuglog('undici'), forFetch = debuglog('fetch'), forSockets = debuglog('websocket');
  if (forAll.enabled || forFetch.enabled) {
    const log = forFetch.enabled ? forFetch : forAll;
    follow(log, client);
    follow(log, {
      headers: ({ request: r, response }) => ['received response to %s %s%s - HTTP %d', r.method, r.origin, r.path, response.statusCode],
      trailers: ({ request: r }) => ['trailers received from %s %s%s', r.method, r.origin, r.path],
      error: ({ request: r, error }) => ['request to %s %s%s errored - %s', r.method, r.origin, r.path, error.message],
    });
  }
  if (forSockets.enabled) {
    follow(forAll.enabled ? forAll : forSockets, client);
    follow(forSockets, {
      open: ({ address: a }) => (a == null ? ['connection opened'] : ['connection opened %s%s', a.address, a.port ? `:${a.port}` : '']),
      close: ({ websocket, code, reason }) => ['closed connection to %s - %s %s', websocket.url, code, reason],
      socketError: (err) => ['connection errored - %s', err.message],
      ping: () => ['ping received'], pong: () => ['pong received'],
    });
  }
}
followForLogs();
require('internal/moment').holds({ renew: followForLogs });

module.exports = { channels };
