'use strict';
// Messages between threads: how values are packed, the two ends of a channel, and MessagePort.
//
// Inside one thread a channel is a pair of queues. When one end moves to another thread, both get
// a Link: queues of packed messages in memory that both have, and a socket for descriptors (more
// channel ends, shared memory, files) and to wake the other side. docs/ARCHITECTURE.md, "Workers".
const { codes: { ERR_CONSTRUCT_CALL_INVALID, ERR_CONSTRUCT_CALL_REQUIRED, ERR_MISSING_ARGS, ERR_INVALID_THIS, ERR_CLOSED_MESSAGE_PORT, ERR_MESSAGE_TARGET_CONTEXT_UNAVAILABLE } } = require('internal/errors');
const DOMException = require('internal/domexception');
const { Writer, Reader, isOpaque, quietly, corrupt, NO_ROOM, bytesIn, mostIn, canResize, isDetached, describe: describeValue } = require('internal/serdes');
const { List } = require('internal/queue');
const { NodeEventTarget, EventTarget, Event, defineEventHandler, kNewListener, kRemoveListener, kCreateEvent, kHybridDispatch } = require('internal/event_target');
const { markTransferMode, modeOf, uncloneable, untransferable, TRANSFERABLE, CLONEABLE, kClone, kDeserialize, kTransfer, kTransferList } = require('internal/worker/js_transferable');
const { customInspectSymbol, kEnumerableProperty } = require('internal/util');
const { AsyncContextFrame } = require('internal/async_context');
const { AsyncWrap } = require('internal/async_hooks');
const loop = require('internal/loop');
const builtins = require('internal/builtins');
const FastBuffer = Buffer[Symbol.species];

const cloneError = (message) => new DOMException(message, 'DataCloneError');
const noRoom = () => cloneError(NO_ROOM);
const kindOf = (v) => (v !== null && (typeof v === 'object' || typeof v === 'function') ? sys.kindOf(v) : '');
const EAGAIN = -11, EINTR = -4;
const keysOf = Object.keys, { isArray } = Array;

// ---------------------------------------------------------------- packing values

const ends = new WeakMap(); // MessagePort -> End
require('internal/options').hostKinds.push((v) => ends.has(v));
/** A descriptor on its way to another owner; closed if nobody claims it. */
class FdBox { #fd; constructor(fd) { this.#fd = fd; } take() { const fd = this.#fd; this.#fd = -1; return fd; } static is(v) { return #fd in v; } }

const JS_OBJECT = 0, PORT = 1, DESCRIPTOR = 2, WASM_MODULE = 3, WASM_MEMORY = 4;
const NONE = Object.freeze([]);
/** Stands for a message whose descriptors did not come, as the process has no more room for them. */
const BROKEN = Object.freeze({ frame: undefined, bytes: undefined, buffers: NONE, shared: NONE, hosts: NONE, moved: 0 });
/** Stands for one that this side had not enough memory for. */
const LOST = Object.freeze({ ...BROKEN });
const HEAD = 16; // bytes at the start of a frame on a socket

const kHostObject = require('internal/options').kHostObject;
const isMoved = (v) => ends.has(v) || modeOf(v) !== undefined || FdBox.is(v) || require('internal/wasm').isCloneable(v);
/** Whether an object crosses in a way of its own. No trap of a proxy runs. */
const isHost = (v) => isMoved(v) || quietly(v, kHostObject) === true;
/** Whether the native writer leaves it to the one in JavaScript. It asks for none that has a proxy above it. */
const isSpecial = (v) => isMoved(v) || v[kHostObject] === true || isOpaque(v);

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
    if (frame === null) throw noRoom();
    if (frame !== undefined) return { frame, bytes: undefined, buffers: loose ?? NONE, shared: NONE, hosts: NONE, moved: 0, once: direct };
  }
  const buffers = new Map(), moving = new Set();
  let immutable = false; // whether one of them is; that is told when the value is packed
  for (const t of transferList) {
    const kind = kindOf(t);
    if (kind === 'ArrayBuffer') {
      if (untransferable.has(t) || sys.addonOwns(t)) throw cloneError(UNSUPPORTED);
      if (buffers.has(t)) throw cloneError('Transfer list contains duplicate ArrayBuffer');
      if (isDetached(t) || sys.isLockedBuffer(t)) throw cloneError(UNSUPPORTED);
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
    if (frame === null) throw noRoom();
    if (frame !== undefined) return { frame, bytes: undefined, buffers: direct ? present(list) : moved(list), shared: NONE, hosts: NONE, moved: direct ? buffers.size : 0, once: direct };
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
      if (!wasm.isCloneable(v) && !moving.has(v) && !FdBox.is(v)) {
        const mode = ends.has(v) ? (ends.get(v) === null || stateOf(v).closing ? 0 : TRANSFERABLE) : modeOf(v);
        if (mode === undefined || mode === 0) throw cloneError(typeof v === 'function' ? `${describeValue(v)} could not be cloned.` : 'Cannot clone object of unsupported type.');
        if (!(mode & CLONEABLE)) throw cloneError('Object that needs transfer was found in message but not listed in transferList');
      }
      writer.varint(add(v));
    },
  });
  w.transfer = buffers;
  w.header();
  w.value(value);
  for (const t of moving) add(t); // also those the value does not mention
  const list = [...buffers.keys()];
  // the objects' own data follows, which may mention further objects
  const describe = (v) => {
    if (FdBox.is(v)) return [DESCRIPTOR, v];
    if (ends.has(v)) return [PORT, v];
    if (wasm.isModule(v)) return [WASM_MODULE, wasm.describeModule(v)];
    if (wasm.isCloneable(v)) return [WASM_MEMORY, [share(sys.wasmMemoryBuffer(v)), ...wasm.describeMemory(v)]];
    const { data, deserializeInfo } = moving.has(v) ? v[kTransfer]() : v[kClone]();
    w.value(data);
    return [JS_OBJECT, `${deserializeInfo}`];
  };
  for (let i = 0; i < objects.length; i++) hosts.push(describe(objects[i]));
  // (on the way to another thread it is copied some times more, and then the ports are gone)
  if (direct && !sys.hasRoom(5 * list.reduce((n, b) => n + bytesIn(b), w.at))) throw noRoom();
  // (a getter may have closed one meanwhile, or sent it away)
  for (const [kind, port] of hosts) if (kind === PORT && ends.get(port) === null) throw cloneError('MessagePort in transfer list is already detached');
  for (const h of hosts) {
    if (h[0] === PORT) h[1] = detach(h[1]);
    else if (h[0] === DESCRIPTOR) h[1] = h[1].take();
  }
  return { frame: undefined, bytes: w.release(), buffers: moved(list), shared, hosts, moved: 0 };
}
const transfer = Function.prototype.call.bind(ArrayBuffer.prototype.transfer);
/** Puts empty buffers in place of those that a getter detached while the value was packed. */
function present(list) {
  for (let i = 0; i < list.length; i++) if (isDetached(list[i])) list[i] = new ArrayBuffer(0);
  return list;
}
/** The buffers of `list` under new objects, which belong to this realm, in the same list. (`map` would ask the program's `constructor` for a new one.) */
function moved(list) {
  present(list);
  for (let i = 0; i < list.length; i++) {
    if (sys.isImmutable(list[i])) throw new TypeError('Cannot perform DetachArrayBuffer on an immutable ArrayBuffer');
    list[i] = transfer(list[i]);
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
  if (message === LOST) throw corrupt();
  if (message === BROKEN) throw Object.assign(new Error('EMFILE: too many open files, a message was lost'), { code: 'EMFILE', errno: -24 });
  if (message.hosts.length === 0 && message.shared.length === 0) {
    const from = message.frame ?? message.bytes, value = sys.deserialize(from, message.frame === undefined ? 0 : HEAD, undefined, message.buffers);
    if (value !== from) return portClass === undefined ? value : adopt(value, portClass.intrinsics);
  }
  const objects = message.hosts.map(([kind, x]) => {
    if (kind === DESCRIPTOR) return new FdBox(x);
    if (kind === PORT) { const p = attach(x, portClass); ports.push(p); return p; }
    if (kind === WASM_MODULE) return require('internal/wasm').rebuildModule(x);
    if (kind === WASM_MEMORY) return require('internal/wasm').rebuildMemory(message.shared[x[0]], x[1], x[2]);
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
  for (let i = 0; i < message.moved; i++) sys.detach(message.buffers[i]);
  for (const [kind, x] of message.hosts) { if (kind === PORT) x.close(); else if (kind === DESCRIPTOR && x >= 0) sys.close(x); }
}

// ---------------------------------------------------------------- messages to another thread

// A frame begins with four numbers of 32 bits: the length of what follows, how many descriptors come along, 0, and its kind: PLAIN for a
// flattened message, DATA for plain data as it is, whose large buffers follow as parts of their own.
const PLAIN = 0, DATA = 1;

/** Turns a message into plain data plus descriptors. The descriptors in `keep` stay open here. */
function flatten(message, fds, close) {
  return {
    bytes: bytesOf(message), buffers: message.buffers.map((b) => (canResize(b) ? [new Uint8Array(b), mostIn(b)] : new Uint8Array(b))),
    shared: message.shared.map((b) => { const [fd, cap, room] = sys.shareBuffer(b); fds.push(fd); return [cap, bytesIn(b), mostIn(b), canResize(b), room]; }),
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
/** A flattened message as it travels. */
function framed(message, fds, close) {
  const body = plain(flatten(message, fds, close)), frame = new Uint8Array(HEAD + body.length);
  new Uint32Array(frame.buffer, 0, 4).set([body.length, fds.length, 0, PLAIN]);
  frame.set(body, HEAD);
  return frame;
}
function rebuild(frame, fds) {
  try { return unflatten(unplain(new Uint8Array(frame, HEAD)), () => fds.shift()); } catch (err) {
    if (!(err instanceof RangeError) && err.message !== corrupt().message) throw err;
    for (const fd of fds) sys.close(fd);
    return LOST;
  }
}
/** Plain data as it came. */
const received = (frame, buffers) => ({ frame, bytes: undefined, buffers, shared: NONE, hosts: NONE, moved: 0 });
function plain(value) { const w = new Writer({ fail }); w.header(); w.value(value); return w.release(); }
function unplain(bytes) { const r = new Reader(bytes); r.header(); return r.value(); }

let moving = 0; // an inspector that looks for messages in the middle of other code must not do so in the middle of this
const isMoving = () => moving > 0;
const letGo = () => { moving--; };
/** The same for someone else, until they call the function that this returns. */
function hold() { moving++; return letGo; }
/** One end of what joins two threads: a queue in each direction, and a socket for descriptors and to wake the other side (src/node_link.blood). */
class Link {
  static busy = new Set(); // links with output left to write
  constructor(fd, side) {
    this.fd = fd; this.side = side; this.fds = []; this.output = []; this.due = 0; this.alone = false; this.ended = false; this.closing = false; this.onReadable = undefined;
    this.watched = -1;
  }
  /** Both ends of a new one: [descriptor, side] each, for the constructor. Or a negated errno. */
  static pair() { const p = sys.linkPair(); return typeof p === 'number' ? p : [[p[0], p[1]], [p[2], p[3]]]; }
  /** Of what a new thread was given: the first bytes on its socket say which side it has. */
  static greet(fd, side) { sys.linkMove(side, false); sys.sendmsg(fd, new Float64Array([side]), 0); }
  static fromParent(fd) {
    const side = new Float64Array(1);
    sys.poll([fd, 1], -1);
    if (sys.recvmsg(fd, side)[0] !== 8) return undefined;
    sys.linkMove(side[0], true);
    return new Link(fd, side[0]);
  }
  watch() {
    const want = (this.onReadable !== undefined && !this.alone ? 1 : 0) | (this.output.length > 0 ? 4 : 0);
    if (want === this.watched || this.fd < 0) return;
    this.watched = want;
    loop.watchFd(this.fd, want, (events) => {
      if (events & 4) this.flush();
      if ((events & ~4) && this.fd >= 0) this.onReadable?.();
    }, false);
  }
  send(message) {
    if (this.fd < 0) { discard(message); return; }
    if (message.frame !== undefined) {
      const given = message.once ? 1 + message.moved : 0; // the memory of so many parts can go along
      if (this.output.length > 0) this.#queue(message.frame, message.buffers, NONE, NONE, given);
      else if (!sys.linkPut(this.side, this.fd, message.frame, message.buffers, given)) throw noRoom();
      for (let i = 0; i < message.moved; i++) sys.detach(message.buffers[i]);
      return;
    }
    const fds = [], close = [], frame = framed(message, fds, close);
    if (fds.length === 0 && this.output.length === 0) { if (!sys.linkPut(this.side, this.fd, frame, NONE, 1)) throw noRoom(); } else this.#queue(frame, NONE, fds, close, 1);
  }
  #queue(frame, buffers, fds, close, given) {
    const made = sys.linkMake(frame, buffers, given); // before its descriptors go, as it may need too much memory
    if (made === 0) { for (const fd of close) sys.close(fd); throw noRoom(); }
    this.output.push({ made, fds, close });
    Link.busy.add(this);
    if (this.output.length === 1) this.flush();
  }
  flush() { moving++; try { this.#flush(); } finally { moving--; } }
  #flush() {
    while (this.output.length > 0) {
      const o = this.output[0];
      if (o.fds.length > 0) {
        const n = sys.linkSend(this.fd, ...o.fds);
        if (n === EINTR) continue;
        if (n === EAGAIN) break;
        if (n < 0) { this.dropOutput(); break; } // nobody reads any more
      }
      // the thread may be stopped at any call, and then flushes what is left
      const { close } = o;
      o.fds = o.close = NONE;
      for (const fd of close) sys.close(fd);
      sys.linkPut(this.side, this.fd, o.made);
      this.output.shift();
    }
    if (this.output.length === 0) Link.busy.delete(this);
    if (this.output.length === 0 && this.closing) this.shut(); else this.watch();
  }
  /** Writes everything out, waiting up to `ms`. */
  flushNow(ms = 2000) {
    const until = sys.now() + ms;
    while (this.output.length > 0 && this.fd >= 0 && sys.now() < until) { this.flush(); if (this.output.length > 0) sys.poll([this.fd, 4], 20); }
  }
  dropOutput() { for (const o of this.output) { sys.linkDrop(o.made); for (const fd of o.close) sys.close(fd); } this.output = []; }
  /** Reads what the socket has. Then the other side wakes this one again for what it sends from now on, so all that waits now is to be taken. */
  hear() {
    if (this.fd < 0 || this.alone) return;
    const came = sys.linkHear(this.side, this.fd);
    this.count();
    if (came === undefined) return;
    for (const fd of came) if (fd === null) this.alone = true; else this.fds.push(fd);
    if (this.alone) this.watch();
  }
  /** What waits now is due. Who took what comes meanwhile too would do nothing else any more where others send without end. */
  count() { this.due = this.fd < 0 ? 0 : sys.linkWaiting(this.side); }
  /** Whether next() is to be asked. Once the other side is gone nothing more comes, and the end is to be found. */
  more() { return this.alone || this.due > 0; }
  /** The next message, if there is one. */
  next() {
    const parts = this.fd < 0 ? undefined : sys.linkTake(this.side);
    if (parts === undefined) { this.due = 0; if (this.alone) this.ended = true; return undefined; }
    if (this.due > 0) this.due--;
    if (typeof parts === 'number') { this.#lose(parts); return LOST; }
    const buffers = isArray(parts) ? parts : NONE, frame = buffers === NONE ? parts : buffers.shift(), head = new Uint32Array(frame, 0, 4), count = head[1];
    if (head[3] === DATA) return received(frame, buffers);
    if (count > 0) {
      // they were sent before the message
      if (this.fds.length < count && !this.fds.includes(-1)) this.hear();
      const fds = this.#take(count);
      if (fds === undefined) return BROKEN;
      return rebuild(frame, fds);
    }
    return rebuild(frame, NONE);
  }
  /** A message was lost: its descriptors, which came before it. */
  #lose(count) {
    if (count === 0) return;
    if (this.fds.length < count && !this.fds.includes(-1)) this.hear();
    for (const fd of this.#take(count) ?? NONE) sys.close(fd);
  }
  /** The descriptors of a message; undefined if some of them were lost, as this process may have no more. Those of a message come together, and -1 stands for the lost. */
  #take(count) {
    const lost = this.fds.indexOf(-1);
    if (lost < 0 || lost >= count) return this.fds.length < count ? undefined : this.fds.splice(0, count);
    for (const fd of this.fds.splice(0, lost + 1)) if (fd >= 0) sys.close(fd);
    return undefined;
  }
  close() { this.onReadable = undefined; if (this.output.length > 0) { this.closing = true; this.watched = -1; this.watch(); } else this.shut(); }
  shut() {
    if (this.fd < 0) return;
    this.dropOutput();
    this.hear(); // whether the other side is there, and descriptors that nobody will want
    loop.unwatchFd(this.fd);
    sys.close(this.fd); this.fd = -1;
    sys.linkClose(this.side, this.alone);
    for (const fd of this.fds) if (fd >= 0) sys.close(fd);
    this.fds = [];
  }
}

// ---------------------------------------------------------------- channel ends

let created = 0;
const CLOSED = { closed: true }; // queued after the last message of an end that closed
/** How many messages of another thread are taken at once. The others wait where they are, as each is an object here, which every collection has to look at. */
const SOME = 64;

/** What a MessagePort holds, and what moves when a port is transferred. */
class End {
  constructor() { this.order = ++created; this.queue = new List(); this.peer = undefined; this.link = undefined; this.port = undefined; this.closed = false; this.waking = false; this.ofBroadcasts = false; }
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
  listen() { if (this.link) { this.link.onReadable = () => { this.waking = false; deliver(this.port, this); }; this.link.watch(); if (this.waits) this.wake(); } else if (this.queue.length > 0) this.wake(); }
  /** Looks what came from the other thread, and moves some of it into the queue if that is empty; without `look` the socket is left alone, and what woke this side stays in it. */
  pull(look = true) {
    const { link } = this;
    if (!link || this.queue.last() === CLOSED) return;
    moving++;
    try { if (look) link.hear(); else link.count(); } finally { moving--; }
    if (this.queue.length === 0) this.take(SOME);
  }
  /** Moves up to `n` messages of those that are due into the queue. */
  take(n) {
    const { link } = this;
    if (!link || this.queue.last() === CLOSED) return;
    moving++;
    try { for (let m; n-- > 0 && link.more() && (m = link.next()) !== undefined;) this.queue.push(m); } finally { moving--; }
    if (link.ended) this.queue.push(CLOSED);
  }
  /** The queue is empty: more of what is due. */
  more() {
    if (this.ofBroadcasts) while (this.queue.length === 0 && inInbox > 0) takeBroadcasts();
    else if (this.link !== undefined && this.link.due > 0) this.take(SOME);
    else this.pull(false);
  }
  /** Whether there are messages of which nothing else will tell. */
  get waits() { return this.queue.length > 0 || this.link !== undefined && this.link.due > 0; }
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
    while (this.link !== undefined && this.link.due > 0 && this.queue.last() !== CLOSED) this.take(SOME); // (whoever gets it is not told of them)
    const queue = this.queue.all();
    this.queue = new List();
    const ended = queue.at(-1) === CLOSED;
    if (ended) queue.pop();
    const out = { queue: queue.map((m) => flatten(m, fds, close)), ended, linked: false, side: 0, waiting: 0 };
    if (this.peer) {
      const pair = Link.pair();
      if (typeof pair === 'number') throw new (require('internal/errors').ErrnoException)(pair, 'socketpair');
      const [[a, side], b] = pair;
      this.peer.connect(new Link(...b));
      sys.linkMove(side, false);
      out.side = side;
      this.peer = undefined;
      fds.push(a); close.push(a); out.linked = true;
    } else if (this.link) {
      const { link } = this;
      link.flushNow();
      loop.unwatchFd(link.fd);
      sys.linkMove(link.side, false);
      out.side = link.side; out.waiting = link.fds.length; out.linked = true;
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
      sys.linkMove(data.side, true);
      e.link = new Link(take(), data.side);
      for (let i = 0; i < data.waiting; i++) e.link.fds.push(take());
    } else e.queue.push(CLOSED);
    return e;
  }
}

// ---------------------------------------------------------------- MessagePort

class MessagePortCloseEvent extends Event { constructor() { super('close'); } }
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
/** Emits the first message of the queue. False if a listener threw. */
function emitFirst(port, s, end) {
  moving++;
  if (end.queue.length === 0 || end.queue.peek() === CLOSED) { moving--; return true; } // an inspector took it just now
  const packed = end.queue.shift();
  return loop.makeCallbackIn(s.wrap, () => {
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
  end.pull();
  // (one more for the end, if it comes behind the last message)
  let limit = Math.max(end.queue.length + (end.link !== undefined ? end.link.due + end.link.alone : end.ofBroadcasts ? inInbox : 0), 1000);
  while (limit-- > 0 && end.queue.length > 0 && ends.get(port) === end) {
    const m = end.queue.peek();
    if (m === CLOSED) { end.queue.shift(); closePort(port); return; }
    if (!s.started) return;
    // (after an error the others wait for the next turn, and what it left undone comes first)
    if (!emitFirst(port, s, end)) { end.wake(); return; }
    if (end.queue.length === 0) end.more();
  }
  if (end.waits && ends.get(port) === end) end.wake();
}
function closePort(port) {
  const s = stateOf(port), end = ends.get(port);
  if (end === null || s.closing) return;
  s.closing = true;
  loop.queueClose(() => {
    if (s.refed) { s.refed = false; loop.addActive(-1); loop.ports.delete(s.wrap); }
    if (ends.get(port) === end) { ends.set(port, null); end.port = undefined; }
    end.close();
    if (typeof port[kHybridDispatch] === 'function') { const e = new MessagePortCloseEvent(); port[kHybridDispatch](e, 'close', e); }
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
  start() { const s = stateOf(this), end = ends.get(this); if (end === null || s.closing) return; s.started = true; if (end.waits) end.wake(); },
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
  if (end.queue.length === 0) end.pull(false);
  if (end.queue.length === 0 || end.queue.peek() === CLOSED) return undefined;
  return [unpack(end.queue.shift(), [], stateOf(port).make)];
}

/** The next message of a port, delivered or not, for a thread that does nothing until another one has sent it: [value], or undefined once nobody can send any more. */
function receiveWaiting(port) {
  for (;;) {
    const got = receive(port), end = ends.get(port), link = end?.link;
    if (got !== undefined) { if (end.waits) end.wake(); return got; } // (the loop is not told of those behind it any more)
    if (!link || link.ended || link.fd < 0) return undefined;
    sys.poll([link.fd, 1], -1);
    link.hear(); // what woke this side would do so again and again
  }
}

// ---------------------------------------------------------------- MessageEvent

const messageStates = new WeakMap();
const messageState = (e) => { const s = messageStates.get(e); if (s === undefined) throw Object.assign(new TypeError('Illegal invocation'), { code: 'ERR_INVALID_THIS' }); return s; };
class MessageEvent extends Event {
  constructor(type, init = {}) {
    if (arguments.length === 0) throw new TypeError('MessageEvent constructor: 1 argument required, but 0 found.');
    if (init !== null && typeof init !== 'object' && typeof init !== 'function') throw new TypeError(`MessageEvent constructor: Expected ${init} to be one of: Null, Undefined, Object.`);
    const text = (v, name) => { if (typeof v === 'symbol') throw new TypeError(`MessageEvent constructor: ${name} is a symbol, which cannot be converted to a DOMString.`); return `${v}`; };
    super(text(type, 'type'), init);
    markTransferMode(this, false, false);
    init ??= {};
    const { data = null, lastEventId = '', origin = '', ports: given, source = null } = init;
    const id = text(lastEventId, 'eventInitDict.lastEventId'), from = `${origin}`.toWellFormed();
    const show = (v) => (typeof v === 'string' ? `"${v}"` : typeof v === 'bigint' ? `${v}n` : v !== null && (typeof v === 'object' || typeof v === 'function') ? require('internal/inspect').inspect(v) : String(v));
    const check = (v, name) => { if (!ends.has(v)) throw new TypeError(`MessageEvent constructor: Expected ${name} ("${show(v)}") to be an instance of MessagePort.`); };
    let ports = [];
    if (given !== undefined) {
      if (given === null || (typeof given !== 'object' && typeof given !== 'function')) throw new TypeError(`MessageEvent constructor: eventInitDict.ports (${show(given)}) is not iterable.`);
      if (typeof given[Symbol.iterator] !== 'function') throw new TypeError('MessageEvent constructor: eventInitDict.ports is not iterable.');
      ports = [...given];
      ports.forEach((p, i) => check(p, `eventInitDict.ports[${i}]`));
    }
    if (source !== null) check(source, 'eventInitDict.source');
    messageStates.set(this, { data, origin: from, lastEventId: id, source, ports });
  }
  get data() { return messageState(this).data; }
  get origin() { return messageState(this).origin; }
  get lastEventId() { return messageState(this).lastEventId; }
  get source() { return messageState(this).source; }
  get ports() { return Object.freeze(messageState(this).ports); }
  /** Unlike in browsers this makes a new event, as undici does. */
  initMessageEvent(type, bubbles = false, cancelable = false, data = null, origin = '', lastEventId = '', source = null, ports = []) {
    messageState(this);
    if (arguments.length === 0) throw new TypeError('MessageEvent.initMessageEvent: 1 argument required, but 0 found.');
    return new MessageEvent(type, { bubbles, cancelable, data, origin, lastEventId, source, ports });
  }
}
Object.defineProperties(MessageEvent.prototype, { initMessageEvent: kEnumerableProperty, data: kEnumerableProperty, origin: kEnumerableProperty, lastEventId: kEnumerableProperty, source: kEnumerableProperty, ports: kEnumerableProperty, [Symbol.toStringTag]: { __proto__: null, value: 'MessageEvent', configurable: true } });

// ---------------------------------------------------------------- BroadcastChannel

// Those of one name in this thread are a group. What they send goes to the group itself, and to those of other threads by src/broadcast.blood, which
// knows the name by a number.
const groups = new Map(); // name -> Set of BroadcastChannel
const numbers = new Map(); // number -> the same Set
let inbox = -1; // readable when something came from other threads
let inInbox = 0, awaited = false; // how many messages are due there, and whether the loop will look at them
require('internal/moment').holds({ forget() { inbox = -1; inInbox = 0; awaited = false; } });
function join(name, channel) {
  let g = groups.get(name);
  if (g === undefined) {
    if (inbox < 0) {
      const fd = sys.hubOpen();
      if (fd < 0) throw new (require('internal/errors').ErrnoException)(fd, 'eventfd');
      loop.watchFd(inbox = fd, 1, () => hearBroadcasts(true), false);
    }
    g = new Set();
    g.number = sys.hubJoin(name);
    groups.set(name, g); numbers.set(g.number, g);
  }
  g.add(channel);
}
function leave(name, channel) {
  const g = groups.get(name);
  g.delete(channel);
  if (g.size > 0) return;
  groups.delete(name); numbers.delete(g.number);
  sys.hubLeave(g.number);
  if (groups.size > 0) return;
  loop.unwatchFd(inbox);
  sys.hubEnd(); sys.close(inbox);
  inbox = -1; inInbox = 0;
}
function hearBroadcasts(woken = false) {
  inInbox = sys.hubHear(woken);
  takeBroadcasts();
  awaitOthers();
}
/** What no channel asked for in this turn, as it was for others that are closed by now, comes in the next. */
function awaitOthers() {
  if (inInbox === 0 || awaited) return;
  awaited = true;
  loop.wake(() => { awaited = false; takeBroadcasts(); awaitOthers(); }, Number.MAX_SAFE_INTEGER);
}
/** Moves some messages from the inbox to the channels that they are for. The others wait there until a channel has nothing left to do (`End.more`): see SOME. */
function takeBroadcasts() {
  moving++;
  try {
    for (let n = SOME; n > 0 && inInbox > 0; n--) {
      const m = sys.hubTake();
      if (m === undefined) { inInbox = 0; break; }
      inInbox--;
      // (a number alone: it came, but there was no room for it)
      const lost = typeof m === 'number', g = numbers.get(lost ? m : m[0]);
      if (g === undefined) { if (!lost) for (let i = 2; i < m.length; i++) sys.close(m[i]); continue; }
      const message = lost ? LOST : new Uint32Array(m[1], 0, 4)[3] === DATA ? received(m[1], NONE) : rebuild(m[1], m.slice(2));
      for (const c of g) c[kHandle].end.receive(message);
    }
  } finally { moving--; }
}
const kName = Symbol('kName'), kHandle = Symbol('kHandle');
const channelOf = (c) => { const h = c?.[kHandle]; if (h === undefined) throw new ERR_INVALID_THIS('BroadcastChannel'); return h; };
class BroadcastChannel extends EventTarget {
  constructor(name) {
    if (arguments.length === 0) throw new ERR_MISSING_ARGS('name');
    super();
    this[kName] = `${name}`;
    join(this[kName], this);
    const end = new End();
    end.ofBroadcasts = true;
    const port = attach(end);
    this[kHandle] = { port, end, open: true };
    port[kHybridDispatch] = (data, type) => { if (type !== 'close' && this[kHandle].open) this.dispatchEvent(new MessageEvent(type, { data })); };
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
    leave(this[kName], this);
    closePort(h.port);
  }
  postMessage(message) {
    const h = channelOf(this);
    if (arguments.length === 0) throw new ERR_MISSING_ARGS('message');
    if (!h.open) throw new DOMException('BroadcastChannel is closed.', 'InvalidStateError');
    const packed = pack(message), g = groups.get(this[kName]);
    for (const c of g) if (c !== this) c[kHandle].end.receive(packed);
    if (packed.frame !== undefined) { if (!sys.hubPut(g.number, packed.frame)) throw noRoom(); } else if (sys.hubPut(g.number) > 0) {
      // (each of the others gets descriptors of its own)
      const fds = [], close = [], frame = framed(packed, fds, close), sent = sys.hubPut(g.number, frame, fds);
      for (const fd of close) sys.close(fd);
      if (!sent) throw noRoom();
    }
  }
  ref() { setRef(channelOf(this).port, true); return this; }
  unref() { setRef(channelOf(this).port, false); return this; }
}
Object.defineProperties(BroadcastChannel.prototype, {
  name: kEnumerableProperty, close: kEnumerableProperty, postMessage: kEnumerableProperty,
  [Symbol.toStringTag]: { __proto__: null, value: 'BroadcastChannel', writable: false, enumerable: false, configurable: true },
});
defineEventHandler(BroadcastChannel.prototype, 'message');
defineEventHandler(BroadcastChannel.prototype, 'messageerror');

function receiveMessageOnPort(port) {
  const channel = port?.[kHandle], target = channel === undefined ? port : channel.open ? channel.port : undefined;
  if (channel?.open && channel.end.queue.length === 0) { hearBroadcasts(); channel.end.more(); }
  if (!ends.has(target)) throw new ERR_INVALID_ARG_TYPE_MESSAGE('The "port" argument must be a MessagePort instance');
  const m = receive(target);
  return m === undefined ? undefined : { message: m[0] };
}

/** Re-creates a port for use in another vm context, where it has no EventTarget methods. */
function moveMessagePortToContext(...args) {
  const [port, context] = args;
  if (!ends.has(port)) throw new ERR_INVALID_ARG_TYPE_MESSAGE('The "port" argument must be a MessagePort instance');
  if (ends.get(port) === null || stateOf(port).closing) throw new ERR_CLOSED_MESSAGE_PORT();
  const vm = require('vm');
  if (context === null || typeof context !== 'object' || !vm.isContext(context)) throw new ERR_INVALID_ARG_TYPE_MESSAGE('Invalid context argument');
  const shape = vm.runInContext(`((m) => {
    class DOMException extends Error { constructor(e) { super(e.message); Object.defineProperties(this, { name: { value: e.name }, code: { value: e.code } }); } }
    const call = (f, self, args) => { try { return m[f](self, args); } catch (e) { if (e.constructor.name === 'DOMException') throw new DOMException(e); throw e; } };
    const wrap = (f) => ({ [f.name](...args) { return call(f.name, this, args); } })[f.name];
    class MessagePort { constructor() { throw new TypeError('Illegal constructor'); } }
    for (const k of Object.keys(m)) Object.defineProperty(MessagePort.prototype, k, { value: wrap({ name: k }), writable: true, enumerable: true, configurable: true });
    return () => { const p = Object.create(MessagePort.prototype); return p; };
  })`, context)(Object.fromEntries(Object.keys(methods).map((k) => [k, (self, args) => Reflect.apply(methods[k], self, args)])));
  shape.intrinsics = new Map(vm.runInContext(`[${kIntrinsics}]`, context).map((C, i) => [globalThis[kIntrinsics[i]].prototype, C.prototype]));
  const end = detach(port);
  const moved = attach(end, shape);
  stateOf(moved).make = shape;
  return moved;
}

require('internal/natives').register(MessagePort.prototype, (port) => (ends.get(port) ? ['Node / MessagePort', 0, 'data', ['Node / MessagePortData', 0]] : undefined), true);

module.exports = {
  isMoving, hold, listenTo,
  pack, unpack, discard, flatten, unflatten, plain, unplain, Link, End, attach, detach, FdBox, MessagePort, MessageChannel, MessageEvent, BroadcastChannel, receive, receiveWaiting, drain, kReceivingPorts, receiveMessageOnPort,
  moveMessagePortToContext, setRef, closePort, endOf: (p) => ends.get(p), cloneError, CLOSED,
};
