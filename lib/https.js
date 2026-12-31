'use strict';
// node:https: the classes of http over TLS.
const net = require('net');
const tls = require('tls');
const { Agent: HttpAgent } = require('_http_agent');
const { ClientRequest } = require('_http_client');
const { Server: HttpServer, setupConnectionsTracking, storeHTTPOptions, httpServerPreClose, _connectionListener } = require('_http_server');
const { extend, kProxyConfig, kWaitForProxyTunnel, checkShouldUseProxy, getGlobalAgent, envForProxies } = require('internal/http');
const { URL, urlToHttpOptions, isURL } = require('internal/url');
const { once, promisify } = require('internal/util');
const { validateObject } = require('internal/validators');
const { getOption } = require('internal/options');
const { ERR_PROXY_TUNNEL } = require('internal/errors').codes;
let debug = require('util').debuglog('https', (fn) => { debug = fn; });

function Server(options, requestListener) {
  if (!(this instanceof Server)) return new Server(options, requestListener);
  if (typeof options === 'function') { requestListener = options; options = {}; } else if (options === undefined || options === null) options = {};
  else validateObject(options, 'options');
  storeHTTPOptions.call(this, options);
  tls.Server.call(this, { noDelay: true, ALPNProtocols: options.ALPNProtocols || options.ALPNCallback ? undefined : ['http/1.1'], ...options }, _connectionListener);
  this.httpAllowHalfOpen = false;
  if (requestListener) this.on('request', requestListener);
  this.on('tlsClientError', (err, socket) => { if (!this.emit('clientError', err, socket)) socket.destroy(err); });
  this.timeout = 0;
  this.maxHeadersCount = null;
  this.on('listening', setupConnectionsTracking);
}
const { closeAllConnections, closeIdleConnections, setTimeout } = HttpServer.prototype;
extend(Server, tls.Server, {
  closeAllConnections, closeIdleConnections, setTimeout,
  close(...args) { httpServerPreClose(this); Reflect.apply(tls.Server.prototype.close, this, args); return this; },
});
Server.prototype[Symbol.asyncDispose] = async function() { await promisify(this.close).call(this); };
const createServer = (options, requestListener) => new Server(options, requestListener);

// ---- through a proxy: CONNECT, and then TLS with the server itself inside

const timedOut = (ms) => Object.assign(new ERR_PROXY_TUNNEL(`Connection to establish proxy tunnel timed out after ${ms}ms`), { proxyTunnelTimeout: ms });
/** The CONNECT request and what follows it, or undefined when there is no proxy for the destination. */
function tunnelFor(agent, options) {
  const proxy = agent[kProxyConfig];
  if (!proxy || (options.protocol || agent.protocol) !== 'https:' || !checkShouldUseProxy(proxy, options)) return undefined;
  const { host } = options, ip = net.isIP(host), endpoint = `${ip === 6 ? `[${host}]` : host}:${options.port || agent.defaultPort}`;
  if (/[\r\n]/.test(endpoint)) throw new ERR_PROXY_TUNNEL('Invalid host');
  const lines = [`CONNECT ${endpoint} HTTP/1.1`, ...(proxy.auth ? [`proxy-authorization: ${proxy.auth}`] : []), ...(agent.keepAlive || agent.maxSockets !== Infinity ? ['proxy-connection: keep-alive'] : []), `host: ${endpoint}`];
  return {
    endpoint, proxy, payload: `${lines.join('\r\n')}\r\n\r\n`, maxHeaderSize: options.maxHeaderSize || getOption('--max-http-header-size'), timeout: options.timeout,
    options: { __proto__: null, servername: options.servername || ip ? undefined : host, ...options },
  };
}
/** Asks the proxy on `socket` for the tunnel, and calls back with the connection inside it. */
function openTunnel(socket, tunnel, callback) {
  const { proxy, endpoint, maxHeaderSize, timeout, options } = tunnel;
  let head = Buffer.alloc(0);
  const finish = (err, result = socket) => {
    for (const [event, fn] of listeners) socket.removeListener(event, fn);
    socket.setTimeout(0);
    if (err) callback(err, result);
  };
  /** Whether that was all. */
  const take = (chunk) => {
    head = Buffer.concat([head, chunk]);
    const end = head.indexOf('\r\n\r\n');
    if ((end === -1 ? head.length : end + 4) > maxHeaderSize) { finish(new ERR_PROXY_TUNNEL(`Proxy response headers exceeded ${maxHeaderSize} bytes`)); return true; }
    if (end === -1) return false;
    const line = head.toString('utf8', 0, head.indexOf('\r\n')), status = line.split(' ')[1];
    if (status !== '200') { finish(Object.assign(new ERR_PROXY_TUNNEL(`Failed to establish tunnel to ${endpoint} via ${proxy.href}: ${line}`), { statusCode: Number.parseInt(status) })); return true; }
    finish();
    let inside;
    const failed = (err) => callback(err, inside);
    try {
      inside = tls.connect({ ...options, socket }, () => { inside.removeListener('error', failed); callback(null, inside); });
    } catch (err) { socket.destroy(); callback(err, socket); return true; }
    if (options[kOwnCheck]) inside[kOwnCheck] = true;
    inside.on('free', () => socket.emit('free'));
    inside.on('error', failed);
    return true;
  };
  const read = () => { for (let chunk; (chunk = socket.read()) !== null;) if (take(chunk)) return; socket.once('readable', read); };
  const listeners = [['error', (err) => finish(err)], ['end', () => finish(new ERR_PROXY_TUNNEL('Connection to establish proxy tunnel ended unexpectedly'))], ['readable', read]];
  if (timeout > 0) socket.setTimeout(timeout, () => finish(timedOut(timeout)));
  for (const [event, fn] of listeners) if (fn !== read) socket.on(event, fn);
  socket.write(tunnel.payload);
  read();
}
function connectThrough(proxy, tunnel, callback) {
  const { timeout } = tunnel, via = { ...proxy.proxyConnectionOptions };
  const onError = (err) => finish(err, socket), onTimeout = () => finish(timedOut(timeout), socket);
  const finish = once((err, result) => {
    socket.removeListener('error', onError);
    socket.removeListener('timeout', onTimeout);
    if (err?.code === 'ERR_PROXY_TUNNEL' && !err.statusCode) socket.destroy();
    callback?.(err, result);
  });
  const socket = (proxy.protocol === 'http:' ? net : tls).connect(via, () => { socket.removeListener('error', onError); openTunnel(socket, tunnel, finish); });
  socket.on('error', onError);
  if (timeout) socket.setTimeout(timeout, onTimeout);
  socket[kWaitForProxyTunnel] = true;
  return socket;
}

// ---- the agent

/** Set for requests that check the server's identity in their own way: their connections and sessions are not shared. */
const kOwnCheck = Symbol('per-request checkServerIdentity');
let checks = 0;
const ownCheck = (options) => options.checkServerIdentity !== undefined && options.checkServerIdentity !== tls.checkServerIdentity;

function createConnection(...args) {
  const at = args.findIndex((a) => a !== null && typeof a === 'object');
  // the object itself is only ours when it came alone
  let options = at === 0 ? args[0] : at > 0 && at < 3 ? { ...args[at] } : {};
  if (typeof args[0] === 'number') options.port = args[0];
  if (typeof args[1] === 'string') options.host = args[1];
  const callback = typeof args.at(-1) === 'function' ? args.at(-1) : undefined, key = options[kOwnCheck] ? undefined : options._agentKey;
  debug('createConnection', options);
  const session = key && this._getSession(key);
  if (session) options = { session, ...options };
  const tunnel = tunnelFor(this, options), socket = tunnel === undefined ? tls.connect(options) : connectThrough(this[kProxyConfig], tunnel, callback);
  if (options[kOwnCheck]) socket[kOwnCheck] = true;
  if (key) {
    socket.on('session', (s) => this._cacheSession(key, s));
    socket.once('close', (err) => { if (err) this._evictSession(key); });
  }
  return socket;
}

function Agent(options) {
  if (!(this instanceof Agent)) return new Agent(options);
  options = { __proto__: null, ...options };
  options.defaultPort ??= 443;
  options.protocol ??= 'https:';
  HttpAgent.call(this, options);
  this.maxCachedSessions = this.options.maxCachedSessions === undefined ? 100 : this.options.maxCachedSessions;
  this._sessionCache = { map: {}, list: [] };
}

const ids = new WeakMap();
let lastId = 0;
/** Text that is the same for the same value and no other; objects count by identity. */
function keyOf(value) {
  if (value === undefined) return '';
  if (value === null) return 'n';
  if (Array.isArray(value)) return `a${value.length}${value.map((v) => { const k = keyOf(v); return `:${k.length}:${k}`; }).join('')}`;
  if (ArrayBuffer.isView(value)) return `v${value.byteLength}:${Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('base64')}`;
  if (typeof value === 'object' || typeof value === 'function') {
    if (!ids.has(value)) ids.set(value, ++lastId);
    return `o${ids.get(value)}`;
  }
  const text = String(value);
  return `${(typeof value)[0]}${text.length}:${text}`;
}
/** Keys and PFX files, each with its passphrase; `bytes` is the property of a list's items they are in. */
function keyOfKeys(value, passphrase, bytes) {
  if (!Array.isArray(value)) return `${keyOf(value)}:${keyOf(passphrase)}`;
  return `a${value.length}${value.map((item) => {
    const isPair = item !== null && typeof item === 'object' && !ArrayBuffer.isView(item), given = (v, other) => ((bytes === 'buf' ? v : v !== undefined) ? v : other);
    const k = isPair ? `${keyOf(given(item[bytes], item))}:${keyOf(given(item.passphrase, passphrase))}` : `${keyOf(item)}:${keyOf(passphrase)}`;
    return `:${k.length}:${k}`;
  }).join('')}`;
}
// What tells connections apart beside their destination, in the order Node has it: how each is written, when it is there.
const plain = (v) => v || '', given = (v) => (v === undefined ? '' : v), keyed = (v) => (v ? keyOf(v) : '');
const kNameParts = [
  ['ca', keyed], ['cert', keyed], ['clientCertEngine', plain], ['ciphers', plain], ['key', (v, o) => (v ? keyOfKeys(v, o.passphrase, 'pem') : '')], ['pfx', (v, o) => (v ? keyOfKeys(v, o.passphrase, 'buf') : '')],
  ['rejectUnauthorized', given], ['servername', (v, o) => (v && v !== o.host ? v : '')], ['minVersion', plain], ['maxVersion', plain], ['secureProtocol', plain], ['crl', keyed], ['honorCipherOrder', given], ['ecdhCurve', plain],
  ['dhparam', plain], ['secureOptions', given], ['sessionIdContext', plain], ['sigalgs', (v) => (v ? JSON.stringify(v) : '')], ['privateKeyIdentifier', plain], ['privateKeyEngine', plain], ['secureContext', keyed],
  ['allowPartialTrustChain', keyOf], ['ALPNProtocols', keyed], ['certificateCompression', keyed], ['minDHSize', keyOf], ['pskCallback', keyed], ['requestOCSP', keyOf], ['session', keyed],
];

/** What getName() of an agent said last, and what it was made of. */
const names = new WeakMap();
function lastOf(agent) {
  // (it can be called without an agent)
  if (typeof agent !== 'object' || agent === null) agent = names;
  let last = names.get(agent);
  if (last === undefined) names.set(agent, last = { made: new Array(kNameParts.length + 3), rest: undefined, where: undefined, name: undefined });
  return last;
}

extend(Agent, HttpAgent, {
  createConnection,
  addRequest(req, options, port /* legacy */, localAddress /* legacy */) {
    if (options && options[kOwnCheck] === undefined && ownCheck(options) && this.options.checkServerIdentity === undefined) options = { ...options, [kOwnCheck]: ++checks };
    return HttpAgent.prototype.addRequest.call(this, req, options, port, localAddress);
  },
  keepSocketAlive(socket) { return !socket[kOwnCheck] && HttpAgent.prototype.keepSocketAlive.call(this, socket); },
  /**
   * Asked for three times with each request, mostly for what it was asked for last, and long where there is a `ca`: the last answer stays, with what it was made of.
   * It is kept as the name of a property, which it will be: another text with the same contents would have to be read through each time.
   */
  getName(options = {}) {
    const where = HttpAgent.prototype.getName.call(this, options), last = lastOf(this), { made } = last;
    let same = last.rest !== undefined;
    for (let i = 0; i < made.length; i++) {
      const v = i < kNameParts.length ? options[kNameParts[i][0]] : i === kNameParts.length ? options.passphrase : i === kNameParts.length + 1 ? options.host : options[kOwnCheck];
      // bytes and lists can be others the next time, though they are the same object
      if (v !== made[i] || (typeof v === 'object' && v !== null)) { same = false; made[i] = v; }
    }
    if (same && where === last.where) return last.name;
    if (!same) {
      last.rest = '';
      for (const { 0: k, 1: text } of kNameParts) last.rest += `:${text(options[k], options)}`;
      if (options[kOwnCheck]) last.rest += `:${options[kOwnCheck]}`;
    }
    last.where = where;
    return last.name = Object.keys({ [where + last.rest]: 0 })[0];
  },
  _getSession(key) { return this._sessionCache.map[key]; },
  _cacheSession(key, session) {
    const { map, list } = this._sessionCache;
    if (this.maxCachedSessions === 0) return;
    if (!map[key]) {
      if (list.length >= this.maxCachedSessions) delete map[list.shift()];
      list.push(key);
    }
    map[key] = session;
  },
  _evictSession(key) {
    const { map, list } = this._sessionCache, at = list.indexOf(key);
    if (at === -1) return;
    list.splice(at, 1);
    delete map[key];
  },
});

function agentChecks({ agent, createConnection: own }) {
  if (agent === false) return false;
  if (agent === null || agent === undefined) { if (typeof own === 'function') return false; agent = module.exports.globalAgent; }
  return agent?.options?.checkServerIdentity !== undefined;
}
function request(...args) {
  let options = {};
  if (typeof args[0] === 'string') options = urlToHttpOptions(new URL(args.shift())); else if (isURL(args[0])) options = urlToHttpOptions(args.shift());
  if (args[0] && typeof args[0] !== 'function') Object.assign(options, args.shift());
  if (ownCheck(options) && !agentChecks(options)) options[kOwnCheck] = ++checks;
  options._defaultAgent = module.exports.globalAgent;
  return new ClientRequest(options, ...args);
}
function get(input, options, cb) {
  const req = request(input, options, cb);
  req.end();
  return req;
}
module.exports = { Agent, globalAgent: getGlobalAgent(envForProxies(), Agent), Server, createServer, get, request };
