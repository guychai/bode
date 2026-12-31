'use strict';
// Non-blocking byte streams over descriptors (pipes, terminals, local and TCP sockets), and
// listening sockets. Results are 0 or a negated errno, as from libuv.
const loop = require('internal/loop');
const { List } = require('internal/queue');
const { AsyncContextFrame } = require('internal/async_context');
const { AsyncWrap, kOwner, defaultTriggerAsyncIdScope } = require('internal/async_hooks');

const POLLIN = 1, POLLOUT = 4;
const EMFILE = -24, ENFILE = -23, EAGAIN = -11, EINTR = -4, EOF = -4095, ECANCELED = -125, EINVAL = -22, ENOBUFS = -105, EINPROGRESS = -115;
const chunkSize = 65536; // as in src/node_fast.blood
const WROTE_SOME = -10000; // likewise
const { Buffer } = require('buffer');
const { byteSize } = require('internal/util');
const bytesProto = Buffer.prototype;

// Operations of sys.sock().
const SOCKET = 0, BIND = 1, LISTEN = 2, ACCEPT = 3, CONNECT = 4, SOCKNAME = 5, PEERNAME = 6, SETOPT = 7, GETOPT = 8;
const SOL_SOCKET = 1, SO_REUSEADDR = 2, SO_ERROR = 4, SO_KEEPALIVE = 9, SO_LINGER = 13, SO_REUSEPORT = 15;
const IPPROTO_TCP = 6, TCP_NODELAY = 1, TCP_KEEPIDLE = 4, TCP_KEEPINTVL = 5, TCP_KEEPCNT = 6, IPPROTO_IPV6 = 41, IPV6_V6ONLY = 26, IPPROTO_IP = 0, IP_TOS = 1, IPV6_TCLASS = 67;
const int32 = (n) => new Uint8Array(new Int32Array([n]).buffer);
const setInt = (fd, level, name, value) => sys.sock(SETOPT, fd, level, name, int32(value));

/** Runs `fn` later in the async context that is current now. */
function bound(fn) {
  const frame = AsyncContextFrame.current();
  if (frame === undefined) return fn;
  return function(...args) {
    const prior = AsyncContextFrame.exchange(frame);
    try { return Reflect.apply(fn, this, args); } finally { AsyncContextFrame.exchange(prior); }
  };
}

const providers = {
  handle: { __proto__: null, pipe: 'PIPEWRAP', tcp: 'TCPWRAP', tty: 'TTYWRAP' },
  server: { __proto__: null, pipe: 'PIPESERVERWRAP', tcp: 'TCPSERVERWRAP' },
  connect: { __proto__: null, pipe: 'PIPECONNECTWRAP', tcp: 'TCPCONNECTWRAP' },
};

/** A request on a handle: `done` runs once, later, in an async scope of its own. */
class Request {
  constructor(type, handle, done) { this[kOwner] = handle; this.done = done; this.wrap = defaultTriggerAsyncIdScope(handle.wrap.id, () => new AsyncWrap(type, this)); }
  /** Not a property of its own: the handle holds the request as well, and JSON would go round in circles. */
  get handle() { return this[kOwner]; }
  /** `detail`: what more there is to say about an error. */
  finish(status, detail) { loop.makeCallbackIn(this.wrap, this.done, this, status, detail); this.wrap.destroy(); }
  /** The same at once, in the middle of something else: `done` must not call the program. */
  settle(status) { Reflect.apply(this.done, this, [status]); this.wrap.destroy(); }
  cancel() { loop.queueClose(() => this.finish(ECANCELED)); }
}

/** By handle, the file that a local socket has made and that goes with it. No property: the program has the handles, and could name any file. */
const files = new WeakMap();
const fileOf = (handle) => files.get(handle);
/** `file` is removed when the handle is closed. */
const ownFile = (handle, file) => { if (file !== undefined) files.set(handle, file); };
const removeFile = (file) => { if (file !== undefined) sys.pathop(2, file); };

class Handle {
  constructor(fd, type) {
    this.fd = fd; this.refed = true; this.closed = false; this.events = 0;
    this.onEvents = (r) => this.ready(r);
    this.wrap = new AsyncWrap(type, this);
    loop.handles.add(this);
  }
  /** Runs a callback given by the owner, then ticks and microtasks. */
  notify(fn, ...args) { loop.makeCallbackIn(this.wrap, fn, this, ...args); }
  watch(events) {
    if (this.closed) return;
    this.events = events;
    loop.watchFd(this.fd, events, this.onEvents, this.refed || this.busy, this.isLast);
  }
  ref() { this.refed = true; if (this.events !== 0) this.watch(this.events); }
  /** Whether other events of a turn go first. */
  get isLast() { return 0; }
  /** A request under way keeps the process alive even when the handle was unref'ed. */
  get busy() { return false; }
  unref() { this.refed = false; if (this.events !== 0) this.watch(this.events); }
  hasRef() { return this.refed && !this.closed; }
  getAsyncId() { return this.wrap.id; }
  getProviderType() { return this.wrap.type; }
  asyncReset(resource) { this.wrap.reset(resource); }
  close(callback) {
    if (this.closed) { if (callback) loop.queueClose(() => this.notify(callback)); return; }
    this.closed = true;
    loop.handles.delete(this);
    loop.closeTogether(() => {
      this.release();
      removeFile(fileOf(this));
      if (this.fd >= 0) { loop.unwatchFd(this.fd); if (this.fd > 2) sys.close(this.fd); }
      this.fd = -1;
      loop.queueClose(() => { if (callback) this.notify(callback); this.wrap.destroy(); });
    });
  }
  release() {}
  /** Gives up the descriptor without closing it; the file of a local socket stays, see fileOf(). */
  detach() {
    const { fd } = this;
    if (fd >= 0) loop.unwatchFd(fd);
    this.release();
    this.closed = true; this.events = 0; this.fd = -1;
    loop.handles.delete(this);
    this.wrap.destroy();
    return fd;
  }
}

/** The standard streams that had to wait for a reader. */
let late;
function finishLater(handle) {
  if (late === undefined) {
    late = new Set();
    const { standardStreams } = require('internal/util');
    // The process ends: what still waits goes out now, however long the reader takes.
    require('internal/at_exit')(standardStreams.finish = () => { for (const h of late) if (!h.closed) h.settle(-1); });
    standardStreams.piled = pileUp;
  }
  late.add(handle);
}
const PILE = 1 << 20;
let turn = -1, before = 0;
/** A turn of the loop that writes more than that is held up by a reader who is at work: the loop has to wait for it anyway, and else all would pile up in memory. */
function pileUp(stream, { length }) {
  if (turn !== loop.metrics.turns || length < before) { turn = loop.metrics.turns; before = length; }
  if (length - before <= PILE || !late.has(stream._handle) || stream._handle.closed) return;
  // one that does nothing is asked again after as much more
  before = stream._handle.settle(100) ? 0 : stream._writableState.length;
}

/** Bytes that went out, and that only the caller ever saw: large ones make room for the next at once. Answers go by the megabyte, and would wait for a collection. */
const letGo = (out) => { if (out.length >= 4096 && out.buffer.byteLength === out.length) sys.tlsRecord(5, out.buffer); };

class StreamHandle extends Handle {
  #queue = new List(); // { bytes, off, req }: private, or logs would show all that waits to be written
  #waiting = 0; // how many bytes of the queue are not written yet
  /** `fd` is -1 for a handle that will connect(). */
  constructor(fd, kind) {
    super(fd, providers.handle[kind]);
    this.kind = kind; // 'pipe', 'tcp' or 'tty'
    this.reading = false;
    this.onread = null; // (nread, buffer)
    this.userBuffer = null;
    this.bytesRead = 0;
    this.bytesWritten = 0;
    this.connecting = null;
    this.shut = null;
    this.ending = null; // tells that shutdown() is done
    if (fd > 2 && kind !== 'tty') sys.nonblock(fd, true);
  }
  /** Whether a parser may read from it past its socket. */
  get isStream() { return true; }
  /** Others may use the descriptors of standard streams as well, so these are not set to non-blocking. */
  get isStandard() { return this.fd >= 0 && this.fd <= 2; }
  update() { if (this.fd >= 0) this.watch((this.reading ? POLLIN : 0) | (this.#queue.length > 0 || this.connecting ? POLLOUT : 0)); }
  get busy() { return this.#queue.length > 0 || this.connecting !== null; }
  readStart() { if (this.closed) return -9; if (!this.reading) { this.reading = true; if (!this.connecting) this.update(); } return 0; }
  readStop() { if (this.reading) { this.reading = false; if (!this.closed) this.update(); } return 0; }
  ready(revents) {
    if (this.connecting) { if (revents & ~POLLIN) this.finishConnect(-sys.sock(GETOPT, this.fd, SOL_SOCKET, SO_ERROR)); return; }
    if (this.#queue.length > 0 && (revents & ~POLLIN)) this.flush();
    if (this.reading && !this.closed && (revents & ~POLLOUT)) this.readSome();
    // the other side is gone: nothing that was written keeps it from being told at once
    if (this.ending !== null && (revents & ~POLLIN)) this.ending();
  }
  // How bytes move; the channel between processes sends descriptors along.
  /** The bytes that arrived, or a number: 0 at the end, or a negated errno. */
  take() { return sys.readChunk(bytesProto, this.fd); }
  put(bytes, off) { return sys.write(this.fd, bytes, off, byteSize(bytes) - off, this.fd > 2 || this.kind === 'tty' ? -1 : -2); }
  /** Whether nobody has the bytes any more that write() just took, or said were gone. */
  get keepsNothing() { return this.#queue.length === 0 && this.put === put; }
  /** Whether bytes arrived that were not read yet. */
  hasPendingRead() {
    if (this.closed) return false;
    const r = sys.poll([this.fd, POLLIN], 0);
    return typeof r !== 'number' && (r[0] & POLLIN) !== 0;
  }
  readSome() {
    if (this.userBuffer) { this.readInto(); return; }
    // A few chunks a turn, so one busy stream does not starve the rest of the loop.
    for (let i = 0; i < 32 && this.reading && !this.closed; i++) {
      const n = this.take();
      if (n === EAGAIN || n === EINTR) return;
      if (typeof n !== 'number') {
        this.bytesRead += n.length;
        loop.tellIn(this.wrap, this.onread, this, n.length, n);
        if (n.length < chunkSize || this.isStandard) return;
        continue;
      }
      this.readStop();
      this.notify(this.onread, n === 0 || (n === -5 && this.kind === 'tty') ? EOF : n, undefined);
      return;
    }
  }
  /** Reads into a buffer of the owner's; `onread` returns the one to use next. */
  readInto() {
    for (let i = 0; i < 32 && this.reading && !this.closed; i++) {
      const buf = this.userBuffer;
      const n = buf.byteLength === 0 ? (buf.buffer.detached ? EINVAL : ENOBUFS) : sys.read(this.fd, buf, 0, buf.byteLength, -1);
      if (n === EAGAIN || n === EINTR) return;
      if (n <= 0) { this.readStop(); this.notify(this.onread, n === 0 ? EOF : n, undefined); return; }
      this.bytesRead += n;
      this.notify(this.onread, n, buf);
      if (n < buf.byteLength || this.isStandard) return;
    }
  }
  /** Writes text in UTF-8 or Latin-1, as write() does, without making a Buffer when all of it can go out at once. */
  writeText(text, latin1, done) {
    const encoding = latin1 ? 'latin1' : 'utf8';
    if (this.closed || this.#queue.length > 0 || this.connecting !== null || this.put !== put) return this.write(Buffer.from(text, encoding), done);
    const n = this.fd > 2 || this.kind === 'tty' ? sys.writeText(this.fd, text, latin1 ? 1 : 0) : sys.writeText(this.fd, text, latin1 ? 1 : 0, true);
    if (n >= 0) { this.bytesWritten += n; return true; }
    return this.writeRest(Buffer.from(text, encoding), n, done);
  }
  /** The same for a list of texts and bytes, each before the number of its encoding: they go out together. */
  writeParts(list, done) {
    const direct = !this.closed && this.#queue.length === 0 && this.connecting === null && this.fd > 2 && this.put === put;
    const n = direct ? sys.writeParts(this.fd, list) : EAGAIN;
    if (n >= 0) { this.bytesWritten += n; return true; }
    const parts = [];
    for (let i = 0; i < list.length; i += 2) parts.push(typeof list[i] === 'string' ? Buffer.from(list[i], list[i + 1] === 1 ? 'latin1' : 'utf8') : list[i]);
    return this.writeRest(Buffer.concat(parts), n, done);
  }
  /** Goes on with bytes after the binding could not send them all, as `n` says. */
  writeRest(bytes, n, done) {
    const off = n <= WROTE_SOME ? WROTE_SOME - n : 0;
    this.bytesWritten += off;
    if (off === 0 && n !== EAGAIN && n !== EINTR) { this.bytesWritten += byteSize(bytes); return n; }
    return this.write(bytes.subarray(off), done, undefined, off > 0);
  }
  /** Writes bytes; returns true when done already, false when `done(status)` follows, or an errno. `begun`: some bytes went before these. */
  write(bytes, done, extra, begun = false) {
    if (this.closed) return -9;
    const size = byteSize(bytes);
    let off = 0;
    this.bytesWritten += size;
    if (this.#queue.length === 0 && !this.connecting) {
      while (off < size) {
        const n = this.put(bytes, off, extra);
        if (n >= 0) { off += n; if (off < size) begun = true; }
        else if (n === EAGAIN) { if (this.fd > 2 || this.kind !== 'tty') break; sys.poll([this.fd, POLLOUT], -1); } else if (n !== EINTR) return n;
      }
      if (off >= size && !(begun && this.isStandard && this.kind !== 'tty')) return true;
    }
    this.#queue.push({ bytes, off, extra, req: new Request('WRITEWRAP', this, done) });
    this.#waiting += size - off;
    if (this.isStandard) finishLater(this);
    // what did not go out at once is told in a later turn, as by libuv, also when the reader was quick: 'beforeExit' comes again after it
    if (off >= size) loop.feed(() => this.flush()); else this.update();
    return false;
  }
  get writeQueueSize() { return this.#waiting; }
  flush() {
    while (this.#queue.length > 0) {
      const w = this.#queue.peek();
      while (w.off < byteSize(w.bytes)) {
        const n = this.put(w.bytes, w.off, w.extra);
        if (n >= 0) { w.off += n; this.#waiting -= n; }
        else if (n === EAGAIN) return;
        else if (n !== EINTR) { this.#waiting -= byteSize(w.bytes) - w.off; this.#queue.shift(); this.update(); w.req.finish(n); return; }
      }
      this.#queue.shift();
      if (this.#queue.length === 0) this.update();
      w.req.finish(0);
      if (this.closed) return;
    }
    if (this.shut) this.finishShutdown();
  }
  /** Writes what waits, also what the stream still holds, as long as the reader takes something every `patience` milliseconds; whether all went out. */
  settle(patience) {
    while (this.#queue.length > 0) {
      const w = this.#queue.peek();
      const n = this.put(w.bytes, w.off, w.extra), left = byteSize(w.bytes) - w.off;
      if (n === EAGAIN) { if (sys.poll([this.fd, POLLOUT], patience)[0] === 0) return false; continue; }
      if (n === EINTR) continue;
      this.#waiting -= n < 0 ? left : n;
      w.off += n;
      if (n >= 0 && n < left) continue;
      this.#queue.shift();
      const state = this[kOwner]?._writableState;
      if (state) state.sync = true; // callbacks of the program run later
      w.req.settle(n < 0 ? n : 0);
      if (this.closed) return true;
    }
    this.update();
    return true;
  }
  shutdown(done) {
    if (this.closed) return -107;
    this.shut = new Request('SHUTDOWNWRAP', this, done);
    if (this.#queue.length === 0) this.finishShutdown();
    return 0;
  }
  finishShutdown() {
    const req = this.shut;
    this.shut = null;
    const r = this.kind === 'tty' ? 0 : sys.shutdown(this.fd, 1);
    const tell = this.ending = () => {
      if (this.ending !== tell) return;
      this.ending = null;
      req.finish(this.closed ? ECANCELED : r === -88 ? 0 : r); // ENOTSOCK: a plain pipe closes instead
    };
    loop.feed(tell);
  }
  release() {
    this.reading = false;
    const pending = this.#queue.all();
    this.#queue = new List();
    this.#waiting = 0;
    for (const w of pending) w.req.cancel();
    if (this.connecting) { this.connecting.cancel(); this.connecting = null; }
    if (this.shut) { this.shut.cancel(); this.shut = null; }
  }
  /** Connects to a sockaddr; `done(status)` follows. */
  /**
   * As a handle of Node's: `req.oncomplete(status, handle, req, readable, writable)` when it is done. Libraries that stand in for the network
   * put functions of their own in the place of these.
   */
  connect(req, address, port) { return dialFor(this, req, this.kind === 'pipe' ? unixAddr(address) : inetAddr(address, port, 4), this.kind === 'pipe' ? 1 : 4); }
  connect6(req, address, port) { return dialFor(this, req, inetAddr(address, port, 6), 6); }
  dial(addr, done) {
    const r = sys.sock(CONNECT, this.fd, addr);
    if (r < 0 && r !== EINPROGRESS && r !== EINTR && r !== -111 && r !== -2 && r !== -13) return r;
    this.connecting = new Request(providers.connect[this.kind], this, done);
    // a local socket is connected at once, but is reported after the server got the other end, as in Node
    if (r === EINPROGRESS || r === 0) this.update();
    else { loop.feed(() => { if (this.connecting) this.finishConnect(r); }); }
    return 0;
  }
  finishConnect(status) {
    const req = this.connecting;
    this.connecting = null;
    if (!this.closed) this.update();
    req.finish(status);
  }
  setNoDelay(on) { return this.kind === 'tcp' ? setInt(this.fd, IPPROTO_TCP, TCP_NODELAY, on ? 1 : 0) : 0; }
  setKeepAlive(on, seconds, interval = 1, count = 10) {
    if (this.kind !== 'tcp') return 0;
    const r = setInt(this.fd, SOL_SOCKET, SO_KEEPALIVE, on ? 1 : 0);
    if (r !== 0 || !on || !(seconds > 0)) return r;
    return setInt(this.fd, IPPROTO_TCP, TCP_KEEPIDLE, seconds) || setInt(this.fd, IPPROTO_TCP, TCP_KEEPINTVL, interval) || setInt(this.fd, IPPROTO_TCP, TCP_KEEPCNT, count);
  }
  /** The IP type of service, or for IPv6 the traffic class. */
  tosOption() { const r = sys.sock(SOCKNAME, this.fd); return typeof r !== 'number' && new Uint8Array(r)[0] === 10 ? [IPPROTO_IPV6, IPV6_TCLASS] : [IPPROTO_IP, IP_TOS]; }
  setTypeOfService(tos) { return setInt(this.fd, ...this.tosOption(), tos); }
  getTypeOfService() { return sys.sock(GETOPT, this.fd, ...this.tosOption()); }
  setBlocking(on) { return sys.nonblock(this.fd, !on); }
  /** Closes with a reset instead of an orderly end. */
  reset(callback) {
    if (this.closed) return -9;
    const linger = new Uint8Array(new Int32Array([1, 0]).buffer);
    const r = sys.sock(SETOPT, this.fd, SOL_SOCKET, SO_LINGER, linger);
    if (r < 0) return r;
    this.close(callback);
    return 0;
  }
  /** These two also fill `out`, as Node's handles do. */
  getsockname(out = {}) { const r = address(sys.sock(SOCKNAME, this.fd)); return typeof r === 'number' ? r : Object.assign(out, r); }
  getpeername(out = {}) { const r = address(sys.sock(PEERNAME, this.fd)); return typeof r === 'number' ? r : Object.assign(out, r); }
}

const { put } = StreamHandle.prototype;

// A descriptor that is given up when there are no others: with it, connections are taken only to be closed, as libuv does. Else the server would hear of the
// first of them for ever, and its clients nothing. It is there as long as something listens.
let spare = -1, listening = 0;
const O_CLOEXEC = 0o2000000;
function startsListening() { listening++; if (spare < 0) spare = sys.open('/dev/null', O_CLOEXEC, 0); }
function stopsListening() { if (--listening === 0 && spare >= 0) { sys.close(spare); spare = -1; } }
/** After an error `r` of ACCEPT: whether it was for want of descriptors, and who waits is turned away. */
function isFull(r, fd) {
  if (r !== EMFILE && r !== ENFILE) return false;
  turnAway(fd);
  return true;
}
function turnAway(fd) {
  if (spare < 0) return;
  sys.close(spare);
  for (;;) { const r = sys.sock(ACCEPT, fd); if (typeof r !== 'number') sys.close(r[0]); else if (r !== EINTR) break; }
  spare = sys.open('/dev/null', O_CLOEXEC, 0);
}

class ListenHandle extends Handle {
  #listens = false;
  constructor(fd, kind) { super(fd, providers.server[kind]); this.kind = kind; this.onconnection = null; }
  listen(backlog) {
    const r = sys.sock(LISTEN, this.fd, backlog);
    if (r !== 0) return r;
    this.watch(POLLIN);
    if (!this.#listens) { this.#listens = true; startsListening(); }
    return r;
  }
  release() {
    if (!this.#listens) return;
    this.#listens = false;
    stopsListening();
  }
  ready() {
    for (let i = 0; i < 64 && !this.closed; i++) {
      const r = sys.sock(ACCEPT, this.fd);
      if (typeof r === 'number') {
        if (isFull(r, this.fd)) return;
        if (r !== EAGAIN && r !== EINTR && r !== -103) this.notify(this.onconnection, r, undefined);
        return;
      }
      this.notify(this.onconnection, 0, defaultTriggerAsyncIdScope(this.wrap.id, () => streamHandle(r[0], this.kind)));
    }
  }
  getsockname() { return address(sys.sock(SOCKNAME, this.fd)); }
}

/** Programs and tools know handles by these names: a listening socket is a TCP or a Pipe as well. */
class TCP extends StreamHandle { constructor(fd) { super(fd, 'tcp'); } }
class Pipe extends StreamHandle { constructor(fd) { super(fd, 'pipe'); } }
class TTY extends StreamHandle { constructor(fd) { super(fd, 'tty'); } }
const servers = { TCP: class TCP extends ListenHandle { constructor(fd) { super(fd, 'tcp'); } }, Pipe: class Pipe extends ListenHandle { constructor(fd) { super(fd, 'pipe'); } } };
/** The handle over a descriptor of that kind; -1 for one that is to connect. */
const streamHandle = (fd, kind) => (kind === 'tcp' ? new TCP(fd) : kind === 'pipe' ? new Pipe(fd) : new TTY(fd));
const listenHandle = (fd, kind) => (kind === 'tcp' ? new servers.TCP(fd) : new servers.Pipe(fd));

// ---- addresses

const parseV4 = (host) => host.split('.').map(Number);
function parseV6(host) {
  const zone = host.indexOf('%');
  if (zone !== -1) host = host.slice(0, zone);
  const tail = /(^|:)(\d+\.\d+\.\d+\.\d+)$/.exec(host);
  if (tail) {
    const b = parseV4(tail[2]);
    host = host.slice(0, host.length - tail[2].length) + ((b[0] << 8) | b[1]).toString(16) + ':' + ((b[2] << 8) | b[3]).toString(16);
  }
  const [head, rest] = host.split('::');
  const words = (s) => (s ? s.split(':').map((w) => parseInt(w, 16)) : []);
  const a = words(head), b = rest === undefined ? [] : words(rest);
  const all = [...a, ...Array(8 - a.length - b.length).fill(0), ...b];
  return all.flatMap((w) => [w >> 8, w & 255]);
}
function formatV6(b) {
  const w = [];
  for (let i = 0; i < 16; i += 2) w.push((b[i] << 8) | b[i + 1]);
  const mapped = w.slice(0, 5).every((x) => x === 0) && w[5] === 0xffff;
  if (mapped) return `::ffff:${b[12]}.${b[13]}.${b[14]}.${b[15]}`;
  if (w[6] !== 0 && w.slice(0, 6).every((x) => x === 0)) return `::${b[12]}.${b[13]}.${b[14]}.${b[15]}`;
  let best = -1, len = 1;
  for (let i = 0; i < 8; i++) {
    let j = i;
    while (j < 8 && w[j] === 0) j++;
    if (j - i > len) { best = i; len = j - i; }
  }
  const hex = (xs) => xs.map((x) => x.toString(16)).join(':');
  return best === -1 ? hex(w) : `${hex(w.slice(0, best))}::${hex(w.slice(best + len))}`;
}
function scopeOf(host) {
  const i = host.indexOf('%');
  if (i === -1) return 0;
  const zone = host.slice(i + 1);
  if (/^\d+$/.test(zone)) return Number(zone);
  try { return Number(require('fs').readFileSync(`/sys/class/net/${zone}/ifindex`, 'utf8')) || 0; } catch { return 0; }
}
/** The sockaddr of an IP address and port. */
function inetAddr(host, port, family) {
  if (family === 6) {
    const out = new Uint8Array(28);
    out[0] = 10;
    out[2] = port >> 8; out[3] = port & 255;
    out.set(parseV6(host), 8);
    new DataView(out.buffer).setUint32(24, scopeOf(host), true);
    return out;
  }
  const out = new Uint8Array(16);
  out[0] = 2;
  out[2] = port >> 8; out[3] = port & 255;
  out.set(parseV4(host), 4);
  return out;
}
/** The sockaddr of a local socket path, or an errno. A leading NUL names an abstract socket. */
function unixAddr(path) {
  const bytes = new Uint8Array(sys.encode(path, 0)); // (not with Buffer.from(), which the program can replace)
  if (bytes.byteLength > 108) return -22;
  const out = new Uint8Array(2 + bytes.byteLength + (bytes[0] === 0 || bytes.byteLength === 108 ? 0 : 1)); // the longest has no room for a NUL
  out[0] = 1;
  out.set(bytes, 2);
  return out;
}
/** {address, family, port} (or {path} for local sockets), or an errno. */
function address(raw) {
  if (typeof raw === 'number') return raw;
  const b = new Uint8Array(raw);
  const family = b.length < 2 ? 0 : b[0] | (b[1] << 8);
  if (family === 2) return { address: `${b[4]}.${b[5]}.${b[6]}.${b[7]}`, family: 'IPv4', port: (b[2] << 8) | b[3] };
  if (family === 10) {
    const scope = new DataView(raw).getUint32(24, true);
    const text = formatV6(b.subarray(8, 24));
    return { address: scope && /^fe[89ab]/.test(text) ? `${text}%${interfaceName(scope)}` : text, family: 'IPv6', port: (b[2] << 8) | b[3] };
  }
  const end = b[2] === 0 ? b.length : b.indexOf(0, 2) === -1 ? b.length : b.indexOf(0, 2);
  return { path: Buffer.from(raw, 2, Math.max(0, end - 2)).toString() };
}
function interfaceName(index) {
  const fs = require('fs');
  try { for (const n of fs.readdirSync('/sys/class/net')) if (Number(fs.readFileSync(`/sys/class/net/${n}/ifindex`, 'utf8')) === index) return n; } catch {}
  return index;
}

/** A new stream socket of address family 1 (local), 4 or 6, as [errno] or [0, fd]. */
function openSocket(family) {
  const fd = sys.sock(SOCKET, family === 6 ? 10 : family === 4 ? 2 : 1, 1, 0);
  return fd < 0 ? [fd] : [0, fd];
}
/** Gives a new handle its socket, bound to `local` if that is given; returns 0 or an errno. */
function prepare(handle, family, local) {
  if (handle.fd < 0) {
    const { 0: err, 1: fd } = openSocket(family);
    if (err) return err;
    handle.fd = fd;
  }
  if (!local) return 0;
  setInt(handle.fd, SOL_SOCKET, SO_REUSEADDR, 1); // as libuv: old connections of that port do not matter
  return sys.sock(BIND, handle.fd, local);
}
/** Connects a new handle to `addr`; returns 0 or an errno. */
const connectTo = (handle, addr, family, done) => prepare(handle, family) || handle.dial(addr, done);
const dialFor = (handle, req, addr, family) => (typeof addr === 'number' ? addr : connectTo(handle, addr, family, (status) => req.oncomplete(status, handle, req, true, true)));
/** Binds to `addr`; returns a ListenHandle or an errno. */
function bindTo(addr, family, { ipv6Only = false, reusePort = false } = {}) {
  const { 0: err, 1: fd } = openSocket(family);
  if (err) return err;
  if (family !== 1) setInt(fd, SOL_SOCKET, SO_REUSEADDR, 1);
  if (reusePort) setInt(fd, SOL_SOCKET, SO_REUSEPORT, 1);
  if (family === 6) setInt(fd, IPPROTO_IPV6, IPV6_V6ONLY, ipv6Only ? 1 : 0);
  const r = sys.sock(BIND, fd, addr);
  if (r < 0) { sys.close(fd); return family === 1 && r === -2 ? -13 : r; } // a missing folder is EACCES, as in libuv
  return listenHandle(fd, family === 1 ? 'pipe' : 'tcp');
}
/** Binds to a path; the file goes when the handle is closed. Returns a ListenHandle or an errno. */
function bindToPath(path) {
  const permission = require('internal/process/permission'), addr = unixAddr(path);
  // (where files are restricted, the program cannot have another one removed by going to another folder)
  const file = path[0] === '\0' ? undefined : permission.enabled ? permission.resolve(path) : path;
  const handle = typeof addr === 'number' ? addr : bindTo(addr, 1);
  if (typeof handle !== 'number') ownFile(handle, file);
  return handle;
}
module.exports = { Request, Handle, StreamHandle, TCP, Pipe, servers, streamHandle, listenHandle, letGo, ListenHandle, startsListening, stopsListening, isFull, bound, prepare, connectTo, bindTo, bindToPath, fileOf, ownFile, removeFile, inetAddr, unixAddr, address, formatV6, EOF };
