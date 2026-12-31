'use strict';
// Child processes: starting them, their stdio, and the message channel between Node processes.
const EventEmitter = require('events');
const net = require('net');
const { kOwner } = require('internal/async_hooks');
const loop = require('internal/loop');
const { Handle, StreamHandle, ListenHandle, Pipe, streamHandle, listenHandle, bound } = require('internal/stream_handle');
const {
  codes: { ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_INVALID_HANDLE_TYPE, ERR_INVALID_SYNC_FORK_INPUT, ERR_IPC_CHANNEL_CLOSED, ERR_IPC_DISCONNECTED, ERR_IPC_ONE_PIPE, ERR_IPC_SYNC_FORK, ERR_MISSING_ARGS },
  ErrnoException, errnoName,
} = require('internal/errors');
const { validateArray, validateObject, validateOneOf, validateString } = require('internal/validators');
const { convertToValidSignal } = require('internal/util');
const { isArrayBufferView } = require('util/types');
const permission = require('internal/process/permission');

const { kTransfer, kDeserialize } = require('internal/worker/js_transferable');
const kUsedAsStdio = Symbol('kIsUsedAsStdio'), kPending = Symbol('kPendingMessages');
const ENOENT = -2, ESRCH = -3, EACCES = -13, EINVAL = -22, ENOSYS = -38, EAGAIN = -11, EMFILE = -24, ENFILE = -23, ETIMEDOUT = -110, ENOBUFS = -105;
const signalNames = () => { const { signals } = require('internal/constants').os; return signals; };
function signalName(n) { const s = signalNames(); for (const k of Object.keys(s)) if (s[k] === n) return k; return `${n}`; }

/** Resolves a program name through PATH, as execvp would: a path or a negated errno. */
function findProgram(file, envPairs) {
  if (file.includes('/')) return file;
  const entry = envPairs.find((e) => e.startsWith('PATH='));
  const dirs = (entry === undefined ? '/usr/local/bin:/bin:/usr/bin' : entry.slice(5)).split(':');
  let denied = false;
  for (const dir of dirs) {
    const full = `${dir || '.'}/${file}`;
    const st = sys.stat(0, full);
    if (typeof st === 'number' || (st[1] & 0o170000) === 0o040000) continue;
    if (sys.pathop(3, full, 1) === 0) return full;
    denied = true;
  }
  return denied ? EACCES : ENOENT;
}

const spawnChannel = require('diagnostics_channel').tracingChannel('child_process.spawn');

/** Starts a program; returns its pid or a negated errno. */
function start(options, args, fds) {
  const file = findProgram(options.file, options.envPairs ?? []);
  if (typeof file === 'number') return file;
  return sys.spawn(file, args, options.envPairs ?? [], options.cwd === undefined ? '' : options.cwd, fds, Boolean(options.detached), options.uid ?? undefined, options.gid ?? undefined);
}

/** A running process, watched through a pidfd. */
const ProcessHandle = class Process extends Handle {
  constructor() { super(-1, 'PROCESSWRAP'); this.pid = 0; this.onexit = null; }
  get isLast() { return 4; }
  started(pid) {
    this.pid = pid;
    this.fd = sys.pidfd(pid);
    this.watch(1);
  }
  ready() {
    const r = sys.waitpid(this.pid, true);
    if (r === undefined) return;
    loop.unwatchFd(this.fd);
    this.events = 0;
    this.reaped = true;
    if (typeof r === 'number') this.notify(this.onexit, r, ''); else this.notify(this.onexit, r[0], r[1] === 0 ? '' : signalName(r[1]));
  }
  kill(signal) { return this.pid === 0 || this.reaped ? ESRCH : sys.kill(this.pid, signal); }
};

// ---- stdio

function stdioStringToArray(stdio, channel) {
  const options = [];
  switch (stdio) {
    case 'ignore': case 'overlapped': case 'pipe': options.push(stdio, stdio, stdio); break;
    case 'inherit': options.push(0, 1, 2); break;
    default: throw new ERR_INVALID_ARG_VALUE('stdio', stdio);
  }
  if (channel) options.push(channel);
  return options;
}

const fdOf = (value) => {
  if (typeof value.fd === 'number') return value.fd;
  if (typeof value._handle?.fd === 'number' && value._handle.fd >= 0) return value._handle.fd;
  if (value instanceof Handle) return value.fd;
  return undefined;
};

function getValidStdio(stdio, sync) {
  let ipc, ipcFd;
  if (typeof stdio === 'string') stdio = stdioStringToArray(stdio);
  else if (!Array.isArray(stdio)) throw new ERR_INVALID_ARG_VALUE('stdio', stdio);
  while (stdio.length < 3) stdio.push(undefined);
  const made = [];
  const cleanup = () => { for (const s of made) { sys.close(s[0]); sys.close(s[1]); } };
  let errno;
  const pair = () => { const p = errno ?? sys.socketpair(); if (typeof p === 'number') { errno = p; return [-1, -1]; } made.push(p); return p; };
  stdio = stdio.map((value, i) => {
    if (value == null) value = i < 3 ? 'pipe' : 'ignore';
    if (value === 'ignore') return { type: 'ignore' };
    if (value === 'pipe' || value === 'overlapped' || (typeof value === 'number' && value < 0)) {
      const p = pair();
      return { type: value === 'overlapped' ? 'overlapped' : 'pipe', readable: i === 0, writable: i !== 0, ours: p[0], theirs: p[1], handle: sync ? undefined : streamHandle(p[0], 'pipe') };
    }
    if (value === 'ipc') {
      if (sync || ipc !== undefined) { cleanup(); if (!sync) throw new ERR_IPC_ONE_PIPE(); throw new ERR_IPC_SYNC_FORK(); }
      const p = pair();
      ipc = new Channel(p[0]);
      ipcFd = i;
      return { type: 'pipe', handle: ipc, ours: p[0], theirs: p[1], ipc: true };
    }
    if (value === 'inherit') return { type: 'inherit', fd: i };
    if (typeof value === 'number') return { type: 'fd', fd: value };
    if (typeof value === 'object' && value !== null && fdOf(value) !== undefined) {
      const wrapped = value._handle && !(value instanceof Handle);
      return wrapped ? { type: 'wrap', fd: fdOf(value), _stdio: value } : { type: 'fd', fd: fdOf(value) };
    }
    const text = isArrayBufferView(value) || typeof value === 'string';
    if (sync && text) return undefined; // as if it were not in the list
    cleanup();
    if (text) throw new ERR_INVALID_SYNC_FORK_INPUT(require('internal/inspect').inspect(value));
    throw new ERR_INVALID_ARG_VALUE('stdio', value);
  });
  if (errno !== undefined) cleanup();
  if (sync) stdio = stdio.filter((s) => s !== undefined);
  return { stdio, ipc, ipcFd, errno };
}

/** The descriptor each child stdio slot receives; -1 for none. */
function childFds(stdio) {
  let devnull = -1;
  const fds = stdio.map((s, i) => {
    if (s.type === 'ignore') {
      if (i > 2) return -1;
      if (devnull < 0) devnull = sys.open('/dev/null', 2, 0);
      return devnull;
    }
    return s.theirs ?? s.fd;
  });
  return { fds, done() { if (devnull >= 0) sys.close(devnull); for (const s of stdio) if (s.theirs !== undefined) { sys.close(s.theirs); s.theirs = undefined; } } };
}

// ---- ChildProcess

function ChildProcess() {
  EventEmitter.call(this);
  this._closesNeeded = 1;
  this._closesGot = 0;
  this.connected = false;
  this.signalCode = null;
  this.exitCode = null;
  this.killed = false;
  this.timedOut = false;
  this.spawnfile = null;
  this._handle = new ProcessHandle();
  this._handle[kOwner] = this;
  this._handle.onexit = (exitCode, signalCode) => {
    if (signalCode) this.signalCode = signalCode; else this.exitCode = exitCode;
    if (this.stdin) this.stdin.destroy();
    if (this._handle) this._handle[kOwner] = null;
    this._handle?.close();
    this._handle = null;
    if (exitCode < 0) {
      const err = new ErrnoException(exitCode, this.spawnfile ? `spawn ${this.spawnfile}` : 'spawn');
      if (this.spawnfile) err.path = this.spawnfile;
      err.spawnargs = this.spawnargs.slice(1);
      this.emit('error', err);
    } else this.emit('exit', this.exitCode, this.signalCode);
    process.nextTick(flushStdio, this);
    maybeClose(this);
  };
}
Object.setPrototypeOf(ChildProcess.prototype, EventEmitter.prototype);
Object.setPrototypeOf(ChildProcess, EventEmitter);

function flushStdio(child) {
  if (child.stdio == null) return;
  for (const stream of child.stdio) if (stream?.readable && !stream[kUsedAsStdio]) stream.resume();
}
function maybeClose(child) {
  child._closesGot++;
  if (child._closesGot === child._closesNeeded) child.emit('close', child.exitCode, child.signalCode);
}

function onErrorNT(self, err) { self._handle?.onexit(err, ''); }
ChildProcess.prototype.spawn = function spawn(options) {
  validateObject(options, 'options');
  let stdio = options.stdio || 'pipe';
  ({ stdio } = { stdio });
  const { ipc, ipcFd, stdio: valid, errno } = getValidStdio(stdio, false);
  if (errno !== undefined) { this.spawnfile = options.file; this.spawnargs = options.args ?? []; process.nextTick(() => this._handle?.onexit(errno, '')); return errno; }
  stdio = options.stdio = valid;
  const abandon = () => { for (const s of stdio) { if (s.handle) s.handle.close(); if (s.theirs !== undefined) sys.close(s.theirs); } };
  try {
    if (options.serialization !== undefined) validateOneOf(options.serialization, 'options.serialization', [undefined, 'json', 'advanced']);
    if (ipc !== undefined) {
      if (options.envPairs === undefined) options.envPairs = [];
      else validateArray(options.envPairs, 'options.envPairs');
      options.envPairs.push(`NODE_CHANNEL_FD=${ipcFd}`, `NODE_CHANNEL_SERIALIZATION_MODE=${options.serialization || 'json'}`);
    }
    validateString(options.file, 'options.file');
    this.spawnfile = options.file;
    if (options.args === undefined) this.spawnargs = [];
    else { validateArray(options.args, 'options.args'); this.spawnargs = options.args; }
  } catch (err) { abandon(); throw err; }

  if (spawnChannel.hasSubscribers) spawnChannel.start.publish({ process: this, options });
  try { permission.check('child', options.file); } catch (err) { abandon(); throw err; }
  for (const s of stdio) if (s.type === 'wrap') sys.nonblock(s.fd, false); // programs expect it
  const target = childFds(stdio);
  const err = start(options, (options.args ?? []).map((a) => (typeof a === 'symbol' ? '' : `${a}`)), target.fds);
  target.done();
  if (spawnChannel.hasSubscribers) {
    if (err < 0) spawnChannel.error.publish({ process: this, error: new ErrnoException(err, 'spawn') });
    else spawnChannel.end.publish({ process: this });
  }
  if (err < 0 && [EACCES, EAGAIN, EMFILE, ENFILE, ENOENT].includes(err)) {
    process.nextTick(onErrorNT, this, err);
    if (err === EMFILE || err === ENFILE) { abandon(); return err; }
  } else if (err < 0) {
    abandon();
    this._handle.close();
    this._handle = null;
    throw new ErrnoException(err, 'spawn');
  } else {
    this._handle.started(err);
    process.nextTick(function onSpawnNT(self) { self.emit('spawn'); }, this);
  }
  if (err > 0) this.pid = err;

  for (let i = 0; i < stdio.length; i++) {
    const s = stdio[i];
    if (s.type === 'ignore' || s.type === 'inherit' || s.type === 'fd') continue;
    if (s.ipc) { this._closesNeeded++; continue; }
    if (s.type === 'wrap') {
      s._stdio._handle.readStop?.();
      s._stdio.pause?.();
      if (s._stdio._readableState) { s._stdio.readableFlowing = false; s._stdio._readableState.reading = false; }
      s._stdio[kUsedAsStdio] = true;
      continue;
    }
    // (also without a child, whose ends are closed by now)
    s.socket = new net.Socket({ handle: s.handle, readable: i > 0, writable: true });
    if (i > 0) { this._closesNeeded++; s.socket.on('close', () => maybeClose(this)); }
  }
  this.stdin = stdio.length >= 1 && stdio[0].socket !== undefined ? stdio[0].socket : null;
  this.stdout = stdio.length >= 2 && stdio[1].socket !== undefined ? stdio[1].socket : null;
  this.stderr = stdio.length >= 3 && stdio[2].socket !== undefined ? stdio[2].socket : null;
  this.stdio = stdio.map((s) => (s.socket === undefined ? null : s.socket));
  if (ipc !== undefined) setupChannel(this, ipc, options.serialization);
  return err;
};

ChildProcess.prototype.kill = function kill(sig) {
  const signal = sig === 0 ? 0 : convertToValidSignal(sig === undefined ? 'SIGTERM' : sig);
  if (this._handle) {
    const err = this._handle.kill(signal);
    if (err === 0) { this.killed = true; return true; }
    if (err === ESRCH) { /* already gone */ } else if (err === EINVAL || err === ENOSYS) throw new ErrnoException(err, 'kill');
    else this.emit('error', new ErrnoException(err, 'kill'));
  }
  return false;
};
ChildProcess.prototype[Symbol.dispose] = function() { if (!this.killed) this.kill(); };
ChildProcess.prototype.ref = function ref() { this._handle?.ref(); };
ChildProcess.prototype.unref = function unref() { this._handle?.unref(); };

// ---- messages

class Control extends EventEmitter {
  #channel; #refs = 0; #overridden = false;
  constructor(channel) { super(); this.#channel = channel; this[kPending] = []; }
  refCounted() { if (++this.#refs === 1 && !this.#overridden) this.#channel.ref(); }
  unrefCounted() { if (--this.#refs === 0 && !this.#overridden) { this.#channel.unref(); this.emit('unref'); } }
  ref() { this.#overridden = true; this.#channel.ref(); }
  unref() { this.#overridden = true; this.#channel.unref(); }
  hasRef() { return this.#channel.hasRef(); }
  get fd() { return this.#channel.fd; }
  get writeQueueSize() { return this.#channel.writeQueueSize; }
}

function codec(mode) {
  if (mode === 'advanced') {
    require('v8');
    const { toProcess, fromProcess } = require('internal/serdes');
    // what came of a message is only joined once all of it is there
    let chunks = [], have = 0, needed = 4;
    return {
      *read(chunk) {
        chunks.push(chunk);
        have += chunk.length;
        while (have >= needed) {
          const all = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks), end = 4 + all.readUInt32BE(0);
          chunks = [all];
          needed = end;
          if (have < end) return;
          chunks = [all.subarray(end)];
          have -= end;
          needed = 4;
          yield fromProcess(all.subarray(4, end));
        }
      },
      write(message) { const body = toProcess(message); const head = Buffer.alloc(4); head.writeUInt32BE(body.length); return Buffer.concat([head, body]); },
    };
  }
  const { StringDecoder } = require('string_decoder');
  const decoder = new StringDecoder('utf8');
  let begun = []; // the pieces of a line whose end did not come yet
  return {
    *read(chunk) {
      const lines = decoder.write(chunk).split('\n'), rest = lines.pop();
      if (lines.length > 0) { lines[0] = begun.join('') + lines[0]; begun = []; }
      begun.push(rest);
      for (const line of lines) yield JSON.parse(line);
    },
    write: (message) => Buffer.from(`${JSON.stringify(message)}\n`),
  };
}

const MAX_RETRANSMISSIONS = 3;
const isInternal = (m) => m !== null && typeof m === 'object' && typeof m.cmd === 'string' && m.cmd.length > 5 && m.cmd.startsWith('NODE_');

/** The channel: bytes that may bring descriptors along. */
class Channel extends Pipe {
  get isLast() { return 1; }
  constructor(fd) { super(fd); this.fds = []; this.sockets = { got: {}, send: {} }; }
  take() { const buf = Buffer.allocUnsafeSlow(65536), [n, ...fds] = sys.recvmsg(this.fd, buf); this.fds.push(...fds.filter((fd) => fd >= 0)); return n > 0 ? Buffer.from(buf.subarray(0, n)) : n; }
  put(bytes, off, fd) { return off === 0 && fd !== undefined ? sys.sendmsg(this.fd, bytes, 0, fd) : super.put(bytes, off); }
  release() { super.release(); for (const fd of this.fds) sys.close(fd); this.fds = []; }
}

/** The list of connections of one server that `target` was sent, or sent here. */
function socketList(way, target, key) {
  const { SocketListSend, SocketListReceive } = require('internal/socket_list');
  return target._channel.sockets[way][key] ??= new (way === 'send' ? SocketListSend : SocketListReceive)(target, key);
}

/** How each kind of object that has a handle is taken apart and put together again. */
const conversions = {
  'net.Native': { is: (h) => h instanceof ListenHandle || h instanceof StreamHandle, send: (target, message, handle) => handle, got: (target, message, handle, emit) => emit(handle) },
  'net.Socket': {
    is: (h) => h instanceof net.Socket,
    closes: true,
    send(target, message, socket, options) {
      const handle = socket._handle;
      if (!handle) return undefined;
      if (socket.server) {
        // The other process counts the connection from now on.
        const key = message.key = socket.server._connectionKey;
        const first = target._channel.sockets.send[key] === undefined;
        const list = socketList('send', target, key);
        if (first) socket.server._setupWorker(list);
        if (!options.keepOpen) socket.server._connections--;
      }
      if (!options.keepOpen) {
        handle.onread = () => {};
        handle.readStop();
        socket._handle = null;
        socket.setTimeout(0);
        const { freeParser, HTTPParser } = require('_http_common');
        if (socket.parser && socket.parser instanceof HTTPParser) {
          freeParser(socket.parser, null, socket);
          socket._httpMessage?.detachSocket(socket);
        }
      }
      return handle;
    },
    got(target, message, handle, emit) {
      const socket = new net.Socket({ handle, readable: true, writable: true });
      if (message.key) socketList('got', target, message.key).add({ socket });
      emit(socket);
    },
  },
  'net.Server': {
    is: (h) => h instanceof net.Server,
    send: (target, message, server) => server._handle,
    got(target, message, handle, emit) { const server = new net.Server(); server.listen(handle, () => { emit(server); }); },
  },
  'dgram.Native': { is: (h) => h instanceof Handle && h.wrap.type === 'UDPWRAP', send: (target, message, handle) => handle, got: (target, message, handle, emit) => emit(handle) },
  'dgram.Socket': {
    is: (h) => h instanceof require('dgram').Socket,
    send(target, message, socket) { message.dgramType = socket.type; return socket[require('internal/dgram').kStateSymbol].handle; },
    got(target, message, handle, emit) { const socket = new (require('dgram').Socket)(message.dgramType); socket.bind(handle, () => { emit(socket); }); },
  },
  'net.BoundSocket': {
    is: (h) => h instanceof net.BoundSocket,
    closes: true,
    send(target, message, bound) {
      if (bound.isPipe) throw new ERR_INVALID_HANDLE_TYPE();
      return new Handle(bound[kTransfer]().data.handle.take(), 'TCPWRAP');
    },
    got(target, message, handle, emit) {
      const bound = new net._TransferredBoundSocket();
      bound[kDeserialize]({ handle: { take: () => handle.detach() } });
      emit(bound);
    },
  },
};
/** The handle for a descriptor that arrived with `message`. */
function handleFor(message, fd) {
  if (sys.sock(8, fd, 1, 3) === 2) return require('internal/dgram').fromDescriptor(fd); // SO_TYPE is SOCK_DGRAM
  const raw = sys.sock(5, fd); // getsockname
  const kind = typeof raw !== 'number' && new Uint8Array(raw)[0] === 1 ? 'pipe' : 'tcp';
  if (message.type === 'net.Server' || message.listens) { sys.nonblock(fd, true); return listenHandle(fd, kind); }
  return streamHandle(fd, kind);
}

function setupChannel(target, channel, mode) {
  const control = new Control(channel);
  target.channel = control;
  target._channel = channel;
  target._handleQueue = null; // what waits until a sent handle is acknowledged
  target._pendingMessage = null;
  const { read, write } = codec(mode);
  const maybeCloseTarget = () => { if (target instanceof ChildProcess) maybeClose(target); };

  const deliver = (message, handle, internal) => {
    if (!target.channel) return;
    process.nextTick(() => {
      const event = internal ? 'internalMessage' : 'message';
      if (internal || target.listenerCount('message') > 0) target.emit(event, message, handle);
      else target.channel?.[kPending].push([event, message, handle]);
    });
  };
  channel.onread = (nread, chunk) => {
    if (nread > 0) {
      for (const message of read(chunk)) {
        if (!isInternal(message)) deliver(message, undefined, false);
        else if (message.cmd !== 'NODE_HANDLE') deliver(message, undefined, true);
        else { const fd = channel.fds.shift(); deliver(message, fd === undefined ? undefined : handleFor(message, fd), true); }
      }
      return;
    }
    channel.onread = () => {};
    if (target.connected) target.disconnect();
    if (target.channel) { target.channel = null; target._channel = null; }
    channel.close();
    maybeCloseTarget();
  };

  target.on('newListener', () => {
    process.nextTick(() => {
      const pending = target.channel?.[kPending];
      if (!pending?.length || !target.listenerCount('message')) return;
      target.channel[kPending] = [];
      for (const args of pending) target.emit(...args);
    });
  });
  const closePending = () => { target._pendingMessage.handle.close(); target._pendingMessage = null; };
  target.on('internalMessage', (message, handle) => {
    if (message.cmd === 'NODE_HANDLE_ACK' || message.cmd === 'NODE_HANDLE_NACK') {
      const again = target._pendingMessage;
      if (again) {
        if (message.cmd === 'NODE_HANDLE_ACK') closePending();
        else if (again.retransmissions++ === MAX_RETRANSMISSIONS) {
          closePending();
          process.emitWarning('Handle did not reach the receiving process correctly', 'SentHandleNotReceivedWarning');
        }
      }
      const queue = target._handleQueue ?? [];
      target._handleQueue = null;
      if (target._pendingMessage) { const p = target._pendingMessage; target._send(p.message, p.handle, p.options, p.callback); }
      for (const m of queue) target._send(m.message, m.handle, m.options, m.callback);
      if (!target.connected && target.channel && !target._handleQueue) target._disconnect();
      return;
    }
    if (message.cmd !== 'NODE_HANDLE') return;
    // Without its descriptor (the kernel may drop one) the sender has to try again.
    if (!handle) { target._send({ cmd: 'NODE_HANDLE_NACK' }, null, true); return; }
    target._send({ cmd: 'NODE_HANDLE_ACK' }, null, true);
    conversions[message.type].got(target, message, handle, (object) => { deliver(message.msg, object, isInternal(message.msg)); });
  });

  // `connected` turns false as soon as disconnect() is asked for; `channel` stays until the
  // messages in the queue went out.
  target.connected = true;
  target.send = function(message, handle, options, callback) {
    if (typeof handle === 'function') { callback = handle; handle = undefined; options = undefined; } else if (typeof options === 'function') { callback = options; options = undefined; } else if (options !== undefined) validateObject(options, 'options');
    options = { swallowErrors: false, ...options };
    if (this.connected) return this._send(message, handle, options, callback);
    const ex = new ERR_IPC_CHANNEL_CLOSED();
    if (typeof callback === 'function') process.nextTick(callback, ex); else process.nextTick(() => this.emit('error', ex));
    return false;
  };
  target._send = function(message, handle, options, callback) {
    if (message === undefined) throw new ERR_MISSING_ARGS('message');
    if (typeof message !== 'string' && typeof message !== 'object' && typeof message !== 'number' && typeof message !== 'boolean') throw new ERR_INVALID_ARG_TYPE('message', ['string', 'object', 'number', 'boolean'], message);
    if (typeof options === 'boolean') options = { swallowErrors: options };
    options ??= {};
    let how, native;
    if (handle) {
      let type;
      if (message?.cmd === 'NODE_HANDLE' && message === this._pendingMessage?.message) { native = handle; ({ type } = message); } else {
        type = Object.keys(conversions).find((k) => conversions[k].is(handle));
        if (type === undefined) throw new ERR_INVALID_HANDLE_TYPE();
        if (this._handleQueue) return this._handleQueue.push({ message, handle, options, callback }) === 1;
        message = { cmd: 'NODE_HANDLE', type, msg: message };
        native = conversions[type].send(this, message, handle, options);
        if (!native) message = message.msg; // sent before: only the text is left to send
        else if (native instanceof ListenHandle) message.listens = true;
      }
      how = conversions[type];
    } else if (this._handleQueue && message?.cmd !== 'NODE_HANDLE_ACK' && message?.cmd !== 'NODE_HANDLE_NACK') {
      return this._handleQueue.push({ message, handle: null, options, callback }) === 1; // keeps the order
    }
    if (!this._channel) return false;
    const r = channel.write(write(message), (status) => {
      control.unrefCounted();
      if (typeof callback === 'function') callback(status < 0 ? new ErrnoException(status, 'write') : null);
    }, native?.fd);
    if (r === true || r === false) {
      if (native) {
        this._handleQueue ??= [];
        if (how.closes && !options.keepOpen) this._pendingMessage ??= { callback, message, handle: native, options, retransmissions: 0 };
      }
      if (r === false) control.refCounted();
      else if (typeof callback === 'function') process.nextTick(callback, null);
    } else {
      if (native && how.closes && !options.keepOpen) native.close();
      if (!options.swallowErrors) {
        const ex = new ErrnoException(r, 'write');
        if (typeof callback === 'function') process.nextTick(callback, ex); else process.nextTick(() => this.emit('error', ex));
      }
    }
    return channel.writeQueueSize < 65536 * 2;
  };
  target.disconnect = function() {
    if (!this.connected) { this.emit('error', new ERR_IPC_DISCONNECTED()); return; }
    this.connected = false;
    if (!this._handleQueue) this._disconnect();
  };
  target._disconnect = function() {
    this.channel = null;
    this._channel = null;
    if (this._pendingMessage) closePending();
    const finish = () => {
      if (channel.writeQueueSize > 0 && !channel.closed) { setImmediate(finish); return; }
      const open = !channel.closed;
      channel.onread = () => {};
      channel.close();
      if (open) maybeCloseTarget();
      target.emit('disconnect');
    };
    process.nextTick(finish);
  };
  channel.readStart();
  return control;
}

/** Connects a process started by fork() to its parent. */
function setupChildChannel(fd, mode) {
  const channel = new Channel(fd);
  channel.unref();
  const control = setupChannel(process, channel, mode);
  const counts = (type) => type === 'message' || type === 'disconnect';
  process.on('newListener', (type) => { if (counts(type)) control.refCounted(); });
  process.on('removeListener', (type) => { if (counts(type)) control.unrefCounted(); });
}

// ---- synchronous children

function spawnSync(options) {
  let result = runSync(options);
  if (result.error !== undefined) result = { error: undefined, ...result }; // the first of its properties
  result.stdout = result.output?.[1];
  result.stderr = result.output?.[2];
  if (result.error) {
    result.error = new ErrnoException(result.error, `spawnSync ${options.file}`);
    result.error.path = options.file;
    result.error.spawnargs = options.args.slice(1);
  }
  return result;
}
/** Runs a program to its end: what it wrote, and how it ended or the number of an error. */
function runSync(options) {
  if (loop.traceSync) loop.noteSync();
  permission.check('child', options.file);
  const args = options.args.map((a) => `${a}`);
  const { stdio, errno } = getValidStdio(options.stdio, true);
  if (errno !== undefined) return { error: errno, status: null, signal: null, output: null, pid: 0 };
  options.stdio.forEach?.((s, i) => { if (s && typeof s === 'object' && 'input' in s && stdio[i]) stdio[i].input = s.input; });
  const target = childFds(stdio);
  const result = { status: null, signal: null, output: null, pid: 0 };
  for (let i = 0; i < stdio.length; i++) if (stdio[i].ours !== undefined) sys.nonblock(stdio[i].ours, true);
  const pid = options.cwd === '' ? ENOENT : start(options, args, target.fds); // (spawn() takes '' for no folder)
  target.done();
  const closeOurs = (s) => { if (s.ours !== undefined) { sys.close(s.ours); s.ours = undefined; } };
  if (pid < 0) { stdio.forEach(closeOurs); result.error = pid; return result; }
  result.pid = pid;
  // nothing comes back over stdin: the child must see it closed, not only at its end
  const endInput = (s, i) => { if (i === 0) closeOurs(s); else sys.shutdown(s.ours, 1); };
  const pidfd = sys.pidfd(pid);
  let timer = options.timeout > 0 ? sys.now() + options.timeout : Infinity, total = 0, status;
  /** Ends the child, or only the wait for others that have its pipes; nothing more is read then. */
  const kill = (error) => {
    timer = Infinity;
    if (result.error === undefined) result.error = error;
    if (status === undefined) sys.kill(pid, options.killSignal || 15);
    stdio.forEach(closeOurs);
  };
  const chunks = stdio.map(() => []);
  const writes = stdio.map(() => null);
  const write = (s, i) => {
    const w = writes[i];
    const n = sys.write(s.ours, w.bytes, w.off, w.bytes.length - w.off, -1);
    if (n > 0) w.off += n;
    if ((n < 0 && n !== EAGAIN) || w.off >= w.bytes.length) {
      writes[i] = null;
      if (n < 0 && result.error === undefined) result.error = n;
      endInput(s, i);
    }
  };
  stdio.forEach((s, i) => {
    if (s.ours === undefined) return;
    const input = i === 0 || s.input != null ? toBytes((i === 0 && options.input) || s.input) : null;
    if (input === null || input.length === 0) { endInput(s, i); return; }
    writes[i] = { bytes: input, off: 0 };
    write(s, i);
  });
  const maxBuffer = options.maxBuffer || Infinity; // of all that it writes
  for (;;) {
    const fds = [], who = [];
    stdio.forEach((s, i) => { if (s.ours !== undefined) { fds.push(s.ours, 1 | (writes[i] ? 4 : 0)); who.push(i); } });
    if (status === undefined) { fds.push(pidfd, 1); who.push(-1); }
    if (fds.length === 0) break;
    const wait = timer === Infinity ? -1 : Math.max(0, Math.ceil(timer - sys.now()));
    const ready = sys.poll(fds, wait);
    if (typeof ready === 'number') { if (ready === -4) continue; break; }
    if (timer !== Infinity && sys.now() >= timer) kill(ETIMEDOUT);
    ready.forEach((revents, k) => {
      if (revents === 0) return;
      const i = who[k];
      if (i === -1) { const r = sys.waitpid(pid, true); if (r !== undefined) status = r; return; }
      const s = stdio[i];
      if (s.ours === undefined) return;
      if (writes[i] && (revents & ~1)) write(s, i);
      if (s.ours !== undefined && (revents & ~4)) {
        if (s.room === undefined || s.room.length === 0) s.room = Buffer.allocUnsafeSlow(65536);
        const n = sys.read(s.ours, s.room, 0, s.room.length, -1);
        if (n > 0) {
          total += n;
          chunks[i].push(s.room.subarray(0, n));
          s.room = s.room.subarray(n);
          if (total > maxBuffer) kill(ENOBUFS);
        } else if (n !== EAGAIN) closeOurs(s);
      }
    });
  }
  stdio.forEach(closeOurs);
  if (pidfd >= 0) sys.close(pidfd);
  if (status === undefined) status = sys.waitpid(pid, false);
  if (typeof status !== 'number') { if (status[1] === 0) result.status = status[0]; else result.signal = signalName(status[1]); }
  result.output = stdio.map((s, i) => (s.type === 'pipe' || s.type === 'overlapped' ? (i === 0 ? null : Buffer.concat(chunks[i])) : null));
  if (options.encoding && options.encoding !== 'buffer') result.output = result.output.map((o) => o && o.toString(options.encoding));
  return result;
}
function toBytes(input) {
  if (input == null) return Buffer.alloc(0);
  if (typeof input === 'string') return Buffer.from(input);
  return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
}

module.exports = { start, ChildProcess, setupChannel, setupChildChannel, spawnSync, getValidStdio, stdioStringToArray, errnoName, bound };
