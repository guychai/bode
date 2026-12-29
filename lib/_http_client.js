'use strict';
// ClientRequest: sends a request over a socket from its agent and parses the response.
const net = require('net');
const { addAbortSignal, finished } = require('stream');
const { HTTPParser, parsers, freeParser, prepareError, calculateLenientFlags, kSkipPendingData, _checkIsHttpToken: isToken } = require('_http_common');
const { OutgoingMessage, kHighWaterMark, kUniqueHeaders, parseUniqueHeadersOption } = require('_http_outgoing');
const { kDetachAbortSignal } = require('_http_incoming');
const Agent = require('_http_agent');
const { extend, members, kOutHeaders, kNeedDrain, kProxyConfig, kForFetch, checkShouldUseProxy, setHttpParserOptions } = require('internal/http');
const { hasObserver, startPerf, stopPerf } = require('internal/perf_observe');
const { tracing, traceBegin, traceEnd } = require('internal/trace_events');
const kTrace = Symbol('kTraceEvent');
const { URL, urlToHttpOptions, isURL } = require('internal/url');
const { once } = require('internal/util');
const { getTimerDuration } = require('internal/timers');
const {
  ConnResetException, codes: { ERR_HTTP_HEADERS_SENT, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_INVALID_HTTP_TOKEN, ERR_INVALID_PROTOCOL, ERR_UNESCAPED_CHARACTERS },
} = require('internal/errors');
const { validateBoolean, validateInteger, validatePort, validateString } = require('internal/validators');
const dc = require('diagnostics_channel');
let debug = require('util').debuglog('http', (fn) => { debug = fn; });

const requestCreated = dc.channel('http.client.request.created'), requestStart = dc.channel('http.client.request.start');
/** Requests of fetch() and WebSocket have it: these tell of themselves on channels of their own. */
const kQuiet = Symbol.for('nodejs.http.quiet'); // for fetch(): true, or 'no body' where none follows, whatever the method
const requestError = dc.channel('http.client.request.error'), responseFinish = dc.channel('http.client.response.finish');
const kError = Symbol('kError'), kPath = Symbol('kPath'), kAuthority = Symbol('kAuthority'), kAbsolutePath = Symbol('kProxyRewrittenToAbsolute'), kStatistics = Symbol('ClientRequestStatistics');
const bodyless = new Set(['GET', 'HEAD', 'DELETE', 'OPTIONS', 'TRACE', 'CONNECT']); // methods that usually have no body

function emitError(req, error) {
  if (requestError.hasSubscribers && !req[kQuiet]) requestError.publish({ request: req, error });
  req.emit('error', error);
}
function checkPath(path) {
  path = String(path);
  if (/[^\u0021-\u00ff]/.test(path)) throw new ERR_UNESCAPED_CHARACTERS('Request path');
  return path;
}
function checkHost(host, name) {
  if (host != null && typeof host !== 'string') throw new ERR_INVALID_ARG_TYPE(`options.${name}`, ['string', 'undefined', 'null'], host);
  return host;
}

function ClientRequest(input, options, cb) {
  OutgoingMessage.call(this);
  let fromURL = false;
  if (typeof input === 'string' || isURL(input)) {
    input = urlToHttpOptions(typeof input === 'string' ? new URL(input) : input);
    fromURL = true;
  } else { cb = options; options = input; input = null; }
  if (typeof options === 'function') { cb = options; options = input || {}; } else {
    if (options != null && Object.hasOwn(options, 'path')) fromURL = false;
    options = { __proto__: null, ...input, ...options };
  }
  if (options.highWaterMark != null) this[kHighWaterMark] = options.highWaterMark;

  const defaultAgent = options._defaultAgent || Agent.globalAgent;
  let { agent } = options;
  if (agent === false) agent = new defaultAgent.constructor();
  else if (agent == null) { if (typeof options.createConnection !== 'function') agent = defaultAgent; } else if (typeof agent.addRequest !== 'function') {
    throw new ERR_INVALID_ARG_TYPE('options.agent', ['Agent-like Object', 'undefined', 'false'], agent);
  }
  this.agent = agent;
  const protocol = options.protocol || defaultAgent.protocol, expected = agent?.protocol || defaultAgent.protocol;
  if (options.path) checkPath(options.path);
  if (protocol !== expected) throw new ERR_INVALID_PROTOCOL(protocol, expected);

  const defaultPort = options.defaultPort || agent?.defaultPort;
  const connection = { __proto__: null, ...options }; // the options for the agent and the socket
  const port = connection.port = options.port || defaultPort || 80;
  const host = connection.host = checkHost(options.hostname, 'hostname') || checkHost(options.host, 'host') || 'localhost';
  const setHost = options.setHost !== undefined ? Boolean(options.setHost) : options.setDefaultHeaders !== false;
  this._removedConnection = this._removedContLen = this._removedTE = options.setDefaultHeaders === false;
  this.socketPath = options.socketPath;
  if (options.timeout !== undefined) this.timeout = getTimerDuration(options.timeout, 'timeout');
  if (options.signal) {
    addAbortSignal(options.signal, this);
    delete connection.signal;
  }

  let { method } = options;
  if (method != null) validateString(method, 'options.method');
  if (method && !isToken(method)) throw new ERR_INVALID_HTTP_TOKEN('Method', method);
  method = this.method = method ? method.toUpperCase() : 'GET';
  if (options.maxHeaderSize !== undefined) validateInteger(options.maxHeaderSize, 'maxHeaderSize', 0);
  this.maxHeaderSize = options.maxHeaderSize;
  setHttpParserOptions(this, options);
  if (options.joinDuplicateHeaders !== undefined) validateBoolean(options.joinDuplicateHeaders, 'options.joinDuplicateHeaders');
  this.joinDuplicateHeaders = options.joinDuplicateHeaders;
  this[kPath] = options.path || '/';
  if (method === 'CONNECT' && fromURL && this[kPath][0] === '/') this[kPath] = this[kPath].slice(1) || '/'; // an authority, not a path
  if (cb) this.once('response', cb);
  this.useChunkedEncodingByDefault = !bodyless.has(method) && options[kQuiet] !== 'no body';
  this._ended = false;
  this.res = null;
  this.aborted = false;
  this.timeoutCb = null;
  this.upgradeOrConnect = false;
  this.parser = null;
  this.maxHeadersCount = null;
  this.reusedSocket = false;
  this.host = host;
  this.protocol = protocol;
  this[kAbsolutePath] = false;
  if (agent) {
    // Without keep-alive there is only a point in it when others may wait for the socket.
    this.shouldKeepAlive = Boolean(agent.keepAlive) || Number.isFinite(agent.maxSockets);
    this._last = !this.shouldKeepAlive;
  }

  const bare = /^[^[].*:.*:/.test(host) || /^::/.test(host) ? `[${host}]` : host; // IPv6
  this[kAuthority] = port && +port !== defaultPort ? `${bare}:${port}` : bare;
  const { headers } = options, firstLine = () => `${this.method} ${this.path} HTTP/1.1\r\n`;
  if (Array.isArray(headers)) {
    useProxy(this, connection, bare, port, undefined, headers);
    this._storeHeader(firstLine(), headers);
  } else {
    if (headers) for (const name of Object.keys(headers)) this.setHeader(name, headers[name]);
    const given = this.getHeader('host');
    if (host && !given && setHost) this.setHeader('Host', method === 'CONNECT' && options.path ? String(this.path) : this[kAuthority]);
    if (options.auth && !this.getHeader('Authorization')) this.setHeader('Authorization', `Basic ${Buffer.from(options.auth).toString('base64')}`);
    useProxy(this, connection, bare, port, given);
    if (this.getHeader('expect')) this._storeHeader(firstLine(), this[kOutHeaders]);
  }
  this[kUniqueHeaders] = parseUniqueHeadersOption(options.uniqueHeaders);

  if (agent) agent.addRequest(this, connection);
  else {
    this._last = true;
    this.shouldKeepAlive = false;
    connection.path = connection.socketPath || undefined; // of a local socket, not of the request
    if (typeof connection.createConnection === 'function') {
      const done = once((err, socket) => { if (err) process.nextTick(emitError, this, err); else this.onSocket(socket); });
      try {
        const socket = connection.createConnection(connection, done);
        if (socket) done(null, socket);
      } catch (err) { done(err); }
    } else this.onSocket(net.createConnection(connection));
  }
  if (options[kQuiet]) this[kQuiet] = true;
  if (requestCreated.hasSubscribers && !this[kQuiet]) requestCreated.publish({ request: this });
}

extend(ClientRequest, OutgoingMessage);
Object.defineProperty(ClientRequest.prototype, 'path', { __proto__: null, configurable: true, enumerable: true, get() { return this[kPath]; }, set(value) { this[kPath] = checkPath(value); } });
members(ClientRequest, {
  _finish() {
    OutgoingMessage.prototype._finish.call(this);
    if (tracing.on) traceBegin(this, kTrace, 'node.http', 'http.client.request');
    if (hasObserver('http')) {
      const url = this[kAbsolutePath] ? this.path : `${this.protocol}//${this[kAuthority]}${this.path}`;
      startPerf(this, kStatistics, { type: 'http', name: 'HttpClient', detail: { req: { method: this.method, url, headers: this.getHeaders?.() ?? {} } } });
    }
    if (requestStart.hasSubscribers && !this[kQuiet]) requestStart.publish({ request: this });
  },
  _implicitHeader() {
    if (this._header) throw new ERR_HTTP_HEADERS_SENT('render');
    this._storeHeader(`${this.method} ${this.path} HTTP/1.1\r\n`, this[kOutHeaders]);
  },
  abort() {
    if (this.aborted) return;
    this.aborted = true;
    process.nextTick(() => this.emit('abort'));
    this.destroy();
  },
  destroy(err) {
    if (this.destroyed) return this;
    this.destroyed = true;
    this.res?._dump(); // frees the parser when its buffer was full
    if (this.writableFinished && this.res?.complete) return this; // the socket is the agent's again
    this[kError] = err;
    this.socket?.destroy(err);
    return this;
  },
  onSocket(socket, err) {
    if (socket && !err) {
      // Failures before the next tick belong to this request as well.
      socket._httpMessage = this;
      socket.on('error', onSocketError);
    }
    process.nextTick(attach, this, socket, err);
  },
  _deferToConnect(method, args) {
    const call = () => { if (method) Reflect.apply(this.socket[method], this.socket, args); };
    const onSocket = () => { if (this.socket.writable) call(); else this.socket.once('connect', call); };
    if (this.socket) onSocket(); else this.once('socket', onSocket);
  },
  setTimeout(msecs, callback) {
    if (this._ended) return this;
    listenTimeout(this);
    msecs = getTimerDuration(msecs, 'msecs');
    if (callback) this.once('timeout', callback);
    const set = (socket) => { if (socket.connecting) socket.once('connect', () => socket.setTimeout(msecs)); else socket.setTimeout(msecs); };
    if (this.socket) set(this.socket); else this.once('socket', set);
    return this;
  },
  setNoDelay(noDelay) { this._deferToConnect('setNoDelay', [noDelay]); },
  setSocketKeepAlive(enable, initialDelay) { this._deferToConnect('setKeepAlive', [enable, initialDelay]); },
  clearTimeout(cb) { this.setTimeout(0, cb); },
});

// ---- proxies

/** The Host among headers given as an array, which may be there only once. */
function hostOf(headers) {
  let pairs = headers;
  if (Array.isArray(headers[0])) {
    headers.forEach((entry, i) => {
      if (!Array.isArray(entry)) throw new ERR_INVALID_ARG_VALUE(`options.headers[${i}]`, typeof entry, 'must be an array when headers is passed as an array of pairs');
    });
  } else pairs = headers.flatMap((name, i) => (i % 2 === 0 && i + 1 < headers.length ? [[name, headers[i + 1]]] : []));
  const hosts = pairs.filter(([name]) => `${name}`.toLowerCase() === 'host');
  if (hosts.length > 1) throw new ERR_INVALID_ARG_VALUE('options.headers', '(redacted)', 'must not contain duplicate Host headers');
  return hosts.length === 1 ? `${hosts[0][1]}` : undefined;
}
/** Whether the text of a Host header means `host`. */
function sameHost(text, host) {
  const url = URL.parse(`http://${text}`);
  return url !== null && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash && url.host === host;
}
/**
 * The absolute URL of a request that goes through a proxy. The proxy connects to where the URL says,
 * so path, Host header and options have to agree, or a path from outside could redirect the request.
 */
function absoluteURL(path, host, port, given, headerList) {
  validatePort(port, 'options.port', true);
  const base = new URL(`http://${host}`);
  base.port = port;
  const mustMatch = `must match the request authority (${base.host})`;
  const listed = headerList && hostOf(headerList);
  if (listed !== undefined && listed !== base.host) throw new ERR_INVALID_ARG_VALUE('Host in options.headers', listed, mustMatch);
  if (!headerList && given !== undefined && !sameHost(given, base.host)) throw new ERR_INVALID_ARG_VALUE('Host in options.headers', given, mustMatch);
  path = `${path}`;
  const url = URL.parse(path);
  if (url === null) {
    if (path[0] !== '/') throw new ERR_INVALID_ARG_VALUE('options.path', path, 'must be in absolute-form or start with /');
    return { base, url: new URL(base.origin + path) };
  }
  if (url.username || url.password) {
    url.username = url.password = '';
    throw new ERR_INVALID_ARG_VALUE('options.path', url.href, 'must not contain userinfo, use options.auth instead');
  }
  if (url.protocol !== 'http:') throw new ERR_INVALID_ARG_VALUE('options.path', url.protocol, 'must use http: scheme when specified as an absolute URL');
  if (url.host !== base.host) throw new ERR_INVALID_ARG_VALUE('options.path', url, mustMatch);
  return { base, url };
}
/** Changes a plain HTTP request to the form for a proxy when its agent uses one. */
function useProxy(req, options, host, port, given, headerList) {
  const proxy = req.agent?.[kProxyConfig];
  if (req._header || !proxy || (options.protocol || req.agent.protocol) !== 'http:' || !checkShouldUseProxy(proxy, options)) return;
  let target;
  if (req.method !== 'CONNECT' && !(req.method === 'OPTIONS' && req.path === '*')) {
    const { base, url } = absoluteURL(req.path, host, port, given, headerList);
    const current = req.getHeader('host');
    if (!headerList && current !== undefined && current !== base.host) req.setHeader('Host', base.host);
    target = url.href;
  }
  if (proxy.auth) req.setHeader('proxy-authorization', proxy.auth);
  if (!req.agent[kForFetch]) req.setHeader('proxy-connection', req.shouldKeepAlive ? 'keep-alive' : 'close');
  if (target !== undefined) {
    req.path = target;
    req[kAbsolutePath] = true;
  }
  debug(`updated request for HTTP proxy ${proxy.href} with ${req.path}`);
}

// ---- the socket of a request

/** The request gets its socket, or the news that there is none. */
function attach(req, socket, err) {
  if (!req.destroyed && !err && Agent.hasPendingRead(socket)) err = new ConnResetException('socket hang up'); // out of step with the server
  if (!req.destroyed && !err) { start(req, socket); return; }
  req.destroyed = true;
  const report = (e) => {
    if (!req.aborted && !e) e = new ConnResetException('socket hang up');
    if (e && e.code !== 'ERR_PROXY_TUNNEL' && !socket?._hadError) emitError(req, e);
    req._closed = true;
    req.emit('close');
  };
  if (!socket) report(err || req[kError]);
  else if (!err && req.agent && !socket.destroyed) {
    socket.emit('free');
    socket.removeListener('error', onSocketError);
    report(req[kError]);
  } else finished(socket.destroy(err || req[kError]), (e) => report((e?.code === 'ERR_STREAM_PREMATURE_CLOSE' ? null : e) || err));
}
function start(req, socket) {
  const parser = parsers.alloc();
  req.socket = socket;
  parser.initialize(HTTPParser.RESPONSE, req, req.maxHeaderSize || 0, calculateLenientFlags(req.httpValidation, req.insecureHTTPParser));
  parser.socket = socket;
  parser.outgoing = req;
  parser.onIncoming = onIncoming;
  parser.joinDuplicateHeaders = req.joinDuplicateHeaders;
  if (typeof req.maxHeadersCount === 'number') parser.maxHeaderPairs = req.maxHeadersCount * 2;
  req.parser = parser;
  socket.parser = parser;
  socket._httpMessage = req;
  socket.on('data', onData);
  socket.on('end', onEnd);
  socket.on('close', onClose);
  socket.on('drain', onDrain);
  if (req.timeout !== undefined || req.agent?.options?.timeout) listenTimeout(req);
  req.emit('socket', socket);
  req._flush();
}
/** Done with the socket, or at least with parsing what it brings. */
function release(req, socket) {
  const { parser } = socket;
  socket.removeListener('data', onData);
  socket.removeListener('end', onEnd);
  if (parser) freeParser(parser, req, socket);
}
function hangUp(req) {
  if (req.socket._hadError) return;
  req.socket._hadError = true;
  emitError(req, new ConnResetException('socket hang up'));
}

function onDrain() {
  const req = this._httpMessage;
  if (!req || req.finished || !req[kNeedDrain]) return;
  req[kNeedDrain] = false;
  req.emit('drain');
}
function onClose() {
  debug('HTTP socket close');
  const req = this._httpMessage, { parser } = this, { res } = req;
  req.destroyed = true;
  if (res) {
    if (!res.complete) res.destroy(new ConnResetException('aborted', req[kError] ? { cause: req[kError] } : undefined));
    req._closed = true;
    req.emit('close');
    if (!res.aborted && res.readable) res.push(null);
  } else {
    hangUp(req);
    req._closed = true;
    req.emit('close');
  }
  req.outputData.length = 0;
  if (parser) {
    parser.finish();
    freeParser(parser, req, this);
  }
}
function onSocketError(err) {
  debug('SOCKET ERROR:', err.message, err.stack);
  const req = this._httpMessage;
  if (req) {
    this._hadError = true;
    emitError(req, err);
    req[kError] ||= err;
  }
  this.parser?.finish();
  release(req, this);
  this.destroy();
}
function onEnd() {
  const req = this._httpMessage;
  if (!req.res) hangUp(req);
  this.parser?.finish();
  release(req, this);
  this.destroy();
}
function onData(chunk) {
  const req = this._httpMessage, { parser } = this;
  const ret = parser.execute(chunk), res = parser.incoming;
  if (ret instanceof Error) {
    prepareError(ret, parser, chunk);
    debug('parse error', ret);
    release(req, this);
    this.destroy();
    req.socket._hadError = true;
    emitError(req, ret);
  } else if (res?.upgrade) {
    req.res = res;
    parser.finish();
    release(req, this);
    this.removeListener('drain', onDrain);
    if (req.timeoutCb) this.removeListener('timeout', req.timeoutCb);
    this.removeListener('timeout', onResponseTimeout);
    const event = req.method === 'CONNECT' ? 'connect' : 'upgrade';
    if (req.listenerCount(event) === 0) { this.destroy(); return; }
    req.upgradeOrConnect = true;
    this.emit('agentRemove');
    this.removeListener('close', onClose);
    this.removeListener('error', onSocketError);
    this._httpMessage = null;
    this.readableFlowing = null;
    req.emit(event, res, this, chunk.slice(ret));
    req.destroyed = true;
    req._closed = true;
    req.emit('close');
  } else if (res?.complete && !isInformational(res.statusCode)) {
    // Anything that follows does not belong to this request.
    this.removeListener('drain', onDrain);
    release(req, this);
  }
}

// ---- the response

const isInformational = (status) => status >= 100 && status < 200 && status !== 101;
/** Runs in the parser when the headers are complete. Returns 1 to skip the body, 2 when what follows is not HTTP. */
function onIncoming(res, keepAlive) {
  const { socket } = this, req = socket._httpMessage;
  debug('AGENT incoming response!');
  if (req.res) {
    // Two responses to one request.
    socket.destroy();
    if (socket.parser) {
      socket.parser.incoming = req.res;
      req.res[kSkipPendingData] = true;
    }
    return 0;
  }
  req.res = res;
  if (req.method === 'CONNECT') res.upgrade = true;
  if (res.upgrade) return 2;
  if (isInformational(res.statusCode)) {
    req.res = null; // the real one is still to come
    if (res.statusCode === 100) req.emit('continue');
    const { statusCode, statusMessage, httpVersion, httpVersionMajor, httpVersionMinor, headers, rawHeaders } = res;
    req.emit('information', { statusCode, statusMessage, httpVersion, httpVersionMajor, httpVersionMinor, headers, rawHeaders });
    return 1;
  }
  if (!keepAlive && !req.upgradeOrConnect) req.shouldKeepAlive = false;
  if (req[kTrace]) traceEnd(req, kTrace, { data: { path: req.path, statusCode: res.statusCode } });
  if (req[kStatistics]) stopPerf(req, kStatistics, { res: { statusCode: res.statusCode, statusMessage: res.statusMessage, headers: res.headers } });
  if (responseFinish.hasSubscribers && !req[kQuiet]) responseFinish.publish({ request: req, response: res });
  res.req = req;
  // Added first, so that the socket is free by the time that users see 'end'.
  res.on('end', onResponseEnd);
  req.on('finish', onRequestFinish);
  socket.on('timeout', onResponseTimeout);
  if (req.aborted || !req.emit('response', res)) res._dump();
  if (req.method === 'HEAD') return 1;
  if (res.statusCode === 304) { res.complete = true; return 1; }
  return 0;
}
function onResponseEnd() {
  const { req } = this, { socket } = req;
  this[kDetachAbortSignal]();
  if (socket) {
    if (req.timeoutCb) socket.removeListener('timeout', onTimeout);
    socket.removeListener('timeout', onResponseTimeout);
  }
  req._ended = true;
  if (!req.shouldKeepAlive) {
    if (!socket.writable) return;
    debug('AGENT socket.destroySoon()');
    if (typeof socket.destroySoon === 'function') socket.destroySoon(); else socket.end();
  } else if (req.writableFinished && !this.aborted) giveBack(req);
}
/** The response may be over before all of the request went out. */
function onRequestFinish() { if (this.shouldKeepAlive && this._ended && !this.destroyed) giveBack(this); }
/** Returns the socket to the agent. */
function giveBack(req) {
  const { socket } = req;
  debug('AGENT socket keep-alive');
  if (req.timeoutCb) {
    socket.setTimeout(0, req.timeoutCb);
    req.timeoutCb = null;
  }
  socket.removeListener('close', onClose);
  socket.removeListener('error', onSocketError);
  socket.removeListener('data', onData);
  socket.removeListener('end', onEnd);
  // Not in the same tick, so that there is no other request on it while 'end' listeners run.
  process.nextTick(() => {
    req._closed = true;
    req.emit('close');
    req.socket?.emit('free');
  });
  req.destroyed = true;
  if (req.res) req.res.socket = null; // destroying the response has to leave it alone now
}

function onResponseTimeout() { this._httpMessage?.res?.emit('timeout'); }
function onTimeout() { this._httpMessage?.emit('timeout'); }
function listenTimeout(req) {
  if (req.timeoutCb) return;
  req.timeoutCb = onTimeout;
  if (req.socket) req.socket.once('timeout', onTimeout);
  else req.on('socket', (socket) => { socket.once('timeout', onTimeout); });
}

module.exports = { ClientRequest };
