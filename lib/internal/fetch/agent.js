'use strict';
// The dispatcher that fetch(), WebSocket and EventSource send through unless a program gives another: an agent that keeps a pool of
// connections for each origin. Its interface and options are those of undici 8 (see NOTICE), because programs find it on globalThis.
const EventEmitter = require('events');
const { isIP } = require('internal/net');
const { URL } = require('internal/url');
const { clearTimeout, setTimeout } = require('internal/timers');
const { getOption } = require('internal/options');
const { channels } = require('internal/fetch/channels');
const { Request, Http1, serverName } = require('internal/fetch/connection');
const { ClientClosedError, ClientDestroyedError, ConnectTimeoutError, MaxOriginsReachedError, InvalidArgumentError, InformationalError } = require('internal/fetch/errors');

/** Makes a function that opens connections: connect({ hostname, host, protocol, port, servername, localAddress, httpSocket }, callback). */
function connector({ allowH2 = true, preferH2 = false, useH2c = false, maxCachedSessions = 100, socketPath, timeout = 10000, session: always, ...options } = {}) {
  if (maxCachedSessions != null && (!Number.isInteger(maxCachedSessions) || maxCachedSessions < 0)) throw new InvalidArgumentError('maxCachedSessions must be a positive integer or zero');
  const sessions = new Map();
  timeout ??= 10000;
  return function connect({ hostname, host, protocol, port, servername, localAddress, httpSocket }, callback) {
    const secure = protocol === 'https:';
    let socket;
    if (secure) {
      servername = servername || options.servername || serverName(host) || null;
      const key = servername || hostname;
      socket = require('tls').connect({
        highWaterMark: 16384, path: socketPath, ...options, servername, session: always || sessions.get(key) || null, localAddress,
        ALPNProtocols: allowH2 === false ? ['http/1.1'] : preferH2 ? ['h2', 'http/1.1'] : ['http/1.1', 'h2'], socket: httpSocket, port: port || 443, host: hostname,
      });
      port ||= 443;
      socket.on('session', (session) => {
        if (maxCachedSessions === 0) return;
        sessions.delete(key);
        if (sessions.size >= (maxCachedSessions ?? 100)) sessions.delete(sessions.keys().next().value);
        sessions.set(key, session);
      });
    } else {
      port ||= 80;
      const o = { highWaterMark: 65536, path: socketPath, ...options, localAddress, port, host: hostname }, family = isIP(hostname);
      if (family !== 0 && servername && servername !== hostname) Object.assign(o, { host: servername, lookup: (_, { all }, done) => { if (all) done(null, [{ address: hostname, family }]); else done(null, hostname, family); } });
      socket = require('net').connect(o);
      if (useH2c) socket.alpnProtocol = 'h2';
    }
    if (options.keepAlive !== false) socket.setKeepAlive(true, options.keepAliveInitialDelay === undefined ? 60000 : options.keepAliveInitialDelay);
    const late = () => {
      const tried = socket.autoSelectFamilyAttemptedAddresses;
      return new ConnectTimeoutError(`Connect Timeout Error (attempted ${Array.isArray(tried) ? `addresses: ${tried.join(', ')}` : `address: ${hostname}:${port}`}, timeout: ${timeout}ms)`);
    };
    const timer = timeout > 0 ? setTimeout(() => socket.destroy(late()), timeout).unref() : undefined;
    const done = (err) => {
      clearTimeout(timer);
      if (callback === null) return;
      const tell = callback;
      callback = null;
      if (err instanceof AggregateError && (err.code === 'ETIMEDOUT' || err.errors.some((e) => e?.code === 'ETIMEDOUT'))) err = Object.assign(late(), { cause: err });
      if (err) tell(err); else tell(null, socket);
    };
    socket.setNoDelay(true).once(secure ? 'secureConnect' : 'connect', () => done(null)).on('error', done);
    return socket;
  };
}

/** What all dispatchers have. */
class Dispatcher extends EventEmitter {
  dispatch() { throw new Error('not implemented'); }
  close() { throw new Error('not implemented'); }
  destroy() { throw new Error('not implemented'); }
  compose(...args) {
    let dispatch = this.dispatch.bind(this);
    for (const interceptor of Array.isArray(args[0]) ? args[0] : args) {
      if (interceptor == null) continue;
      if (typeof interceptor !== 'function') throw new TypeError(`invalid interceptor, expected function received ${typeof interceptor}`);
      dispatch = interceptor(dispatch, undefined);
      if (typeof dispatch !== 'function' || dispatch.length !== 2) throw new TypeError('invalid interceptor');
    }
    return new Proxy(this, { get: (target, key) => (key === 'dispatch' ? dispatch : target[key]) });
  }
}
/** The states of a dispatcher; a class over it has _send(), _drained() and _end(). */
class DispatcherBase extends Dispatcher {
  #closed = false; #destroyed = false; #closing; #ending; #webSocket; #eventSource;
  constructor(options) { super(); this.#webSocket = options?.webSocket ?? {}; this.#eventSource = options?.eventSource ?? {}; }
  get webSocketOptions() { return { maxFragments: this.#webSocket.maxFragments ?? 131072, maxPayloadSize: this.#webSocket.maxPayloadSize ?? 134217728 }; }
  get eventSourceOptions() { return { maxEventSize: this.#eventSource.maxEventSize ?? require('buffer').kStringMaxLength }; }
  get destroyed() { return this.#destroyed; }
  get closed() { return this.#closed; }
  /** Ends once all requests are answered. */
  close(callback) {
    if (callback !== undefined && typeof callback !== 'function') throw new InvalidArgumentError('invalid callback');
    let p;
    if (this.#destroyed) p = Promise.reject(new ClientDestroyedError());
    else { this.#closed = true; p = this.#closing ??= this._drained().then(() => this.destroy()).then(() => null); }
    if (callback === undefined) return p;
    p.then(() => callback(null, null), (err) => callback(err, null));
    return undefined;
  }
  /** Ends at once; requests on their way fail with `err`. */
  destroy(err, callback) {
    if (typeof err === 'function') { callback = err; err = null; }
    if (callback !== undefined && typeof callback !== 'function') throw new InvalidArgumentError('invalid callback');
    this.#destroyed = true;
    const p = this.#ending ??= Promise.resolve(this._end(err || new ClientDestroyedError())).then(() => null);
    if (callback === undefined) return p;
    p.then(() => callback(null, null));
    return undefined;
  }
  dispatch(options, handler) {
    if (!handler || typeof handler !== 'object') throw new InvalidArgumentError('handler must be an object');
    try {
      if (!options || typeof options !== 'object') throw new InvalidArgumentError('opts must be an object.');
      if (options.dispatcher) throw new InvalidArgumentError('opts.dispatcher is not supported by instance methods. Pass opts.dispatcher to the top-level undici functions or call the dispatcher instance method directly.');
      if (this.#destroyed) throw new ClientDestroyedError();
      if (this.#closed) throw new ClientClosedError();
      return this._send(options, handler);
    } catch (err) {
      if (typeof handler.onResponseError !== 'function') throw err;
      handler.onResponseError(null, err);
      return true;
    }
  }
}

/** Where a connection has its socket, for listeners of the events of an agent: programs look for a symbol of this name to see which address they talk to, and to end what they do not want. */
const kSocket = Symbol('socket');
/** One connection of a pool, from when it is opened. */
class Client {
  [kSocket] = null;
  #connection = null; #waiting; #pool; #cancelled = false; #socket;
  constructor(pool, request) {
    this.#pool = pool;
    this.#waiting = request;
    this.servername = request.servername;
    const { url } = pool, hostname = url.hostname[0] === '[' ? url.hostname.slice(1, -1) : url.hostname;
    const params = () => ({ host: url.host, hostname, protocol: url.protocol, port: url.port, version: this.#connection?.version, servername: this.servername, localAddress: pool.options.localAddress ?? null });
    const failed = (error) => {
      if (this.#cancelled) return;
      if (channels.connectError.hasSubscribers) channels.connectError.publish({ connectParams: params(), connector: pool.connect, error });
      const first = this.#waiting;
      this.#waiting = null;
      pool.remove(this);
      if (first !== null && !first.aborted) first.onResponseError(error);
      pool.tell('connectionError', this, error);
      pool.next();
    };
    if (channels.beforeConnect.hasSubscribers) channels.beforeConnect.publish({ connectParams: params(), connector: pool.connect });
    try {
      this.#socket = pool.connect({ host: url.host, hostname, protocol: url.protocol, port: url.port, servername: this.servername, localAddress: pool.options.localAddress ?? null }, (err, socket) => {
        if (this.#cancelled) { socket?.on('error', () => {}).destroy(); return; }
        if (err) { failed(err); return; }
        try { this.#connection = socket.alpnProtocol === 'h2' ? new (require('internal/fetch/connection_h2').Http2)(this, socket) : new Http1(this, socket); } catch (e) { socket.on('error', () => {}).destroy(); failed(e); return; }
        if (channels.connected.hasSubscribers) channels.connected.publish({ connectParams: params(), connector: pool.connect, socket });
        this[kSocket] = socket;
        pool.connected(this);
        const first = this.#waiting;
        this.#waiting = null;
        if (first !== null) this.start(first);
        pool.next();
      });
    } catch (err) { failed(err); }
  }
  get options() { return this.#pool.options; }
  get url() { return this.#pool.url; }
  get host() { return this.#pool.url.host; }
  get version() { return this.#connection?.version; }
  get running() { return this.#connection?.running ?? 0; }
  get pending() { return this.#waiting === null ? 0 : 1; }
  get free() { return this.#connection !== null && this.#connection.free; }
  start(request) { this.#connection.start(request); }
  /** The connection can take a request. True if it was given one. */
  idle() { if (this.#connection === null) return false; return this.#pool.next(this); }
  again(request) { if (!request.aborted) this.#pool.send(request, true); }
  ended(err) { this[kSocket] = null; this.#pool.remove(this); this.#pool.tell('disconnect', this, err); this.#pool.next(); }
  destroy(err) {
    this.#cancelled = this.#connection === null;
    const first = this.#waiting;
    this.#waiting = null;
    if (first !== null && !first.aborted) first.onResponseError(err);
    if (this.#connection !== null) this.#connection.destroy(err); else { this.#socket?.on?.('error', () => {}).destroy?.(); this.#pool.remove(this); }
  }
}

class PoolStats {}

/** The connections to one origin, and the requests that wait for one. */
class Pool {
  #agent; #clients = []; #queue = []; #version; #whenIdle = null; #whenEmpty = null;
  #full = false; // whether somebody was told to wait for `drain`
  constructor(agent, origin, options) {
    this.#agent = agent;
    this.url = new URL(origin);
    if (this.url.protocol !== 'http:' && this.url.protocol !== 'https:') throw new InvalidArgumentError('Invalid URL protocol: the URL must start with `http:` or `https:`.');
    for (const [key, fits, text] of checks) if (options[key] != null && !fits(options[key])) throw new InvalidArgumentError(text);
    this.options = options;
    const { connect, tls, maxCachedSessions, allowH2, useH2c, socketPath, connectTimeout, autoSelectFamily, autoSelectFamilyAttemptTimeout } = options;
    if (typeof connect === 'function') this.connect = (o, callback) => connect({ ...o, ...(socketPath != null && { socketPath }), ...(allowH2 != null && { allowH2 }) }, callback);
    else this.connect = connector({ ...tls, maxCachedSessions, allowH2, socketPath, useH2c, timeout: connectTimeout, ...(typeof autoSelectFamily === 'boolean' && { autoSelectFamily, autoSelectFamilyAttemptTimeout }), ...connect });
  }
  get empty() { return this.#clients.length === 0 && this.#queue.length === 0; }
  get stats() {
    let running = 0, pending = this.#queue.length, connected = 0, free = 0;
    for (const c of this.#clients) { running += c.running; pending += c.pending; if (c.version !== undefined) connected++; if (c.free) free++; }
    return Object.assign(new PoolStats(), { connected, free, pending, queued: this.#queue.length, running, size: running + pending });
  }
  /** Sends a request over a connection that has nothing to do, or a new one. False if it has to wait. */
  send(request, first = false) {
    if ((this.#queue.length === 0 || first) && this.#give(request)) { if (!this.#room) this.#full = true; return !this.#full; }
    // It goes out from a callback of another request, but in the async context it was made in: AsyncLocalStorage is to say the same as if it had not waited.
    request.within ??= require('async_hooks').AsyncLocalStorage.snapshot();
    if (first) this.#queue.unshift(request); else this.#queue.push(request);
    this.#full = true;
    return false;
  }
  #give(request) {
    const { servername } = request, secure = this.url.protocol === 'https:';
    for (const c of this.#clients) if (c.free && (!secure || c.servername === servername)) { c.start(request); return true; }
    if (!this.#room) return false;
    this.#clients.push(null); // counts while it is made, which may fail at once
    const at = this.#clients.length - 1, client = new Client(this, request);
    if (this.#clients[at] === null) this.#clients[at] = client;
    return true;
  }
  /** Whether there may be one more connection. The first to a server that may speak HTTP/2 has to show first whether one is enough. */
  get #room() {
    const { connections, allowH2, useH2c } = this.options;
    if (connections && this.#clients.length >= connections) return false;
    if (this.#version === 'h1' || (!useH2c && (this.url.protocol !== 'https:' || allowH2 === false))) return true;
    return !this.#clients.some((c) => c === null || c.version === undefined || c.free);
  }
  next(client) {
    let gave = false;
    while (this.#queue.length > 0) {
      const request = this.#queue[0];
      if (request.aborted) { this.#queue.shift(); continue; }
      const mine = client?.free === true && (this.url.protocol !== 'https:' || client.servername === request.servername);
      if (mine) { this.#queue.shift(); request.within(() => client.start(request)); gave = true; continue; }
      this.#queue.shift();
      if (!request.within(() => this.#give(request))) { this.#queue.unshift(request); break; }
    }
    if (this.#queue.length === 0 && this.#full) { this.#full = false; this.tell('drain', client); }
    if (this.#whenIdle !== null && this.#queue.length === 0 && this.#clients.every((c) => c === null || (c.running === 0 && c.pending === 0))) { this.#whenIdle(); this.#whenIdle = null; }
    return gave;
  }
  connected(client) { this.#version = client.version; this.tell('connect', client); }
  remove(client) {
    const at = this.#clients.indexOf(client);
    this.#clients.splice(at === -1 ? this.#clients.indexOf(null) : at, 1);
    if (this.empty) this.#agent._forget(this);
    if (this.#clients.length === 0) this.#whenEmpty?.();
  }
  /** An event of the agent, with all that it went through. (With one connection only, undici has no pool in between.) */
  tell(name, client, err) {
    const targets = [this.#agent];
    if (this.options.connections !== 1) targets.push(this);
    if (client !== undefined) targets.push(client);
    this.#agent.emit(name, this.url, targets, ...(err ? [err] : []));
  }
  drained() { return new Promise((resolve) => { this.#whenIdle = resolve; this.next(); }); }
  /** Ends all connections; done when they are closed. */
  destroy(err) {
    for (const request of this.#queue.splice(0)) if (!request.aborted) request.onResponseError(err);
    for (const c of [...this.#clients]) c?.destroy(err);
    return this.#clients.length === 0 ? undefined : new Promise((resolve) => { this.#whenEmpty = resolve; });
  }
}

const checks = [
  ['maxHeaderSize', (v) => Number.isInteger(v) && v >= 1, 'invalid maxHeaderSize'],
  ['connectTimeout', (v) => Number.isFinite(v) && v >= 0, 'invalid connectTimeout'],
  ['keepAliveTimeout', (v) => Number.isFinite(v) && v > 0, 'invalid keepAliveTimeout'],
  ['keepAliveMaxTimeout', (v) => Number.isFinite(v) && v > 0, 'invalid keepAliveMaxTimeout'],
  ['keepAliveTimeoutThreshold', Number.isFinite, 'invalid keepAliveTimeoutThreshold'],
  ['headersTimeout', (v) => Number.isInteger(v) && v >= 0, 'headersTimeout must be a positive integer or zero'],
  ['bodyTimeout', (v) => Number.isInteger(v) && v >= 0, 'bodyTimeout must be a positive integer or zero'],
  ['maxRequestsPerClient', (v) => Number.isInteger(v) && v >= 0, 'maxRequestsPerClient must be a positive number'],
  ['localAddress', (v) => typeof v === 'string' && isIP(v) !== 0, 'localAddress must be valid string IP address'],
  ['maxResponseSize', (v) => Number.isInteger(v) && v >= -1, 'maxResponseSize must be a positive number'],
  ['allowH2', (v) => typeof v === 'boolean', 'allowH2 must be a valid boolean value'],
  ['connections', (v) => Number.isFinite(v) && v >= 0, 'invalid connections'],
];
const defaults = { keepAliveTimeout: 4000, keepAliveMaxTimeout: 600000, keepAliveTimeoutThreshold: 2000, headersTimeout: 300000, bodyTimeout: 300000 };

class Agent extends DispatcherBase {
  #options; #pools = new Map();
  constructor(options = {}) {
    options ??= {};
    const { factory, connect, maxOrigins = Infinity } = options;
    if (factory !== undefined) throw new InvalidArgumentError(typeof factory === 'function' ? 'bode does not support a factory of dispatchers' : 'factory must be a function.');
    if (connect != null && typeof connect !== 'function' && typeof connect !== 'object') throw new InvalidArgumentError('connect must be a function or an object');
    if (typeof maxOrigins !== 'number' || !(maxOrigins > 0)) throw new InvalidArgumentError('maxOrigins must be a number greater than 0');
    super(options);
    this.#options = { ...options };
    for (const k in defaults) this.#options[k] ??= defaults[k];
    this.#options.maxHeaderSize ??= getOption('--max-http-header-size');
  }
  get stats() { const out = {}; for (const pool of this.#pools.values()) out[pool.url.origin] = pool.stats; return out; }
  _send(options, handler) {
    const { origin } = options;
    if (!origin || (typeof origin !== 'string' && !(origin instanceof URL))) throw new InvalidArgumentError('opts.origin must be a non-empty string or URL.');
    const allowH2 = options.allowH2 ?? this.#options.allowH2, key = allowH2 === false ? `${origin}#http1-only` : `${origin}`;
    let pool = this.#pools.get(key);
    const { connect } = options[kConnect] ?? this.#options;
    const { maxOrigins } = this.#options;
    if (pool === undefined && maxOrigins !== undefined && new Set(Array.from(this.#pools.values(), (p) => p.url.origin)).size >= maxOrigins && !this.#pools.has(`${origin}`) && !this.#pools.has(`${origin}#http1-only`)) throw new MaxOriginsReachedError();
    if (pool === undefined) this.#pools.set(key, pool = new Pool(this, `${origin}`, { ...this.#options, connect, allowH2 }));
    let request;
    try { request = new Request(pool.url.origin, options, handler); } catch (err) { if (pool.empty) this._forget(pool); throw err; }
    return pool.send(request);
  }
  _forget(pool) { for (const [key, p] of this.#pools) if (p === pool) { this.#pools.delete(key); return; } }
  _drained() { return Promise.all(Array.from(this.#pools.values(), (p) => p.drained())); }
  _end(err) { return Promise.all(Array.from(this.#pools.values(), (pool) => pool.destroy(err))); }
}
const kConnect = Symbol('kConnect');

// ---- the one for all

const kGlobal = Symbol.for('undici.globalDispatcher.2'), kLegacy = Symbol.for('undici.globalDispatcher.1');
let started = false, fallback;

/** Headers of an object as a flat list of Buffers, which is what handlers got then. */
function rawOf(headers) {
  if (Array.isArray(headers)) return headers;
  const bytes = (v) => (Buffer.isBuffer(v) ? v : Buffer.from(`${v}`, 'latin1'));
  return Object.entries(headers ?? {}).flatMap(([k, v]) => [bytes(k), Array.isArray(v) ? v.map(bytes) : bytes(v)]);
}
/** For copies of undici before version 8, whose handlers have other methods. */
class Dispatcher1Wrapper extends Dispatcher {
  #to;
  constructor(to) {
    super();
    if (typeof to?.dispatch !== 'function') throw new InvalidArgumentError('Argument dispatcher must implement dispatch');
    this.#to = to;
  }
  static wrapHandler(handler) {
    if (!handler || typeof handler !== 'object') throw new InvalidArgumentError('handler must be an object');
    if (typeof handler.onRequestStart === 'function') return handler;
    return {
      onRequestStart(c, context) { handler.onConnect?.((reason) => c.abort(reason), context); },
      onRequestUpgrade(c, status, headers, socket) { handler.onUpgrade?.(status, rawOf(c?.rawHeaders ?? headers), socket); },
      onResponseStart(c, status, headers, text) { if (handler.onHeaders?.(status, rawOf(c?.rawHeaders ?? headers), () => c.resume(), text) === false) c.pause(); },
      onResponseData(c, chunk) { if (handler.onData?.(chunk) === false) c.pause(); },
      onResponseEnd(c, trailers) { handler.onComplete?.(rawOf(c?.rawTrailers ?? trailers)); },
      onResponseError(c, err) { if (!handler.onError) throw err; handler.onError(err); },
      onBodySent(chunk) { handler.onBodySent?.(chunk); }, onRequestSent() { handler.onRequestSent?.(); }, onResponseStarted() { handler.onResponseStarted?.(); },
    };
  }
  dispatch(options, handler) { return this.#to.dispatch({ ...options, allowH2: false }, Dispatcher1Wrapper.wrapHandler(handler)); }
  get webSocketOptions() { return this.#to.webSocketOptions; }
  get eventSourceOptions() { return this.#to.eventSourceOptions; }
  close(...args) { return this.#to.close(...args); }
  destroy(...args) { return this.#to.destroy(...args); }
}

function setGlobalDispatcher(agent) {
  if (typeof agent?.dispatch !== 'function') throw new InvalidArgumentError('Argument agent must implement Agent');
  started = true;
  const define = (key, value) => Reflect.defineProperty(globalThis, key, { __proto__: null, value, writable: true, enumerable: false, configurable: false });
  if (!define(kGlobal, agent)) { fallback = agent; return; }
  define(kLegacy, agent instanceof Dispatcher1Wrapper ? agent : new Dispatcher1Wrapper(agent));
}
/** The dispatcher for all requests that name none, made when it is first asked for. */
function getGlobalDispatcher() {
  if (!started) {
    started = true;
    if (globalThis[kGlobal] === undefined) {
      const env = require('internal/http').envForProxies();
      setGlobalDispatcher(env && (env.http_proxy || env.HTTP_PROXY || env.https_proxy || env.HTTPS_PROXY) ? new (require('internal/fetch/proxy').EnvHttpProxyAgent)() : new Agent());
    }
  }
  return globalThis[kGlobal] ?? fallback;
}

module.exports = { Agent, DispatcherBase, InformationalError, connector, kConnect, getGlobalDispatcher, setGlobalDispatcher };
