'use strict';
// Server and ServerResponse: requests of a connection in, responses out in the same order.
const net = require('net');
const { Duplex } = require('stream');
const { captureRejectionSymbol } = require('events');
const { HTTPParser, parsers, freeParser, prepareError, calculateLenientFlags, continueExpression, chunkExpression, kIncomingMessage, _checkInvalidHeaderChar: invalidText } = require('_http_common');
const { ConnectionsList } = require('internal/http_parser');
const { OutgoingMessage, kUniqueHeaders, parseUniqueHeadersOption, validateHeaderName, validateHeaderValue } = require('_http_outgoing');
const { IncomingMessage, kDetachAbortSignal, getRawHeader } = require('_http_incoming');
const { extend, kSeen, kOutHeaders, kNeedDrain, setHttpParserOptions } = require('internal/http');
const { RESUME_SCHEDULED } = require('internal/streams/state');
const { defaultTriggerAsyncIdScope, symbols: { async_id_symbol } } = require('internal/async_hooks');
const { hasObserver, startPerf, stopPerf } = require('internal/perf_observe');
const { tracing, traceBegin, traceEnd } = require('internal/trace_events');
const kTrace = Symbol('kTraceEvent');
const {
  ConnResetException,
  codes: { ERR_HTTP_HEADERS_SENT, ERR_HTTP_INVALID_STATUS_CODE, ERR_HTTP_REQUEST_TIMEOUT, ERR_HTTP_SOCKET_ASSIGNED, ERR_HTTP_SOCKET_ENCODING, ERR_INVALID_ARG_VALUE, ERR_INVALID_CHAR, ERR_OUT_OF_RANGE },
} = require('internal/errors');
const { validateBoolean, validateFunction, validateInteger, validateLinkHeaderValue, validateObject } = require('internal/validators');
const { promisify } = require('internal/util');
const timers = require('timers');
const dc = require('diagnostics_channel');
let debug = require('util').debuglog('http', (fn) => { debug = fn; });

const requestStart = dc.channel('http.server.request.start'), responseCreated = dc.channel('http.server.response.created'), responseFinish = dc.channel('http.server.response.finish');
const kServerResponse = Symbol('ServerResponse'), kStatistics = Symbol('ServerResponseStatistics'), kUpgradeStream = Symbol('UpgradeStream'), kConnection = Symbol('ConnectionState');
const kResponseOptions = Symbol('ResponseOptions'), kOptimizeEmptyRequests = Symbol('OptimizeEmptyRequestsOption'), kConnections = Symbol('http.server.connections'), kConnectionsCheckingInterval = Symbol('http.server.connectionsCheckingInterval');
const { kOnExecute, kOnTimeout, HPE_PAUSED } = HTTPParser;

const STATUS_CODES = {
  100: 'Continue', 101: 'Switching Protocols', 102: 'Processing', 103: 'Early Hints',
  200: 'OK', 201: 'Created', 202: 'Accepted', 203: 'Non-Authoritative Information', 204: 'No Content', 205: 'Reset Content', 206: 'Partial Content', 207: 'Multi-Status', 208: 'Already Reported',
  226: 'IM Used',
  300: 'Multiple Choices', 301: 'Moved Permanently', 302: 'Found', 303: 'See Other', 304: 'Not Modified', 305: 'Use Proxy', 307: 'Temporary Redirect', 308: 'Permanent Redirect',
  400: 'Bad Request', 401: 'Unauthorized', 402: 'Payment Required', 403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed', 406: 'Not Acceptable', 407: 'Proxy Authentication Required',
  408: 'Request Timeout', 409: 'Conflict', 410: 'Gone', 411: 'Length Required', 412: 'Precondition Failed', 413: 'Payload Too Large', 414: 'URI Too Long', 415: 'Unsupported Media Type',
  416: 'Range Not Satisfiable', 417: 'Expectation Failed', 418: 'I\'m a Teapot', 421: 'Misdirected Request', 422: 'Unprocessable Entity', 423: 'Locked', 424: 'Failed Dependency', 425: 'Too Early',
  426: 'Upgrade Required', 428: 'Precondition Required', 429: 'Too Many Requests', 431: 'Request Header Fields Too Large', 451: 'Unavailable For Legal Reasons',
  500: 'Internal Server Error', 501: 'Not Implemented', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout', 505: 'HTTP Version Not Supported', 506: 'Variant Also Negotiates',
  507: 'Insufficient Storage', 508: 'Loop Detected', 509: 'Bandwidth Limit Exceeded', 510: 'Not Extended', 511: 'Network Authentication Required',
};

// ---- responses

function ServerResponse(req, options) {
  OutgoingMessage.call(this, options);
  if (req.method === 'HEAD') this._hasBody = false;
  this.req = req;
  this.sendDate = true;
  this._sent100 = false;
  this._expect_continue = false;
  if (req.httpVersionMajor < 1 || req.httpVersionMinor < 1) {
    this.useChunkedEncodingByDefault = chunkExpression.test(getRawHeader(req, 'te', true));
    this.shouldKeepAlive = false;
  }
  if (tracing.on) traceBegin(this, kTrace, 'node.http', 'http.server.request');
  if (hasObserver('http')) startPerf(this, kStatistics, { type: 'http', name: 'HttpRequest', detail: { req: { method: req.method, url: req.url, headers: req.headers } } });
  if (responseCreated.hasSubscribers) responseCreated.publish({ request: req, response: this });
}

extend(ServerResponse, OutgoingMessage, {
  _finish() {
    if (this[kStatistics]) stopPerf(this, kStatistics, { res: { statusCode: this.statusCode, statusMessage: this.statusMessage, headers: this.getHeaders?.() ?? {} } });
    if (this[kTrace]) traceEnd(this, kTrace, { data: { url: this.req?.url, statusCode: this.statusCode } });
    OutgoingMessage.prototype._finish.call(this);
  },
  statusCode: 200,
  statusMessage: undefined,
  assignSocket(socket) {
    if (socket._httpMessage) throw new ERR_HTTP_SOCKET_ASSIGNED();
    socket._httpMessage = this;
    socket.on('close', onResponseSocketClose);
    this.socket = socket;
    this.emit('socket', socket);
    this._flush();
  },
  detachSocket(socket) {
    socket.removeListener('close', onResponseSocketClose);
    socket._httpMessage = null;
    this.socket = null;
  },
  /** Sends an informational (1xx) response ahead of the real one. */
  writeInformation(statusCode, headers, cb) {
    if (this._header) throw new ERR_HTTP_HEADERS_SENT('write');
    validateInteger(statusCode, 'statusCode', 100, 199);
    if (statusCode === 101) throw new ERR_HTTP_INVALID_STATUS_CODE(statusCode);
    let head = `HTTP/1.1 ${statusCode} ${STATUS_CODES[statusCode] || 'unknown'}\r\n`;
    if (headers != null) {
      const lenient = this._isLenientHeaderValidation();
      let entries = headers;
      if (!Array.isArray(headers)) { validateObject(headers, 'headers'); entries = Object.entries(headers); } else if (!Array.isArray(headers[0])) {
        if (headers.length % 2 !== 0) throw new ERR_INVALID_ARG_VALUE('headers', headers);
        entries = Array.from({ length: headers.length / 2 }, (_, i) => [headers[2 * i], headers[2 * i + 1]]);
      }
      for (const [name, value] of entries) {
        validateHeaderName(name);
        validateHeaderValue(name, value, lenient);
        head += `${name}: ${value}\r\n`;
      }
    }
    return this._writeRaw(`${head}\r\n`, 'ascii', cb);
  },
  writeContinue(cb) {
    this.writeInformation(100, null, cb);
    this._sent100 = true;
  },
  writeProcessing(cb) { this.writeInformation(102, null, cb); },
  writeEarlyHints(hints, cb) {
    validateObject(hints, 'hints');
    if (hints.link == null) return;
    const link = validateLinkHeaderValue(hints.link);
    if (link.length === 0) return;
    if (invalidText(link)) throw new ERR_INVALID_CHAR('header content', 'Link');
    const { link: _, ...others } = hints;
    this.writeInformation(103, { __proto__: null, Link: link, ...others }, cb);
  },
  _implicitHeader() { this.writeHead(this.statusCode); },
  writeHead,
});

function onResponseSocketClose() { if (this._httpMessage) emitClose(this._httpMessage); }
function emitClose(res) {
  if (res._closed) return;
  res.destroyed = true;
  res._closed = true;
  res.emit('close');
}

// The last first line of a response, which has nothing in it that is not allowed.
let keptStatus = 0, keptMessage, keptLine;
function writeHead(statusCode, reason, headers) {
  if (this._header) throw new ERR_HTTP_HEADERS_SENT('write');
  const status = statusCode | 0;
  if (status < 100 || status > 999) throw new ERR_HTTP_INVALID_STATUS_CODE(statusCode);
  if (typeof reason === 'string') this.statusMessage = reason;
  else {
    this.statusMessage ||= STATUS_CODES[status] || 'unknown';
    headers ??= reason;
  }
  this.statusCode = status;
  if (this[kOutHeaders]) {
    // Merge with those set before.
    if (Array.isArray(headers)) {
      if (headers.length % 2 !== 0) throw new ERR_INVALID_ARG_VALUE('headers', headers);
      for (let i = 0; i < headers.length; i += 2) this.removeHeader(headers[i]);
      for (let i = 0; i < headers.length; i += 2) if (headers[i]) this.appendHeader(headers[i], headers[i + 1]);
    } else if (headers) for (const name of Object.keys(headers)) if (name) this.setHeader(name, headers[name]);
    headers = this[kOutHeaders];
  }
  const message = this.statusMessage;
  if (status !== keptStatus || message !== keptMessage || typeof message !== 'string') {
    if (invalidText(message)) throw new ERR_INVALID_CHAR('statusMessage');
    keptLine = `HTTP/1.1 ${status} ${message}\r\n`;
    keptStatus = status;
    keptMessage = message;
  }
  if (status === 204 || status === 304 || status < 200) this._hasBody = false;
  // The client may or may not send the body now, so what follows cannot be told apart.
  if (this._expect_continue && !this._sent100) this.shouldKeepAlive = false;
  this._storeHeader(keptLine, headers);
  return this;
}

// ---- the server

function storeHTTPOptions(options) {
  this[kIncomingMessage] = options.IncomingMessage || IncomingMessage;
  this[kServerResponse] = options.ServerResponse || ServerResponse;
  const integer = (name, fallback) => {
    if (options[name] === undefined) return fallback;
    validateInteger(options[name], name, 0);
    return options[name];
  };
  const flag = (name, fallback) => {
    if (options[name] === undefined) return fallback;
    validateBoolean(options[name], `options.${name}`);
    return options[name];
  };
  this.maxHeaderSize = integer('maxHeaderSize');
  this[kOptimizeEmptyRequests] = flag('optimizeEmptyRequests', false);
  setHttpParserOptions(this, options);
  this.requestTimeout = integer('requestTimeout', 300_000);
  this.headersTimeout = integer('headersTimeout', Math.min(60_000, this.requestTimeout));
  if (this.requestTimeout > 0 && this.headersTimeout > this.requestTimeout) throw new ERR_OUT_OF_RANGE('headersTimeout', '<= requestTimeout', options.headersTimeout);
  this.keepAliveTimeout = integer('keepAliveTimeout', 5000);
  this.keepAliveTimeoutBuffer = integer('keepAliveTimeoutBuffer', 1000); // on top of what clients are told
  this.connectionsCheckingInterval = integer('connectionsCheckingInterval', 30_000);
  this.requireHostHeader = flag('requireHostHeader', true);
  this.joinDuplicateHeaders = flag('joinDuplicateHeaders');
  this.rejectNonStandardBodyWrites = flag('rejectNonStandardBodyWrites', false);
  if (options.shouldUpgradeCallback !== undefined) validateFunction(options.shouldUpgradeCallback, 'options.shouldUpgradeCallback');
  this.shouldUpgradeCallback = options.shouldUpgradeCallback ?? function() { return this.listenerCount('upgrade') > 0; };
}

function setupConnectionsTracking() {
  this[kConnections] ||= new ConnectionsList();
  if (this[kConnectionsCheckingInterval]) clearInterval(this[kConnectionsCheckingInterval]);
  this[kConnectionsCheckingInterval] = timers.setInterval(checkConnections, this.connectionsCheckingInterval, this).unref();
}
/** Ends the connections whose request takes too long. */
function checkConnections(server) {
  const limit = (ms) => (Number.isFinite(ms) && ms >= 0 ? ms : 0);
  const headers = limit(server.headersTimeout), request = limit(server.requestTimeout);
  if (headers === 0 && request === 0) return;
  for (const { socket } of server[kConnections].expired(headers, request)) if (socket) onError.call(socket, new ERR_HTTP_REQUEST_TIMEOUT());
}
function httpServerPreClose(server) {
  server.closeIdleConnections();
  timers.clearInterval(server[kConnectionsCheckingInterval]);
}

function Server(options, requestListener) {
  if (!(this instanceof Server)) return new Server(options, requestListener);
  if (typeof options === 'function') { requestListener = options; options = {}; } else if (options == null) options = {};
  else validateObject(options, 'options');
  storeHTTPOptions.call(this, options);
  net.Server.call(this, { allowHalfOpen: true, noDelay: options.noDelay ?? true, keepAlive: options.keepAlive, keepAliveInitialDelay: options.keepAliveInitialDelay, highWaterMark: options.highWaterMark });
  if (requestListener) this.on('request', requestListener);
  this.httpAllowHalfOpen = false;
  this.on('connection', connectionListener);
  this.on('listening', setupConnectionsTracking);
  this.timeout = 0;
  this.maxHeadersCount = null;
  this.maxRequestsPerSocket = 0;
  this[kUniqueHeaders] = parseUniqueHeadersOption(options.uniqueHeaders);
}
extend(Server, net.Server, {
  close(...args) {
    httpServerPreClose(this);
    Reflect.apply(net.Server.prototype.close, this, args);
    return this;
  },
  async [Symbol.asyncDispose]() { await promisify(this.close).call(this); },
  closeAllConnections() { for (const { socket } of this[kConnections]?.all() ?? []) socket.destroy(); },
  closeIdleConnections() {
    for (const { socket } of this[kConnections]?.idle() ?? []) if (!socket._httpMessage || socket._httpMessage.finished) socket.destroy();
  },
  setTimeout(msecs, callback) {
    this.timeout = msecs;
    if (callback) this.on('timeout', callback);
    return this;
  },
  [captureRejectionSymbol](err, event, ...args) {
    if (event !== 'request') { Reflect.apply(net.Server.prototype[captureRejectionSymbol], this, [err, event, ...args]); return; }
    const res = args[1];
    if (res.headersSent || res.writableEnded) { res.destroy(); return; }
    for (const name of res.getHeaderNames()) res.removeHeader(name);
    res.statusCode = 500;
    res.end(STATUS_CODES[500]);
  },
});

// ---- connections

function connectionListener(socket) {
  debug('SERVER new http connection');
  const server = this;
  socket.server = server; // a socket that was not accepted by this server has none
  if (server.timeout && typeof socket.setTimeout === 'function') socket.setTimeout(server.timeout);
  const parser = parsers.alloc();
  defaultTriggerAsyncIdScope(socket[async_id_symbol], () => parser.initialize(HTTPParser.REQUEST, socket, server.maxHeaderSize || 0, calculateLenientFlags(server.httpValidation, server.insecureHTTPParser), server[kConnections]));
  parser.socket = socket;
  socket.parser = parser;
  if (typeof server.maxHeadersCount === 'number') parser.maxHeaderPairs = server.maxHeadersCount * 2;
  const c = new Connection(server, socket, parser);
  parser.onIncoming = (req, keepAlive) => c.onIncoming(req, keepAlive);
  parser[kOnExecute] = (ret) => { socket._unrefTimer(); c.executed(ret, undefined); };
  parser[kOnTimeout] = () => { if (!server.emit('timeout', socket)) socket.destroy(); };
  socket._paused = false;
}

/** The state of one connection. */
class Connection {
  constructor(server, socket, parser) {
    this.server = server;
    this.socket = socket;
    this.parser = parser;
    this.incoming = []; // requests whose response has not finished
    this.outgoing = []; // responses waiting for the ones before them
    this.outgoingData = 0;
    this.requests = 0;
    this.keepAliveTimeoutSet = false;
    this.pending = (delta) => { this.outgoingData += delta; this.onDrain(); };
    this.listeners = {
      __proto__: null,
      data: (chunk) => { debug('SERVER socketOnData %d', chunk.length); this.executed(parser.execute(chunk), chunk); },
      end: () => this.onEnd(), close: () => this.onClose(), drain: () => this.onDrain(), error: onError, timeout: onTimeout,
    };
    for (const name of ['timeout', 'data', 'error', 'end', 'close', 'drain']) socket.on(name, this.listeners[name]);
    socket.on('resume', onResume);
    socket.on('pause', onPause);
    socket.setEncoding = refuseEncoding;
    // Nothing else reads the socket so far, so the parser can do so without the stream in between.
    socket.on = listenOn;
    socket.addListener = listenAdd;
    socket.prependListener = listenPrepend;
    if (socket._handle?.isStream && !(socket._handle.consumed ?? false)) {
      parser._consumed = socket._handle.consumed = true;
      parser.consume(socket._handle);
    }
  }
  /** After the parser ran over `chunk`: the error, or the bytes used. */
  executed(ret, chunk) {
    const { socket, server, parser } = this;
    if (socket.destroyed) return;
    if (ret instanceof Error) {
      prepareError(ret, parser, chunk);
      debug('parse error', ret);
      onError.call(socket, ret);
    } else if (parser.incoming?.upgrade) this.upgrade(ret, chunk);
    else if (parser.incoming?.method === 'PRI') socket.destroy(); // HTTP/2
    if (socket._paused && socket.parser) socket.parser.pause();
  }
  /** Hands the connection over to the user. */
  upgrade(used, chunk) {
    const { socket, server, parser } = this;
    const req = parser.incoming, event = req.method === 'CONNECT' ? 'connect' : 'upgrade';
    debug('SERVER upgrade or connect', req.method);
    let stream = socket;
    if (req.complete) {
      for (const name in this.listeners) socket.removeListener(name, this.listeners[name]);
      unconsume(parser, socket);
      parser.finish();
      freeParser(parser, req, socket);
    } else if (socket[kUpgradeStream]) return; // more of the body of the request
    else stream = socket[kUpgradeStream] = new UpgradeStream(socket, req);
    if (server.listenerCount(event) === 0) { socket.destroy(); return; }
    // what is left of a body that is not whole, or was damaged, is not for the new protocol
    const head = (chunk ?? (req.complete ? parser.getCurrentBuffer() : Buffer.alloc(0))).slice(used);
    if (req.complete && socket[kUpgradeStream]) { socket[kUpgradeStream].requestBodyCompleted(head); return; }
    socket.readableFlowing = null;
    server.emit(event, req, stream, head);
  }
  onEnd() {
    const { socket, outgoing } = this;
    const err = this.parser.finish();
    if (err instanceof Error) onError.call(socket, err);
    else if (!this.server.httpAllowHalfOpen) socket.end();
    else if (outgoing.length > 0) outgoing.at(-1)._last = true;
    else if (socket._httpMessage) socket._httpMessage._last = true;
    else socket.end();
  }
  onClose() {
    debug('server socket close');
    freeParser(this.socket.parser, null, this.socket);
    for (const list of [this.incoming, this.outgoing]) while (list.length > 0) list.shift().destroy(new ConnResetException('aborted'));
  }
  onDrain() {
    const { socket } = this;
    if (socket._paused && this.outgoingData <= socket.writableHighWaterMark) {
      socket._paused = false;
      socket.parser?.resume();
      socket.resume();
    }
    const msg = socket._httpMessage;
    if (msg && !msg.finished && msg[kNeedDrain] && msg.writableLength === 0) {
      msg[kNeedDrain] = false;
      msg.emit('drain');
    }
  }
  /** A request came in. Tells the parser how to go on. */
  onIncoming(req, keepAlive) {
    const { server, socket } = this;
    if (socket.destroyed) { req.upgrade = false; return HPE_PAUSED; }
    if (this.keepAliveTimeoutSet) {
      socket.setTimeout(server.timeout || 0);
      this.keepAliveTimeoutSet = false;
    }
    if (req.upgrade) {
      req.upgrade = req.method === 'CONNECT' || !!server.shouldUpgradeCallback(req);
      if (req.upgrade) return 0;
    }
    this.incoming.push(req);
    // Do not take in more requests than there is room for the answers to.
    if (!socket._paused && (socket._writableState.needDrain || this.outgoingData >= socket.writableHighWaterMark)) {
      socket._paused = true;
      socket.pause();
    }
    const res = new server[kServerResponse](req, this.responseOptions());
    res._keepAliveTimeout = server.keepAliveTimeout;
    res._maxRequestsPerSocket = server.maxRequestsPerSocket;
    res._onPendingData = this.pending;
    res[kConnection] = this;
    res.shouldKeepAlive = keepAlive;
    res[kUniqueHeaders] = server[kUniqueHeaders];
    if (requestStart.hasSubscribers) requestStart.publish({ request: req, response: res, socket, server });
    if (server[kOptimizeEmptyRequests] && getRawHeader(req, 'content-length') === undefined && getRawHeader(req, 'transfer-encoding') === undefined) {
      req._dumpAndCloseReadable();
      req._read();
    }
    if (socket._httpMessage) this.outgoing.push(res); else res.assignSocket(socket);
    res.on('finish', onResponseFinish);
    this.handle(req, res);
    return socket.destroyed ? HPE_PAUSED : 0;
  }
  /** The same object each time, as long as only our own class sees it. */
  responseOptions() {
    const { server } = this, highWaterMark = this.socket.writableHighWaterMark, { rejectNonStandardBodyWrites } = server;
    if (server[kServerResponse] !== ServerResponse) return { highWaterMark, rejectNonStandardBodyWrites };
    let options = server[kResponseOptions];
    if (options === undefined || options.highWaterMark !== highWaterMark || options.rejectNonStandardBodyWrites !== rejectNonStandardBodyWrites) {
      options = server[kResponseOptions] = { highWaterMark, rejectNonStandardBodyWrites };
    }
    return options;
  }
  handle(req, res) {
    const { server, socket } = this;
    if (req.httpVersionMajor === 1 && req.httpVersionMinor === 1) {
      if (server.requireHostHeader && !(req[kSeen] === -1 ? getRawHeader(req, 'host') !== undefined : (req[kSeen] & 1) !== 0)) {
        res.writeHead(400, ['Connection', 'close']);
        res.end();
        return;
      }
      const max = server.maxRequestsPerSocket;
      if (typeof max === 'number' && max > 0) {
        this.requests++;
        res.maxRequestsOnConnectionReached = this.requests >= max;
        if (this.requests > max) {
          server.emit('dropRequest', req, socket);
          res.writeHead(503);
          res.end();
          return;
        }
      }
      const expect = (req[kSeen] & 2) !== 0 ? getRawHeader(req, 'expect', true) : undefined;
      if (expect !== undefined) {
        if (continueExpression.test(expect)) {
          res._expect_continue = true;
          if (server.listenerCount('checkContinue') > 0) { server.emit('checkContinue', req, res); return; }
          res.writeContinue();
        } else {
          if (server.listenerCount('checkExpectation') > 0) { server.emit('checkExpectation', req, res); return; }
          res.writeHead(417);
          res.end();
          return;
        }
      }
    }
    server.emit('request', req, res);
  }
  /** A response is done: on to the next one, or wait for another request, or close. */
  finished(req, res) {
    const { server, socket } = this;
    if (responseFinish.hasSubscribers) responseFinish.publish({ request: req, response: res, socket, server });
    req[kDetachAbortSignal]();
    this.incoming.shift();
    // Whatever nobody read of the request is in the way of the next one.
    if (!req._consuming && (req._readableState.bits & RESUME_SCHEDULED) === 0) req._dump();
    res.detachSocket(socket);
    clearIncoming.call(req);
    process.nextTick(emitClose, res);
    if (res._last) {
      if (typeof socket.destroySoon === 'function') socket.destroySoon(); else socket.end();
    } else if (this.outgoing.length > 0) this.outgoing.shift().assignSocket(socket);
    else {
      const wait = timeOr(server.keepAliveTimeout, 0);
      if (wait > 0 && typeof socket.setTimeout === 'function') {
        socket.setTimeout(wait + timeOr(server.keepAliveTimeoutBuffer, 1000));
        this.keepAliveTimeoutSet = true;
      }
    }
  }
}
const timeOr = (ms, fallback) => (Number.isFinite(ms) && ms >= 0 ? ms : fallback);
function onResponseFinish() { this[kConnection].finished(this.req, this); }
/** Lets go of a request once it was read to its end. */
function clearIncoming() {
  const parser = this.socket?.parser;
  if (parser?.incoming !== this) return;
  if (this.readableEnded) parser.incoming = null; else this.on('end', clearIncoming);
}
function refuseEncoding() { throw new ERR_HTTP_SOCKET_ENCODING(); }
function onTimeout() {
  const req = this.parser?.incoming, res = this._httpMessage;
  const seen = [req && !req.complete && req.emit('timeout', this), res && res.emit('timeout', this), this.server.emit('timeout', this)];
  if (!seen.some(Boolean)) this.destroy();
}
function onResume() {
  if (this._paused) { this.pause(); return; } // it was not the user who paused
  if (this._handle && !this._handle.reading) this._handle.readStart();
}
function onPause() { if (this._handle?.reading) this._handle.readStop(); }

// The methods of a socket that add listeners, as long as its parser reads past the stream
function listenOn(event, fn) { beforeListening(this, event); return net.Socket.prototype.on.call(this, event, fn); }
function listenAdd(event, fn) { beforeListening(this, event); return net.Socket.prototype.addListener.call(this, event, fn); }
function listenPrepend(event, fn) { beforeListening(this, event); return net.Socket.prototype.prependListener.call(this, event, fn); }
function beforeListening(socket, event) {
  if (!socket.parser) for (const name of ['on', 'addListener', 'prependListener']) socket[name] = net.Socket.prototype[name];
  else if (event === 'data' || event === 'readable') unconsume(socket.parser, socket);
}
/** Lets the stream have its input again. */
function unconsume(parser, socket) {
  if (!socket._handle) return;
  if (parser._consumed) parser.unconsume();
  parser._consumed = false;
  socket.removeListener('pause', onPause);
  socket.removeListener('resume', onResume);
}

const noop = () => {};
const errorStatus = { HPE_HEADER_OVERFLOW: 431, HPE_CHUNK_EXTENSIONS_OVERFLOW: 413, ERR_HTTP_REQUEST_TIMEOUT: 408 };
/** An error of the socket or in the request: answers with a status when possible, and closes. */
function onError(err) {
  // Later errors need not be reported.
  this.removeListener('error', onError);
  if (this.listenerCount('error', noop) === 0) this.on('error', noop);
  if (this.server.emit('clientError', err, this)) return;
  if (this.writable && !this._httpMessage?._headerSent) {
    const status = errorStatus[err.code] ?? 400;
    this.write(`HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\nConnection: close\r\n\r\n`, 'ascii');
  }
  this.destroy(err);
}

/** The connection as given to 'upgrade' listeners while the body of the request still comes in. */
class UpgradeStream extends Duplex {
  #socket; #req;
  constructor(socket, req) {
    super({ allowHalfOpen: socket.allowHalfOpen });
    this.#socket = socket;
    this.#req = req;
    socket.on('error', (err) => this.destroy(err));
    socket.on('close', () => this.destroy());
    this.on('close', () => socket.destroy());
    socket.on('end', () => {
      this.push(null);
      if (this.readableLength === 0) this.resume(); // so that 'end' comes
    });
  }
  requestBodyCompleted(head) {
    this.#req = null;
    const take = (chunk) => { if (!this.push(chunk)) this.#socket.pause(); };
    if (head?.length > 0) take(head);
    this.#socket.on('data', take);
  }
  _read() {
    this.#req?.resume();
    this.#socket.resume();
  }
  _write(chunk, encoding, callback) { this.#socket.write(chunk, encoding, callback); }
  _final(callback) { this.#socket.end(callback); }
  _destroy(err, callback) {
    this.#socket.destroy(err);
    callback(err);
  }
}

module.exports = { STATUS_CODES, Server, ServerResponse, setupConnectionsTracking, storeHTTPOptions, _connectionListener: connectionListener, kServerResponse, httpServerPreClose, kConnectionsCheckingInterval };
