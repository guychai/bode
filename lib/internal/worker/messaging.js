'use strict';
// Messages between threads: how values are packed, the two ends of a channel, and MessagePort.
//
// Inside one process a channel is a pair of queues. When one end moves to another process, the
// other end is given a Link: a socket that carries packed messages, with descriptors (more
// channel ends, shared memory, files) alongside. docs/ARCHITECTURE.md, "Workers".
const { codes: { ERR_CONSTRUCT_CALL_INVALID, ERR_CONSTRUCT_CALL_REQUIRED, ERR_INVALID_ARG_TYPE, ERR_MISSING_ARGS, ERR_INVALID_THIS, ERR_CLOSED_MESSAGE_PORT, ERR_MESSAGE_TARGET_CONTEXT_UNAVAILABLE } } = require('internal/errors');
const DOMException = require('internal/domexception');
const { Writer, Reader, isOpaque } = require('internal/serdes');
const { List } = require('internal/queue');
const { NodeEventTarget, EventTarget, Event, defineEventHandler, kNewListener, kRemoveListener, kCreateEvent, kHybridDispatch } = require('internal/event_target');
const { modeOf, uncloneable, untransferable, TRANSFERABLE, CLONEABLE, kClone, kDeserialize, kTransfer, kTransferList } = require('internal/worker/js_transferable');
const { customInspectSymbol, kEnumerableProperty } = require('internal/util');
const { AsyncContextFrame } = require('internal/async_context');
const { AsyncWrap } = require('internal/async_hooks');
const loop = require('internal/loop');
const builtins = require('internal/builtins');
const FastBuffer = Buffer[Symbol.species];

const cloneError = (message) => new DOMException(message, 'DataCloneError');
const kindOf = (v) => (v !== null && (typeof v === 'object' || typeof v === 'function') ? sys.kindOf(v) : '');
const EAGAIN = -11, EINTR = -4;
const keysOf = Object.keys;

// ---------------------------------------------------------------- packing values

const ends = new WeakMap(); // MessagePort -> End
const kFdBox = Symbol('fd');
/** A descriptor on its way to another owner; closed if nobody claims it. */
class FdBox { constructor(fd) { this[kFdBox] = fd; } take() { const fd = this[kFdBox]; this[kFdBox] = -1; return fd; } }

const JS_OBJECT = 0, PORT = 1, DESCRIPTOR = 2, WASM_MODULE = 3, WASM_MEMORY = 4;
const NONE = Object.freeze([]);
/** Stands for a message whose descriptors did not come, as the process has no more room for them. */
const BROKEN = Object.freeze({ frame: undefined, bytes: undefined, buffers: NONE, shared: NONE, hosts: NONE, moved: 0 });
const HEAD = 16; // bytes at the start of a frame on a socket

const kHostObject = require('internal/options').kHostObject;
/** Whether an object crosses in a way of its own. */
const isHost = (v) => ends.has(v) || modeOf(v) !== undefined || v instanceof FdBox || v[kHostObject] === true || require('internal/wasm').isCloneable(v);
/** Whether the native writer leaves it to the one in JavaScript. */
const isSpecial = (v) => isHost(v) || isOpaque(v);

/**
 * Packs a value: { bytes, buffers, shared, hosts }, where hosts are [JS_OBJECT, info],
 * [PORT, End] [DESCRIPTOR, fd], [WASM_MODULE, [bytes, ...options]] or [WASM_MEMORY, [place in shared, maximum, 64-bit]]. Nothing is moved out of its owner until all of it packed.
 * Plain data is packed natively (src/node_message.blood) and has `frame` instead of `bytes`: the same behind the head that it has on a socket.
 * With `direct` the message goes out at once: its buffers may then still be those of the program, of which the first `moved` are to be detached.
 */
const INVALID = 'Found invalid value in transferList.', UNSUPPORTED = 'Cannot transfer object of unsupported type.';
function pack(value, transferList = NONE, source = undefined, direct = false) {
  if (transferList.length === 0 && !uncloneable.any) {
    const loose = direct ? [] : undefined, frame = sys.serialize(value, HEAD, undefined, isSpecial, loose, direct);
    if (frame !== undefined) return { frame, bytes: undefined, buffers: loose ?? NONE, shared: NONE, hosts: NONE, moved: 0 };
  }
  const buffers = new Map(), moving = new Set();
  let immutable = false; // whether one of them is; that is told when the value is packed
  for (const t of transferList) {
    const kind = kindOf(t);
    if (kind === 'ArrayBuffer') {
      if (untransferable.has(t) || sys.addonOwns(t)) throw cloneError(UNSUPPORTED);
      if (buffers.has(t)) throw cloneError('Transfer list contains duplicate ArrayBuffer');
      if (t.detached || sys.isLockedBuffer(t)) throw cloneError(UNSUPPORTED);
      buffers.set(t, buffers.size);
      immutable ||= sys.isImmutable(t);
      continue;
    }
    if (kind === '') throw new ERR_INVALID_TRANSFER();
    if (untransferable.has(t)) throw cloneError(UNSUPPORTED);
    if (moving.has(t)) throw cloneError(`Transfer list contains duplicate ${ends.has(t) ? 'MessagePort' : 'host object'}`);
    if (ends.has(t)) {
      if (t === source) throw cloneError('Transfer list contains source port');
      if (ends.get(t) === null || stateOf(t).closing) throw cloneError('MessagePort in transfer list is already detached');
    } else if (!(modeOf(t) & TRANSFERABLE)) throw cloneError(INVALID);
    moving.add(t);
  }
  if (immutable) direct = false;
  if (moving.size === 0 && !uncloneable.any) {
    const list = [...buffers.keys()], frame = sys.serialize(value, HEAD, undefined, isSpecial, list, direct);
    if (frame !== undefined) return { frame, bytes: undefined, buffers: direct ? list : moved(list), shared: NONE, hosts: NONE, moved: direct ? buffers.size : 0 };
  }
  const wasm = require('internal/wasm'), hosts = [], objects = [], shared = [];
  // an object may bring others along
  for (const t of moving) {
    const more = ends.has(t) ? undefined : t[kTransferList]?.();
    if (more) for (const x of more) { if (ends.has(x) && ends.get(x) === null) throw cloneError('MessagePort in transfer list is already detached'); if (moving.has(x)) throw cloneError('Transfer list contains duplicate host object'); moving.add(x); }
  }
  const indexes = new Map();
  const add = (v) => {
    let i = indexes.get(v);
    if (i === undefined) { i = objects.push(v) - 1; indexes.set(v, i); }
    return i;
  };
  const share = (b) => { let i = shared.indexOf(b); if (i < 0) i = shared.push(b) - 1; return i; };
  const w = new Writer({
    fail: (message) => { throw cloneError(message); },
    isHost,
    shared: share,
    host(v, writer) {
      if (!wasm.isCloneable(v) && !moving.has(v) && !(v instanceof FdBox)) {
        const mode = ends.has(v) ? TRANSFERABLE : modeOf(v);
        if (mode === undefined || mode === 0) throw cloneError('Cannot clone object of unsupported type.');
        if (!(mode & CLONEABLE)) throw cloneError('Object that needs transfer was found in message but not listed in transferList');
      }
      writer.varint(add(v));
    },
  });
  w.transfer = buffers;
  w.header();
  w.value(value);
  for (const t of moving) add(t); // also those the value does not mention
  // the objects' own data follows, which may mention further objects
  const describe = (v) => {
    if (v instanceof FdBox) return [DESCRIPTOR, v];
    if (ends.has(v)) return [PORT, v];
    if (wasm.isModule(v)) return [WASM_MODULE, wasm.describeModule(v)];
    if (wasm.isCloneable(v)) return [WASM_MEMORY, [share(v.buffer), ...wasm.describeMemory(v)]];
    const { data, deserializeInfo } = moving.has(v) ? v[kTransfer]() : v[kClone]();
    w.value(data);
    return [JS_OBJECT, `${deserializeInfo}`];
  };
  for (let i = 0; i < objects.length; i++) hosts.push(describe(objects[i]));
  for (const h of hosts) {
    if (h[0] === PORT) h[1] = detach(h[1]);
    else if (h[0] === DESCRIPTOR) h[1] = h[1].take();
  }
  return { frame: undefined, bytes: w.release(), buffers: moved([...buffers.keys()]), shared, hosts, moved: 0 };
}
/** The buffers of `list` under new objects, in the same list. (`map` would ask the program's `constructor` for a new one.) */
function moved(list) {
  for (let i = 0; i < list.length; i++) {
    if (sys.isImmutable(list[i])) throw new TypeError('Cannot perform DetachArrayBuffer on an immutable ArrayBuffer');
    list[i] = list[i].transfer();
  }
  return list;
}
function ERR_INVALID_TRANSFER() { return cloneError(INVALID); }

const kIntrinsics = ['Object', 'Array', 'Map', 'Set', 'Date', 'RegExp', 'Boolean', 'Number', 'String', 'BigInt', 'ArrayBuffer', 'SharedArrayBuffer', 'DataView', 'Int8Array', 'Uint8Array', 'Uint8ClampedArray',
  'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array', 'Float16Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array',
  'Error', 'EvalError', 'RangeError', 'ReferenceError', 'SyntaxError', 'TypeError', 'URIError'];
/** Gives everything in a rebuilt value the prototypes of another context: `theirs` maps ours to them. */
function adopt(value, theirs) {
  const seen = new Set(), work = [value];
  while (work.length > 0) {
    const x = work.pop();
    if (x === null || typeof x !== 'object' || seen.has(x)) continue;
    const proto = theirs.get(Object.getPrototypeOf(x));
    if (proto === undefined) continue;
    seen.add(x);
    if (x instanceof Map) for (const [k, v] of x) work.push(k, v);
    else if (x instanceof Set) for (const e of x) work.push(e);
    else if (ArrayBuffer.isView(x)) work.push(x.buffer);
    if (!ArrayBuffer.isView(x)) for (const k of keysOf(x)) work.push(x[k]);
    Object.setPrototypeOf(x, proto);
  }
  return value;
}

/** Rebuilds the value; `ports` collects the MessagePorts that came with it. */
function unpack(message, ports = [], portClass = undefined) {
  if (message === BROKEN) throw Object.assign(new Error('EMFILE: too many open files, a message was lost'), { code: 'EMFILE', errno: -24 });
  if (message.hosts.length === 0 && message.shared.length === 0) {
    const from = message.frame ?? message.bytes, value = sys.deserialize(from, message.frame === undefined ? 0 : HEAD, undefined, message.buffers);
    if (value !== from) return portClass === undefined ? value : adopt(value, portClass.intrinsics);
  }
  const objects = message.hosts.map(([kind, x]) => {
    if (kind === DESCRIPTOR) return new FdBox(x);
    if (kind === PORT) { const p = attach(x, portClass); ports.push(p); return p; }
    if (kind === WASM_MODULE) return require('internal/wasm').rebuildModule(x);
    if (kind === WASM_MEMORY) return sys.wasmMemoryOver(message.shared[x[0]], x[1], x[2]);
    if (portClass !== undefined) throw new ERR_MESSAGE_TARGET_CONTEXT_UNAVAILABLE();
    const [id, name] = x.split(':');
    if (!builtins.names.has(id)) throw new Error(`Missing internal module '${id}'`);
    const m = builtins(id), C = m[name] ?? (m.name === name ? m : undefined);
    if (typeof C !== 'function' || typeof C.prototype?.[kDeserialize] !== 'function') throw new Error(`Unknown deserialize spec ${x}`);
    return new C();
  });
  const r = new Reader(bytesOf(message), {
    host: (reader) => objects[reader.varint()],
    shared: (i) => sys.aliasShared(message.shared[i]),
  });
  r.transfer = new Map(message.buffers.map((b, i) => [i, b]));
  r.header();
  const value = r.value();
  message.hosts.forEach(([kind], i) => { if (kind === JS_OBJECT) objects[i][kDeserialize](r.value()); });
  return portClass === undefined ? value : adopt(value, portClass.intrinsics);
}

const bytesOf = (message) => message.bytes ?? new Uint8Array(message.frame, HEAD);
/** Releases what an undelivered message holds. */
function discard(message) {
  for (let i = 0; i < message.moved; i++) message.buffers[i].transfer(0);
  for (const [kind, x] of message.hosts) { if (kind === PORT) x.close(); else if (kind === DESCRIPTOR && x >= 0) sys.close(x); }
}

// ---------------------------------------------------------------- messages on a socket

// A frame begins with four numbers of 32 bits: the length of what follows, how many descriptors come along, the length of
// what the last of them holds instead (or 0), and its kind: PLAIN for a flattened message, DATA for plain data as it is, whose
// large buffers are in the descriptors.
const PLAIN = 0, DATA = 1;
const BIG = 32768; // larger frames travel as shared memory, so that a reader that is busy never blocks the writer
const kKeep = 2 * 1024 * 1024; // memory for messages up to this size is used again

/** Turns a message into plain data plus descriptors. The descriptors in `keep` stay open here. */
function flatten(message, fds, close) {
  return {
    bytes: bytesOf(message), buffers: message.buffers.map((b) => (b.resizable ? [new Uint8Array(b), b.maxByteLength] : new Uint8Array(b))),
    shared: message.shared.map((b) => { const [fd, cap, room] = sys.shareBuffer(b); fds.push(fd); return [cap, b.byteLength, b.maxByteLength, b.growable, room]; }),
    hosts: message.hosts.map(([kind, x]) => {
      if (kind === DESCRIPTOR) { fds.push(x); close.push(x); return [kind, 0]; }
      return [kind, kind === PORT ? x.leave(fds, close) : x];
    }),
  };
}
function unflatten(m, take) {
  return {
    frame: undefined, moved: 0,
    bytes: m.bytes, buffers: m.buffers.map((b) => {
      if (!Array.isArray(b)) return b.byteLength === b.buffer.byteLength ? b.buffer : b.slice().buffer;
      const out = new ArrayBuffer(b[0].byteLength, { maxByteLength: b[1] });
      new Uint8Array(out).set(b[0]);
      return out;
    }),
    shared: m.shared.map(([cap, length, max, growable, room]) => { const fd = take(); return sys.attachShared(fd, cap, length, max, growable, room); }),
    hosts: m.hosts.map(([kind, x]) => [kind, kind === DESCRIPTOR ? take() : kind === PORT ? End.arrive(x, take) : x]),
  };
}
const fail = (m) => { throw new Error(m); };
function plain(value) { const w = new Writer({ fail }); w.header(); w.value(value); return w.release(); }
function unplain(bytes) { const r = new Reader(bytes); r.header(); return r.value(); }

/** One end of a socket that carries messages. */
let moving = 0; // an inspector that looks for messages in the middle of other code must not do so in the middle of this
const isMoving = () => moving > 0;
const letGo = () => { moving--; };
/** The same for someone else, until they call the function that this returns. */
function hold() { moving++; return letGo; }
class Link {
  static busy = new Set(); // links with output left to write
  constructor(fd) {
    this.fd = fd; this.input = EMPTY; this.at = 0; this.dry = false; this.fds = []; this.output = []; this.ended = false; this.closing = false; this.onReadable = undefined;
    this.kept = []; // descriptors of memory that big messages went in
    this.watched = -1;
    sys.nonblock(fd, true);
  }
  watch() {
    const want = (this.onReadable !== undefined && !this.ended ? 1 : 0) | (this.output.length > 0 ? 4 : 0);
    if (want === this.watched || this.fd < 0) return;
    this.watched = want;
    loop.watchFd(this.fd, want, (events) => {
      if (events & 4) this.flush();
      if ((events & ~4) && this.fd >= 0) this.onReadable?.();
    }, false);
  }
  send(message) {
    if (this.fd < 0) { discard(message); return; }
    if (message.frame !== undefined && this.#sendData(message)) return;
    if (message.moved > 0) message.buffers = message.buffers.map((b, i) => (i < message.moved ? b.transfer() : b));
    const fds = [], close = [];
    let body = plain(flatten(message, fds, close));
    let big = 0;
    if (body.length > BIG) {
      // memory of its own: the frame then only says how much there is
      const m = this.#seal(body);
      if (m >= 0) { big = body.length; fds.push(m); if (!this.kept.includes(m)) close.push(m); body = EMPTY; }
    }
    const frame = Buffer.allocUnsafeSlow(HEAD + body.length);
    new Uint32Array(frame.buffer, 0, 4).set([body.length, fds.length, big, PLAIN]);
    body.copy(frame, HEAD);
    this.#queue(frame, 0, fds, close);
  }
  /** A descriptor of memory with these bytes. A few are kept for the next messages, once the other side has read them. */
  #seal(bytes) {
    if (bytes.length > kKeep) return sys.sealBytes(bytes);
    for (const fd of this.kept) if (sys.sealBytes(bytes, fd) === fd) return fd;
    const fd = sys.sealBytes(bytes);
    if (fd >= 0 && this.kept.length < 2) this.kept.push(fd);
    return fd;
  }
  /** Lets go of the memory for messages. What is on its way holds it itself, but not what still waits here. */
  forget() {
    const { kept } = this, busy = new Set(this.output.flatMap((o) => (o.at === 0 ? o.fds : NONE)));
    this.kept = kept.filter((fd) => busy.has(fd));
    for (const fd of kept) if (!busy.has(fd)) sys.close(fd);
  }
  #queue(frame, at, fds, close) {
    this.output.push({ frame, at, fds, close });
    Link.busy.add(this);
    if (this.output.length === 1) this.flush();
  }
  /** Sends plain data as it is. False when there are not enough descriptors for its buffers. */
  #sendData({ frame, buffers, moved }) {
    const big = frame.byteLength - HEAD > BIG;
    if (buffers.length === 0 && !big) {
      const n = this.output.length > 0 ? 0 : sys.sendmsg(this.fd, frame, 0);
      if (n !== frame.byteLength) this.#queue(new Uint8Array(frame), Math.max(n, 0), NONE, NONE);
      return true;
    }
    const fds = [];
    const seal = (bytes) => { const fd = this.#seal(bytes); if (fd >= 0) fds.push(fd); return fd >= 0; };
    const passing = () => fds.filter((fd) => !this.kept.includes(fd));
    if (!buffers.every(seal) || big && !seal(new Uint8Array(frame, HEAD))) { for (const fd of passing()) sys.close(fd); this.forget(); return false; }
    for (let i = 0; i < moved; i++) buffers[i].transfer(0);
    const head = new Uint32Array(frame, 0, 4);
    head[1] = fds.length;
    if (big) { head[2] = head[0]; head[0] = 0; }
    this.#queue(big ? new Uint8Array(frame.slice(0, HEAD)) : new Uint8Array(frame), 0, fds, passing());
    return true;
  }
  flush() { moving++; try { this.#flush(); } finally { moving--; } }
  #flush() {
    while (this.output.length > 0) {
      if (this.output.length > 1) this.#join();
      const o = this.output[0];
      const n = o.at === 0 ? sys.sendmsg(this.fd, o.frame, 0, ...o.fds) : sys.sendmsg(this.fd, o.frame, o.at);
      if (n === EINTR) continue;
      if (n === EAGAIN) break;
      if (n < 0) { this.dropOutput(); break; } // nobody reads any more
      // the thread may be stopped at any call, and then flushes what is left
      const { close } = o;
      o.at += n; o.close = [];
      for (const fd of close) sys.close(fd);
      if (o.at === o.frame.length) this.output.shift();
    }
    if (this.output.length === 0) Link.busy.delete(this);
    if (this.output.length === 0 && this.closing) this.shut(); else this.watch();
  }
  /** Makes one of the frames at the front, if they are small and without descriptors. */
  #join() {
    const { output } = this;
    let count = 0, size = 0;
    while (count < output.length && output[count].fds.length === 0 && size < chunk.length) { size += output[count].frame.length - output[count].at; count++; }
    if (count < 2) return;
    const frame = new Uint8Array(size);
    let to = 0;
    for (let i = 0; i < count; i++) { const o = output[i], rest = o.at === 0 ? o.frame : o.frame.subarray(o.at); frame.set(rest, to); to += rest.length; }
    output.splice(0, count, { frame, at: 0, fds: NONE, close: NONE });
  }
  /** Writes everything out, waiting up to `ms`. */
  flushNow(ms = 2000) {
    const until = sys.now() + ms;
    while (this.output.length > 0 && this.fd >= 0 && sys.now() < until) { this.flush(); if (this.output.length > 0) sys.poll([this.fd, 4], 20); }
  }
  dropOutput() { for (const o of this.output) for (const fd of o.close) sys.close(fd); this.output = []; }
  /** Reads what has arrived. */
  fill() { moving++; try { this.#fill(); } finally { moving--; } }
  #fill() {
    while (!this.ended && this.fd >= 0) {
      const came = sys.recvmsg(this.fd, chunk), n = came[0], more = came.length > 1;
      if (n === EINTR) continue;
      if (n === EAGAIN) { this.dry = true; break; }
      if (n <= 0) { this.ended = true; break; }
      if (more) this.fds.push(...came.slice(1));
      const got = new FastBuffer(chunk.buffer.slice(0, n));
      this.input = this.at === this.input.length ? got : Buffer.concat([this.input.subarray(this.at), got]);
      this.at = 0;
      if (n < chunk.length && !more) { this.dry = true; break; } // after descriptors there may be more
    }
    if (this.ended) this.watch();
  }
  /** The next whole message, if there is one. With `wait`, one that has begun to arrive is waited for. */
  next(wait) { moving++; try { return this.#next(wait); } finally { moving--; } }
  #next(wait) {
    for (;;) {
      const { input, at } = this, have = input.length - at;
      if (have >= HEAD) {
        const size = wordAt(input, at), count = wordAt(input, at + 4), big = wordAt(input, at + 8), kind = input[at + 12];
        if (have >= HEAD + size && (this.fds.length >= count || this.fds.includes(-1))) {
          this.at = at + HEAD + size;
          const fds = count === 0 ? NONE : this.#take(count);
          if (fds === undefined) return BROKEN;
          const body = big > 0 ? new Uint8Array(sys.unsealBytes(fds.pop())) : input.subarray(at + HEAD, this.at);
          if (kind === DATA) return { frame: undefined, bytes: body, buffers: fds.map(sys.unsealBytes), shared: NONE, hosts: NONE, moved: 0 };
          return unflatten(unplain(body), () => fds.shift());
        }
        if (this.ended) return undefined;
        // the rest is on its way, but the other side may be busy for long
        if (!wait && this.dry) return undefined;
        // (it may wait as well, for what is left to write here)
        if (this.dry) { sys.poll([this.fd, this.output.length > 0 ? 5 : 1], 1000); if (this.output.length > 0) this.flush(); if (this.fd < 0) return undefined; }
        this.fill();
        if (this.input.length - this.at === have && this.ended) return undefined;
        continue;
      }
      if (this.ended || this.dry) return undefined;
      this.fill();
      if (this.input.length - this.at === have) return undefined;
    }
  }
  /** The descriptors of a message; undefined if some of them were lost, as this process may have no more. Those of a message come together, and -1 stands for the lost. */
  #take(count) {
    const lost = this.fds.indexOf(-1);
    if (lost < 0 || lost >= count) return this.fds.splice(0, count);
    for (const fd of this.fds.splice(0, lost + 1)) if (fd >= 0) sys.close(fd);
    return undefined;
  }
  close() { this.onReadable = undefined; if (this.output.length > 0) { this.closing = true; this.watched = -1; this.watch(); } else this.shut(); }
  shut() { if (this.fd < 0) return; this.dropOutput(); this.forget(); loop.unwatchFd(this.fd); sys.close(this.fd); this.fd = -1; for (const fd of this.fds) if (fd >= 0) sys.close(fd); this.fds = []; }
}
const wordAt = (b, at) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;
const chunk = Buffer.allocUnsafeSlow(65536), EMPTY = Buffer.allocUnsafeSlow(0);

// ---------------------------------------------------------------- channel ends

let created = 0;
const CLOSED = { closed: true }; // queued after the last message of an end that closed

/** What a MessagePort holds, and what moves when a port is transferred. */
class End {
  constructor() { this.order = ++created; this.queue = new List(); this.peer = undefined; this.link = undefined; this.port = undefined; this.closed = false; this.waking = false; }
  static pair() { const a = new End(), b = new End(); a.peer = b; b.peer = a; return [a, b]; }

  /** Hands a message to the other side. */
  post(message) {
    if (this.link) this.link.send(message);
    else if (this.peer) this.peer.receive(message);
    else discard(message);
  }
  receive(message) { this.queue.push(message); this.wake(); }
  wake() {
    if (this.port === undefined || this.waking) return;
    this.waking = true;
    loop.wake(() => { this.waking = false; if (this.port !== undefined) deliver(this.port, this); }, this.order);
  }
  connect(link) { this.peer = undefined; this.link = link; if (this.port !== undefined) this.listen(); }
  listen() { if (this.link) { this.link.onReadable = () => { this.waking = false; deliver(this.port, this); }; this.link.watch(); if (this.link.input.length > this.link.at || this.queue.length > 0) this.wake(); } else if (this.queue.length > 0) this.wake(); }
  /** Moves what the socket has into the queue; without `look` only what may be there without a look at it. For `wait` see next(). */
  pull(look = true, wait = true) {
    const { link } = this;
    if (!link) return;
    if (this.queue.last() === CLOSED) return;
    if (look) link.dry = false;
    moving++;
    try { for (let m; (m = link.next(wait)) !== undefined;) this.queue.push(m); } finally { moving--; }
    if (link.ended) this.queue.push(CLOSED);
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    for (const m of this.queue.all()) if (m !== CLOSED) discard(m);
    this.queue = new List();
    if (this.peer) { const p = this.peer; this.peer = undefined; p.peer = undefined; p.receive(CLOSED); }
    if (this.link) { this.link.close(); this.link = undefined; }
  }
  /** Describes this end for another process, which gets a descriptor to reach the other side. */
  leave(fds, close) {
    const queue = this.queue.all();
    this.queue = new List();
    const ended = queue.at(-1) === CLOSED;
    if (ended) queue.pop();
    const out = { queue: queue.map((m) => flatten(m, fds, close)), ended, linked: false, input: undefined, waiting: 0 };
    if (this.peer) {
      const pair = sys.socketpair();
      if (typeof pair === 'number') throw new (require('internal/errors').ErrnoException)(pair, 'socketpair');
      const [a, b] = pair;
      this.peer.connect(new Link(b));
      this.peer = undefined;
      fds.push(a); close.push(a); out.linked = true;
    } else if (this.link) {
      const { link } = this;
      link.flushNow();
      link.forget();
      loop.unwatchFd(link.fd);
      out.input = Buffer.from(link.input.subarray(link.at)); out.waiting = link.fds.length; out.linked = true;
      fds.push(link.fd, ...link.fds); close.push(link.fd, ...link.fds);
      this.link = undefined;
    }
    this.closed = true;
    return out;
  }
  static arrive(data, take) {
    const e = new End();
    for (const m of data.queue) e.queue.push(unflatten(m, take));
    if (data.linked) {
      e.link = new Link(take());
      if (data.input) { e.link.input = Buffer.from(data.input); for (let i = 0; i < data.waiting; i++) e.link.fds.push(take()); }
    } else e.queue.push(CLOSED);
    return e;
  }
}

// ---------------------------------------------------------------- MessagePort

const kReceivingPorts = Symbol('kCurrentlyReceivingPorts');
let constructing = false;

function MessagePort() {
  if (!constructing) throw new ERR_CONSTRUCT_CALL_INVALID();
}
Object.setPrototypeOf(MessagePort, NodeEventTarget);
MessagePort.prototype = Object.create(NodeEventTarget.prototype);

const portState = new WeakMap(); // MessagePort -> { started, refed, closing, frame, context }
const stateOf = (p) => { const s = portState.get(p); if (s === undefined) throw new TypeError('Illegal invocation'); return s; };

/** A MessagePort (or, in another context, an object like one) for a channel end. */
function attach(end, make = undefined) {
  let port;
  if (make !== undefined) port = make();
  else {
    constructing = true;
    try { port = new MessagePort(); } finally { constructing = false; }
    require('internal/event_target').initEventTarget(port, true);
  }
  ends.set(port, end);
  portState.set(port, { started: false, refed: false, closing: false, active: false });
  end.port = port;
  portState.get(port).wrap = new AsyncWrap('MESSAGEPORT', port);
  end.listen();
  return port;
}
function setRef(port, on) {
  const s = stateOf(port);
  if (s.closing || ends.get(port) === null) on = false;
  if (s.refed === on) return;
  s.refed = on; loop.addActive(on ? 1 : -1);
  if (on) loop.ports.set(s.wrap, port); else loop.ports.delete(s.wrap);
}
/** Takes the channel end out of a port that is being transferred. */
function detach(port) {
  const end = ends.get(port);
  setRef(port, false);
  ends.set(port, null);
  end.port = undefined;
  stateOf(port).wrap.destroy();
  if (end.link) { end.link.onReadable = undefined; end.link.watch(); }
  return end;
}
function emitMessage(port, data, ports, type) {
  if (typeof port[kHybridDispatch] === 'function') { port[kReceivingPorts] = ports; port[kHybridDispatch](data, type, undefined); return; }
  // a port that lives in another context
  const handler = port[`on${type}`];
  if (typeof handler === 'function') Reflect.apply(handler, port, [{ data, target: port, type, ports }]);
}
/** Emits the first message of the queue. */
function emitFirst(port, s, end) {
  moving++;
  if (end.queue.length === 0 || end.queue.peek() === CLOSED) { moving--; return; } // an inspector took it just now
  const packed = end.queue.shift();
  loop.makeCallbackIn(s.wrap, () => {
    const ports = [];
    let data, type = 'message';
    try { data = unpack(packed, ports, s.make); } catch (err) { data = err; type = 'messageerror'; }
    if (s.heard !== undefined) { s.heard(data, letGo); return; }
    moving--;
    emitMessage(port, data, s.make === undefined ? ports : adopt(ports, s.make.intrinsics), type);
  });
}
/** The messages of a port go to `heard` instead of being events. It gets them on hold: the second argument ends that. */
function listenTo(port, heard) { stateOf(port).heard = heard; port.start(); }
/** Emits what is left on a port whose other end is gone, until someone closes it. */
function drain(port) {
  const s = stateOf(port), end = ends.get(port);
  while (end !== null && !s.closing && ends.get(port) === end) {
    if (end.queue.length === 0) end.pull();
    if (end.queue.length === 0 || end.queue.peek() === CLOSED) return;
    emitFirst(port, s, end);
  }
}
/** Emits the messages that are waiting, each as a callback of its own. */
function deliver(port, end) {
  const s = stateOf(port);
  if (s.closing) return;
  end.pull(true, false);
  let limit = Math.max(end.queue.length, 1000);
  while (limit-- > 0 && end.queue.length > 0 && ends.get(port) === end) {
    const m = end.queue.peek();
    if (m === CLOSED) { end.queue.shift(); closePort(port); return; }
    if (!s.started) return;
    emitFirst(port, s, end);
    if (end.queue.length === 0) end.pull(false, false);
  }
  if (end.queue.length > 0 && ends.get(port) === end) end.wake();
}
function closePort(port) {
  const s = stateOf(port), end = ends.get(port);
  if (end === null || s.closing) return;
  s.closing = true;
  loop.queueClose(() => {
    if (s.refed) { s.refed = false; loop.addActive(-1); loop.ports.delete(s.wrap); }
    if (ends.get(port) === end) { ends.set(port, null); end.port = undefined; }
    end.close();
    if (typeof port[kHybridDispatch] === 'function') { const e = new Event('close'); port[kHybridDispatch](e, 'close', e); port.removeAllListeners?.('close'); } else if (typeof port.onclose === 'function') port.onclose();
    s.wrap.destroy();
  });
}

/** The transfer list of postMessage(value, listOrOptions). */
function transferArgument(arg) {
  if (arg === undefined || arg === null) return NONE;
  const listError = () => { throw new ERR_INVALID_ARG_TYPE_MESSAGE('Optional transferList argument must be an iterable'); };
  if (typeof arg !== 'object' && typeof arg !== 'function') listError();
  const direct = readIterable(arg);
  if (direct !== undefined) return direct;
  const { transfer } = arg;
  if (transfer === undefined) return [];
  const list = transfer !== null && (typeof transfer === 'object' || typeof transfer === 'function') ? readIterable(transfer) : undefined;
  if (list === undefined) throw new ERR_INVALID_ARG_TYPE_MESSAGE('Optional options.transfer argument must be an iterable');
  return list;
}
function readIterable(o) {
  const method = o[Symbol.iterator];
  if (typeof method !== 'function') return undefined;
  const it = Reflect.apply(method, o, []);
  if (it === null || typeof it !== 'object' || typeof it.next !== 'function') return undefined;
  const out = [];
  for (;;) { const r = it.next(); if (r === null || typeof r !== 'object') return undefined; if (r.done) return out; out.push(r.value); }
}
function ERR_INVALID_ARG_TYPE_MESSAGE(message) { const e = new TypeError(message); e.code = 'ERR_INVALID_ARG_TYPE'; return e; }

const methods = {
  postMessage(message = undefined, transferList = undefined) {
    const s = stateOf(this);
    if (arguments.length === 0) throw Object.assign(new TypeError('Not enough arguments to MessagePort.postMessage'), { code: 'ERR_MISSING_ARGS' });
    const end = ends.get(this), list = transferArgument(transferList);
    const self = end && end.peer?.port !== undefined && list.includes(end.peer.port);
    const packed = pack(message, list, this, end?.link !== undefined);
    if (end === null || s.closing) { discard(packed); return undefined; }
    if (self) {
      // the other end went along: nobody can read this any more
      discard(packed);
      closePort(this);
      process.emitWarning('The target port was posted to itself, and the communication channel was lost');
      return true;
    }
    end.post(packed);
    return true;
  },
  start() { const s = stateOf(this), end = ends.get(this); if (end === null || s.closing) return; s.started = true; if (end.queue.length > 0) end.wake(); },
  close(cb) { stateOf(this); if (typeof cb === 'function') this.once?.('close', cb); closePort(this); },
  ref() { stateOf(this); setRef(this, true); },
  unref() { stateOf(this); setRef(this, false); },
  hasRef() { return stateOf(this).refed; },
};
// (in Node's order)
for (const name of ['postMessage', 'start', 'constructor', 'ref', 'unref', 'hasRef']) {
  Object.defineProperty(MessagePort.prototype, name, { __proto__: null, value: name === 'constructor' ? MessagePort : methods[name], writable: true, enumerable: name !== 'constructor', configurable: true });
}
defineEventHandler(MessagePort.prototype, 'message');
defineEventHandler(MessagePort.prototype, 'messageerror');
MessagePort.prototype.close = methods.close;
const hidden = (value) => ({ __proto__: null, value, writable: true, enumerable: false, configurable: true });
// a port listens, and keeps the process alive, while someone wants its messages
function onNewListener(size, type, ...rest) { if (type === 'message' && size === 1 && ends.get(this)) { setRef(this, true); methods.start.call(this); } return NodeEventTarget.prototype[kNewListener]?.call(this, size, type, ...rest); }
function onRemoveListener(size, type) { if (type === 'message' && size === 0 && ends.get(this)) { setRef(this, false); stateOf(this).started = false; } }
function createEvent(type, data) {
  if (type !== 'message' && type !== 'messageerror') return NodeEventTarget.prototype[kCreateEvent].call(this, type, data);
  const ports = this[kReceivingPorts]; this[kReceivingPorts] = undefined;
  return new MessageEvent(type, { data, ports });
}
Object.defineProperties(MessagePort.prototype, {
  [kNewListener]: hidden(onNewListener), [kRemoveListener]: hidden(onRemoveListener), [kCreateEvent]: hidden(createEvent),
  [kReceivingPorts]: hidden(undefined),
  [customInspectSymbol]: { __proto__: null, value: function inspect() {
    const s = portState.get(this);
    if (s === undefined) return this;
    return Object.assign({ __proto__: MessagePort.prototype }, ends.get(this) === null ? { active: false } : { active: true, refed: s.refed }, this);
  } },
  [Symbol.toStringTag]: { __proto__: null, value: 'MessagePort', writable: false, enumerable: false, configurable: true },
});

class MessageChannelImpl { constructor() { const [a, b] = End.pair(); this.port1 = attach(a); this.port2 = attach(b); } }
function MessageChannel() {
  if (new.target === undefined) throw new ERR_CONSTRUCT_CALL_REQUIRED('MessageChannel');
  return Reflect.construct(MessageChannelImpl, [], new.target);
}
Object.defineProperty(MessageChannel.prototype, Symbol.toStringTag, { __proto__: null, value: 'MessageChannel', writable: false, enumerable: false, configurable: true });

/** Takes one message off a port, delivered or not: [value] or undefined. */
function receive(port) {
  const end = ends.get(port);
  if (end === null) return undefined;
  if (end.queue.length === 0) end.pull();
  if (end.queue.length === 0 || end.queue.peek() === CLOSED) return undefined;
  return [unpack(end.queue.shift(), [], stateOf(port).make)];
}

// ---------------------------------------------------------------- MessageEvent

const messageStates = new WeakMap();
const messageState = (e) => { const s = messageStates.get(e); if (s === undefined) throw new ERR_INVALID_THIS('MessageEvent'); return s; };
class MessageEvent extends Event {
  constructor(type, init = {}) {
    if (arguments.length === 0) throw new TypeError('MessageEvent constructor: 1 argument required, but 0 found.');
    if (init !== null && typeof init !== 'object' && typeof init !== 'function') throw new TypeError(`MessageEvent constructor: Expected ${String(init)} to be one of: Null, Undefined, Object.`);
    super(type, init);
    init ??= {};
    const { data = null, origin = '', lastEventId = '', source = null } = init;
    const show = (v) => (typeof v === 'object' && v !== null ? require('internal/inspect').inspect(v) : String(v));
    const check = (v, name) => { if (!ends.has(v)) throw new TypeError(`MessageEvent constructor: Expected ${name} ("${show(v)}") to be an instance of MessagePort.`); };
    if (source !== null) check(source, 'eventInitDict.source');
    let ports = [];
    if (init.ports !== undefined) {
      if (typeof init.ports?.[Symbol.iterator] !== 'function') throw new TypeError(`MessageEvent constructor: eventInitDict.ports (${show(init.ports)}) is not iterable.`);
      ports = [...init.ports];
      ports.forEach((p, i) => check(p, `eventInitDict.ports[${i}]`));
    }
    messageStates.set(this, { data, origin: `${origin}`, lastEventId: `${lastEventId}`, source, ports });
  }
  get data() { return messageState(this).data; }
  get origin() { return messageState(this).origin; }
  get lastEventId() { return messageState(this).lastEventId; }
  get source() { return messageState(this).source; }
  get ports() { return messageState(this).ports; }
  /** Unlike in browsers this makes a new event, as undici does. */
  initMessageEvent(type, bubbles = false, cancelable = false, data = null, origin = '', lastEventId = '', source = null, ports = []) {
    messageState(this);
    if (arguments.length === 0) throw new ERR_MISSING_ARGS('type');
    return new MessageEvent(type, { bubbles, cancelable, data, origin, lastEventId, source, ports });
  }
}
Object.defineProperties(MessageEvent.prototype, { initMessageEvent: kEnumerableProperty, data: kEnumerableProperty, origin: kEnumerableProperty, lastEventId: kEnumerableProperty, source: kEnumerableProperty, ports: kEnumerableProperty, [Symbol.toStringTag]: { __proto__: null, value: 'MessageEvent', configurable: true } });

// ---------------------------------------------------------------- BroadcastChannel

const groups = new Map(); // name -> Set of BroadcastChannel
const relays = new Set(); // functions (name, message, origin) that pass a broadcast on to other threads
const kName = Symbol('kName'), kHandle = Symbol('kHandle');
const channelOf = (c) => { const h = c?.[kHandle]; if (h === undefined) throw new ERR_INVALID_THIS('BroadcastChannel'); return h; };
class BroadcastChannel extends EventTarget {
  constructor(name) {
    if (arguments.length === 0) throw new ERR_MISSING_ARGS('name');
    super();
    this[kName] = `${name}`;
    const end = new End();
    const port = attach(end);
    this[kHandle] = { port, end, open: true };
    port[kHybridDispatch] = (data, type) => { if (type !== 'close' && this[kHandle].open) this.dispatchEvent(new MessageEvent(type, { data })); };
    let g = groups.get(this[kName]);
    if (g === undefined) { groups.set(this[kName], g = new Set()); }
    g.add(this);
    methods.start.call(port);
    setRef(port, true);
    // the internals stay out of sight
    for (const k of [kName, kHandle]) Object.defineProperty(this, k, { enumerable: false });
  }
  [customInspectSymbol](depth, options) {
    channelOf(this);
    if (depth < 0) return 'BroadcastChannel';
    return `BroadcastChannel ${require('internal/inspect').inspect({ name: this[kName], active: this[kHandle].open }, { ...options, depth: options.depth == null ? null : options.depth - 1 })}`;
  }
  get name() { channelOf(this); return this[kName]; }
  close() {
    const h = channelOf(this);
    if (!h.open) return;
    h.open = false;
    const g = groups.get(this[kName]);
    g.delete(this);
    if (g.size === 0) { groups.delete(this[kName]); }
    closePort(h.port);
  }
  postMessage(message) {
    const h = channelOf(this);
    if (arguments.length === 0) throw new ERR_MISSING_ARGS('message');
    if (!h.open) throw new DOMException('BroadcastChannel is closed.', 'InvalidStateError');
    const packed = pack(message);
    broadcast(this[kName], packed, this, undefined);
  }
  ref() { setRef(channelOf(this).port, true); return this; }
  unref() { setRef(channelOf(this).port, false); return this; }
}
/** Delivers to every channel of that name except `from`; `origin` is the relay it came through. */
function broadcast(name, packed, from, origin) {
  for (const c of groups.get(name) ?? []) if (c !== from) c[kHandle].end.receive(packed);
  for (const r of relays) if (r !== origin) r.send(name, packed);
}
Object.defineProperties(BroadcastChannel.prototype, {
  name: kEnumerableProperty, close: kEnumerableProperty, postMessage: kEnumerableProperty,
  [Symbol.toStringTag]: { __proto__: null, value: 'BroadcastChannel', writable: false, enumerable: false, configurable: true },
});
defineEventHandler(BroadcastChannel.prototype, 'message');
defineEventHandler(BroadcastChannel.prototype, 'messageerror');

function receiveMessageOnPort(port) {
  const target = port?.[kHandle]?.port ?? port;
  if (target === null || typeof target !== 'object' || !ends.has(target)) { const e = new TypeError('The "port" argument must be a MessagePort instance'); e.code = 'ERR_INVALID_ARG_TYPE'; throw e; }
  const m = receive(target);
  return m === undefined ? undefined : { message: m[0] };
}

/** Re-creates a port for use in another vm context, where it has no EventTarget methods. */
function moveMessagePortToContext(...args) {
  const [port, context] = args;
  if (!ends.has(port)) { const e = new TypeError('The "port" argument must be a MessagePort instance'); e.code = 'ERR_INVALID_ARG_TYPE'; throw e; }
  if (ends.get(port) === null || stateOf(port).closing) throw new ERR_CLOSED_MESSAGE_PORT();
  const vm = require('vm');
  if (!vm.isContext(context)) throw new ERR_INVALID_ARG_TYPE('context', 'vm.Context', context);
  const shape = vm.runInContext(`((m) => {
    class DOMException extends Error { constructor(e) { super(e.message); Object.defineProperties(this, { name: { value: e.name }, code: { value: e.code } }); } }
    const call = (f, self, args) => { try { return m[f](self, args); } catch (e) { if (e.constructor.name === 'DOMException') throw new DOMException(e); throw e; } };
    const wrap = (f) => ({ [f.name](...args) { return call(f.name, this, args); } })[f.name];
    class MessagePort { constructor() { throw new TypeError('Illegal constructor'); } }
    for (const k of Object.keys(m)) Object.defineProperty(MessagePort.prototype, k, { value: wrap({ name: k }), writable: true, enumerable: true, configurable: true });
    return () => { const p = Object.create(MessagePort.prototype); p.onmessage = undefined; return p; };
  })`, context)(Object.fromEntries(Object.keys(methods).map((k) => [k, (self, args) => Reflect.apply(methods[k], self, args)])));
  shape.intrinsics = new Map(vm.runInContext(`[${kIntrinsics}]`, context).map((C, i) => [globalThis[kIntrinsics[i]].prototype, C.prototype]));
  const end = detach(port);
  const moved = attach(end, shape);
  stateOf(moved).make = shape;
  return moved;
}

module.exports = {
  isMoving, hold, listenTo,
  pack, unpack, discard, flatten, unflatten, plain, unplain, Link, End, attach, detach, FdBox, MessagePort, MessageChannel, MessageEvent, BroadcastChannel, receive, drain, kReceivingPorts, receiveMessageOnPort,
  moveMessagePortToContext, setRef, closePort, endOf: (p) => ends.get(p), cloneError, broadcast, relays, groups, CLOSED,
};
