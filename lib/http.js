'use strict';
const agents = require('_http_agent');
const { ClientRequest } = require('_http_client');
const { methods, parsers } = require('_http_common');
const { IncomingMessage } = require('_http_incoming');
const { OutgoingMessage, isValidHeaderName, isValidHeaderValue, validateHeaderName, validateHeaderValue } = require('_http_outgoing');
const { _connectionListener, STATUS_CODES, Server, ServerResponse } = require('_http_server');
const { parseProxyUrl, getGlobalAgent, redactProxyUrl } = require('internal/http');
const { URL } = require('internal/url');
const { getOption } = require('internal/options');
const { validateInteger, validateObject } = require('internal/validators');
const { codes: { ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_OUT_OF_RANGE, ERR_PROXY_INVALID_CONFIG } } = require('internal/errors');

function createServer(opts, requestListener) { return new Server(opts, requestListener); }
function request(url, options, cb) { return new ClientRequest(url, options, cb); }
function get(url, options, cb) {
  const req = request(url, options, cb);
  req.end();
  return req;
}

/** Sends requests through the proxies that `env` names. Returns a function that undoes it. */
function setGlobalProxyFromEnv(env = process.env) {
  validateObject(env, 'proxyEnv');
  const proxies = [parseProxyUrl(env, 'http:'), parseProxyUrl(env, 'https:')];
  for (const url of proxies) if (url && !URL.canParse(url)) throw new ERR_PROXY_INVALID_CONFIG(redactProxyUrl(url));
  if (!proxies[0] && !proxies[1]) return () => {};
  const { getGlobalDispatcher, setGlobalDispatcher } = require('internal/fetch/agent'), dispatcher = getGlobalDispatcher();
  setGlobalDispatcher(new (require('internal/fetch/proxy').EnvHttpProxyAgent)({ httpProxy: proxies[0], httpsProxy: proxies[1], noProxy: env.no_proxy || env.NO_PROXY }));
  const before = agents.globalAgent, https = proxies[1] ? require('https') : undefined, beforeTls = https?.globalAgent;
  if (proxies[0]) agents.globalAgent = getGlobalAgent(env, agents.Agent);
  if (https) https.globalAgent = getGlobalAgent(env, https.Agent);
  return function restore() { agents.globalAgent = before; if (https) https.globalAgent = beforeTls; setGlobalDispatcher(dispatcher); };
}

// ---- masking of WebSocket frames

function checkView(value, name) { if (!ArrayBuffer.isView(value)) throw new ERR_INVALID_ARG_TYPE(name, ['Buffer', 'TypedArray', 'DataView'], value); }
const bytesOf = (view) => new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
function maskBytes(from, to, offset, length, key, name) {
  if (sys.isImmutable(to)) throw new ERR_INVALID_ARG_VALUE(name, to, 'must not be backed by an immutable ArrayBuffer');
  if (length > 0) sys.httpMask(bytesOf(from), bytesOf(to), offset, length, bytesOf(key));
}
function checkKey(key) {
  checkView(key, 'mask');
  if (key.byteLength !== 4) throw new ERR_INVALID_ARG_VALUE('mask', key, 'must be 4 bytes long');
}
function websocketMask(source, mask, output, offset, length) {
  checkView(source, 'source');
  checkKey(mask);
  checkView(output, 'output');
  const size = output.byteLength;
  validateInteger(offset, 'offset', 0, size);
  validateInteger(length, 'length', 0, source.byteLength);
  if (length > size - offset) throw new ERR_OUT_OF_RANGE('length', `<= ${size - offset}`, length);
  maskBytes(source, output, offset, length, mask, 'output');
}
function websocketUnmask(buffer, mask) {
  checkView(buffer, 'buffer');
  checkKey(mask);
  maskBytes(buffer, buffer, 0, buffer.byteLength, mask, 'buffer');
}

module.exports = {
  _connectionListener, METHODS: methods.toSorted(), STATUS_CODES, Agent: agents.Agent, ClientRequest, IncomingMessage, OutgoingMessage, Server, ServerResponse, createServer,
  isValidHeaderName, isValidHeaderValue, validateHeaderName, validateHeaderValue, get, request,
  setMaxIdleHTTPParsers(max) {
    validateInteger(max, 'max', 1);
    parsers.max = max;
  },
  setGlobalProxyFromEnv, websocketMask, websocketUnmask,
};
const define = (name, accessors) => Object.defineProperty(module.exports, name, { __proto__: null, configurable: true, enumerable: true, ...accessors });
define('maxHeaderSize', { get() { return getOption('--max-http-header-size'); } });
define('globalAgent', { get() { return agents.globalAgent; }, set(value) { agents.globalAgent = value; } });
define('WebSocket', { get() { return require('internal/fetch/websocket').WebSocket; } });
define('CloseEvent', { get() { return require('internal/fetch/events').CloseEvent; } });
define('MessageEvent', { get() { return require('internal/worker/messaging').MessageEvent; } });
