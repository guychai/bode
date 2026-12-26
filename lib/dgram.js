'use strict';
// UDP sockets.
const EventEmitter = require('events');
const { codes: {
  ERR_BUFFER_OUT_OF_BOUNDS, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_INVALID_FD_TYPE, ERR_IP_BLOCKED, ERR_MISSING_ARGS, ERR_SOCKET_ALREADY_BOUND, ERR_SOCKET_BAD_BUFFER_SIZE,
  ERR_SOCKET_BAD_TYPE, ERR_SOCKET_BUFFER_SIZE, ERR_SOCKET_DGRAM_IS_CONNECTED, ERR_SOCKET_DGRAM_NOT_CONNECTED, ERR_SOCKET_DGRAM_NOT_RUNNING,
}, ErrnoException, exceptionWithHostPort, uvException } = require('internal/errors');
const { UdpHandle, REUSEADDR, REUSEPORT, IPV6ONLY, handleType } = require('internal/udp_handle');
const { bindInCluster } = require('internal/dgram');
const { isIP } = require('internal/net');
const { isInt32, validateAbortSignal, validateFunction, validateNumber, validateObject, validatePort, validateString, validateUint32 } = require('internal/validators');
const { promisify } = require('internal/util');
const permission = require('internal/process/permission');
const socketChannel = require('diagnostics_channel').channel('udp.socket');

const kState = Symbol('state symbol');
const UNBOUND = 0, BINDING = 1, BOUND = 2;
const DISCONNECTED = 0, CONNECTING = 1, CONNECTED = 2;

/** A literal address of the socket's family needs no lookup, but still answers later. */
function defaultLookup(address, family, callback) {
  if (isIP(address) === family) { process.nextTick(callback, null, address, family); return; }
  require('dns').lookup(address, family, callback);
}

function blockListOption(options, name) {
  const list = options[name];
  if (!list) return undefined;
  if (!require('internal/blocklist').BlockList.isBlockList(list)) throw new ERR_INVALID_ARG_TYPE(`options.${name}`, 'net.BlockList', list);
  return list;
}

function Socket(type, listener) {
  Reflect.apply(EventEmitter, this, []);
  const options = type !== null && typeof type === 'object' ? type : {};
  if (options === type) type = options.type;
  const { lookup = defaultLookup, recvBufferSize, sendBufferSize, reuseAddr, reusePort, ipv6Only, signal } = options;
  if (recvBufferSize) validateUint32(recvBufferSize, 'options.recvBufferSize');
  if (sendBufferSize) validateUint32(sendBufferSize, 'options.sendBufferSize');
  const receiveBlockList = blockListOption(options, 'receiveBlockList'), sendBlockList = blockListOption(options, 'sendBlockList');
  validateFunction(lookup, 'lookup');
  if (type !== 'udp4' && type !== 'udp6') throw new ERR_SOCKET_BAD_TYPE();
  const family = type === 'udp4' ? 4 : 6;
  this.type = type;
  if (typeof listener === 'function') this.on('message', listener);
  this[kState] = {
    handle: new UdpHandle(family, (nread, handle, data, rinfo) => received(this, nread, data, rinfo)),
    family,
    bound: UNBOUND, connected: DISCONNECTED, queue: undefined,
    flags: (reuseAddr ? REUSEADDR : 0) | (ipv6Only ? IPV6ONLY : 0) | (reusePort ? REUSEPORT : 0),
    recvBufferSize, sendBufferSize, receiveBlockList, sendBlockList,
  };
  this[kState].handle.owner = this;
  this[kState].handle.lookup = (address, callback) => lookup(address || (family === 4 ? '127.0.0.1' : '::1'), family, callback);
  if (signal !== undefined) {
    validateAbortSignal(signal, 'options.signal');
    const onAborted = () => { if (this[kState].handle) this.close(); };
    if (signal.aborted) onAborted();
    else this.once('close', EventEmitter.addAbortListener(signal, onAborted)[Symbol.dispose]);
  }
  if (socketChannel.hasSubscribers) socketChannel.publish({ socket: this });
}
Object.setPrototypeOf(Socket.prototype, EventEmitter.prototype);
Object.setPrototypeOf(Socket, EventEmitter);
function createSocket(type, listener) { return new Socket(type, listener); }

/** The state of a socket that has not been closed. */
function running(socket) {
  const state = socket[kState];
  if (!state.handle) throw new ERR_SOCKET_DGRAM_NOT_RUNNING();
  return state;
}
function received(socket, errno, data, rinfo) {
  if (errno < 0) { socket.emit('error', new ErrnoException(errno, 'recvmsg')); return; }
  if (socket[kState].receiveBlockList?.check(rinfo.address, rinfo.family.toLowerCase())) return;
  socket.emit('message', data, { ...rinfo, size: data.length });
}
function check(errno, syscall) { if (errno) throw new ErrnoException(errno, syscall); }

// ---- binding

function startReceiving(socket) {
  const state = socket[kState];
  state.handle.start();
  state.bound = BOUND;
  if (state.recvBufferSize) bufferSize(socket, state.recvBufferSize, true);
  if (state.sendBufferSize) bufferSize(socket, state.sendBufferSize, false);
}
function replaceHandle(socket, handle) {
  const state = socket[kState], old = state.handle;
  handle.onmessage = old.onmessage;
  handle.lookup = old.lookup;
  if (!old.hasRef()) handle.unref();
  handle.owner = socket;
  old.close();
  state.handle = handle;
  state.family = handle.family;
}
const notAllowed = (address) => (permission.allows('net', address) || permission.audit ? null : permission.denied('net', address));
/** Runs `action` once the socket is bound; dropped when binding fails. */
function whenBound(socket, action) {
  const state = socket[kState];
  if (state.queue === undefined) {
    state.queue = [];
    const failed = () => { socket.removeListener('listening', done); state.queue = undefined; };
    const done = () => {
      socket.removeListener(EventEmitter.errorMonitor, failed);
      const { queue } = state;
      state.queue = undefined;
      for (const each of queue) each();
    };
    socket.once(EventEmitter.errorMonitor, failed);
    socket.once('listening', done);
  }
  state.queue.push(action);
}

Socket.prototype.bind = function(port, address, ...rest) {
  const state = running(this);
  if (state.bound !== UNBOUND) throw new ERR_SOCKET_ALREADY_BOUND();
  state.bound = BINDING;
  const callback = arguments.length > 0 && arguments[arguments.length - 1];
  if (typeof callback === 'function') {
    const remove = () => { this.removeListener(EventEmitter.errorMonitor, remove); this.removeListener('listening', onListening); };
    const onListening = () => { remove(); Reflect.apply(callback, this, []); };
    this.on(EventEmitter.errorMonitor, remove);
    this.on('listening', onListening);
  }
  if (port instanceof UdpHandle) { // from another process
    permission.check('net');
    replaceHandle(this, port);
    startReceiving(this);
    this.emit('listening');
    return this;
  }
  const options = port !== null && typeof port === 'object' ? port : undefined;
  const { isWorker } = require('cluster');
  const exclusive = Boolean(options?.exclusive) || (state.flags & REUSEPORT) !== 0;
  const inCluster = (where) => bindInCluster(this, { type: this.type, flags: state.flags, ...where }, () => state.handle !== null, (err, handle) => {
    if (err) { state.bound = UNBOUND; this.emit('error', err); return; }
    replaceHandle(this, handle);
    startReceiving(this);
    this.emit('listening');
  });
  if (options && isInt32(options.fd) && options.fd > 0) {
    const kind = handleType(options.fd);
    if (kind !== 'UDP') throw new ERR_INVALID_FD_TYPE(kind);
    permission.check('net');
    if (isWorker && !exclusive) { inCluster({ address: null, port: null, fd: options.fd }); return this; }
    check(state.handle.open(options.fd), 'open');
    startReceiving(this);
    this.emit('listening');
    return this;
  }
  if (options) ({ address, port } = options); else if (typeof address === 'function') address = '';
  state.handle.lookup(address || (state.family === 4 ? '0.0.0.0' : '::'), (err, ip) => {
    if (!state.handle) return; // closed in the meantime
    if (!err) err = notAllowed(ip);
    if (!err && isWorker && !exclusive) { inCluster({ address: ip, port: port || 0 }); return; }
    if (!err) {
      const errno = state.handle.bind(ip, port || 0, state.flags);
      if (errno) err = exceptionWithHostPort(errno, 'bind', ip, port);
    }
    if (err) { state.bound = UNBOUND; this.emit('error', err); return; }
    startReceiving(this);
    this.emit('listening');
  });
  return this;
};

function literalAddress(address, name, method) {
  validateString(address, name);
  if (isIP(address) === 0) throw new ERR_INVALID_ARG_VALUE(name, address, `must be a numeric IP address; ${method} does not perform DNS resolution`);
}
const emitLater = (socket, event) => process.nextTick(() => { if (socket[kState].handle) socket.emit(event); });

Socket.prototype.bindSync = function(options = {}) {
  const state = running(this);
  validateObject(options, 'options');
  if (state.bound !== UNBOUND) throw new ERR_SOCKET_ALREADY_BOUND();
  const port = validatePort(options.port ?? 0, 'options.port');
  const address = options.address || (state.family === 4 ? '0.0.0.0' : '::');
  if (options.address) literalAddress(address, 'options.address', 'bindSync');
  permission.check('net', address);
  const errno = state.handle.bind(address, port, state.flags);
  if (errno) throw exceptionWithHostPort(errno, 'bind', address, port);
  startReceiving(this);
  emitLater(this, 'listening');
  return this.address();
};

// ---- a fixed peer

function connectTo(state, ip, address, port) {
  const refused = notAllowed(ip);
  if (refused) return refused;
  if (state.sendBlockList?.check(ip, `ipv${isIP(ip)}`)) return new ERR_IP_BLOCKED(ip);
  const errno = state.handle.connect(ip, port);
  return errno ? exceptionWithHostPort(errno, 'connect', address, port) : null;
}

Socket.prototype.connect = function(port, address, callback) {
  port = validatePort(port, 'Port', false);
  if (typeof address === 'function') { callback = address; address = ''; }
  address ??= '';
  validateString(address, 'address');
  const state = this[kState];
  if (state.connected !== DISCONNECTED) throw new ERR_SOCKET_DGRAM_IS_CONNECTED();
  state.connected = CONNECTING;
  const start = () => {
    if (callback) this.once('connect', callback);
    state.handle.lookup(address, (err, ip) => {
      if (!state.handle) return;
      err ??= connectTo(state, ip, address, port);
      if (!err) { state.connected = CONNECTED; process.nextTick(() => this.emit('connect')); return; }
      state.connected = DISCONNECTED;
      process.nextTick(() => {
        if (!callback) { this.emit('error', err); return; }
        this.removeListener('connect', callback);
        callback(err);
      });
    });
  };
  if (state.bound === UNBOUND) this.bind({ port: 0, exclusive: true }, null);
  if (state.bound === BOUND) start(); else whenBound(this, start);
};

Socket.prototype.connectSync = function(port, address) {
  const state = running(this);
  port = validatePort(port, 'Port', false);
  if (state.connected !== DISCONNECTED) throw new ERR_SOCKET_DGRAM_IS_CONNECTED();
  if (address == null || address === '') address = state.family === 4 ? '127.0.0.1' : '::1';
  else literalAddress(address, 'address', 'connectSync');
  if (state.bound === UNBOUND) this.bindSync(); else if (state.bound !== BOUND) throw new ERR_SOCKET_ALREADY_BOUND();
  const err = connectTo(state, address, address, port);
  if (err) throw err;
  state.connected = CONNECTED;
  emitLater(this, 'connect');
};

Socket.prototype.disconnect = function() {
  const state = this[kState];
  if (state.connected !== CONNECTED) throw new ERR_SOCKET_DGRAM_NOT_CONNECTED();
  check(state.handle.disconnect(), 'connect');
  state.connected = DISCONNECTED;
};

// ---- sending

const kBytes = ['Buffer', 'TypedArray', 'DataView', 'string'];
function bytesOf(data) {
  if (typeof data === 'string') return Buffer.from(data);
  return ArrayBuffer.isView(data) ? Buffer.from(data.buffer, data.byteOffset, data.byteLength) : null;
}
function sliceOf(data, offset, length) {
  const bytes = bytesOf(data);
  if (bytes === null) throw new ERR_INVALID_ARG_TYPE('buffer', kBytes, data);
  offset >>>= 0;
  length >>>= 0;
  if (offset > bytes.length) throw new ERR_BUFFER_OUT_OF_BOUNDS('offset');
  if (offset + length > bytes.length) throw new ERR_BUFFER_OUT_OF_BOUNDS('length');
  return bytes.subarray(offset, offset + length);
}

Socket.prototype.sendto = function(buffer, offset, length, port, address, callback) {
  validateNumber(offset, 'offset');
  validateNumber(length, 'length');
  validateNumber(port, 'port');
  validateString(address, 'address');
  this.send(buffer, offset, length, port, address, callback);
};

/**
 * send(message[, offset, length][, port[, address]][, callback]): offset and length go together,
 * port and address only with a socket that is not connected. A message may be a list of parts.
 */
Socket.prototype.send = function(buffer, offset, length, port, address, callback) {
  const state = this[kState];
  const connected = state.connected === CONNECTED;
  if (!connected) {
    if (address || (port && typeof port !== 'function')) buffer = sliceOf(buffer, offset, length);
    else { callback = port; port = offset; address = length; }
  } else {
    if (typeof length === 'number') {
      buffer = sliceOf(buffer, offset, length);
      if (typeof port === 'function') { callback = port; port = null; }
    } else callback = offset;
    if (port || address) throw new ERR_SOCKET_DGRAM_IS_CONNECTED();
  }
  const parts = Array.isArray(buffer) ? buffer.map(bytesOf) : [bytesOf(buffer)];
  if (parts.includes(null)) throw new ERR_INVALID_ARG_TYPE(Array.isArray(buffer) ? 'buffer list arguments' : 'buffer', kBytes, buffer);
  if (!connected) port = validatePort(port, 'Port', false);
  if (typeof address === 'function') { callback = address; address = undefined; } else if (address != null) validateString(address, 'address');
  if (typeof callback !== 'function') callback = undefined;
  running(this);
  if (state.bound === UNBOUND) this.bind({ port: 0, exclusive: true }, null);
  if (state.bound !== BOUND) {
    whenBound(this, () => this.send(parts, port, address, callback));
    return;
  }
  // the parts are read when the datagram leaves, after the address is known
  if (connected) dispatch(this, null, parts, address, port, callback);
  else {
    state.handle.lookup(address, (err, ip) => {
      if (!err) dispatch(this, ip, parts, address, port, callback);
      else if (callback) process.nextTick(callback, err);
      else process.nextTick(() => this.emit('error', err));
    });
  }
};

function dispatch(socket, ip, parts, address, port, callback) {
  const { handle, sendBlockList } = socket[kState];
  if (!handle) return;
  const refused = ip && notAllowed(ip);
  if (refused) {
    if (callback) process.nextTick(callback, refused); else process.nextTick(() => socket.emit('error', refused));
    return;
  }
  if (ip && sendBlockList?.check(ip, `ipv${isIP(ip)}`)) {
    if (callback) process.nextTick(callback, new ERR_IP_BLOCKED(ip));
    return;
  }
  const failure = (errno) => exceptionWithHostPort(errno, 'send', address, port);
  const sent = handle.send(parts.length === 1 ? parts[0] : Buffer.concat(parts), ip, port, callback && ((errno, n) => (errno < 0 ? callback(failure(errno), n) : callback(null, n))));
  if (sent === undefined || !callback) return; // queued, or nobody asks
  if (sent < 0) process.nextTick(callback, failure(sent)); else process.nextTick(callback, null, sent);
}

// ---- closing, addresses, options

Socket.prototype.close = function(callback) {
  const state = this[kState];
  if (typeof callback === 'function') this.on('close', callback);
  if (state.queue !== undefined) { state.queue.push(() => this.close()); return this; }
  running(this).handle.close();
  state.handle = null;
  process.nextTick(() => this.emit('close'));
  return this;
};
Socket.prototype[Symbol.asyncDispose] = async function() {
  if (this[kState].handle) await Reflect.apply(promisify(this.close), this, []);
};

function addressOf(result, syscall) {
  if (typeof result === 'number') throw new ErrnoException(result, syscall);
  return result;
}
Socket.prototype.address = function() { return addressOf(running(this).handle.address(false), 'getsockname'); };
Socket.prototype.remoteAddress = function() {
  const state = running(this);
  if (state.connected !== CONNECTED) throw new ERR_SOCKET_DGRAM_NOT_CONNECTED();
  return addressOf(state.handle.address(true), 'getpeername');
};

Socket.prototype.setBroadcast = function(on) { check(this[kState].handle.setBroadcast(on), 'setBroadcast'); };
Socket.prototype.setTTL = function(ttl) {
  validateNumber(ttl, 'ttl');
  check(this[kState].handle.setTTL(ttl), 'setTTL');
  return ttl;
};
Socket.prototype.setMulticastTTL = function(ttl) {
  validateNumber(ttl, 'ttl');
  check(this[kState].handle.setMulticastTTL(ttl), 'setMulticastTTL');
  return ttl;
};
Socket.prototype.setMulticastLoopback = function(on) {
  check(this[kState].handle.setMulticastLoopback(on), 'setMulticastLoopback');
  return on;
};
Socket.prototype.setMulticastInterface = function(interfaceAddress) {
  const { handle } = running(this);
  validateString(interfaceAddress, 'interfaceAddress');
  check(handle.setMulticastInterface(interfaceAddress), 'setMulticastInterface');
};
Socket.prototype.addMembership = function(multicastAddress, interfaceAddress) {
  const { handle } = running(this);
  if (!multicastAddress) throw new ERR_MISSING_ARGS('multicastAddress');
  check(handle.membership(true, multicastAddress, interfaceAddress), 'addMembership');
};
Socket.prototype.dropMembership = function(multicastAddress, interfaceAddress) {
  const { handle } = running(this);
  if (!multicastAddress) throw new ERR_MISSING_ARGS('multicastAddress');
  check(handle.membership(false, multicastAddress, interfaceAddress), 'dropMembership');
};
function sourceMembership(socket, join, source, group, interfaceAddress, syscall) {
  const { handle } = running(socket);
  validateString(source, 'sourceAddress');
  validateString(group, 'groupAddress');
  check(handle.sourceMembership(join, source, group, interfaceAddress), syscall);
}
Socket.prototype.addSourceSpecificMembership = function(sourceAddress, groupAddress, interfaceAddress) {
  sourceMembership(this, true, sourceAddress, groupAddress, interfaceAddress, 'addSourceSpecificMembership');
};
Socket.prototype.dropSourceSpecificMembership = function(sourceAddress, groupAddress, interfaceAddress) {
  sourceMembership(this, false, sourceAddress, groupAddress, interfaceAddress, 'dropSourceSpecificMembership');
};

Socket.prototype.ref = function() { this[kState].handle?.ref(); return this; };
Socket.prototype.unref = function() { this[kState].handle?.unref(); return this; };

/** Reads (size 0) or sets a socket buffer size. */
function bufferSize(socket, size, receive) {
  if (size >>> 0 !== size) throw new ERR_SOCKET_BAD_BUFFER_SIZE();
  const result = socket[kState].handle.bufferSize(size, receive);
  if (result >= 0) return result;
  const { code, message, syscall } = uvException(result, `uv_${receive ? 'recv' : 'send'}_buffer_size`);
  throw new ERR_SOCKET_BUFFER_SIZE({ errno: result, code, message: message.slice(code.length + 2, -syscall.length - 2), syscall });
}
Socket.prototype.setRecvBufferSize = function(size) { bufferSize(this, size, true); };
Socket.prototype.setSendBufferSize = function(size) { bufferSize(this, size, false); };
Socket.prototype.getRecvBufferSize = function() { return bufferSize(this, 0, true); };
Socket.prototype.getSendBufferSize = function() { return bufferSize(this, 0, false); };
Socket.prototype.getSendQueueSize = function() { return this[kState].handle.queued(); };
Socket.prototype.getSendQueueCount = function() { return this[kState].handle.queue.length; };

module.exports = { createSocket, Socket };
Object.defineProperty(module.exports, 'kState', { __proto__: null, enumerable: false, value: kState });
Object.defineProperty(module.exports, '_handleOf', { __proto__: null, enumerable: false, value: (socket) => socket[kState].handle });
