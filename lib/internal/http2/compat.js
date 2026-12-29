'use strict';
// Requests and responses in the shape of node:http's, on top of HTTP/2 streams. Follows Node's
// lib/internal/http2/compat.js.
const Stream = require('stream');
const { Readable } = Stream;
const {
  codes: {
    ERR_HTTP2_HEADERS_SENT, ERR_HTTP2_INFO_STATUS_NOT_ALLOWED, ERR_HTTP2_INVALID_HEADER_VALUE, ERR_HTTP2_INVALID_STREAM, ERR_HTTP2_NO_SOCKET_MANIPULATION, ERR_HTTP2_PSEUDOHEADER_NOT_ALLOWED,
    ERR_HTTP2_STATUS_INVALID, ERR_INTERNAL_ASSERTION, ERR_INVALID_ARG_VALUE, ERR_INVALID_HTTP_TOKEN, ERR_STREAM_WRITE_AFTER_END,
  },
  hideStackFrames,
} = require('internal/errors');
const { validateFunction, validateString, validateLinkHeaderValue, validateObject } = require('internal/validators');
const { kSocket, kRequest, kProxySocket, kConsumeInbound, kIncomplete, assertValidPseudoHeader, getAuthority } = require('internal/http2/util');
const { _checkIsHttpToken: checkIsHttpToken } = require('_http_common');

const kBeginSend = Symbol('begin-send'), kState = Symbol('state'), kStream = Symbol('stream'), kResponse = Symbol('response'), kHeaders = Symbol('headers'), kRawHeaders = Symbol('rawHeaders');
const kTrailers = Symbol('trailers'), kRawTrailers = Symbol('rawTrailers'), kSetHeader = Symbol('setHeader'), kAppendHeader = Symbol('appendHeader'), kAborted = Symbol('aborted');

const warned = new Set();
function warnOnce(message) {
  if (warned.has(message)) return;
  process.emitWarning(message, 'UnsupportedWarning');
  warned.add(message);
}
const statusMessageWarn = () => warnOnce('Status message is not supported by HTTP/2 (RFC7540 8.1.2.4)');
const pseudoHeaders = new Set([':status', ':method', ':path', ':authority', ':scheme']);
const isConnectionHeaderAllowed = (name, value) => name !== 'connection' || value === 'trailers';

const assertValidHeader = hideStackFrames((name, value) => {
  if (name === '' || typeof name !== 'string' || name.includes(' ')) throw new ERR_INVALID_HTTP_TOKEN('Header name', name);
  if (pseudoHeaders.has(name)) throw new ERR_HTTP2_PSEUDOHEADER_NOT_ALLOWED();
  if (value === undefined || value === null) throw new ERR_HTTP2_INVALID_HEADER_VALUE(value, name);
  if (!isConnectionHeaderAllowed(name, value)) warnOnce('The provided connection header is not valid, the value will be dropped from the header and will never be in use.');
});

// ---- the stream's events

function onStreamData(chunk) {
  const request = this[kRequest];
  if (request !== undefined && !request.push(chunk)) this.pause();
}
function onStreamTrailers(trailers, flags, rawTrailers) {
  const request = this[kRequest];
  if (request === undefined) return;
  Object.assign(request[kTrailers], trailers);
  request[kRawTrailers].push(...rawTrailers);
}
// Not for a body that broke off: the stream ends then too, but the request must not.
function onStreamEnd() { if (this[kRequest] !== undefined && !this[kIncomplete]) this[kRequest].push(null); }
/** Errors of the stream are not passed on here. */
function onStreamError() {}
function onRequestPause() { this[kStream].pause(); }
function onRequestResume() { this[kStream].resume(); }
function onStreamDrain() { this[kResponse]?.emit('drain'); }
function onStreamAbortedRequest() {
  const request = this[kRequest];
  if (request !== undefined && request[kState].closed === false) { request[kAborted] = true; request.emit('aborted'); }
}
function onStreamAbortedResponse() {}
function resumeStream(stream) { stream.resume(); }
function onStreamCloseRequest() {
  const req = this[kRequest];
  if (req === undefined) return;
  const state = req[kState];
  state.closed = true;
  this[kProxySocket] = null;
  this[kRequest] = undefined;
  if (this[kIncomplete]) { req.destroy(); return; } // as in http1, no 'end' for a truncated body
  req.push(null);
  if (!state.didRead && !req._readableState.resumeScheduled) req.resume();
  req.emit('close');
}
function onStreamTimeoutRequest() { this[kRequest].emit('timeout'); }
function onStreamTimeoutResponse() { this[kResponse].emit('timeout'); }
function onRequestClose() { this[kStream][kConsumeInbound](); }

/** What req.socket and res.socket show: the session's socket, except for what would interfere with the protocol. */
const target = (stream) => (stream.session !== undefined ? stream.session[kSocket] : stream);
const own = new Set(['writable', 'readable', 'destroyed', 'on', 'once', 'end', 'emit', 'destroy']), forbidden = new Set(['write', 'read', 'pause', 'resume']);
const proxySocketHandler = {
  has: (stream, prop) => prop in stream || prop in target(stream),
  get(stream, prop) {
    if (prop === 'readable') return stream.destroyed ? false : (stream[kRequest] || stream).readable;
    if (own.has(prop)) { const value = stream[prop]; return typeof value === 'function' ? value.bind(stream) : value; }
    if (prop === 'setTimeout') { const to = stream.session ?? stream; return to.setTimeout.bind(to); }
    if (forbidden.has(prop)) throw new ERR_HTTP2_NO_SOCKET_MANIPULATION();
    const ref = target(stream), value = ref[prop];
    return typeof value === 'function' ? value.bind(ref) : value;
  },
  getPrototypeOf: (stream) => Reflect.getPrototypeOf(target(stream)),
  set(stream, prop, value) {
    if (own.has(prop)) stream[prop] = value;
    else if (prop === 'setTimeout') (stream.session ?? stream).setTimeout = value;
    else if (forbidden.has(prop)) throw new ERR_HTTP2_NO_SOCKET_MANIPULATION();
    else target(stream)[prop] = value;
    return true;
  },
};
function socketOf(stream) { return stream[kProxySocket] === null ? stream[kProxySocket] = new Proxy(stream, proxySocketHandler) : stream[kProxySocket]; }

class Http2ServerRequest extends Readable {
  constructor(stream, headers, options, rawHeaders) {
    super({ autoDestroy: false, ...options });
    this[kState] = { closed: false, didRead: false };
    this[kHeaders] = headers;
    this[kRawHeaders] = rawHeaders;
    this[kTrailers] = {};
    this[kRawTrailers] = [];
    this[kStream] = stream;
    this[kAborted] = false;
    stream[kProxySocket] = null;
    stream[kRequest] = this;
    stream.on('trailers', onStreamTrailers);
    stream.on('end', onStreamEnd);
    stream.on('error', onStreamError);
    stream.on('aborted', onStreamAbortedRequest);
    stream.on('close', onStreamCloseRequest);
    stream.on('timeout', onStreamTimeoutRequest);
    this.on('pause', onRequestPause);
    this.on('resume', onRequestResume);
    this.on('close', onRequestClose);
  }
  get aborted() { return this[kAborted]; }
  get complete() { return this[kAborted] || this.readableEnded || this[kState].closed || this[kStream].destroyed; }
  get stream() { return this[kStream]; }
  get headers() { return this[kHeaders]; }
  get rawHeaders() { return this[kRawHeaders]; }
  get trailers() { return this[kTrailers]; }
  get rawTrailers() { return this[kRawTrailers]; }
  get httpVersionMajor() { return 2; }
  get httpVersionMinor() { return 0; }
  get httpVersion() { return '2.0'; }
  get socket() { return socketOf(this[kStream]); }
  get connection() { return this.socket; }
  _read(size) {
    const state = this[kState];
    if (state.closed) throw new ERR_INTERNAL_ASSERTION('the request is closed');
    if (state.didRead) { process.nextTick(resumeStream, this[kStream]); return; }
    state.didRead = true;
    this[kStream].on('data', onStreamData);
  }
  read(n) {
    const chunk = super.read(n);
    if (chunk !== null) this[kStream][kConsumeInbound]();
    return chunk;
  }
  get method() { return this[kHeaders][':method']; }
  set method(method) {
    validateString(method, 'method');
    if (method.trim() === '') throw new ERR_INVALID_ARG_VALUE('method', method);
    this[kHeaders][':method'] = method;
  }
  get authority() { return getAuthority(this[kHeaders]); }
  get scheme() { return this[kHeaders][':scheme']; }
  get url() { return this[kHeaders][':path']; }
  set url(url) { this[kHeaders][':path'] = url; }
  setTimeout(msecs, callback) {
    if (!this[kState].closed) this[kStream].setTimeout(msecs, callback);
    return this;
  }
}

function onStreamTrailersReady() { this.sendTrailers(this[kResponse][kTrailers]); }
function onStreamCloseResponse() {
  const res = this[kResponse];
  if (res === undefined) return;
  const state = res[kState];
  if (this.headRequest !== state.headRequest) return;
  state.closed = true;
  this[kProxySocket] = null;
  this.removeListener('wantTrailers', onStreamTrailersReady);
  this[kResponse] = undefined;
  res.emit('finish');
  res.emit('close');
}

class Http2ServerResponse extends Stream {
  constructor(stream, options) {
    super(options);
    this[kState] = { closed: false, ending: false, destroyed: false, headRequest: false, sendDate: true, statusCode: 200 };
    this[kHeaders] = { __proto__: null };
    this[kTrailers] = { __proto__: null };
    this[kStream] = stream;
    stream[kProxySocket] = null;
    stream[kResponse] = this;
    this.writable = true;
    this.req = stream[kRequest];
    stream.on('drain', onStreamDrain);
    stream.on('aborted', onStreamAbortedResponse);
    stream.on('close', onStreamCloseResponse);
    stream.on('wantTrailers', onStreamTrailersReady);
    stream.on('timeout', onStreamTimeoutResponse);
  }
  /** Some modules only look whether there is one. */
  get _header() { return this.headersSent; }
  get writableEnded() { return this[kState].ending; }
  get finished() { return this[kState].ending; }
  get socket() { return this[kState].closed ? undefined : socketOf(this[kStream]); }
  get connection() { return this.socket; }
  get stream() { return this[kStream]; }
  get headersSent() { return this[kStream].headersSent; }
  get sendDate() { return this[kState].sendDate; }
  set sendDate(bool) { this[kState].sendDate = Boolean(bool); }
  get statusCode() { return this[kState].statusCode; }
  get writableCorked() { return this[kStream].writableCorked; }
  get writableHighWaterMark() { return this[kStream].writableHighWaterMark; }
  get writableObjectMode() { return this[kStream].writableObjectMode; }
  get writableFinished() { return this[kStream].writableFinished; }
  get writableLength() { return this[kStream].writableLength; }
  get writableNeedDrain() { return this[kStream].writableNeedDrain; }
  set statusCode(code) {
    code |= 0;
    if (code >= 100 && code < 200) throw new ERR_HTTP2_INFO_STATUS_NOT_ALLOWED();
    if (code < 100 || code > 599) throw new ERR_HTTP2_STATUS_INVALID(code);
    this[kState].statusCode = code;
  }
  setTrailer(name, value) {
    validateString(name, 'name');
    name = name.trim().toLowerCase();
    assertValidHeader(name, value);
    this[kTrailers][name] = value;
  }
  addTrailers(headers) { for (const key of Object.keys(headers)) this.setTrailer(key, headers[key]); }
  getHeader(name) {
    validateString(name, 'name');
    return this[kHeaders][name.trim().toLowerCase()];
  }
  getHeaderNames() { return Object.keys(this[kHeaders]); }
  getHeaders() { return Object.assign({ __proto__: null }, this[kHeaders]); }
  hasHeader(name) {
    validateString(name, 'name');
    return Object.hasOwn(this[kHeaders], name.trim().toLowerCase());
  }
  removeHeader(name) {
    validateString(name, 'name');
    if (this[kStream].headersSent) throw new ERR_HTTP2_HEADERS_SENT();
    name = name.trim().toLowerCase();
    if (name === 'date') this[kState].sendDate = false; else delete this[kHeaders][name];
  }
  setHeader(name, value) {
    validateString(name, 'name');
    if (this[kStream].headersSent) throw new ERR_HTTP2_HEADERS_SENT();
    this[kSetHeader](name, value);
  }
  /** Whether a header may be set; a connection header is dropped with a warning only. */
  #accepts(name, value) {
    assertValidHeader(name, value);
    if (!isConnectionHeaderAllowed(name, value)) return false;
    if (name[0] === ':') assertValidPseudoHeader(name);
    else if (!checkIsHttpToken(name)) this.destroy(new ERR_INVALID_HTTP_TOKEN('Header name', name));
    return true;
  }
  [kSetHeader](name, value) {
    name = name.trim().toLowerCase();
    if (this.#accepts(name, value)) this[kHeaders][name] = value;
  }
  appendHeader(name, value) {
    validateString(name, 'name');
    if (this[kStream].headersSent) throw new ERR_HTTP2_HEADERS_SENT();
    this[kAppendHeader](name, value);
  }
  [kAppendHeader](name, value) {
    name = name.trim().toLowerCase();
    if (!this.#accepts(name, value)) return;
    const headers = this[kHeaders];
    if (headers === null || !headers[name]) { this.setHeader(name, value); return; }
    if (!Array.isArray(headers[name])) headers[name] = [headers[name]];
    if (Array.isArray(value)) headers[name].push(...value); else headers[name].push(value);
  }
  get statusMessage() { statusMessageWarn(); return ''; }
  set statusMessage(msg) { statusMessageWarn(); }
  flushHeaders() {
    const state = this[kState];
    if (!state.closed && !this[kStream].headersSent) this.writeHead(state.statusCode);
  }
  writeHead(statusCode, statusMessage, headers) {
    const state = this[kState];
    if (state.closed || this.stream.destroyed || this.stream.closed) return this;
    if (this[kStream].headersSent) throw new ERR_HTTP2_HEADERS_SENT();
    if (typeof statusMessage === 'string') statusMessageWarn();
    if (headers === undefined && typeof statusMessage === 'object') headers = statusMessage;
    if (Array.isArray(headers)) {
      // Pairs, or names and values in turn. They replace what was set, but may repeat a name themselves.
      const pairs = headers.length > 0 && Array.isArray(headers[0]);
      const at = (i) => (pairs ? headers[i] : [headers[i], headers[i + 1]]), step = pairs ? 1 : 2;
      if (this[kHeaders]) for (let i = 0; i < headers.length; i += step) this.removeHeader(at(i)[0]);
      if (!pairs && headers.length % 2 !== 0) throw new ERR_INVALID_ARG_VALUE('headers', headers);
      for (let i = 0; i < headers.length; i += step) this[kAppendHeader](...at(i));
    } else if (typeof headers === 'object') for (const key of Object.keys(headers)) this[kSetHeader](key, headers[key]);
    state.statusCode = statusCode;
    this[kBeginSend]();
    return this;
  }
  cork() { this[kStream].cork(); }
  uncork() { this[kStream].uncork(); }
  write(chunk, encoding, cb) {
    const state = this[kState];
    if (typeof encoding === 'function') { cb = encoding; encoding = 'utf8'; }
    let err;
    if (state.ending) err = new ERR_STREAM_WRITE_AFTER_END();
    else if (state.closed) err = new ERR_HTTP2_INVALID_STREAM();
    else if (state.destroyed) return false;
    if (err) {
      if (typeof cb === 'function') process.nextTick(cb, err);
      this.destroy(err);
      return false;
    }
    const stream = this[kStream];
    if (!stream.headersSent) this.writeHead(state.statusCode);
    return stream.write(chunk, encoding, cb);
  }
  end(chunk, encoding, cb) {
    const stream = this[kStream], state = this[kState];
    if (typeof chunk === 'function') { cb = chunk; chunk = null; } else if (typeof encoding === 'function') { cb = encoding; encoding = 'utf8'; }
    if ((state.closed || state.ending) && state.headRequest === stream.headRequest) {
      if (typeof cb === 'function') process.nextTick(cb);
      return this;
    }
    if (chunk !== null && chunk !== undefined) this.write(chunk, encoding);
    state.headRequest = stream.headRequest;
    state.ending = true;
    if (typeof cb === 'function') { if (stream.writableEnded) this.once('finish', cb); else stream.once('finish', cb); }
    if (!stream.headersSent) this.writeHead(this[kState].statusCode);
    if (this[kState].closed || stream.destroyed) onStreamCloseResponse.call(stream); else stream.end();
    return this;
  }
  destroy(err) {
    if (this[kState].destroyed) return;
    this[kState].destroyed = true;
    this[kStream].destroy(err);
  }
  setTimeout(msecs, callback) { if (!this[kState].closed) this[kStream].setTimeout(msecs, callback); }
  createPushResponse(headers, callback) {
    validateFunction(callback, 'callback');
    if (this[kState].closed) { process.nextTick(callback, new ERR_HTTP2_INVALID_STREAM()); return; }
    this[kStream].pushStream(headers, {}, (err, stream) => { if (err) callback(err); else callback(null, new Http2ServerResponse(stream)); });
  }
  [kBeginSend]() {
    const state = this[kState], headers = this[kHeaders];
    headers[':status'] = state.statusCode;
    this[kStream].respond(headers, { endStream: state.ending, waitForTrailers: true, sendDate: state.sendDate });
  }
  writeInformation(statusCode, headers) {
    if (typeof statusCode !== 'number' || statusCode < 100 || statusCode > 199 || statusCode === 101) throw new ERR_HTTP2_STATUS_INVALID(statusCode);
    const stream = this[kStream];
    if (stream.headersSent || this[kState].closed) return false;
    const out = { __proto__: null };
    if (headers !== undefined && headers !== null) { validateObject(headers, 'headers'); for (const key of Object.keys(headers)) out[key] = headers[key]; }
    out[':status'] = statusCode;
    stream.additionalHeaders(out);
    return true;
  }
  writeContinue() { return this.writeInformation(100); }
  writeEarlyHints(hints) {
    validateObject(hints, 'hints');
    const headers = { __proto__: null }, link = validateLinkHeaderValue(hints.link);
    for (const key of Object.keys(hints)) {
      if (key === 'link') continue;
      const name = key.trim().toLowerCase();
      assertValidHeader(name, hints[key]);
      if (!checkIsHttpToken(name)) throw new ERR_INVALID_HTTP_TOKEN('Header name', name);
      headers[name] = hints[key];
    }
    if (link.length === 0) return false;
    headers.Link = link;
    return this.writeInformation(103, headers);
  }
}

/** The 'stream' listener of a server that has 'request' listeners. */
function onServerStream(ServerRequest, ServerResponse, stream, headers, flags, rawHeaders) {
  const request = new ServerRequest(stream, headers, undefined, rawHeaders), response = new ServerResponse(stream);
  const refuse = (status) => { response.statusCode = status; response.end(); };
  if (headers[':method'] === 'CONNECT') { if (!this.emit('connect', request, response)) refuse(405); return; }
  if (headers.expect === '100-continue') {
    if (this.listenerCount('checkContinue')) { this.emit('checkContinue', request, response); return; }
    response.writeContinue();
  } else if (headers.expect !== undefined) {
    if (this.listenerCount('checkExpectation')) this.emit('checkExpectation', request, response); else refuse(417);
    return;
  }
  this.emit('request', request, response);
}

module.exports = { onServerStream, Http2ServerRequest, Http2ServerResponse };
