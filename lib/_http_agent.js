'use strict';
// Agent: opens connections for client requests, limits their number and keeps them for reuse.
const net = require('net');
const EventEmitter = require('events');
const { AsyncResource } = require('async_hooks');
const { extend, kProxyConfig, kWaitForProxyTunnel, parseProxyConfigFromEnv, checkShouldUseProxy, getGlobalAgent, envForProxies } = require('internal/http');
const { once } = require('internal/util');
const { kTimeout } = require('internal/timers');
const loop = require('internal/loop');
const { symbols: { async_id_symbol } } = require('internal/async_hooks');
const { validateNumber, validateOneOf, validateString } = require('internal/validators');
const { kEmptyObject } = require('internal/util');
let debug = require('util').debuglog('http', (fn) => { debug = fn; });

const kRequestOptions = Symbol('requestOptions'), kRequestAsyncResource = Symbol('requestAsyncResource'), kFreeGuard = Symbol('freeSocketDataGuard'), kOnKeylog = Symbol('onkeylog');

function Agent(options) {
  if (!(this instanceof Agent)) return new Agent(options);
  EventEmitter.call(this);
  this.options = { __proto__: kEmptyObject, ...options };
  this.defaultPort = this.options.defaultPort || 80;
  this.protocol = this.options.protocol || 'http:';
  this.options.noDelay ??= true;
  this.options.path = null; // or connections would be made to a local socket of that name
  // By the name of their destination: waiting requests, sockets in use, idle sockets.
  this.requests = { __proto__: null };
  this.sockets = { __proto__: null };
  this.freeSockets = { __proto__: null };
  this.keepAliveMsecs = this.options.keepAliveMsecs || 1000;
  this.keepAlive = this.options.keepAlive || false;
  this.maxSockets = this.options.maxSockets || Agent.defaultMaxSockets;
  this.maxFreeSockets = this.options.maxFreeSockets || 256;
  this.scheduling = this.options.scheduling || 'lifo';
  this.maxTotalSockets = this.options.maxTotalSockets;
  this.totalSocketCount = 0;
  // Servers close idle connections about when they said they would, so stop using them this much earlier.
  const buffer = this.options.agentKeepAliveTimeoutBuffer;
  this.agentKeepAliveTimeoutBuffer = Number.isFinite(buffer) && buffer >= 0 ? buffer : 1000;
  const { proxyEnv } = this.options;
  if (typeof proxyEnv === 'object' && proxyEnv !== null) this[kProxyConfig] = parseProxyConfigFromEnv(proxyEnv, this.protocol);
  validateOneOf(this.scheduling, 'scheduling', ['fifo', 'lifo']);
  if (this.maxTotalSockets === undefined) this.maxTotalSockets = Infinity;
  else validateNumber(this.maxTotalSockets, 'maxTotalSockets', 1);
  this.on('free', onFree);
  // Passed on from the sockets once someone listens.
  this.on('newListener', function onNewListener(event) {
    if (event !== 'keylog') return;
    this.removeListener('newListener', onNewListener);
    const agent = this;
    this[kOnKeylog] = function(line) { agent.emit('keylog', line, this); };
    for (const set of [this.freeSockets, this.sockets]) for (const list of Object.values(set)) for (const socket of list) socket.on('keylog', this[kOnKeylog]);
  });
}
Agent.defaultMaxSockets = Infinity;

/** A request is done with `socket`: give it to the next one, keep it, or close it. */
function onFree(socket, options) {
  const name = this.getName(options);
  debug('agent.on(free)', name);
  if (!socket.writable) { socket.destroy(); return; }
  const waiting = this.requests[name];
  if (waiting?.length) {
    if (hasPendingRead(socket)) { socket.destroy(); return; }
    const req = waiting.shift(), resource = req[kRequestAsyncResource];
    req[kRequestAsyncResource] = null;
    if (resource) resource.runInAsyncScope(() => { resetContext(socket); setRequestSocket(this, req, socket); }); else setRequestSocket(this, req, socket);
    if (waiting.length === 0) delete this.requests[name];
    return;
  }
  const req = socket._httpMessage, idle = this.freeSockets[name] ?? [];
  if (!req?.shouldKeepAlive || !this.keepAlive || this.totalSocketCount > this.maxTotalSockets || idle.length + (this.sockets[name]?.length ?? 0) > this.maxSockets ||
      idle.length >= this.maxFreeSockets || !this.keepSocketAlive(socket)) {
    socket.destroy();
    return;
  }
  this.freeSockets[name] = idle;
  socket._httpMessage = null;
  this.removeSocket(socket, options);
  socket.once('error', onIdleError);
  guardIdle(socket);
  socket[async_id_symbol] = -1;
  idle.push(socket);
}
function onIdleError(err) {
  debug('SOCKET ERROR on FREE socket:', err.message, err.stack);
  this.destroy();
  this.emit('agentRemove');
}
/** Closes an idle socket as soon as anything arrives on it: it would be taken for the next response. */
function guardIdle(socket) {
  if (socket.readableLength > 0) { socket.destroy(); return; }
  if (socket.connecting) {
    const onConnect = () => { socket[kFreeGuard] = null; guardIdle(socket); };
    socket[kFreeGuard] = () => socket.removeListener('connect', onConnect);
    socket.once('connect', onConnect);
    return;
  }
  const handle = socket._handle;
  if (!handle) return;
  const { onread } = handle;
  const guard = handle.onread = (nread) => { if (nread !== 0) { debug('READ on FREE socket'); socket.destroy(); } };
  socket[kFreeGuard] = () => { if (handle.onread === guard) handle.onread = onread; };
  if (!handle.reading && handle.readStart()) socket.destroy();
}
/** Whether something arrived that was not read yet; nothing should on a connection between requests. */
const hasPendingRead = (socket) => !socket.connecting && typeof socket._handle?.hasPendingRead === 'function' && socket._handle.hasPendingRead() === true;

extend(Agent, EventEmitter, {
  createConnection(...args) {
    const [options, cb] = net._normalizeArgs(args);
    const proxy = this[kProxyConfig];
    const through = checkShouldUseProxy(proxy, options);
    debug(`http createConnection should use proxy for ${options.host}:${options.port}:`, through);
    if (!through) return net.createConnection(...args);
    const via = { ...proxy.proxyConnectionOptions };
    return proxy.protocol === 'https:' ? require('tls').connect(via, cb) : net.connect(via, cb);
  },
  /** The name under which connections with these options are kept. */
  getName(options = {}) {
    let name = `${options.host || 'localhost'}:${options.port || ''}:${options.localAddress || ''}`;
    if (options.family === 4 || options.family === 6) name += `:${options.family}`;
    if (options.socketPath) name += `:${options.socketPath}`;
    return name;
  },
  addRequest(req, options, port /* legacy */, localAddress /* legacy */) {
    if (typeof options === 'string') options = { __proto__: null, host: options, port, localAddress };
    options = { __proto__: kEmptyObject, ...options, ...this.options };
    if (options.socketPath) options.path = options.socketPath;
    options.servername ??= serverName(options, req);
    const name = this.getName(options);
    this.sockets[name] ||= [];
    const socket = takeIdle(this, name);
    const count = (this.freeSockets[name]?.length ?? 0) + this.sockets[name].length;
    if (socket) {
      if (options.highWaterMark != null) socket._writableState.highWaterMark = options.highWaterMark;
      this.reuseSocket(socket, req);
      resetContext(socket);
      setRequestSocket(this, req, socket);
      this.sockets[name].push(socket);
    } else if (count < this.maxSockets && this.totalSocketCount < this.maxTotalSockets) {
      this.createSocket(req, options, (err, created) => {
        if (err) { reportProxyError(err, req); req.onSocket(created, err); } else setRequestSocket(this, req, created);
      });
    } else {
      debug('wait for socket');
      req[kRequestOptions] = options;
      req[kRequestAsyncResource] = new AsyncResource('QueuedRequest');
      (this.requests[name] ||= []).push(req);
    }
  },
  createSocket(req, options, cb) {
    options = { __proto__: kEmptyObject, ...options, ...this.options };
    if (options.socketPath) options.path = options.socketPath;
    options.servername ??= serverName(options, req);
    const timeout = req.timeout || this.options.timeout;
    if (timeout) options.timeout = timeout; // covers connecting as well
    const name = this.getName(options);
    options._agentKey = name;
    options.encoding = null;
    debug('createConnection', name);
    const done = once((err, socket) => {
      if (err) { cb(err); return; }
      (this.sockets[name] ||= []).push(socket);
      this.totalSocketCount++;
      debug('sockets', name, this.sockets[name].length, this.totalSocketCount);
      watchSocket(this, socket, options);
      cb(null, socket);
    });
    if (this.keepAlive) {
      options.keepAlive = this.keepAlive;
      options.keepAliveInitialDelay = this.keepAliveMsecs;
    }
    const socket = this.createConnection(options, done);
    if (socket && !socket[kWaitForProxyTunnel]) done(null, socket);
  },
  /** Forgets a socket, and opens another one when a request waits for it. */
  removeSocket(socket, options) {
    const name = this.getName(options);
    debug('removeSocket', name, 'writable:', socket.writable);
    for (const set of socket.writable ? [this.sockets] : [this.sockets, this.freeSockets]) {
      const at = set[name]?.indexOf(socket) ?? -1;
      if (at === -1) continue;
      set[name].splice(at, 1);
      if (set[name].length === 0) delete set[name];
    }
    let req = this.requests[name]?.[0];
    if (!req) {
      // With a limit on the total, one for another destination may go ahead now.
      const other = Object.keys(this.requests)[0];
      if (other === undefined || this.sockets[other]?.length) return;
      req = this.requests[other][0];
      options = req[kRequestOptions];
    }
    if (!options) return;
    req[kRequestOptions] = undefined;
    this.createSocket(req, options, (err, created) => {
      if (err) { reportProxyError(err, req); req.onSocket(null, err); } else created.emit('free');
    });
  },
  /** Prepares a socket to be kept; users can override this to refuse. */
  keepSocketAlive(socket) {
    socket.setKeepAlive(true, this.keepAliveMsecs);
    socket.unref();
    let timeout = this.options.timeout || 0;
    const hint = /^timeout=(\d+)/.exec(socket._httpMessage?.res?.headers['keep-alive'] ?? '')?.[1];
    if (hint) {
      const left = Number.parseInt(hint) * 1000 - this.agentKeepAliveTimeoutBuffer;
      if (left <= 0) return false;
      if (left < timeout) timeout = left;
    }
    if (socket.timeout !== timeout) socket.setTimeout(timeout);
    return true;
  },
  reuseSocket(socket, req) {
    debug('have free socket');
    socket.removeListener('error', onIdleError);
    socket[kFreeGuard]?.();
    socket[kFreeGuard] = null;
    req.reusedSocket = true;
    socket.ref();
  },
  destroy() {
    for (const set of [this.freeSockets, this.sockets]) for (const name of Object.keys(set)) for (const socket of [...set[name]]) socket.destroy();
  },
});
/** An idle socket that still works, or undefined. */
function takeIdle(agent, name) {
  const idle = agent.freeSockets[name];
  let found;
  while (!found && idle?.length) {
    const socket = agent.scheduling === 'fifo' ? idle.shift() : idle.pop();
    if (socket.destroyed || expired(socket)) { socket.destroy(); socket.emit('agentRemove'); } else if (hasPendingRead(socket)) socket.destroy();
    else found = socket;
  }
  if (idle?.length === 0) delete agent.freeSockets[name];
  return found;
}

/** Whether the timer of an idle socket has run out, although it could not fire yet. */
function expired(socket) {
  const timer = socket[kTimeout];
  return socket.timeout > 0 && timer != null && timer._idleTimeout > 0 && loop.updateTime() - timer._idleStart >= Math.trunc(timer._idleTimeout);
}
/** The name to ask a TLS server for; none for an IP address. */
function serverName(options, req) {
  let name = options.host;
  const header = req.getHeader('host');
  if (header) {
    validateString(header, 'options.headers.host');
    name = /^\[([^\]]*)\]/.exec(header)?.[1] ?? (header[0] === '[' ? header : header.split(':', 1)[0]);
  }
  return net.isIP(name) ? '' : name;
}
/** A failed tunnel through a proxy has no socket to report it. */
function reportProxyError(err, req) {
  if (err.code !== 'ERR_PROXY_TUNNEL') return;
  if (err.proxyTunnelTimeout) req.emit('timeout');
  req.emit('error', err);
}
function watchSocket(agent, socket, options) {
  const remove = () => { agent.totalSocketCount--; agent.removeSocket(socket, options); };
  const listeners = {
    __proto__: null,
    free: () => { debug('CLIENT socket onFree'); agent.emit('free', socket, options); },
    close: remove,
    // In use, it is for the request to say what happens.
    timeout: () => { if (Object.values(agent.freeSockets).some((list) => list.includes(socket))) socket.destroy(); },
    // Taken over by someone else, as for an upgrade.
    agentRemove: () => { remove(); for (const name in listeners) socket.removeListener(name, listeners[name]); },
  };
  for (const name in listeners) socket.on(name, listeners[name]);
  if (agent[kOnKeylog]) socket.on('keylog', agent[kOnKeylog]);
}
class ReusedHandle { constructor(type, handle) { this.type = type; this.handle = handle; } }
/** What a used connection reports from now on belongs to the async context of its new request. */
function resetContext(socket) {
  const handle = socket._handle;
  if (typeof handle?.asyncReset !== 'function') return;
  handle.asyncReset(new ReusedHandle(handle.getProviderType(), handle));
  socket[async_id_symbol] = handle.getAsyncId();
}
function setRequestSocket(agent, req, socket) {
  req.onSocket(socket);
  // The timeout of the agent has been set already.
  if (req.timeout !== undefined && req.timeout !== (agent.options.timeout || 0)) socket.setTimeout(req.timeout);
}

module.exports = { Agent, globalAgent: getGlobalAgent(envForProxies(), Agent), hasPendingRead };
