'use strict';
// TCP and local sockets on top of internal/stream_handle.
const EventEmitter = require('events');
const { Buffer } = require('buffer');
const { Duplex } = require('stream');
const { inspect } = require('internal/inspect');
const { isUint8Array } = require('util/types');
const { isIP, isIPv4, isIPv6, kReinitializeHandle, kSetNoDelay, kSetKeepAlive, kSetKeepAliveInitialDelay: kKeepDelay, normalizedArgsSymbol: normalized } = require('internal/net');
const { defaultTriggerAsyncIdScope, newAsyncId, kOwner, symbols: { async_id_symbol } } = require('internal/async_hooks');
const { StreamHandle, ListenHandle, Handle, prepare, bindTo, bindToPath, fileOf, ownFile, removeFile, inetAddr, unixAddr, address, EOF } = require('internal/stream_handle');
const {
  codes: { ERR_INVALID_ADDRESS_FAMILY, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_INVALID_FD_TYPE, ERR_INVALID_HANDLE_TYPE, ERR_INVALID_IP_ADDRESS, ERR_MISSING_ARGS,
           ERR_SERVER_ALREADY_LISTEN, ERR_SERVER_NOT_RUNNING, ERR_SOCKET_CLOSED, ERR_SOCKET_CLOSED_BEFORE_CONNECTION, ERR_SOCKET_CONNECTION_TIMEOUT, ERR_SOCKET_HANDLE_ADOPTED, ERR_WORKER_HANDLE_NOT_TRANSFERABLE },
  uvException, ErrnoException, exceptionWithHostPort, genericNodeError,
} = require('internal/errors');
const { validateAbortSignal, validateBoolean, validateFunction, validateInt32, validateNumber, validateObject, validatePort, validateString, validateOneOf } = require('internal/validators');
const { markTransferMode, kTransfer, kTransferList, kDeserialize } = require('internal/worker/js_transferable');
const permission = require('internal/process/permission');
const { kTimeout, unrefTimeout } = require('internal/timers');
const { hasObserver, startPerf, stopPerf } = require('internal/perf_observe');
const { tracing, traceBegin, traceEnd } = require('internal/trace_events');
const loop = require('internal/loop'), EEXIST = -17;
const kTrace = Symbol('kTraceEvent');
const dc = require('diagnostics_channel');
void defaultTriggerAsyncIdScope;
let debug = require('util').debuglog('net', (fn) => { debug = fn; });

const clientChannel = dc.channel('net.client.socket');
const serverChannel = dc.channel('net.server.socket');
const listenChannel = dc.tracingChannel('net.server.listen');
const kBuffer = Symbol('kBuffer'), kBufferCb = Symbol('kBufferCb'), kBufferGen = Symbol('kBufferGen'), kLastQueue = Symbol('lastWriteQueueSize');
const kForeign = Symbol('kForeignHandle'), kKeepMore = Symbol('kSetKeepAliveInterval'), kTos = Symbol('kSetTOS'), kConnectEntry = Symbol('connectEntry'), kBytesRead = Symbol('kBytesRead'), kBytesWritten = Symbol('kBytesWritten');
const { getOption } = require('internal/options');
let autoSelectFamilyDefault, autoSelectFamilyAttemptTimeoutDefault; // once set; the options count until then
const getDefaultAutoSelectFamily = () => autoSelectFamilyDefault ?? getOption('--network-family-autoselection') !== false;
const getDefaultAutoSelectFamilyAttemptTimeout = () => autoSelectFamilyAttemptTimeoutDefault ?? Math.max(10, Number(getOption('--network-family-autoselection-attempt-timeout') || 500));
const noop = () => {};
const nextTick = (fn, ...args) => process.nextTick(fn, ...args);

const isPipeName = (s) => typeof s === 'string' && toPort(s) === false;
function toPort(x) { return (x = Number(x)) >= 0 ? x : false; }

/** [options, callback] from any of the call forms of connect() and listen(). */
function normalizeArgs(args) {
  let result;
  if (args.length === 0) { result = [{}, null]; result[normalized] = true; return result; }
  const arg0 = args[0];
  let options = {};
  if (typeof arg0 === 'object' && arg0 !== null) options = arg0;
  else if (isPipeName(arg0)) options.path = arg0;
  else {
    options.port = arg0;
    if (args.length > 1 && typeof args[1] === 'string') options.host = args[1];
  }
  const cb = args[args.length - 1];
  result = [options, typeof cb === 'function' ? cb : null];
  result[normalized] = true;
  return result;
}

function initSocketHandle(self) {
  self._undestroy();
  attachHandle(self);
}
/** Without the reset of the stream's state: data may be waiting to be written already. */
function attachHandle(self) {
  self._sockname = undefined;
  if (!self._handle) return;
  self._handle[kOwner] = self;
  self[async_id_symbol] = self._handle.getAsyncId?.() ?? newAsyncId();
  if (typeof self._handle.writeBuffer === 'function') { // none of ours
    const foreign = self[kForeign] = require('internal/foreign_handle');
    self._handle.onread = (data) => onread(self, ...foreign.readOf(data));
  } else self._handle.onread = (nread, buf) => onread(self, nread, buf);
  if (self[kBuffer]) {
    if (self[kBufferGen] && self[kBuffer] === true) { const next = self[kBufferGen](); if (isUint8Array(next)) self[kBuffer] = next; }
    self._handle.userBuffer = isUint8Array(self[kBuffer]) ? self[kBuffer] : null;
  }
}

function handleKind(fd) {
  const st = sys.stat(2, fd);
  if (typeof st === 'number') return st;
  const mode = st[1] & 0o170000;
  if (mode === 0o010000) return 'pipe';
  if (mode === 0o140000) {
    const name = sys.sock(5, fd);
    return typeof name !== 'number' && new Uint8Array(name)[0] !== 1 ? 'tcp' : 'pipe';
  }
  return sys.isatty(fd) ? 'tty' : 'unknown';
}

function Socket(options) {
  if (!(this instanceof Socket)) return new Socket(options);
  if (options?.objectMode || options?.readableObjectMode || options?.writableObjectMode) {
    const k = ['objectMode', 'readableObjectMode', 'writableObjectMode'].find((name) => options[name]);
    throw new ERR_INVALID_ARG_VALUE(`options.${k}`, options[k], 'is not supported');
  }
  if (options?.keepAliveInitialDelay !== undefined) {
    validateNumber(options.keepAliveInitialDelay, 'options.keepAliveInitialDelay');
    if (options.keepAliveInitialDelay < 0) options.keepAliveInitialDelay = 0;
  }
  this.connecting = false;
  this._hadError = false;
  this._parent = null;
  this._host = null;
  this._handle = null;
  this[async_id_symbol] = -1;
  this[kLastQueue] = 0;
  this[kTimeout] = null;
  this[kBuffer] = null;
  this[kBufferCb] = null;
  this[kBufferGen] = null;
  this._closeAfterHandlingError = false;
  if (typeof options === 'number') options = { fd: options };
  else options = { ...options };
  options.allowHalfOpen = Boolean(options.allowHalfOpen);
  options.emitClose = false;
  options.autoDestroy = true;
  options.decodeStrings = false;
  markTransferMode(this, false, true);
  Duplex.call(this, options);

  if (options.handle instanceof BoundSocket) {
    const { fd, kind, path, file, family } = consume(options.handle);
    ownFile(this._handle = new StreamHandle(fd, kind), file);
    this[kBound] = family || 1;
    if (path !== undefined) this[kBoundPath] = path;
    options.readable = false;
  } else if (options.handle) {
    this._handle = options.handle;
  } else if (options.fd !== undefined) {
    const { fd } = options;
    validateInt32(fd, 'fd', 0);
    const kind = handleKind(fd);
    if (typeof kind === 'number' || kind === 'unknown') throw new ERR_INVALID_FD_TYPE(require('internal/stdio').fdKind(fd));
    if (fd > 2 && fd !== process.channel?.fd && (kind === 'tcp' || kind === 'pipe')) permission.check('net');
    if (kind !== 'tty' && loop.pollers.has(fd)) throw new ErrnoException(EEXIST, 'open'); // as in libuv: a loop knows a descriptor once
    this._handle = new StreamHandle(fd, kind);
  }
  if (options.typeOfService !== undefined) validateInt32(options.typeOfService, 'options.typeOfService', 0, 255);
  this[kTos] = options.typeOfService;
  const onread = options.onread;
  if (onread !== null && typeof onread === 'object' && (isUint8Array(onread.buffer) || typeof onread.buffer === 'function') && typeof onread.callback === 'function') {
    if (typeof onread.buffer === 'function') { this[kBuffer] = true; this[kBufferGen] = onread.buffer; } else this[kBuffer] = onread.buffer;
    this[kBufferCb] = onread.callback;
  }
  this[kSetNoDelay] = Boolean(options.noDelay);
  this[kSetKeepAlive] = Boolean(options.keepAlive);
  this[kKeepDelay] = Math.trunc((options.keepAliveInitialDelay ?? 0) / 1000);
  this.on('end', onReadableStreamEnd);
  initSocketHandle(this);
  this._pendingData = null;
  this._pendingEncoding = '';
  this.server = null;
  this._server = null;
  this[kBytesRead] = 0;
  this[kBytesWritten] = 0;
  if (this._handle && options.readable !== false) {
    if (options.pauseOnCreate) {
      this._handle.readStop();
      this.readableFlowing = false;
    } else if (!options.noStart && !options.manualStart) this.read(0);
  }
  if (options.blockList) this.blockList = checkedBlockList(options.blockList);
}
Object.setPrototypeOf(Socket.prototype, Duplex.prototype);
Object.setPrototypeOf(Socket, Duplex);

function checkedBlockList(list) {
  if (!require('internal/blocklist').BlockList.isBlockList(list)) throw new ERR_INVALID_ARG_TYPE('options.blockList', 'net.BlockList', list);
  return list;
}
function onReadableStreamEnd() { if (!this.allowHalfOpen) this.write = writeAfterFIN; }
function writeAfterFIN(chunk, encoding, cb) {
  if (!this.writableEnded) return Duplex.prototype.write.call(this, chunk, encoding, cb);
  if (typeof encoding === 'function') { cb = encoding; encoding = null; }
  const er = genericNodeError('This socket has been ended by the other party', { code: 'EPIPE' });
  if (typeof cb === 'function') nextTick(cb, er);
  this.destroy(er);
  return false;
}

function stopReading(self) {
  if (self[kForeign] && self._handle) self._handle.reading = false;
  self._handle?.readStop();
}
function onread(self, nread, buf) {
  self._unrefTimer();
  if (nread > 0 && !self.destroyed) {
    if (self[kBufferCb]) {
      let ok = self[kBufferCb](nread, buf) !== false;
      if (self[kBufferGen]) {
        const next = self[kBufferGen]();
        if (isUint8Array(next)) { self[kBuffer] = next; if (self._handle) self._handle.userBuffer = next; }
      }
      if (isUint8Array(self[kBuffer]) && self[kBuffer].buffer.detached) ok = false; // moved away: there is no place to read to
      if (!ok) stopReading(self);
      return;
    }
    if (!self.push(buf)) stopReading(self);
    return;
  }
  if (nread === 0) return;
  if (nread !== EOF) { self.destroy(new ErrnoException(nread, 'read')); return; }
  if (self._readableState.endEmitted) {
    if (self._writableState?.finished || !self.writable) self.destroy();
  } else {
    if (!self[kForeign] && self._handle?.readStop) self._handle.readStop();
    if (!self.readable) self.on('end', noop);
    self.push(null);
    self.read(0);
  }
}

Socket.prototype._unrefTimer = function _unrefTimer() {
  for (let s = this; s !== null && s !== undefined; s = s._parent) { const timer = s[kTimeout]; if (timer?._onTimeout) timer.refresh(); }
};

Socket.prototype._final = function(cb) {
  if (this.connecting) { this.once('connect', () => this._final(cb)); return; }
  if (!this._handle) { cb(); return; }
  const done = (status) => {
    void status; // the other side may be gone already
    cb();
  };
  const err = this[kForeign] ? this[kForeign].shutdown(this._handle, done) : this._handle.shutdown(done);
  if (err === 1 || err === -107) cb(); // done at once, or not connected any more
  else if (err !== 0) cb(new ErrnoException(err, 'shutdown'));
};
function onSocketTimeout(socket) { socket._onTimeout(); }
Socket.prototype.setTimeout = function setStreamTimeout(msecs, callback) {
  if (this.destroyed) return this;
  this.timeout = msecs;
  msecs = validateTimeout(msecs);
  // it stays, for the next time
  if (this[kTimeout]) clearTimeout(this[kTimeout]);
  if (msecs === 0) {
    if (callback !== undefined) { validateFunction(callback, 'callback'); this.removeListener('timeout', callback); }
  } else {
    this[kTimeout] = unrefTimeout(this[kTimeout], onSocketTimeout, msecs, this);
    if (callback !== undefined) { validateFunction(callback, 'callback'); this.once('timeout', callback); }
  }
  return this;
};
Socket.prototype._onTimeout = function() {
  debug('_onTimeout');
  const { _handle: handle } = this;
  if (handle && this[kLastQueue] > 0) {
    // Still making progress on a large write.
    const size = handle.writeQueueSize ?? 0;
    if (this[kLastQueue] !== size) { this[kLastQueue] = size; this._unrefTimer(); return; }
  }
  this.emit('timeout');
};
function validateTimeout(ms) {
  validateNumber(ms, 'msecs');
  if (ms < 0 || !Number.isFinite(ms)) throw new (require('internal/errors').codes.ERR_OUT_OF_RANGE)('msecs', 'a non-negative finite number', ms);
  if (ms > 2 ** 31 - 1) {
    process.emitWarning(`${ms} does not fit into a 32-bit signed integer.\nTimer duration was truncated to 2147483647.`, 'TimeoutOverflowWarning');
    return 2 ** 31 - 1;
  }
  return ms;
}
Socket.prototype.setNoDelay = function(enable) {
  enable = Boolean(enable === undefined ? true : enable);
  if (!this._handle) { this[kSetNoDelay] = enable; return this; }
  if (this._handle.setNoDelay && enable !== this[kSetNoDelay]) { this[kSetNoDelay] = enable; this._handle.setNoDelay(enable); }
  return this;
};
Socket.prototype.setKeepAlive = function(enable, initialDelay, interval, count) {
  if (enable !== null && typeof enable === 'object') ({ enable, initialDelay, interval, count } = enable);
  enable = Boolean(enable);
  const seconds = (ms) => Math.trunc(ms / 1000) || 0;
  const now = [seconds(initialDelay), interval === undefined ? undefined : seconds(interval), count];
  const before = [this[kKeepDelay], ...(this[kKeepMore] ?? [undefined, undefined])];
  const changed = enable !== this[kSetKeepAlive] || (enable && now.some((v, i) => v !== before[i]));
  if (this._handle && !(this._handle.setKeepAlive && changed)) return this;
  this[kSetKeepAlive] = enable;
  this[kKeepDelay] = now[0];
  this[kKeepMore] = [now[1], now[2]];
  this._handle?.setKeepAlive(enable, ...now);
  return this;
};
Socket.prototype.setTypeOfService = function(tos) {
  if (Number.isNaN(tos)) throw new ERR_INVALID_ARG_TYPE('tos', 'number', tos);
  validateInt32(tos, 'tos', 0, 255);
  const changed = tos !== this[kTos];
  this[kTos] = tos;
  if (!changed || !this._handle?.setTypeOfService || this.connecting) return this;
  const err = this._handle.setTypeOfService(tos);
  if (err) throw new ErrnoException(err, 'setTypeOfService');
  return this;
};
Socket.prototype.getTypeOfService = function() {
  if (!this._handle?.getTypeOfService || this.connecting) return this[kTos] ?? 0;
  const r = this._handle.getTypeOfService();
  if (r < 0) throw new ErrnoException(r, 'getTypeOfService');
  return r;
};
Socket.prototype.address = function() { return this._getsockname(); };

const getter = (name, get, enumerable = false, configurable = false) => Object.defineProperty(Socket.prototype, name, { __proto__: null, configurable, enumerable, get });
getter('_connecting', function get() { return this.connecting; });
getter('pending', function get() { return !this._handle || this.connecting; }, false, true);
getter('readyState', function get() {
  if (this.connecting) return 'opening';
  if (this.readable && this.writable) return 'open';
  if (this.readable) return 'readOnly';
  return this.writable ? 'writeOnly' : 'closed';
});
getter('bufferSize', function get() { if (this._handle) return this.writableLength; });
Socket.prototype._read = function(n) {
  debug('_read - n', n, 'isConnecting?', this.connecting, 'hasHandle?', Boolean(this._handle));
  if (this.connecting || !this._handle) { debug('_read wait for connection'); this.once('connect', () => this._read()); }
  else if (!this._handle.reading) tryReadStart(this);
};
Socket.prototype.end = function(data, encoding, callback) { Duplex.prototype.end.call(this, data, encoding, callback); return this; };
Socket.prototype.resetAndDestroy = function() {
  if (this._handle) {
    if (this._handle.kind !== 'tcp') throw new ERR_INVALID_HANDLE_TYPE();
    if (this.connecting) this.once('connect', () => this._reset());
    else this._reset();
  } else this.destroy(new ERR_SOCKET_CLOSED());
  return this;
};
Socket.prototype.pause = function() {
  if (this[kBuffer] && !this.connecting && this._handle?.reading) { this._handle.readStop(); if (this.destroyed) return this; }
  return Duplex.prototype.pause.call(this);
};
Socket.prototype.resume = function() {
  if (this[kBuffer] && !this.connecting && this._handle && !this._handle.reading) {
    tryReadStart(this);
  }
  return Duplex.prototype.resume.call(this);
};
Socket.prototype.read = function(n) {
  if (this[kBuffer] && !this.connecting && this._handle && !this._handle.reading) tryReadStart(this);
  return Duplex.prototype.read.call(this, n);
};
Socket.prototype.destroySoon = function() {
  if (this.writable) this.end();
  if (this.writableFinished) this.destroy();
  else this.once('finish', this.destroy);
};
Socket.prototype._destroy = function(exception, cb) {
  debug('destroy');
  this.connecting = false;
  for (let s = this; s !== null && s !== undefined; s = s._parent) clearTimeout(s[kTimeout]);
  debug('close');
  if (this._handle) {
    debug('close handle');
    const isException = Boolean(exception);
    this[kBytesRead] = this._handle.bytesRead;
    this[kBytesWritten] = this._handle.bytesWritten;
    const closed = () => { debug('emit close'); if (this._closeAfterHandlingError && this._handle) { this._handle.onread = noop; this._handle = null; this._sockname = null; } this.emit('close', isException); };
    if (this.resetAndClosing) {
      this.resetAndClosing = false;
      const err = this._handle.reset(closed);
      if (err) this.emit('error', new ErrnoException(err, 'reset'));
    } else if (this._closeAfterHandlingError) {
      // The error event comes first, then the handle closes.
      queueMicrotask(() => this._handle?.close(closed));
    } else this._handle.close(closed);
    if (!this._closeAfterHandlingError) { this._handle.onread = noop; this._handle = null; this._sockname = null; }
    cb(exception);
  } else {
    cb(exception);
    nextTick(emitCloseNT, this);
  }
  if (this._server) {
    debug('has server');
    this._server._connections--;
    this._server._emitCloseIfDrained?.();
  }
};
Socket.prototype._reset = function() { this.resetAndClosing = true; return this.destroy(); };

Socket.prototype._getpeername = function() {
  if (!this._handle?.getpeername || this.connecting) return this._peername || {};
  if (!this._peername) {
    const out = {}, r = this._handle.getpeername(out);
    if (r < 0 || out.path !== undefined) return {};
    this._peername = out;
  }
  return this._peername;
};
getter('bytesRead', function bytesRead() { return this._handle ? this._handle.bytesRead : this[kBytesRead]; }, true);

function tryReadStart(socket) {
  debug('Socket._handle.readStart');
  if (socket[kForeign]) socket._handle.reading = true;
  const err = socket._handle.readStart();
  if (err) socket.destroy(new ErrnoException(err, 'read'));
}
getter('remoteAddress', function remoteAddress() { return this._getpeername().address; }, true);
getter('remoteFamily', function remoteFamily() { return this._getpeername().family; }, true);
getter('remotePort', function remotePort() { return this._getpeername().port; }, true);
Socket.prototype._getsockname = function() {
  if (this[kBoundPath] !== undefined) return { address: this[kBoundPath] };
  if (!this._handle?.getsockname) return {};
  if (!this._sockname) {
    const out = {}, r = this._handle.getsockname(out);
    if (r < 0 || out.path !== undefined) return {};
    this._sockname = out;
  }
  return this._sockname;
};
getter('localAddress', function localAddress() { return this._getsockname().address; }, true);
getter('localPort', function localPort() { return this._getsockname().port; }, true);
getter('localFamily', function localFamily() { return this._getsockname().family; }, true);
Socket.prototype._writeGeneric = function(writev, data, encoding, cb) {
  if (this.connecting) {
    this._pendingData = data;
    this._pendingEncoding = encoding;
    const onClose = () => cb(new ERR_SOCKET_CLOSED_BEFORE_CONNECTION());
    this.once('connect', () => { this.off('close', onClose); this._writeGeneric(writev, data, encoding, cb); });
    this.once('close', onClose);
    return;
  }
  this._pendingData = null;
  this._pendingEncoding = '';
  if (!this._handle) { cb(new ERR_SOCKET_CLOSED()); return; }
  this._unrefTimer();
  const done = (status, detail) => {
    if (this.destroyed) { cb(status < 0 && status !== -125 ? new ErrnoException(status, 'write') : null); return; }
    if (status < 0) { const er = new ErrnoException(status, 'write', detail); if (cb) cb(er); else this.destroy(er); return; }
    this._unrefTimer();
    cb();
  };
  const latin1 = encoding === 'latin1', before = this._handle.bytesWritten;
  let r;
  if (this[kForeign]) r = this[kForeign].write(this._handle, writev, data, encoding, done);
  else if (writev && this._handle.writeParts !== undefined) r = this._handle.writeParts(partsOf(data), done);
  else if (typeof data === 'string' && (latin1 || encoding === 'utf8') && this._handle.writeText !== undefined) r = this._handle.writeText(data, latin1, done);
  else r = this._handle.write(writev ? Buffer.concat(data.map((c) => toBytes(c.chunk, c.encoding))) : toBytes(data, encoding), done);
  if (r === true) { this[kLastQueue] = 0; cb(); } else if (r === false) this[kLastQueue] = this._handle.bytesWritten - before;
  else cb(new ErrnoException(r, 'write'));
};
Socket.prototype._writev = function(chunks, cb) { this._writeGeneric(true, chunks, '', cb); };
function emitCloseNT(s) { s.emit('close', s._hadError || Boolean(s.errored)); }

const toBytes = (chunk, encoding) => (typeof chunk === 'string' ? Buffer.from(chunk, encoding) : chunk);
/** The chunks of _writev() for writeParts() of the handle. */
function partsOf(chunks) {
  const list = [];
  for (let i = 0; i < chunks.length; i++) {
    const { chunk, encoding } = chunks[i];
    if (typeof chunk !== 'string' || encoding === 'utf8') { list.push(chunk); list.push(0); } else if (encoding === 'latin1') { list.push(chunk); list.push(1); } else { list.push(Buffer.from(chunk, encoding)); list.push(0); }
  }
  return list;
}
Socket.prototype._write = function(data, encoding, cb) { this._writeGeneric(false, data, encoding, cb); };
getter('_bytesDispatched', function _bytesDispatched() { return this._handle ? this._handle.bytesWritten : this[kBytesWritten]; }, true);
getter('bytesWritten', function bytesWritten() {
  let bytes = this._bytesDispatched;
  if (!this._writableState) return undefined;
  for (const el of this.writableBuffer) bytes += el.chunk instanceof Uint8Array ? el.chunk.length : Buffer.byteLength(el.chunk, el.encoding);
  if (this._pendingData) {
    if (Array.isArray(this._pendingData)) for (const c of this._pendingData) bytes += c instanceof Uint8Array ? c.length : c.chunk instanceof Uint8Array ? c.chunk.length : Buffer.byteLength(c.chunk, c.encoding);
    else bytes += this._pendingData instanceof Uint8Array ? this._pendingData.length : Buffer.byteLength(this._pendingData, this._pendingEncoding);
  }
  return bytes;
}, true);

Socket.prototype.connect = function(...args) {
  const norm = Array.isArray(args[0]) && args[0][normalized] ? args[0] : normalizeArgs(args);
  const options = norm[0], cb = norm[1];
  if (cb !== null) this.once('connect', cb);
  if (clientChannel.hasSubscribers) clientChannel.publish({ socket: this });
  if (this._parent?.connecting) return this;
  if (options.port === undefined && options.path == null) throw new ERR_MISSING_ARGS(['options', 'port', 'path']);
  if (this.write !== Socket.prototype.write) this.write = Socket.prototype.write;
  if (this.destroyed || this._handle?.closed) { this._handle = null; this._peername = undefined; this._sockname = undefined; }
  const { path } = options;
  if (path) validateString(path, 'options.path');
  this._undestroy();
  this._handle ??= new StreamHandle(-1, path ? 'pipe' : 'tcp');
  initSocketHandle(this);
  this._unrefTimer();
  this.connecting = true;
  if (path) {
    this._host = null;
    const addr = unixAddr(path);
    if (typeof addr === 'number') { this.destroy(exceptionWithHostPort(addr, 'connect', path, undefined, 'undefined:undefined')); return this; }
    startConnect(this, 1, path);
  } else lookupAndConnect(this, options);
  return this;
};
Socket.prototype.ref = function() { if (!this._handle) { this.once('connect', this.ref); return this; } this._handle.ref?.(); return this; };

// ---- connecting

function connect(...args) {
  const norm = normalizeArgs(args);
  debug('createConnection', norm);
  const options = norm[0];
  const socket = new Socket(options);
  if (options.timeout) socket.setTimeout(options.timeout);
  return socket.connect(norm);
}

Socket.prototype.unref = function() { if (!this._handle) { this.once('connect', this.unref); return this; } this._handle.unref?.(); return this; };

/** Has the handle connect, which may be one that a library has changed. `done` is called with the status and the handle; returns 0 or an errno. */
function dial(handle, family, address, port, done) {
  const req = { oncomplete: done, address, port, addressType: family };
  return (family === 1 ? handle.connect(req, address) : family === 6 ? handle.connect6(req, address, port) : handle.connect(req, address, port)) ?? 0;
}
/** `local` is what to bind first, and `blockList` what may not be reached. */
function startConnect(self, family, address, port, local, blockList) {
  if (self.destroyed || !self.connecting) return;
  if (!permission.allows('net', address) && !permission.audit) { const ex = notPermitted(address, port); nextTick(() => self.destroy(ex)); return; }
  if (local) {
    const err = prepare(self._handle, family, local);
    if (err) { const ex = exceptionWithHostPort(err, 'bind', self._localHost, self._localPort); nextTick(() => self.destroy(ex)); return; }
  }
  if (family !== 1) { self.emit('connectionAttempt', address, port, family); if (self.destroyed || !self.connecting) return; }
  if (blockList?.check(address, `ipv${family}`)) { self.destroy(new (require('internal/errors').codes.ERR_IP_BLOCKED)(address)); return; }
  self._unrefTimer();
  const details = () => { const s = self._handle && self._getsockname(); return s?.address ? `${s.address}:${s.port}` : undefined; };
  if (family === 1) debug('pipe', address); else debug('connect: attempting to connect to %s:%d (addressType: %d)', address, port, family);
  const handle = self._handle;
  const err = dial(handle, family, address, port, (status) => afterConnect(self, handle, status, address, port, Boolean(local && self._localPort)));
  if (err) {
    const ex = exceptionWithHostPort(err, 'connect', address, port, details());
    nextTick(() => self.destroy(ex));
  } else observeConnect(self, family, address, port);
}
/** The error of a connection the permission model forbids. */
function notPermitted(address, port) {
  const { message, code } = permission.denied('net', address);
  const err = new Error(`connect ${code} ${message}`);
  return Object.assign(err, { code, syscall: 'connect', address, port });
}
/** Starts the performance entry of a TCP connection; afterConnect() ends it. */
function observeConnect(self, family, host, port) {
  if (tracing.on) traceBegin(self, kTrace, 'node.net.native', 'connect', port === undefined ? { path_type: 'file', pipe_path: host } : { ip: host, port });
  if (port !== undefined && hasObserver('net')) startPerf(self, kConnectEntry, { type: 'net', name: 'connect', detail: { host, port } });
}

function afterConnect(self, handle, status, address, port, local = false) {
  debug('afterConnect');
  if (self[kTrace]) traceEnd(self, kTrace, { status });
  if (self.destroyed) return;
  self.connecting = false;
  self._sockname = null;
  if (status === 0) {
    if (self[kSetNoDelay]) handle.setNoDelay(true);
    if (self[kSetKeepAlive]) handle.setKeepAlive(true, self[kKeepDelay], ...(self[kKeepMore] ?? []));
    if (self[kTos] !== undefined) { const err = handle.setTypeOfService(self[kTos]); if (err) self.emit('error', new ErrnoException(err, 'setTypeOfService')); }
    self.emit('connect');
    self.emit('ready');
    if (self.readable && !self.isPaused()) self.read(0);
    stopPerf(self, kConnectEntry);
  } else {
    let details;
    if (local) details = `${self._localHost}:${self._localPort}`; // only when both were asked for
    const ex = exceptionWithHostPort(status, 'connect', address, port, details);
    if (local) { ex.localAddress = self._localHost; ex.localPort = self._localPort; }
    self.emit('connectionAttemptFailed', address, port, port === undefined ? undefined : isIP(address), ex);
    self.destroy(ex);
  }
}

function lookupAndConnect(self, options) {
  const { localAddress, localPort } = options;
  const host = options.host || 'localhost';
  let { port, autoSelectFamilyAttemptTimeout, autoSelectFamily } = options;
  validateString(host, 'options.host');
  if (host.includes('\0')) throw new ERR_INVALID_ARG_VALUE('options.host', host, 'must be a string without null bytes');
  if (self[kBound]) {
    if (localAddress !== undefined || localPort !== undefined) throw new ERR_INVALID_ARG_VALUE('options', options, 'localAddress and localPort cannot be used with an adopted bound socket');
    autoSelectFamily = false;
  }
  if (localAddress && !isIP(localAddress)) throw new ERR_INVALID_IP_ADDRESS(localAddress);
  if (localPort) validateNumber(localPort, 'options.localPort');
  if (port !== undefined) {
    if (typeof port !== 'number' && typeof port !== 'string') throw new ERR_INVALID_ARG_TYPE('options.port', ['number', 'string'], port);
    validatePort(port);
  }
  port |= 0;
  if (autoSelectFamily != null) validateBoolean(autoSelectFamily, 'options.autoSelectFamily'); else autoSelectFamily = getDefaultAutoSelectFamily();
  if (autoSelectFamilyAttemptTimeout != null) { validateInt32(autoSelectFamilyAttemptTimeout, 'options.autoSelectFamilyAttemptTimeout', 1); autoSelectFamilyAttemptTimeout = Math.max(autoSelectFamilyAttemptTimeout, 10); } else autoSelectFamilyAttemptTimeout = getDefaultAutoSelectFamilyAttemptTimeout();

  const bindLocal = (family) => {
    if (!localAddress && !localPort) return undefined;
    self._localHost = localAddress || (family === 6 ? '::' : '0.0.0.0');
    self._localPort = localPort || 0;
    return inetAddr(self._localHost, self._localPort, family);
  };
  const { blockList } = options;
  const literal = isIP(host);
  self._host = host;
  const asId = self[async_id_symbol];
  if (literal) {
    const go = () => {
      if (self.connecting) startConnect(self, literal, host, port, bindLocal(literal), blockList);
    };
    // A bound socket connects at once, so that its concrete source address can be seen.
    if (self[kBound]) go(); else defaultTriggerAsyncIdScope(asId, nextTick, go);
    return;
  }
  if (options.lookup != null) validateFunction(options.lookup, 'options.lookup');
  const dns = require('dns');
  const dnsopts = { family: socketToDnsFamily(options.family), hints: options.hints || 0 };
  if (dnsopts.family !== 4 && dnsopts.family !== 6 && dnsopts.hints === 0) dnsopts.hints = dns.ADDRCONFIG;
  debug('connect: find host', host);
  debug('connect: dns options', dnsopts);
  const lookup = options.lookup || dns.lookup;
  if (autoSelectFamily && dnsopts.family !== 4 && dnsopts.family !== 6 && !localAddress) {
    dnsopts.all = true;
    defaultTriggerAsyncIdScope(asId, lookup, host, dnsopts, function emitLookup(err, addresses) {
      if (!self.connecting) return;
      if (err) { self.emit('lookup', err, undefined, undefined, host); nextTick(() => self.destroy(err)); return; }
      const valid = [];
      let next4 = true, first;
      const v4 = [], v6 = [];
      for (const { address, family } of addresses) {
        if (!self.connecting) return; // destroyed by a listener
        const f = isIP(address);
        self.emit('lookup', err, address, family, host);
        if (f && (family === 4 || family === 6)) {
          first ??= f;
          const list = f === 4 ? v4 : v6;
          if (!list.some((each) => each.address === address)) list.push({ address, family: f }); // each is tried once
        }
      }
      if (first === undefined) {
        const { address, family } = addresses[0] ?? {};
        const bad = !isIP(address) ? new ERR_INVALID_IP_ADDRESS(address) : new ERR_INVALID_ADDRESS_FAMILY(family, options.host, options.port);
        nextTick(() => self.destroy(bad));
        return;
      }
      next4 = first === 4;
      while (v4.length || v6.length) { const from = (next4 && v4.length) || !v6.length ? v4 : v6; valid.push(from.shift()); next4 = !next4; }
      self._unrefTimer();
      if (valid.length === 1) {
        const { address, family } = valid[0];
        startConnect(self, family, address, port, bindLocal(family), blockList);
        return;
      }
      connectMultiple(self, valid, port, autoSelectFamilyAttemptTimeout, options, bindLocal);
    });
    return;
  }
  defaultTriggerAsyncIdScope(asId, lookup, host, dnsopts, function emitLookup(err, ip, addressType) {
    self.emit('lookup', err, ip, addressType, host);
    if (!self.connecting) return;
    if (err) { nextTick(() => self.destroy(err)); return; }
    const family = typeof ip === 'string' ? isIP(ip) : 0;
    if (!family) { nextTick(() => self.destroy(new ERR_INVALID_IP_ADDRESS(ip))); return; }
    if (addressType !== 4 && addressType !== 6 && addressType !== 'IPv4' && addressType !== 'IPv6') { nextTick(() => self.destroy(new ERR_INVALID_ADDRESS_FAMILY(addressType, options.host, options.port))); return; }
    self._unrefTimer();
    startConnect(self, family, ip, port, bindLocal(family), blockList);
  });
}
const socketToDnsFamily = (family) => (family === 'IPv4' ? 4 : family === 'IPv6' ? 6 : family);

/** Tries addresses one after another, moving on after `timeout` ms or a failure. */
function connectMultiple(self, addresses, port, timeout, options, bindLocal) {
  debug('connect/multiple: will try the following addresses', addresses);
  const errors = [];
  self.autoSelectFamilyAttemptedAddresses = [];
  const attempt = (i) => {
    if (!self.connecting || self.destroyed || options.signal?.aborted) return;
    if (i >= addresses.length) {
      self.destroy(require('internal/errors').aggregate(errors));
      return;
    }
    const { address, family } = addresses[i];
    self._unrefTimer();
    let timer;
    if (i > 0) { const next = new StreamHandle(-1, 'tcp'); if (self[kReinitializeHandle]) self[kReinitializeHandle](next); else self._handle = next; if (self.unrefBeforeConnect) self._handle.unref(); attachHandle(self); }
    const handle = self._handle;
    const local = bindLocal(family), refused = local && prepare(handle, family, local);
    if (refused) { errors.push(exceptionWithHostPort(refused, 'bind', self._localHost, self._localPort)); attempt(i + 1); return; }
    if (options.blockList?.check(address, `ipv${family}`)) {
      const ex = new (require('internal/errors').codes.ERR_IP_BLOCKED)(address);
      errors.push(ex);
      self.emit('connectionAttemptFailed', address, port, family, ex);
      attempt(i + 1);
      return;
    }
    self.autoSelectFamilyAttemptedAddresses.push(`${address}:${port}`);
    self.emit('connectionAttempt', address, port, family);
    if (self.destroyed || !self.connecting) return;
    if (!permission.allows('net', address) && !permission.audit) {
      const ex = notPermitted(address, port);
      errors.push(ex);
      self.emit('connectionAttemptFailed', address, port, family, ex);
      attempt(i + 1);
      return;
    }
    debug('connect/multiple: attempting to connect to %s:%d (addressType: %d)', address, port, family);
    const err = dial(handle, family, address, port, (status) => {
      debug('connect/multiple: connection attempt to %s:%s completed with status %s', address, port, status);
      clearTimeout(timer);
      self.removeListener('close', abandon);
      if (self.destroyed || !self.connecting) return;
      if (status === 0) {
        // unless it is another's by now, like that of a TLSSocket
        if (self._handle !== handle) { self._handle = handle; attachHandle(self); } // without _undestroy(), which would forget an end() from before
        afterConnect(self, handle, 0, address, port);
        return;
      }
      if (status === -125) return;
      const ex = exceptionWithHostPort(status, 'connect', address, port, local && self._localPort ? `${self._localHost}:${self._localPort}` : undefined);
      errors.push(ex);
      handle.close();
      self.emit('connectionAttemptFailed', address, port, family, ex);
      attempt(i + 1);
    });
    if (!err) observeConnect(self, family, address, port);
    else {
      const ex = exceptionWithHostPort(err, 'connect', address, port);
      errors.push(ex);
      self.emit('connectionAttemptFailed', address, port, family, ex);
      attempt(i + 1);
      return;
    }
    const abandon = () => { clearTimeout(timer); handle.close(); };
    self.once('close', abandon);
    if (i < addresses.length - 1) {
      debug('connect/multiple: setting the attempt timeout to %d ms', timeout);
      timer = setTimeout(() => {
        debug('connect/multiple: connection to %s:%s timed out', address, port);
        const ex = new ERR_SOCKET_CONNECTION_TIMEOUT();
        errors.push(ex);
        self.emit('connectionAttemptTimeout', address, port, family);
        handle.close();
        attempt(i + 1);
      }, timeout);
    }
  };
  attempt(0);
}

// ---- moving to other threads and processes

function movable(owner, handle, name, ok) {
  if (!(handle instanceof Handle) || handle.kind !== 'tcp' || !ok) throw new ERR_WORKER_HANDLE_NOT_TRANSFERABLE(name);
  return { handle: new (require('internal/worker/messaging').FdBox)(handle.detach()) };
}
const takeFd = (data, name) => { const fd = data?.handle?.take?.(); if (typeof fd !== 'number') throw new ERR_WORKER_HANDLE_NOT_TRANSFERABLE(name); return fd; };
Socket.prototype[kTransferList] = function() { return []; };
Socket.prototype[kTransfer] = function() {
  const handle = this._handle;
  const untouched = !this.destroyed && !this.connecting && !(this.bytesRead > 0) && !(this.bytesWritten > 0) && !this.readableLength && !this.writableLength && this.readableEncoding == null;
  const data = { allowHalfOpen: this.allowHalfOpen, ...movable(this, handle, 'net.Socket', untouched) };
  this._handle = null;
  this.destroy();
  return { data, deserializeInfo: 'net:Socket' };
};
Socket.prototype[kDeserialize] = function(data) {
  this._handle = new StreamHandle(takeFd(data, 'net.Socket'), 'tcp');
  this.allowHalfOpen = Boolean(data.allowHalfOpen);
  initSocketHandle(this);
  this.readable = this.writable = true;
};

let consume; // takes what a BoundSocket has
const kShell = Symbol('kBoundSocketDeserialize'), kBound = Symbol('kBoundSource'), kBoundPath = Symbol('kBoundPath');
/** A socket that is bound but neither listens nor connects yet; a Server or Socket adopts it. */
class BoundSocket {
  #fd = -1; #address = {}; #path; #file;
  static { consume = (bound) => bound.#consume(); }
  constructor(options = {}) {
    markTransferMode(this, false, true);
    if (options === kShell) return;
    validateObject(options, 'options');
    const { path, port, ipv6Only = false, reusePort = false } = options;
    let { host } = options;
    let handle;
    if (path !== undefined) {
      if (host !== undefined || port !== undefined || options.ipv6Only !== undefined || options.reusePort !== undefined) throw new ERR_INVALID_ARG_VALUE('options', options, 'path is mutually exclusive with host, port, ipv6Only, and reusePort');
      validateString(path, 'options.path');
      permission.check('net', path);
      handle = bindToPath(path);
      if (typeof handle === 'number') throw new ErrnoException(handle, 'bind');
      this.#path = path;
      this.#file = fileOf(handle);
    } else {
      const wanted = validatePort(port ?? 0, 'options.port');
      validateBoolean(ipv6Only, 'options.ipv6Only');
      validateBoolean(reusePort, 'options.reusePort');
      if (host == null) host = ipv6Only ? '::' : '0.0.0.0';
      else {
        validateString(host, 'options.host');
        if (isIP(host) === 0) throw new ERR_INVALID_ARG_VALUE('options.host', host, 'must be a numeric IP address; net.BoundSocket does not perform DNS resolution');
      }
      permission.check('net', '');
      handle = bindTo(inetAddr(host, wanted, isIP(host)), isIP(host), { ipv6Only, reusePort });
      if (typeof handle === 'number') throw exceptionWithHostPort(handle, 'bind', host, wanted);
      this.#address = handle.getsockname();
    }
    this.#fd = handle.detach();
  }
  #own() { if (this.#fd < 0) throw new ERR_SOCKET_HANDLE_ADOPTED(); return this.#fd; }
  address() { this.#own(); return this.#path ?? this.#address; }
  fd() { return this.#own(); }
  close() { const fd = this.#own(); removeFile(this.#file); sys.close(fd); this.#fd = -1; }
  [Symbol.dispose]() { if (this.#fd >= 0) this.close(); }
  get isPipe() { return this.#path !== undefined; }
  #consume() { const fd = this.#own(); this.#fd = -1; return { fd, kind: this.#path !== undefined ? 'pipe' : 'tcp', path: this.#path, file: this.#file, family: isIP(this.#address.address) }; }
  #movable() { if (this.#fd < 0 || this.isPipe) throw new ERR_WORKER_HANDLE_NOT_TRANSFERABLE('net.BoundSocket'); }
  [kTransferList]() { this.#movable(); return []; }
  [kTransfer]() { this.#movable(); return { data: { handle: new (require('internal/worker/messaging').FdBox)(this.#consume().fd) }, deserializeInfo: 'net:_TransferredBoundSocket' }; }
  [kDeserialize](data) {
    this.#fd = takeFd(data, 'net.BoundSocket');
    this.#address = address(sys.sock(5, this.#fd));
  }
}
function _TransferredBoundSocket() { return new BoundSocket(kShell); }
_TransferredBoundSocket.prototype = BoundSocket.prototype;

// ---- servers

function Server(options, connectionListener) {
  if (!(this instanceof Server)) return new Server(options, connectionListener);
  EventEmitter.call(this);
  if (typeof options === 'function') {
    connectionListener = options;
    options = {};
    this.on('connection', connectionListener);
  } else if (options == null || typeof options === 'object') {
    options = { ...options };
    if (typeof connectionListener === 'function') this.on('connection', connectionListener);
  } else throw new ERR_INVALID_ARG_TYPE('options', 'Object', options);
  if (options.keepAliveInitialDelay !== undefined) {
    validateNumber(options.keepAliveInitialDelay, 'options.keepAliveInitialDelay');
    if (options.keepAliveInitialDelay < 0) options.keepAliveInitialDelay = 0;
  }
  if (options.highWaterMark !== undefined) {
    validateNumber(options.highWaterMark, 'options.highWaterMark');
    if (options.highWaterMark < 0) options.highWaterMark = require('stream').getDefaultHighWaterMark();
  }
  markTransferMode(this, false, true);
  this._connections = 0;
  this._handle = null;
  this._usingWorkers = false;
  this._workers = [];
  this._unref = false;
  this._listeningId = 1;
  this.allowHalfOpen = options.allowHalfOpen || false;
  this.pauseOnConnect = Boolean(options.pauseOnConnect);
  this.noDelay = Boolean(options.noDelay);
  this.keepAlive = Boolean(options.keepAlive);
  this.keepAliveInitialDelay = Math.trunc((options.keepAliveInitialDelay ?? 0) / 1000);
  this.highWaterMark = options.highWaterMark ?? require('stream').getDefaultHighWaterMark();
  if (options.blockList) this.blockList = checkedBlockList(options.blockList);
}
Object.setPrototypeOf(Server.prototype, EventEmitter.prototype);
Object.setPrototypeOf(Server, EventEmitter);
Server.prototype[kTransferList] = function() { return []; };
Server.prototype[kTransfer] = function() {
  const { allowHalfOpen, pauseOnConnect, noDelay, keepAlive, highWaterMark, blockList } = this;
  const data = { allowHalfOpen, pauseOnConnect, noDelay, keepAlive, highWaterMark, blockList, keepAliveInitialDelay: this.keepAliveInitialDelay * 1000, ...movable(this, this._handle, 'net.Server', true) };
  this._handle = null;
  return { data, deserializeInfo: 'net:Server' };
};
Server.prototype[kDeserialize] = function(data) {
  const { handle, keepAliveInitialDelay, blockList, ...options } = data ?? {};
  const fd = takeFd({ handle }, 'net.Server');
  Object.assign(this, options);
  this.keepAliveInitialDelay = Math.trunc(keepAliveInitialDelay / 1000);
  if (blockList) this.blockList = blockList;
  this.listen(new ListenHandle(fd, 'tcp'));
};

/** Binds a listening handle; `addressType` is 4, 6 or, for a local path, -1. Returns it or an errno. */
function createServerHandle(address, port, addressType, fd, flags) {
  permission.check('net', addressType === -1 && address ? address : '');
  if (typeof fd === 'number' && fd >= 0) {
    const kind = handleKind(fd);
    if ((kind !== 'tcp' && kind !== 'pipe') || (sys.stat(2, fd)[1] & 0o170000) !== 0o140000) return -22;
    if (loop.pollers.has(fd)) return EEXIST;
    sys.nonblock(fd, true);
    return new ListenHandle(fd, kind);
  }
  if (port === -1 && addressType === -1) {
    return bindToPath(address);
  }
  debug('bind to', address || 'any');
  if (!address) {
    // No address given: every interface, IPv6 and IPv4 when possible.
    const handle = bindTo(inetAddr('::', port, 6), 6, flags ?? undefined);
    if (typeof handle !== 'number') return handle;
    address = '0.0.0.0'; addressType = 4;
  }
  return bindTo(inetAddr(address, port, addressType === 6 ? 6 : 4), addressType === 6 ? 6 : 4, flags ?? undefined);
}

Server.prototype._listen2 = function setupListenHandle(address, port, addressType, backlog, fd, flags) {
  debug('setupListenHandle', address, port, addressType, backlog, fd);
  debug(this._handle ? 'setupListenHandle: have a handle already' : 'setupListenHandle: create a handle');
  const failed = (err) => (typeof fd === 'number' ? listenException(err, null, null) : listenException(err, address || '::', port));
  if (!this._handle) {
    const handle = createServerHandle(address, port, addressType, fd, flags);
    if (typeof handle === 'number') { listenFailed(this, failed(handle)); return; }
    this._handle = handle;
    if (!address && typeof fd !== 'number') { address = '::'; addressType = 6; }
  }
  const handle = this._handle;
  handle[kOwner] = this;
  handle.onconnection = (err, client) => onconnection(this, err, client);
  const err = handle.listen(backlog || 511);
  if (err) {
    const ex = failed(err);
    handle.close();
    this._handle = null;
    listenFailed(this, ex);
    return;
  }
  if (listenChannel.asyncEnd.hasSubscribers) listenChannel.asyncEnd.publish({ server: this });
  this._connectionKey = `${addressType}:${address}:${port}`;
  if (this._unref) this.unref();
  const listening = function emitListeningNT(self) { if (self._handle) self.emit('listening'); };
  if (handle.getAsyncId) defaultTriggerAsyncIdScope(handle.getAsyncId(), nextTick, listening, this); else nextTick(listening, this);
};

/** Listens here, or, in a cluster worker, through the primary process. */
function listenInCluster(server, address, port, addressType, backlog, fd, exclusive, flags, more) {
  const cluster = require('cluster');
  if (cluster.isPrimary || exclusive) { server._listen2(address, port, addressType, backlog, fd, flags); return; }
  const id = server._listeningId;
  cluster._getServer(server, { address, port, addressType, fd, flags, backlog, ...more }, (err, handle) => {
    if (id !== server._listeningId) { handle?.close(); return; }
    if (err) {
      const ex = exceptionWithHostPort(err, 'bind', address, port);
      if (listenChannel.error.hasSubscribers) listenChannel.error.publish({ server, error: ex });
      server.emit('error', ex);
      return;
    }
    server._handle?.close();
    server._handle = handle;
    server._listen2(address, port, addressType, backlog, fd, flags);
  });
}
/** What listening failed with, in the words of libuv. */
function listenException(errno, address, port) {
  const { code, message } = uvException(errno, 'listen');
  const e = new Error(`listen ${message.replace(/, listen$/, '')}${port > 0 ? ` ${address}:${port}` : address ? ` ${address}` : ''}`);
  return Object.assign(e, { code, errno, syscall: 'listen', address }, port ? { port } : {});
}
function listenFailed(server, error) {
  if (listenChannel.error.hasSubscribers) listenChannel.error.publish({ server, error });
  nextTick(emitErrorNT, server, error);
}
function emitErrorNT(server, err) { server.emit('error', err); }

Server.prototype.listen = function(...args) {
  const norm = normalizeArgs(args);
  let options = norm[0];
  const cb = norm[1];
  if (this._handle) throw new ERR_SERVER_ALREADY_LISTEN();
  if (listenChannel.hasSubscribers) listenChannel.asyncStart.publish({ server: this, options });
  if (cb !== null) this.once('listening', cb);
  const backlogFromArgs = toBacklog(args.length > 1 && args[1]) || toBacklog(args.length > 2 && args[2]);
  this._listeningId++;
  const bound = options instanceof BoundSocket ? options : options.handle instanceof BoundSocket ? options.handle : null;
  if (bound !== null) {
    const { fd, kind, path, file } = consume(bound);
    ownFile(this._handle = new ListenHandle(fd, kind), file);
    if (path !== undefined) this._pipeName = path;
    listenInCluster(this, null, -1, -1, backlogFromArgs, undefined, true);
    return this;
  }
  options = options._handle || options.handle || options;
  const flags = { ipv6Only: options.ipv6Only, reusePort: options.reusePort };
  if (options instanceof Handle) {
    this._handle = options;
    listenInCluster(this, null, -1, -1, backlogFromArgs, undefined, true);
    return this;
  }
  if (options.signal !== undefined) addServerAbortSignal(this, options.signal);
  if (typeof options.fd === 'number' && options.fd >= 0) {
    listenInCluster(this, null, null, null, backlogFromArgs, options.fd);
    return this;
  }
  if (args.length === 0 || typeof args[0] === 'function' || (options.port === undefined && 'port' in options) || options.port === null) options.port = 0; // which the caller sees, as in Node
  if (typeof options.port === 'number' || typeof options.port === 'string') {
    validatePort(options.port, 'options.port');
    const backlog = options.backlog || backlogFromArgs;
    const port = options.port | 0;
    if (options.reusePort === true) options.exclusive = true;
    if (options.host) {
      const family = isIP(options.host);
      if (family) listenInCluster(this, options.host, port, family, backlog, undefined, options.exclusive, flags);
      else {
        const id = this._listeningId;
        require('dns').lookup(options.host, { all: true }, (err, addresses) => {
          if (id !== this._listeningId) return; // closed meanwhile
          if (err) { this.emit('error', err); return; }
          // A link-local address needs a scope to listen on, so any other is better.
          const { address, family: found } = addresses.find((a) => !isLinkLocal(a.address)) ?? addresses[0] ?? {};
          listenInCluster(this, address, port, found || 4, backlog, undefined, options.exclusive, flags);
        });
      }
    } else listenInCluster(this, null, port, 4, backlog, undefined, options.exclusive, flags);
    return this;
  }
  const { path } = options; // asked once: what is made is what gets its mode
  if (path && isPipeName(path)) {
    if (path[0] === '\0' && (options.readableAll || options.writableAll)) throw new ERR_INVALID_ARG_VALUE('options', options, 'can not set readableAll or writableAllt to true when path is abstract unix socket');
    this._pipeName = path;
    listenInCluster(this, path, -1, -1, options.backlog || backlogFromArgs, undefined, options.exclusive, undefined, { readableAll: options.readableAll, writableAll: options.writableAll });
    if (!this._handle) return this;
    let mode = 0;
    if (options.readableAll === true) mode |= 0o444;
    if (options.writableAll === true) mode |= 0o222;
    if (mode !== 0) sys.pathop(4, path, mode); // no more than was asked for, not even for the owner
    return this;
  }
  if (!('port' in options) && !('path' in options)) throw new ERR_INVALID_ARG_VALUE('options', options, 'must have the property "port" or "path"');
  throw new ERR_INVALID_ARG_VALUE('options', options);
};
const toBacklog = (x) => { x = Number(x); return x >= 0 ? x : false; };
function addServerAbortSignal(server, signal) {
  validateAbortSignal(signal, 'options.signal');
  const onAbort = () => server.close();
  if (signal.aborted) nextTick(onAbort);
  else { signal.addEventListener('abort', onAbort, { once: true }); server.once('close', () => signal.removeEventListener('abort', onAbort)); }
}

const isLinkLocal = (address) => /^fe[89ab][0-9a-f]:/i.test(address);

function onconnection(self, err, clientHandle) {
  debug('onconnection');
  if (err) { self.emit('error', new ErrnoException(err, 'accept')); return; }
  if (self.maxConnections != null && self._connections >= self.maxConnections) {
    const data = clientHandle.kind === 'tcp' ? dropData(clientHandle) : undefined;
    self.emit('drop', data);
    clientHandle.close();
    return;
  }
  if (self.blockList && clientHandle.kind === 'tcp') {
    const peer = {};
    clientHandle.getpeername(peer);
    const address = peer.address;
    const family = isIP(address);
    if (!family || self.blockList.check(address, `ipv${family}`)) { clientHandle.close(); return; } // unknown is refused too
  }
  const socket = new Socket({ handle: clientHandle, allowHalfOpen: self.allowHalfOpen, pauseOnCreate: self.pauseOnConnect, readable: true, writable: true, readableHighWaterMark: self.highWaterMark, writableHighWaterMark: self.highWaterMark });
  if (self.noDelay) { socket[kSetNoDelay] = true; clientHandle.setNoDelay(true); }
  if (self.keepAlive) { socket[kSetKeepAlive] = true; socket[kKeepDelay] = self.keepAliveInitialDelay; clientHandle.setKeepAlive(true, self.keepAliveInitialDelay); }
  self._connections++;
  socket.server = self;
  socket._server = self;
  self.emit('connection', socket);
  if (serverChannel.hasSubscribers) serverChannel.publish({ socket });
}
function dropData(handle) {
  const l = handle.getsockname(), r = handle.getpeername();
  return { localAddress: l.address, localPort: l.port, localFamily: l.family, remoteAddress: r.address, remotePort: r.port, remoteFamily: r.family };
}

Object.defineProperty(Server.prototype, 'listening', { __proto__: null, get() { return Boolean(this._handle); }, configurable: true, enumerable: true });
Server.prototype.address = function() {
  if (this._pipeName && this._handle?.kind !== 'tcp') return this._pipeName; // also of a server that does not listen, as in Node
  if (this._handle?.getsockname) {
    const r = this._handle.getsockname();
    if (typeof r === 'number') throw new ErrnoException(r, 'address');
    return r.path !== undefined ? r.path : r;
  }
  return null;
};
Server.prototype.getConnections = function(cb) {
  const end = (err, count) => { defaultTriggerAsyncIdScope(this._handle?.getAsyncId?.(), nextTick, cb, err, count); };
  if (!this._usingWorkers) { end(null, this._connections); return this; }
  // Processes that were sent connections count theirs.
  let left = this._workers.length, total = this._connections;
  if (left === 0) end(null, total);
  for (const w of this._workers) {
    w.getConnections((err, count) => {
      if (left < 0) return;
      if (err) { left = -1; end(err); return; }
      total += count;
      if (--left === 0) end(null, total);
    });
  }
  return this;
};
Server.prototype.close = function(cb) {
  this._listeningId++;
  if (typeof cb === 'function') {
    if (!this._handle) this.once('close', () => cb(new ERR_SERVER_NOT_RUNNING()));
    else this.once('close', cb);
  }
  if (this._handle) {
    this._handle.close();
    this._handle = null;
  }
  if (this._usingWorkers) {
    let left = this._workers.length;
    this._connections++; // 'close' waits for every process
    const done = () => { if (--left > 0) return; this._connections = 0; this._emitCloseIfDrained(); };
    if (left === 0) done();
    for (const w of [...this._workers]) w.close(done);
  } else this._emitCloseIfDrained();
  return this;
};
Server.prototype._emitCloseIfDrained = function() {
  debug('SERVER _emitCloseIfDrained');
  if (this._handle || this._connections) { debug('SERVER handle? %j   connections? %d', Boolean(this._handle), this._connections); return; }
  nextTick(function emitCloseNT(self) { debug('SERVER: emit close'); self.emit('close'); }, this);
};
Server.prototype._setupWorker = function(sockets) {
  this._usingWorkers = true;
  this._workers.push(sockets);
  sockets.once('exit', () => { this._workers.splice(this._workers.indexOf(sockets), 1); });
};
Server.prototype[Symbol.asyncDispose] = async function() { if (this._handle) await require('util').promisify(this.close).call(this); };
Server.prototype[EventEmitter.captureRejectionSymbol] = function(err, event, sock) { if (event === 'connection') sock.destroy(err); else this.emit('error', err); };
Server.prototype.ref = function() { this._unref = false; this._handle?.ref(); return this; };
Server.prototype.unref = function() { this._unref = true; this._handle?.unref(); return this; };
void inspect; void validateOneOf;

let blocklist;
module.exports = {
  _createServerHandle: createServerHandle, _normalizeArgs: normalizeArgs, _TransferredBoundSocket,
  get BlockList() { blocklist ??= require('internal/blocklist'); return blocklist.BlockList; },
  get SocketAddress() { blocklist ??= require('internal/blocklist'); return blocklist.SocketAddress; },
  BoundSocket,
  connect, createConnection: connect, createServer(options, listener) { return new Server(options, listener); },
  isIP, isIPv4, isIPv6, Server, Socket, Stream: Socket,
  getDefaultAutoSelectFamily,
  setDefaultAutoSelectFamily(value) { validateBoolean(value, 'value'); autoSelectFamilyDefault = value; },
  getDefaultAutoSelectFamilyAttemptTimeout,
  setDefaultAutoSelectFamilyAttemptTimeout(value) { validateInt32(value, 'value', 1); autoSelectFamilyAttemptTimeoutDefault = Math.max(value, 10); },
};
