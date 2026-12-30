'use strict';
// An HTTP/2 connection of a dispatcher: requests are streams of one session, as many at a time as the server allows.
const http2 = require('http2');
const { clearTimeout, setInterval, setTimeout } = require('internal/timers');
const { channels } = require('internal/fetch/channels');
const { bodyOf, pump, expectBody } = require('internal/fetch/connection');
const { SocketError, InformationalError, InvalidArgumentError, HeadersTimeoutError, BodyTimeoutError, RequestAbortedError, RequestContentLengthMismatchError, ResponseContentLengthMismatchError, ResponseExceededMaxSizeError, socketError } = require('internal/fetch/errors');

const { NGHTTP2_NO_ERROR, NGHTTP2_REFUSED_STREAM, NGHTTP2_CANCEL, NGHTTP2_PROTOCOL_ERROR } = http2.constants;

class Http2 {
  version = 'h2';
  #owner; #socket; #session; #running = new Set(); #most; #settled = false; #extended = false; #error = null; #going = false; #closed = false; #retiring = false; #count = 0;
  /** Tunnels that wait for the server to say whether it knows them. */
  #held = [];
  #idleTimer; #pings; #probe;
  constructor(owner, socket) {
    const { options } = owner, h2 = options.h2Options ?? {};
    this.#owner = owner; this.#socket = socket;
    this.#most = Math.min(h2.maxConcurrentStreams ?? options.maxConcurrentStreams ?? 100, 100);
    const limit = this.#most;
    const session = this.#session = http2.connect(owner.url, {
      createConnection: () => socket, peerMaxConcurrentStreams: limit,
      settings: { enablePush: false, initialWindowSize: h2.initialWindowSize ?? options.initialWindowSize ?? 262144 },
    });
    session.on('connect', () => { try { session.setLocalWindowSize(h2.connectionWindowSize ?? options.connectionWindowSize ?? 524288); } catch { /* gone already */ } });
    session.on('remoteSettings', (settings) => {
      this.#most = Math.min(settings.maxConcurrentStreams ?? limit, limit);
      // what has been allowed cannot be forbidden again (RFC 8441, section 3)
      if (this.#extended && settings.enableConnectProtocol === false) { this.#fail(new InformationalError('HTTP/2: Server disabled extended CONNECT protocol against RFC-8441')); return; }
      this.#extended = settings.enableConnectProtocol ?? this.#extended;
      this.#settled = true;
      if (this.#held.length > 0) { session.unref(); for (const request of this.#held.splice(0)) if (!request.aborted) this.start(request); }
      this.#owner.idle(this);
    });
    session.on('error', (err) => { this.#error ??= err; });
    session.on('frameError', (type, code, id) => { if (id === 0) this.#error ??= new InformationalError(`HTTP/2: "frameError" received - type ${type}, code ${code}`); });
    session.on('goaway', (code, last) => this.#onGoAway(code, last));
    session.on('close', () => this.#onClose());
    socket.on('error', (err) => { this.#error ??= err; });
    socket.on('end', () => { this.#error ??= socketError('other side closed', socket); socket.destroy(); });
    const every = h2.pingInterval ?? options.pingInterval ?? 60000;
    if (every > 0) this.#pings = setInterval(() => this.#ping(), every).unref();
    session.unref();
  }
  get running() { return this.#running.size; }
  get socket() { return this.#socket; }
  get free() {
    if (this.#closed || this.#going || this.#retiring || this.#probe !== undefined || this.#session.destroyed || this.#session.closed) return false;
    return this.#running.size < (this.#settled ? this.#most : 1);
  }
  #ping() {
    if (this.#waiting) { this.#fail(socketError('HTTP/2: connection unresponsive', this.#socket)); return; }
    this.#waiting = true;
    try { this.#session.ping(() => { this.#waiting = false; }); } catch { /* it ends */ }
  }
  #waiting = false;
  /** Asks a server that let a stream wait too long whether it is there at all. */
  #look(limit) {
    if (this.#probe !== undefined || this.#session.closed || this.#session.destroyed) return;
    try { this.#session.ping(() => { clearTimeout(this.#probe); this.#probe = undefined; this.#owner.idle(this); }); } catch { return; }
    this.#probe = setTimeout(() => this.#fail(socketError('HTTP/2: connection unresponsive', this.#socket)), Math.max(limit, 1000)).unref();
  }

  start(request) {
    const { options } = this.#owner, session = this.#session, { method, upgrade } = request;
    const { body, length, mismatch, type } = bodyOf(request);
    const refuse = (err) => { if (!request.aborted) request.onResponseError(err); this.#owner.idle(this); };
    if (upgrade !== null && upgrade !== 'websocket') { refuse(new InvalidArgumentError(`Custom upgrade "${upgrade}" not supported over HTTP/2`)); return; }
    if (mismatch) { refuse(new RequestContentLengthMismatchError()); return; }
    if (!this.#settled && (upgrade !== null || method === 'CONNECT')) { this.#held.push(request); session.ref(); return; }
    const state = { request, stream: null, started: false, length: null, read: 0 };
    const abort = (err) => {
      if (request.aborted || request.completed) return;
      request.onResponseError(err || new RequestAbortedError());
      if (state.stream !== null) { state.stream.close(NGHTTP2_CANCEL); this.#done(state); }
    };
    try { request.onRequestStart(abort, null); } catch (err) { request.onResponseError(err); }
    if (request.aborted) return;
    if (upgrade !== null && !this.#extended) { refuse(new InformationalError('HTTP/2: Extended CONNECT protocol not supported by server')); return; }
    const headers = { __proto__: null };
    const list = type === null ? request.headers : [...request.headers, 'content-type', type];
    for (let i = 0; i < list.length; i += 2) {
      const key = list[i].toLowerCase(), value = list[i + 1];
      if (key === 'cookie') headers[key] = key in headers ? [].concat(headers[key], value) : value;
      else headers[key] = [].concat(headers[key] ?? [], value).join(', ');
    }
    headers[':authority'] = request.host ?? this.#owner.host;
    headers[':method'] = method;
    if (upgrade !== null) { headers[':method'] = 'CONNECT'; headers[':protocol'] = 'websocket'; }
    if (upgrade !== null || method !== 'CONNECT') { headers[':path'] = request.path; headers[':scheme'] = this.#owner.url.protocol === 'http:' ? 'http' : 'https'; }
    const tunnel = upgrade !== null || method === 'CONNECT';
    if (length !== null && !tunnel) headers['content-length'] = `${length}`;
    if (channels.sendHeaders.hasSubscribers && !tunnel) channels.sendHeaders.publish({ request, headers: Object.keys(headers).map((k) => `${k}: ${headers[k]}\r\n`).join(''), socket: this.#socket });
    let stream;
    try { stream = session.request(headers, { endStream: !tunnel && (body === null || length === 0) }); } catch (cause) {
      if (cause?.code === 'ERR_HTTP2_INVALID_SESSION' || cause?.code === 'ERR_HTTP2_GOAWAY_SESSION') { this.#going = true; this.#owner.again(request); this.#fail(Object.assign(new SocketError(cause.message), { cause })); return; }
      const err = new InformationalError(cause.message, { cause });
      request.onResponseError(err);
      this.#fail(err);
      return;
    }
    clearTimeout(this.#idleTimer);
    session.ref();
    state.stream = stream;
    this.#running.add(state);
    if (options.maxRequestsPerClient && ++this.#count >= options.maxRequestsPerClient) this.#retiring = true;
    const headersTimeout = request.headersTimeout ?? options.headersTimeout, bodyTimeout = request.bodyTimeout ?? options.bodyTimeout;
    if (headersTimeout > 0) stream.setTimeout(headersTimeout);
    stream.on('timeout', () => {
      if (request.aborted || request.completed) return;
      this.#look(state.started ? bodyTimeout : headersTimeout);
      abort(state.started ? new BodyTimeoutError(`HTTP/2: "stream timeout after ${bodyTimeout}"`) : new HeadersTimeoutError(`HTTP/2: "headers timeout after ${headersTimeout}"`));
    });
    stream.on('error', (err) => {
      if (stream.rstCode === NGHTTP2_REFUSED_STREAM && !state.started && this.#again(state, 'refused')) return;
      if (state.length !== null && state.length !== state.read && (err.code === 'ERR_HTTP2_ERROR' || (err.code === 'ERR_HTTP2_STREAM_ERROR' && stream.rstCode === NGHTTP2_PROTOCOL_ERROR))) err = Object.assign(new ResponseContentLengthMismatchError(), { cause: err });
      if (stream.rstCode) err.http2ErrorCode = stream.rstCode;
      abort(tunnel && !state.started ? new InformationalError(stream.rstCode ? `HTTP/2: "stream error" received - code ${stream.rstCode}` : 'HTTP/2: stream errored before response headers') : err);
    });
    stream.on('close', () => { if (!request.aborted && !request.completed && !state.dropped) abort(this.#error ?? new InformationalError(`HTTP/2: stream closed before ${tunnel ? 'response headers' : 'the response was complete'}`)); this.#done(state); });
    if (tunnel) {
      stream.once('response', (answer) => {
        const status = answer[':status'];
        state.started = true;
        stream.setTimeout(0);
        delete answer[':status'];
        try { request.onRequestUpgrade(status, answer, stream); } catch (err) { abort(err); }
      });
      return;
    }
    this.#receive(state, abort, bodyTimeout);
    if (Buffer.isBuffer(body)) { stream.end(body); request.onBodySent(body); }
    if (body === null || length === 0 || Buffer.isBuffer(body)) { request.onRequestSent(); return; }
    let sent = 0;
    const write = (chunk) => {
      if (stream.destroyed || stream.writableEnded) return true;
      sent += typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.byteLength;
      if (length !== null && sent > length) throw new RequestContentLengthMismatchError();
      const room = stream.write(chunk);
      request.onBodySent(chunk);
      return room;
    };
    pump(body, stream, write, () => (stream.destroyed ? this.#error : null)).then(() => {
      if (length !== null && sent !== length && expectBody.has(method)) throw new RequestContentLengthMismatchError();
      stream.end();
      request.onRequestSent();
    }).catch(abort);
  }
  #receive(state, abort, bodyTimeout) {
    const { request, stream } = state, max = this.#owner.options.maxResponseSize ?? -1;
    let trailers = {};
    const over = () => request.aborted || request.completed;
    const wait = () => { stream.pause(); stream.setTimeout(0); };
    const resume = () => { if (bodyTimeout > 0) stream.setTimeout(bodyTimeout); stream.resume(); };
    const take = (headers) => { const status = Number(headers[':status']); delete headers[':status']; return status; };
    stream.on('headers', (headers) => { if (!over()) request.onResponseStart(take(headers), headers, () => {}, ''); });
    stream.on('response', (headers) => {
      if (over()) return;
      const status = take(headers);
      state.started = true;
      if (request.method !== 'HEAD' && status !== 304 && headers['content-length'] !== undefined) state.length = Number(headers['content-length']);
      stream.setTimeout(bodyTimeout);
      request.onResponseStarted();
      if (!request.onResponseStart(status, headers, resume, '')) wait();
      stream.on('data', (chunk) => {
        if (over()) return;
        state.read += chunk.length;
        if (state.length !== null && state.read > state.length) { abort(new ResponseContentLengthMismatchError()); return; }
        if (max > -1 && state.read > max) { abort(new ResponseExceededMaxSizeError()); return; }
        if (!request.onResponseData(chunk)) wait();
      });
    });
    stream.on('trailers', (headers) => { trailers = headers; });
    stream.on('end', () => {
      if (over()) return;
      if (!state.started) { if (!stream.rstCode) abort(new InformationalError('HTTP/2: stream half-closed (remote)')); return; }
      if (state.length !== null && state.read !== state.length) { abort(new ResponseContentLengthMismatchError()); return; }
      if (stream.rstCode) return; // 'error' follows
      request.onResponseEnd(trailers);
      this.#done(state);
    });
  }
  /** Sends a request that the server has not looked at once more, but only once for each of the reasons. False if that cannot be done. */
  #again(state, reason) {
    const { request } = state;
    if (request.aborted || request.completed || (request.body !== null && !Buffer.isBuffer(request.body)) || request[reason]) return false;
    request[reason] = true;
    state.dropped = true;
    this.#done(state);
    this.#owner.again(request);
    return true;
  }
  #done(state) {
    if (!this.#running.delete(state)) return;
    if (this.#running.size === 0) {
      if (this.#going || this.#retiring) { this.#error ??= new InformationalError('max requests per client reached'); this.#session.close(); }
      this.#session.unref();
      clearTimeout(this.#idleTimer);
      this.#idleTimer = setTimeout(() => this.#fail(new InformationalError('socket idle timeout')), this.#owner.options.keepAliveTimeout).unref();
    }
    this.#owner.idle(this);
  }
  #onGoAway(code, last) {
    if (this.#going) return;
    this.#going = true;
    const err = this.#error ?? (code === NGHTTP2_NO_ERROR ? new InformationalError(`HTTP/2: "GOAWAY" frame received with code ${code}`) : socketError(`HTTP/2: "GOAWAY" frame received with code ${code}`, this.#socket));
    if (code !== NGHTTP2_NO_ERROR) this.#error = err;
    for (const state of [...this.#running]) {
      if (state.stream.id !== undefined && state.stream.id <= last) continue;
      if (!state.started && this.#again(state, 'unseen')) { state.stream.close(NGHTTP2_REFUSED_STREAM); continue; }
      if (!state.request.aborted) state.request.onResponseError(err);
      state.stream.close(NGHTTP2_CANCEL);
      this.#done(state);
    }
    for (const request of this.#held.splice(0)) if (!request.aborted) this.#owner.again(request);
    if (!this.#session.closed && !this.#session.destroyed) this.#session.close();
    this.#owner.ended(err);
    this.#closed = true;
  }
  #fail(err) { this.#error ??= err; this.#session.destroy(); this.#socket.destroy(); }
  destroy(err) { this.#fail(err); }
  #onClose() {
    clearTimeout(this.#idleTimer);
    clearTimeout(this.#probe);
    clearTimeout(this.#pings);
    const err = this.#error ?? socketError('closed', this.#socket);
    for (const request of [...Array.from(this.#running, (state) => state.request), ...this.#held.splice(0)]) if (!request.aborted && !request.completed) request.onResponseError(err);
    this.#running.clear();
    this.#socket.destroy();
    if (this.#closed) return;
    this.#closed = true;
    this.#owner.ended(err);
  }
}

module.exports = { Http2 };
