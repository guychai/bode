'use strict';
// Dispatchers that go through a proxy: a request for http: is handed to it whole, for https: it opens a tunnel. One that speaks SOCKS5
// (RFC 1928) opens a tunnel for both.
const { URL } = require('internal/url');
const { Agent, DispatcherBase, connector } = require('internal/fetch/agent');
const { isIP } = require('internal/net');
const { clearTimeout, setTimeout } = require('internal/timers');
const { channels } = require('internal/fetch/channels');
const { isList } = require('internal/fetch/connection');
const { ConnectTimeoutError, InvalidArgumentError, ProxyConnectionError, RequestAbortedError, SecureProxyConnectionError, Socks5ProxyError } = require('internal/fetch/errors');

const has = (headers, name) => Object.keys(headers).some((k) => k.toLowerCase() === name);
/** Headers in any of the forms that a dispatcher takes, as an object. */
function gather(headers) {
  if (!headers || typeof headers !== 'object' || !isList(headers)) return { ...headers };
  const out = {}, pairs = Array.isArray(headers) && !Array.isArray(headers[0]) ? headers.flatMap((v, i) => (i % 2 === 0 ? [[v, headers[i + 1]]] : [])) : headers;
  for (const [k, v] of pairs) if (v !== undefined) out[k] = Object.hasOwn(out, k) ? [].concat(out[k], v) : v;
  return out;
}

let warned = false;
const socksWait = 5000, bare = (name) => name.replace(/^\[(.+)\]$/, '$1');
const socksFailures = ['', 'General SOCKS server failure', 'Connection not allowed by ruleset', 'Network unreachable', 'Host unreachable', 'Connection refused', 'TTL expired', 'Command not supported', 'Address type not supported'];
/** The address of a host as SOCKS5 has it: a kind and the bytes. */
function socksAddress(host) {
  const family = isIP(host);
  if (family === 4) return [1, ...host.split('.').map(Number)];
  if (family === 6) {
    const { hostname } = new URL(`http://[${host}]`), [head, tail] = hostname.slice(1, -1).split('::').map((part) => (part === '' ? [] : part.split(':').map((v) => parseInt(v, 16))));
    const groups = tail === undefined ? head : [...head, ...Array(8 - head.length - tail.length).fill(0), ...tail];
    return [4, ...groups.flatMap((g) => [g >> 8, g & 255])];
  }
  const name = Buffer.from(host);
  if (name.length > 255) throw new InvalidArgumentError('Domain name too long (max 255 bytes)');
  return [3, name.length, ...name];
}
/** Speaks SOCKS5 over a connection to the proxy until it leads to the host. */
function socksTunnel(socket, { username, password }, proxy, host, port, callback) {
  let got = Buffer.alloc(0), step = 'hello';
  const finish = (err) => {
    clearTimeout(timer);
    socket.off('data', onData).off('error', finish).off('close', onClose);
    if (err) { socket.on('error', () => {}).destroy(); callback(err); return; }
    socket.pause();
    socket.readableFlowing = null;
    if (got.length > 0) socket.unshift(got);
    callback(null, socket);
  };
  const late = () => finish(new ConnectTimeoutError(`Connect Timeout Error (attempted address: ${step === 'connect' ? `${host}:${port}` : proxy}, timeout: ${socksWait}ms)`));
  let timer = setTimeout(late, socksWait);
  const wrong = (message, code) => finish(new Socks5ProxyError(message, `UND_ERR_SOCKS5_${code}`));
  const connect = () => {
    step = 'connect';
    clearTimeout(timer);
    timer = setTimeout(late, socksWait);
    try { socket.write(Buffer.from([5, 1, 0, ...socksAddress(host), port >> 8, port & 255])); } catch (err) { finish(err); }
  };
  const login = () => {
    step = 'login';
    const name = Buffer.from(username), secret = Buffer.from(password);
    if (name.length > 255 || secret.length > 255) { finish(new InvalidArgumentError('Username or password too long')); return; }
    socket.write(Buffer.concat([Buffer.from([1, name.length]), name, Buffer.from([secret.length]), secret]));
  };
  const steps = {
    hello() {
      if (got[0] !== 5) { wrong(`Invalid SOCKS version: ${got[0]}`, 'VERSION'); return; }
      const method = got[1];
      got = got.subarray(2);
      if (method === 0) connect(); else if (method === 2 && username) login(); else if (method === 255) wrong('No acceptable authentication method', 'AUTH_REJECTED'); else wrong(`Unsupported authentication method: ${method}`, 'AUTH_METHOD');
    },
    login() {
      if (got[0] !== 1) { wrong(`Invalid auth sub-negotiation version: ${got[0]}`, 'AUTH_VERSION'); return; }
      if (got[1] !== 0) { wrong('Authentication failed', 'AUTH_FAILED'); return; }
      got = got.subarray(2);
      connect();
    },
    connect() {
      if (got[0] !== 5) { wrong(`Invalid SOCKS version in reply: ${got[0]}`, 'REPLY_VERSION'); return; }
      if (got.length < 5) return;
      const size = { 1: 10, 3: 7 + got[4], 4: 22 }[got[3]];
      if (size === undefined) { wrong(`Invalid address type in reply: ${got[3]}`, 'ADDR_TYPE'); return; }
      if (got.length < size) return;
      if (got[1] !== 0) { wrong(`SOCKS5 connection failed: ${socksFailures[got[1]] ?? `Unknown error code: ${got[1]}`}`, `REPLY_${got[1]}`); return; }
      got = got.subarray(size);
      step = 'done';
      finish();
    },
  };
  function onData(chunk) {
    got = Buffer.concat([got, chunk]);
    for (let before; got.length >= 2 && step !== 'done' && step !== before && !socket.destroyed;) { before = step; steps[step](); }
  }
  function onClose() { finish(new ProxyConnectionError(new Error('The proxy closed the connection'))); }
  socket.on('data', onData).on('error', finish).on('close', onClose);
  socket.write(username && password ? Buffer.from([5, 2, 2, 0]) : Buffer.from([5, 1, 0]));
}

class ProxyAgent extends DispatcherBase {
  #url; #own = {}; #plain; #tunnels; #ends; #socks = false;
  constructor(options) {
    if (!options || (typeof options === 'object' && !(options instanceof URL) && !options.uri)) throw new InvalidArgumentError('Proxy uri is mandatory');
    super(options);
    const url = this.#url = new URL(typeof options === 'string' || options instanceof URL ? options : options.uri), { username, password } = url;
    if (url.protocol === 'socks5:' || url.protocol === 'socks:') {
      if (!warned) { warned = true; process.emitWarning('SOCKS5 proxy support is experimental and subject to change', 'ExperimentalWarning'); }
      this.#socks = true;
    } else if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new InvalidArgumentError('Invalid URL protocol: the URL must start with `http:` or `https:`.');
    if (username) this.#own['proxy-authorization'] = `Basic ${Buffer.from(`${decodeURIComponent(username)}:${decodeURIComponent(password)}`).toString('base64')}`;
    this.#plain = new Agent({ allowH2: false });
    this.#tunnels = new Agent({ allowH2: false });
    const secure = [connector({}), connector({ allowH2: false })];
    this.#ends = new Agent({ connect: (to, callback) => (this.#socks ? this.#throughSocks : this.#tunnel).call(this, to, callback, secure[to.allowH2 === false ? 1 : 0]) });
  }
  #throughSocks(to, callback, secure) {
    const { hostname, port, username, password } = this.#url, proxy = { host: bare(hostname), port: Number(port) || 1080 };
    return this.#dial({ hostname: proxy.host, host: proxy.host, port: proxy.port, protocol: 'http:' }, (err, socket) => {
      if (err) { callback(err); return; }
      socksTunnel(socket, { username: decodeURIComponent(username), password: decodeURIComponent(password) }, `${proxy.host}:${proxy.port}`, to.hostname, Number(to.port) || (to.protocol === 'https:' ? 443 : 80), (error) => {
        if (error) callback(error); else if (to.protocol === 'https:') secure({ ...to, httpSocket: socket }, callback); else callback(null, socket);
      });
    });
  }
  #dial = connector({ timeout: socksWait });
  #tunnel(to, callback, secure) {
    const connectParams = {
      origin: this.#url.origin, port: this.#url.port, path: to.port ? to.host : `${to.host}:${to.protocol === 'https:' ? 443 : 80}`, signal: undefined,
      headers: { ...this.#own, 'host': to.host, 'proxy-connection': 'keep-alive' }, servername: this.#url.hostname,
    };
    let controller;
    const socketOf = { destroyed: false, on() { return this; }, destroy() { this.destroyed = true; controller?.abort(new RequestAbortedError()); return this; } };
    this.#tunnels.dispatch({ ...connectParams, method: 'CONNECT' }, {
      onRequestStart(c) { controller = c; if (socketOf.destroyed) c.abort(new RequestAbortedError()); },
      onRequestUpgrade(c, status, headers, socket) {
        if (status !== 200) { socket.on('error', () => {}).destroy(); callback(new RequestAbortedError(`Proxy response (${status}) !== 200 when HTTP Tunneling`)); return; }
        if (channels.proxyConnected.hasSubscribers) channels.proxyConnected.publish({ socket, connectParams });
        if (to.protocol === 'https:') secure({ ...to, httpSocket: socket }, callback); else callback(null, socket);
      },
      onResponseError(c, err) { callback(err.code === 'ERR_TLS_CERT_ALTNAME_INVALID' ? new SecureProxyConnectionError(err) : err.code === 'UND_ERR_SOCKET' ? new ProxyConnectionError(err) : err); },
    });
    return socketOf;
  }
  dispatch(options, handler) {
    if (this.#socks) return super.dispatch(options, handler);
    const headers = gather(options.headers), { origin } = options;
    if (has(headers, 'proxy-authorization')) throw new InvalidArgumentError('Proxy-Authorization should be sent in ProxyAgent constructor');
    if (!has(headers, 'host')) headers.host = new URL(origin).host;
    if (!`${origin}`.startsWith('http:')) return super.dispatch({ ...options, headers }, handler);
    const { onResponseStart } = handler;
    handler.onResponseStart = function(c, status, ...rest) {
      if (status === 407) handler.onResponseError(c, new InvalidArgumentError('Proxy Authentication Required (407)')); else onResponseStart.call(this, c, status, ...rest);
    };
    return super.dispatch({ ...options, headers: { ...this.#own, ...headers } }, handler);
  }
  _send(options, handler) {
    const { origin, path = '/' } = options;
    if (this.#socks || !`${origin}`.startsWith('http:')) return this.#ends.dispatch(options, handler);
    return this.#plain.dispatch({ ...options, origin: this.#url.origin, path: `${origin}${path}`, servername: this.#url.hostname }, handler);
  }
  _drained() { return Promise.all([this.#plain.close(), this.#ends.close()]).then(() => this.#tunnels.close()); }
  _end(err) { return Promise.all([this.#plain.destroy(err), this.#ends.destroy(err), this.#tunnels.destroy(err)]); }
}

/** Entries of NO_PROXY: a host with all below it, `*`, and perhaps a port. */
function parseExceptions(text) {
  return text.split(/[,\s]/).filter(Boolean).map((entry) => {
    let host = entry.replace(/^\[(.+)\]$/, '$1'), port = 0;
    const m = /^\[(.+)\]:(\d+)$/.exec(entry) ?? /^([^:]+):(\d+)$/.exec(host);
    if (m !== null) { host = m[1]; port = parseInt(m[2], 10); }
    return { host: host.replace(/^\*?\./, '').replace(/^(.+)\.$/, '$1').toLowerCase(), port, below: host[0] === '*' };
  });
}
class EnvHttpProxyAgent extends DispatcherBase {
  #direct; #http; #https; #given; #text; #except = [];
  constructor({ httpProxy, httpsProxy, noProxy, ...options } = {}) {
    super(options);
    this.#direct = new Agent(options);
    this.#given = noProxy;
    const forHttp = httpProxy ?? process.env.http_proxy ?? process.env.HTTP_PROXY, forHttps = httpsProxy ?? process.env.https_proxy ?? process.env.HTTPS_PROXY;
    try {
      this.#http = forHttp ? new ProxyAgent(forHttp) : this.#direct;
      this.#https = forHttps ? new ProxyAgent(forHttps) : this.#http;
    } catch (err) { if (typeof err.input === 'string') err.input = require('internal/http').redactProxyUrl(err.input); throw err; }
  }
  #skips(host, port) {
    const text = this.#given ?? process.env.no_proxy ?? process.env.NO_PROXY ?? '';
    if (text !== this.#text) { this.#text = text; this.#except = parseExceptions(text); }
    return this.#except.some((e) => (e.port === 0 || e.port === port) && (e.host === '*' || (!e.below && host === e.host) || host.endsWith(`.${e.host}`)));
  }
  _send(options, handler) {
    const { protocol, hostname, port } = new URL(options.origin);
    let host = bare(hostname).toLowerCase();
    if (host.length > 1 && host.endsWith('.')) host = host.slice(0, -1);
    const to = this.#skips(host, Number(port) || (protocol === 'https:' ? 443 : 80)) ? this.#direct : protocol === 'https:' ? this.#https : this.#http;
    return to.dispatch(options, handler);
  }
  #all(what) { return Promise.all(Array.from(new Set([this.#direct, this.#http, this.#https]), what)); }
  _drained() { return this.#all((a) => a.close()); }
  _end(err) { return this.#all((a) => a.destroy(err)); }
}

module.exports = { ProxyAgent, EnvHttpProxyAgent };
