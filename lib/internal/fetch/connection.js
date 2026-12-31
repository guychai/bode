'use strict';
// One request of a dispatcher, and HTTP/1.1 connections that carry one after the other. What is sent, when a connection is kept, and
// which error a request fails with follow undici 8 (see NOTICE), as programs look at all three.
const { HTTPParser } = require('internal/http_parser');
const { clearImmediate, clearTimeout, setImmediate, setTimeout } = require('internal/timers');
const { channels } = require('internal/fetch/channels');
const { token } = require('internal/fetch/headers');
const { isBlob } = require('internal/blob');
const { isFormData, encodeMultipart } = require('internal/fetch/formdata');
const errors = require('internal/fetch/errors');

const { InvalidArgumentError, InformationalError, socketError } = errors;
const kStrings = Symbol('kStrings'); // the headers of an answer as strings, for handlers of our own
const kPlain = Symbol('kPlain'); // on a handler that wants no object of headers
const own = (text) => new InformationalError(text); // a connection that ends for a reason of ours

const expectBody = new Set(['PUT', 'POST', 'PATCH', 'QUERY', 'PROPFIND', 'PROPPATCH']);
const neverLength = new Set(['GET', 'HEAD', 'OPTIONS', 'TRACE', 'CONNECT']);
const validValue = (v) => !/[^\t\x20-\x7e\x80-\xff]/.test(v);
const latin1 = (list) => list.map((v) => Buffer.from(v, 'latin1'));
/** Whether headers come as a list of pairs. What somebody put on Object.prototype makes no list of a plain object. */
const isList = (v) => {
  const above = Object.getPrototypeOf(v);
  return Object.hasOwn(v, Symbol.iterator) || (above !== null && above !== Object.prototype && typeof v[Symbol.iterator] === 'function');
};
const isAsyncIterable = (v) => v !== null && typeof v === 'object' && (typeof v[Symbol.asyncIterator] === 'function' || typeof v[Symbol.iterator] === 'function');

/** Names in lower case; what comes more than once is an array. */
function objectOf(list) {
  const out = {};
  for (let i = 0; i < list.length; i += 2) {
    const key = list[i].toLowerCase(), value = list[i + 1];
    if (!Object.hasOwn(out, key)) Object.defineProperty(out, key, { __proto__: null, value, writable: true, enumerable: true, configurable: true });
    else if (Array.isArray(out[key])) out[key].push(value);
    else out[key] = [out[key], value];
  }
  return out;
}

/** What a handler steers its request with. */
class RequestController {
  #paused = false; #aborted = false; #reason = null; #abort; #raw = null;
  resumed = null; [kStrings] = null; rawTrailers = null;
  constructor(abort) {
    this.#abort = abort;
    for (const k of ['resumed', kStrings]) Object.defineProperty(this, k, { enumerable: false });
  }
  get rawHeaders() { return this.#raw ??= this[kStrings] && latin1(this[kStrings]); }
  set rawHeaders(v) { this.#raw = v; }
  pause() { this.#paused = true; }
  resume() { if (this.#paused) { this.#paused = false; this.resumed?.(); } }
  abort(reason) { if (!this.#aborted) { this.#aborted = true; this.#reason = reason; this.#abort(reason); } }
  get aborted() { return this.#aborted; }
  get reason() { return this.#reason; }
  get paused() { return this.#paused; }
}

/** A request on its way, as the diagnostics channels show it. */
class Request {
  #handler; #controller = null;
  constructor(origin, { path, method, body, headers, query, idempotent, blocking, upgrade, headersTimeout, bodyTimeout, reset, expectContinue, servername, throwOnError, maxRedirections, typeOfService }, handler) {
    const wrong = (text) => { throw new InvalidArgumentError(text); };
    if (typeof path !== 'string') wrong('path must be a string');
    if (path[0] !== '/' && !/^https?:\/\//.test(path) && method !== 'CONNECT') wrong('path must be an absolute URL or start with a slash');
    if (/[^\u0021-\u00ff]/.test(path)) wrong('invalid request path');
    if (typeof method !== 'string') wrong('method must be a string');
    if (!token.test(method)) wrong('invalid request method');
    if (upgrade && typeof upgrade !== 'string') wrong('upgrade must be a string');
    if (upgrade && !validValue(upgrade)) wrong('invalid upgrade header');
    if (headersTimeout != null && (!Number.isFinite(headersTimeout) || headersTimeout < 0)) wrong('invalid headersTimeout');
    if (bodyTimeout != null && (!Number.isFinite(bodyTimeout) || bodyTimeout < 0)) wrong('invalid bodyTimeout');
    if (reset != null && typeof reset !== 'boolean') wrong('invalid reset');
    if (expectContinue != null && typeof expectContinue !== 'boolean') wrong('invalid expectContinue');
    if (throwOnError != null) wrong('invalid throwOnError');
    if (maxRedirections != null && maxRedirections !== 0) wrong('maxRedirections is not supported, use the redirect interceptor');
    if (typeOfService != null && (!Number.isInteger(typeOfService) || typeOfService < 0 || typeOfService > 255)) wrong('typeOfService must be an integer between 0 and 255');
    this.headersTimeout = headersTimeout; this.bodyTimeout = bodyTimeout; this.method = method; this.typeOfService = typeOfService; this.abort = null;
    if (body == null) this.body = null;
    else if (typeof body === 'string') this.body = body.length > 0 ? Buffer.from(body) : null;
    else if (ArrayBuffer.isView(body)) this.body = body.byteLength > 0 ? Buffer.from(body.buffer, body.byteOffset, body.byteLength) : null;
    else if (['ArrayBuffer', 'SharedArrayBuffer'].includes(sys.kindOf(body))) this.body = body.byteLength > 0 ? Buffer.from(body) : null;
    else if (isFormData(body) || isBlob(body) || isAsyncIterable(body)) this.body = body;
    else wrong('body must be a string, a Buffer, a Readable stream, an iterable, or an async iterable');
    this.completed = this.aborted = false;
    this.upgrade = upgrade || null;
    this.path = query ? `${path}${path.includes('?') ? '&' : '?'}${require('querystring').stringify(query)}` : path;
    this.origin = origin;
    this.protocol = origin.slice(0, origin.indexOf(':') + 1);
    this.idempotent = idempotent ?? (method === 'HEAD' || method === 'GET' || method === 'QUERY');
    this.blocking = blocking ?? method !== 'HEAD';
    this.reset = reset ?? null;
    this.host = this.contentLength = this.contentType = null;
    this.headers = [];
    this.expectContinue = expectContinue ?? false;
    if (Array.isArray(headers)) {
      if (headers.length % 2 !== 0) wrong('headers array must be even');
      for (let i = 0; i < headers.length; i += 2) this.#header(headers[i], headers[i + 1]);
    } else if (headers && typeof headers === 'object') {
      if (isList(headers)) {
        for (const pair of headers) { if (!Array.isArray(pair) || pair.length !== 2) wrong('headers must be in key-value pair format'); this.#header(pair[0], pair[1]); }
      } else for (const k of Object.keys(headers)) this.#header(k, headers[k]);
    } else if (headers != null) wrong('headers must be an object or an array');
    if (typeof handler.onRequestStart !== 'function') wrong('invalid onRequestStart method');
    if (typeof handler.onResponseError !== 'function') wrong('invalid onResponseError method');
    for (const k of upgrade || method === 'CONNECT' ? ['onRequestUpgrade'] : ['onResponseStart', 'onResponseData', 'onResponseEnd']) if (typeof handler[k] !== 'function') wrong(`invalid ${k} method`);
    this.servername = servername || serverName(this.host) || null;
    this.#handler = handler;
    if (channels.create.hasSubscribers) channels.create.publish({ request: this });
  }
  addHeader(name, value) { this.#header(name, value); return this; }
  #header(key, value) {
    const bad = (name) => { throw new InvalidArgumentError(`invalid ${name} header`); };
    if (value === undefined) return;
    const name = `${key}`.toLowerCase();
    const text = (v) => { if (v !== null && typeof v === 'object') bad(key); v = v === null ? '' : `${v}`; if (!validValue(v)) bad(key); return v; };
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) bad(key);
    if (!token.test(name)) throw new InvalidArgumentError('invalid header key');
    value = Array.isArray(value) ? value.map(text) : text(value);
    switch (name) {
      case 'host':
        if (this.host !== null) throw new InvalidArgumentError('duplicate host header');
        if (typeof value !== 'string') bad('host');
        this.host = value;
        return;
      case 'content-length':
        if (this.contentLength !== null) throw new InvalidArgumentError('duplicate content-length header');
        if (typeof value !== 'string' || !/^\d+$/.test(value)) bad('content-length');
        this.contentLength = parseInt(value, 10);
        return;
      case 'transfer-encoding': case 'keep-alive': case 'upgrade': bad(name); return;
      case 'connection':
        if (typeof value !== 'string') bad('connection');
        for (const part of value.toLowerCase().split(',')) { const t = part.trim(); if (!token.test(t)) bad('connection'); if (t === 'close') this.reset = true; }
        return;
      case 'expect': throw new errors.NotSupportedError('expect header not supported');
      case 'content-type': this.contentType ??= value; break;
    }
    this.headers.push(key, value);
  }
  /** Runs a method of the handler; what it throws ends the request. */
  #tell(name, ...args) {
    if (typeof this.#handler[name] !== 'function') return undefined;
    try { return this.#handler[name](...args); } catch (err) { this.abort?.(err); return undefined; }
  }
  onBodySent(chunk) { if (channels.bodyChunkSent.hasSubscribers) channels.bodyChunkSent.publish({ request: this, chunk }); this.#tell('onBodySent', chunk); }
  onRequestSent() { if (channels.bodySent.hasSubscribers) channels.bodySent.publish({ request: this }); this.#tell('onRequestSent'); }
  onRequestStart(abort, context) {
    this.#controller = new RequestController(abort);
    this.abort = abort;
    this.#handler.onRequestStart(this.#controller, context);
  }
  onResponseStarted() { this.#tell('onResponseStarted'); }
  /** `headers` is a flat list of strings, or an object from HTTP/2. False if the handler wants to wait. */
  onResponseStart(statusCode, headers, resumed, statusText) {
    const c = this.#controller, flat = Array.isArray(headers);
    c.resumed = resumed;
    if (flat) { c.rawHeaders = null; c[kStrings] = headers; } else c.rawHeaders = headers;
    if (channels.headers.hasSubscribers) channels.headers.publish({ request: this, response: { statusCode, headers: c.rawHeaders, statusText } });
    this.#tell('onResponseStart', c, statusCode, !flat ? headers : this.#handler[kPlain] ? undefined : objectOf(headers), statusText);
    return !c.paused;
  }
  onResponseData(chunk) {
    if (channels.bodyChunkReceived.hasSubscribers) channels.bodyChunkReceived.publish({ request: this, chunk });
    this.#tell('onResponseData', this.#controller, chunk);
    return !this.#controller.paused;
  }
  onRequestUpgrade(statusCode, headers, socket, statusText = '') {
    const c = this.#controller, flat = Array.isArray(headers);
    if (flat) { c.rawHeaders = null; c[kStrings] = headers; } else c.rawHeaders = headers;
    if (channels.headers.hasSubscribers) channels.headers.publish({ request: this, response: { statusCode, headers: c.rawHeaders, statusText } });
    this.#handler.onRequestUpgrade(c, statusCode, flat ? objectOf(headers) : headers, socket);
    if (this.aborted) return;
    this.completed = true;
    if (channels.trailers.hasSubscribers) channels.trailers.publish({ request: this, trailers: [] });
  }
  onResponseEnd(trailers) {
    const flat = Array.isArray(trailers), raw = flat ? latin1(trailers) : trailers;
    this.completed = true;
    if (channels.trailers.hasSubscribers) channels.trailers.publish({ request: this, trailers: raw });
    this.#controller.rawTrailers = raw;
    try { this.#handler.onResponseEnd(this.#controller, flat ? objectOf(trailers) : trailers); } catch (err) { this.onResponseError(err); }
  }
  onResponseError(error) {
    if (channels.error.hasSubscribers) channels.error.publish({ request: this, error });
    if (this.aborted) return;
    this.aborted = true;
    this.#handler.onResponseError(this.#controller, error);
  }
}

/** The name for the certificate that a Host header asks for: none for an address. */
function serverName(host) {
  if (!host) return null;
  const name = host[0] === '[' ? host.slice(1, host.indexOf(']')) : host.replace(/:.*$/, '');
  return require('internal/net').isIP(name) !== 0 ? '' : name;
}

/** The body of a request as it is sent: { body, length, type }, where a length of null is not known. */
function bodyOf(request) {
  let { body } = request, type = null, length = null;
  if (isFormData(body)) ({ bytes: body, type } = encodeMultipart(body)); else if (isBlob(body)) type = body.type || null;
  if (body === null) length = 0; else if (isBlob(body)) { length = body.size; body = body.stream(); } else if (Buffer.isBuffer(body)) length = body.length;
  length ??= request.contentLength;
  if (length === 0 && !expectBody.has(request.method)) length = null;
  const mismatch = !neverLength.has(request.method) && length > 0 && request.contentLength !== null && request.contentLength !== length;
  return { body, length, mismatch, type: request.contentType === null ? type : null };
}

/** Hands the chunks of a body to `write`, which returns false when `emitter` will tell of room with 'drain'. */
async function pump(body, emitter, write, failure) {
  let go = null;
  const wake = () => { const f = go; go = null; f?.(); };
  emitter.on('close', wake).on('drain', wake);
  try {
    for await (const chunk of body) {
      const err = failure();
      if (err) throw err;
      if (!write(chunk)) await new Promise((resolve, reject) => { const late = failure(); if (late) reject(late); else go = resolve; });
    }
  } finally { emitter.off('close', wake).off('drain', wake); }
}

const WAITING = 1, READING = 2; // what the timer of a connection watches
/** An HTTP/1.1 connection. `owner` has { options, idle(), ended(err) }. */
class Http1 {
  version = 'h1';
  #owner; #socket; #parser = new HTTPParser();
  #request = null; #head = null; // { status, keepAlive, length, read }
  #headers = []; #error = null; #writing = false; #reset = false; #closed = false; #used = false; #count = 0;
  #held = null; // what came while the handler wanted to wait
  #whole = false; // the end of the answer is among that
  #timer; #limit = 0; #watching = 0; #idleTimer; #idleLimit; #idleSince = 0; #check;
  constructor(owner, socket) {
    if (socket.errored) throw socket.errored;
    if (socket.destroyed) throw new errors.SocketError('destroyed');
    const { options } = owner, parser = this.#parser;
    this.#owner = owner; this.#socket = socket; this.#idleLimit = options.keepAliveTimeout;
    parser.initialize(HTTPParser.RESPONSE, null, options.maxHeaderSize, 0);
    parser.maxHeaderPairs = 0;
    parser[HTTPParser.kOnHeaders] = (headers) => { if (!this.#whole) for (const h of headers) this.#headers.push(h); };
    parser[HTTPParser.kOnHeadersComplete] = (major, minor, headers, method, url, status, text, upgrade, keepAlive) => this.#onHead(headers, status, text, upgrade, keepAlive);
    parser[HTTPParser.kOnBody] = (chunk) => this.#onBody(chunk);
    parser[HTTPParser.kOnMessageComplete] = () => this.#onComplete();
    socket.on('data', this.#onData).on('error', this.#onError).on('end', this.#onEnd).on('close', this.#onClose);
  }
  get running() { return this.#request === null ? 0 : 1; }
  /** Whether a request can be sent now. */
  get free() { return this.#request === null && !this.#closed && !this.#reset && this.#check === undefined && !this.#socket.destroyed; }
  get socket() { return this.#socket; }

  // ---- sending

  start(request) {
    this.#request = request;
    clearTimeout(this.#idleTimer);
    this.#socket.ref?.();
    if (!this.#used) { this.#send(); return; }
    if (performance.now() - this.#idleSince >= this.#idleLimit) { this.#retry('socket idle timeout'); return; }
    // the server may have closed it meanwhile, which only shows when it is read
    this.#check = setImmediate(() => {
      if (this.#error !== null) return; // it was not sent, which #onClose sees by #check
      this.#check = undefined;
      if (this.#request !== null) this.#send();
    });
  }
  #retry(why) {
    const request = this.#request;
    clearImmediate(this.#check);
    this.#check = undefined;
    this.#request = null;
    this.#fail(own(why));
    this.#owner.again(request);
  }
  #send() {
    const request = this.#request, socket = this.#socket, { options } = this.#owner, { method, headers } = request;
    const { body, length, mismatch, type } = bodyOf(request);
    if (type !== null) headers.push('content-type', type);
    const refuse = (err) => { if (!request.aborted) request.onResponseError(err); this.#request = null; this.#idle(); };
    if (mismatch) { refuse(new errors.RequestContentLengthMismatchError()); return; }
    const abort = (err) => {
      if (request.aborted || request.completed) return;
      request.onResponseError(err || new errors.RequestAbortedError());
      if (this.#request === request) this.#fail(own('aborted'));
    };
    try { request.onRequestStart(abort, null); } catch (err) { request.onResponseError(err); }
    if (request.aborted) { if (!this.#error) { this.#request = null; this.#idle(); } return; }
    if (method === 'HEAD' || method === 'CONNECT' || request.upgrade !== null) this.#reset = true;
    if (request.reset !== null) this.#reset = request.reset;
    if (options.maxRequestsPerClient && ++this.#count >= options.maxRequestsPerClient) this.#reset = true;
    if (request.typeOfService !== undefined) try { socket.setTypeOfService?.(request.typeOfService); } catch { /* not vital */ }
    let head = `${method} ${request.path} HTTP/1.1\r\nhost: ${request.host ?? this.#owner.host}\r\n`;
    if (request.upgrade !== null) head += `connection: upgrade\r\nupgrade: ${request.upgrade}\r\n`;
    else head += options.pipelining !== 0 && !this.#reset ? 'connection: keep-alive\r\n' : 'connection: close\r\n';
    for (let i = 0; i < headers.length; i += 2) {
      if (Array.isArray(headers[i + 1])) for (const v of headers[i + 1]) head += `${headers[i]}: ${v}\r\n`;
      else head += `${headers[i]}: ${headers[i + 1]}\r\n`;
    }
    if (channels.sendHeaders.hasSubscribers) channels.sendHeaders.publish({ request, headers: head, socket });
    this.#watch(WAITING, request.headersTimeout ?? options.headersTimeout);
    if (body === null || request.body === null) { socket.write(`${head}${length === 0 ? 'content-length: 0\r\n' : ''}\r\n`, 'latin1'); request.onRequestSent(); return; }
    const closes = () => { if (!expectBody.has(method) && request.reset !== false) this.#reset = true; };
    if (Buffer.isBuffer(body)) {
      socket.cork();
      socket.write(`${head}content-length: ${body.length}\r\n\r\n`, 'latin1');
      socket.write(body);
      socket.uncork();
      closes();
      request.onBodySent(body);
      request.onRequestSent();
      return;
    }
    let sent = 0;
    this.#writing = true;
    const write = (chunk) => {
      if (socket.destroyed) return false;
      const size = typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.byteLength;
      if (size === undefined) throw new TypeError(`chunk must be a string or a Uint8Array, not ${typeof chunk}`);
      if (size === 0) return true;
      if (length !== null && sent + size > length) throw new errors.RequestContentLengthMismatchError();
      socket.cork();
      if (sent === 0) { closes(); socket.write(length === null ? `${head}transfer-encoding: chunked\r\n` : `${head}content-length: ${length}\r\n\r\n`, 'latin1'); }
      if (length === null) socket.write(`\r\n${size.toString(16)}\r\n`, 'latin1');
      sent += size;
      const room = socket.write(chunk);
      socket.uncork();
      request.onBodySent(chunk);
      if (!room) this.#progress(WAITING);
      return room;
    };
    pump(body, socket, write, () => this.#error).then(() => {
      request.onRequestSent();
      if (this.#request === request || this.#request === null) this.#writing = false;
      if (this.#error) throw this.#error;
      if (socket.destroyed) return;
      if (length !== null && sent !== length && sent > 0) throw new errors.RequestContentLengthMismatchError();
      if (sent === 0) socket.write(`${head}${expectBody.has(method) ? 'content-length: 0\r\n' : ''}\r\n`, 'latin1');
      else if (length === null) socket.write('\r\n0\r\n\r\n', 'latin1');
      this.#progress(WAITING);
    }).catch((err) => { this.#writing = false; abort(err); });
  }

  // ---- receiving

  // What came is read a tick later, as undici does, which listens for 'readable'. After a real socket's callback that is at once; who puts an answer into the socket itself,
  // as packages for tests do (msw, by @mswjs/interceptors), has listeners of its own that are to be through before fetch() goes on.
  #came = [];
  #onData = (chunk) => { if (this.#came.push(chunk) === 1) process.nextTick(this.#read); };
  #read = () => {
    try { while (this.#came.length > 0 && !this.#closed) this.#take(this.#came.shift()); } finally { if (this.#came.length > 0 && !this.#closed) process.nextTick(this.#read); }
  };
  #take(chunk) {
    if (this.#whole) { this.#reset = true; return; }
    if (this.#request === null || this.#check !== undefined) { this.#fail(socketError('bad response', this.#socket)); return; }
    this.#run(chunk);
  }
  #run(chunk) {
    const n = this.#parser.execute(chunk);
    // More than was asked for, if only the start of it: the next request must not get that. (An answer that waits to be read is still given.)
    if (this.#whole) { if (n instanceof Error || this.#parser.active) this.#reset = true; } else if (this.#request === null && this.#parser.active) this.#fail(socketError('bad response', this.#socket));
    else if (n instanceof Error) this.#fail(this.#parseError(n, chunk.subarray(n.bytesParsed), chunk.latin1Slice(Math.max(0, n.bytesParsed - 40), n.bytesParsed)));
    else if (this.#head?.upgrade) this.#handOver(chunk.subarray(n));
  }
  #parseError(err, data, before) {
    const head = this.#head;
    if (err.code === 'HPE_HEADER_OVERFLOW') return new errors.HeadersOverflowError();
    const known = err.code === 'HPE_UNEXPECTED_CONTENT_LENGTH' || err.code === 'HPE_INVALID_TRANSFER_ENCODING' || (err.code === 'HPE_INVALID_CONTENT_LENGTH' && Number(/(\d*)[\t ]*$/.exec(before)[1]) > 0);
    if (head !== null && head.length !== -1 ? head.read !== head.length : known) return new errors.ResponseContentLengthMismatchError();
    return new errors.HTTPParserError(`Response does not match the HTTP/1.1 protocol (${err.reason})`, undefined, data);
  }
  #onHead(headers, status, text, upgrade, keepAlive) {
    const request = this.#request, socket = this.#socket, { options } = this.#owner;
    if (request === null || this.#whole || socket.destroyed) return -1;
    if (headers === undefined || this.#headers.length > 0) { headers = this.#headers; this.#headers = []; }
    if (status < 100) { this.#fail(new errors.HTTPParserError('Response does not match the HTTP/1.1 protocol (Invalid status code)')); return -1; }
    if (status === 100) { this.#fail(socketError('bad response', socket)); return -1; }
    if (request.method !== 'CONNECT' && (upgrade ? request.upgrade === null : status === 101)) { this.#fail(socketError('bad upgrade', socket)); return -1; }
    let length = -1, connection = '', hint = '', coded = false;
    for (let i = 0; i < headers.length; i += 2) {
      const name = headers[i], n = name.length;
      if (n !== 10 && n !== 14 && n !== 17) continue;
      const key = name.toLowerCase(), value = headers[i + 1];
      if (key === 'connection') connection += `,${value}`; else if (key === 'keep-alive') hint += `,${value}`; else if (key === 'content-length') length = Number(value); else if (key === 'transfer-encoding') coded = true;
    }
    const none = request.method === 'HEAD' || status === 204 || status === 304;
    if (request.method === 'HEAD' && !this.#reset && /(?:^|,)[\t ]*keep-alive[\t ]*(?:,|$)/i.test(connection) && !/(?:^|,)[\t ]*close[\t ]*(?:,|$)/i.test(connection)) keepAlive = true;
    if (none) { if (request.method !== 'HEAD' && (length > 0 || coded)) keepAlive = false; length = -1; }
    if (/[\x80-\xff]/.test(text)) text = Buffer.from(text, 'latin1').toString();
    const head = this.#head = { status, keepAlive, length, read: 0, upgrade: false };
    if (request.method === 'CONNECT' || upgrade) { Object.assign(head, { upgrade: true, headers, text }); clearTimeout(this.#timer); return 2; }
    if (keepAlive && options.pipelining !== 0) {
      const timeout = /timeout=(\d+)/.exec(hint);
      this.#idleLimit = timeout === null ? options.keepAliveTimeout : Math.min(timeout[1] * 1000 - options.keepAliveTimeoutThreshold, options.keepAliveMaxTimeout);
      if (this.#idleLimit <= 0) this.#reset = true;
    } else this.#reset = true;
    if (status >= 200) this.#watch(READING, request.bodyTimeout ?? options.bodyTimeout);
    request.onResponseStarted();
    const goes = request.onResponseStart(status, headers, this.#resume, text);
    if (request.aborted) return -1;
    if (status < 200) return 1;
    if (!goes) this.#hold();
    return request.method === 'HEAD' ? 1 : 0;
  }
  #hold() { if (this.#held === null) { this.#held = []; this.#socket.pause(); } }
  #resume = () => {
    const held = this.#held;
    if (held === null) return;
    this.#progress(READING);
    while (held.length > 0) { const chunk = held.shift(); if (chunk === null) { this.#held = null; this.#finish(); break; } if (!this.#deliver(chunk)) return; }
    this.#held = null;
    this.#socket.resume();
  };
  #onBody(chunk) { if (this.#held !== null) this.#held.push(chunk); else if (!this.#deliver(chunk)) this.#hold(); }
  /** Gives a piece of the body to the handler. False if that wants no more for now. */
  #deliver(chunk) {
    const request = this.#request, head = this.#head, max = this.#owner.options.maxResponseSize ?? -1;
    if (request === null || request.aborted || this.#error !== null) return true;
    if (max > -1 && head.read + chunk.length > max) { this.#fail(new errors.ResponseExceededMaxSizeError()); return true; }
    this.#progress(READING);
    head.read += chunk.length;
    return request.onResponseData(chunk);
  }
  #onComplete() {
    if (this.#head === null || this.#head.upgrade) return;
    if (this.#head.status < 200) { this.#head = null; return; }
    if (this.#held !== null) { this.#held.push(null); this.#whole = true; } else this.#finish();
  }
  #finish() {
    const request = this.#request, { keepAlive } = this.#head ?? {}, trailers = this.#headers;
    if (request === null || request.aborted || this.#error !== null) return;
    this.#headers = [];
    this.#whole = false;
    this.#head = this.#request = null;
    this.#watching = 0;
    request.onResponseEnd(trailers);
    if (this.#writing || !keepAlive || this.#reset) { this.#reset = true; this.#fail(own('reset')); return; }
    // not before the next turn, by when the server had the chance to say that it closes
    this.#check = setImmediate(() => { this.#check = undefined; this.#idle(); });
  }
  #handOver(rest) {
    const request = this.#request, socket = this.#socket, { status, headers, text } = this.#head;
    this.#request = this.#head = null;
    this.#closed = true;
    this.#leave();
    socket.readableFlowing = null; // it flows again as soon as someone listens
    for (const chunk of [rest, ...this.#came].reverse()) if (chunk.length > 0) socket.unshift(chunk);
    this.#came = [];
    this.#owner.ended(new InformationalError('upgrade'));
    try { request.onRequestUpgrade(status, headers, socket, text); } catch (err) { if (!request.aborted) request.onResponseError(err); socket.destroy(err); }
  }

  // ---- the life of the connection

  #leave() {
    clearTimeout(this.#timer);
    clearTimeout(this.#idleTimer);
    clearImmediate(this.#check);
    this.#check = undefined;
    this.#socket.off('data', this.#onData).off('error', this.#onError).off('end', this.#onEnd).off('close', this.#onClose);
    this.#socket.pause();
    this.#parser.close();
  }
  #idle() {
    if (this.#closed || this.#error !== null) return;
    if (this.#reset) { this.#fail(own('reset')); return; }
    this.#used = false;
    if (this.#owner.idle(this)) return; // the next one goes out at once
    this.#used = true;
    this.#socket.unref?.();
    this.#idleSince = performance.now();
    clearTimeout(this.#idleTimer);
    this.#idleTimer = setTimeout(() => this.#fail(own('socket idle timeout')), this.#idleLimit).unref();
  }
  /** Lets the timer run for a part of the exchange; the same one serves all requests. */
  #watch(what, limit) {
    this.#watching = what;
    if (limit === this.#limit) { this.#timer?.refresh(); return; }
    clearTimeout(this.#timer);
    this.#limit = limit;
    this.#timer = limit > 0 ? setTimeout(() => this.#late(), limit).unref() : undefined;
  }
  #progress(what) { if (this.#watching === what) this.#timer?.refresh(); }
  #late() {
    if (this.#watching === WAITING && (!this.#writing || this.#socket.writableNeedDrain)) this.#fail(new errors.HeadersTimeoutError());
    else if (this.#watching === READING && this.#held === null) this.#fail(new errors.BodyTimeoutError());
  }
  #fail(err) { this.#error ??= err; this.#socket.destroy(); }
  destroy(err) { this.#fail(err); }
  /** The input ended: of an answer that lasts until then, or too early. */
  #over() {
    for (const chunk of this.#held ?? []) if (chunk !== null) this.#deliver(chunk);
    const whole = this.#held?.at(-1) === null;
    this.#held = null;
    if (whole) { this.#finish(); return null; }
    const err = this.#parser.finish();
    return err instanceof Error ? this.#parseError(err, Buffer.alloc(0), '') : null;
  }
  get #untilEnd() { return this.#head !== null && this.#head.status > 0 && !this.#head.keepAlive; }
  #onError = (err) => { this.#error ??= (err.code === 'ECONNRESET' && this.#untilEnd ? this.#over() : err); };
  #onEnd = () => {
    if (this.#untilEnd) { const err = this.#over(); if (err !== null) this.#fail(err); } else this.#fail(socketError('other side closed', this.#socket));
  };
  #onClose = () => {
    if (this.#closed) return;
    if (this.#error === null && this.#untilEnd) this.#error = this.#over();
    const waited = this.#check !== undefined, request = this.#request, err = this.#error ?? socketError('closed', this.#socket);
    this.#closed = true;
    this.#request = null;
    this.#leave();
    if (request !== null && waited) this.#owner.again(request); // it was never sent
    else if (request !== null && !request.aborted) request.onResponseError(err);
    this.#owner.ended(err);
  };
}

module.exports = { Request, Http1, serverName, objectOf, bodyOf, pump, expectBody, isList, kStrings, kPlain };
