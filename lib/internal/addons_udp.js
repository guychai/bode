'use strict';
// Datagram sockets of libuv for native addons. Addresses, buffers and headers of messages stay where the addon has them, so what libuv does
// with calls of the system is done with the same calls here. Results are 0 or a negated errno.
const loop = require('internal/loop');

const kUdp = 15, kSendRequest = 5;
const EAGAIN = -11, EINTR = -4, EBADF = -9, EINVAL = -22, EAFNOSUPPORT = -97, EALREADY = -114, EISCONN = -106, EDESTADDRREQ = -89, ENOTCONN = -107, ENOBUFS = -105, ENOTSUP = -95, ECANCELED = -125;
const AF_UNSPEC = 0, AF_INET = 2, AF_INET6 = 10, AF_UNIX = 1;
// calls of the system on x86-64
const CLOSE = 3, SOCKET = 41, CONNECT = 42, SENDMSG = 46, RECVMSG = 47, BIND = 49, SOCKNAME = 51, PEERNAME = 52, SETSOCKOPT = 54, GETSOCKOPT = 55;
const DGRAM = 2 | 0x800 | 0x80000; // SOCK_NONBLOCK | SOCK_CLOEXEC
const SOL_SOCKET = 1, SO_REUSEADDR = 2, SO_BROADCAST = 6, SO_SNDBUF = 7, SO_RCVBUF = 8, SO_REUSEPORT = 15, IP = 0, IPV6 = 41, IPV6_V6ONLY = 26;
// flags of uv_udp_bind() and of what is received
const IPV6ONLY = 1, PARTIAL = 2, REUSEADDR = 4, RECVERR = 32, REUSEPORT = 64;
const MSG_TRUNC = 32, kMessage = 56, kNames = 128;
const kMost = 32; // datagrams read before other work gets a turn
const kQueueSize = 96, kQueueCount = 104, kAlloc = 112, kReceive = 120; // fields of a uv_udp_t that programs may read

module.exports = ({ init, setActive, callBare, handles, parse }) => {
  const word = (at, ...value) => sys.addonMemory(at, 4, ...value), long = (at, ...value) => sys.addonMemory(at, 8, ...value);
  const familyOf = (address) => sys.addonMemory(address, 1) + 256 * sys.addonMemory(address + 1, 1);
  const lengthOf = (address) => ({ __proto__: null, [AF_INET]: 16, [AF_INET6]: 28, [AF_UNIX]: 110 })[familyOf(address)];
  /** Memory for what the system reads and writes: a message, an address, a buffer, and small values. */
  let room = 0;
  const scratch = () => (room ||= sys.addonAlloc(kMessage + kNames + 64));
  const small = () => scratch() + kMessage + kNames;
  function system(...args) { let r; do r = sys.addonSystem(...args); while (r === EINTR); return r; }

  const get = (a) => { const h = handles.get(a); return h?.type === kUdp ? h : undefined; };
  function set(h, level, name, ...words) {
    if (h.fd < 0) return EBADF;
    const at = small();
    words.forEach((w, i) => word(at + 4 * i, w));
    return system(SETSOCKOPT, h.fd, level, name, at, 4 * words.length);
  }
  const option = (h, v4, v6, value) => (h.v6 ? set(h, IPV6, v6, value) : set(h, IP, v4, value));

  function open(family) { return system(SOCKET, family, DGRAM, 0); }
  function bind(h, address, flags) {
    const family = familyOf(address);
    if (flags & ~(IPV6ONLY | REUSEADDR | REUSEPORT | RECVERR)) return EINVAL;
    if ((flags & IPV6ONLY) && family !== AF_INET6) return EINVAL;
    if (flags & RECVERR) return ENOTSUP; // nobody reads the queue of errors
    if (h.fd < 0) { const fd = open(family); if (fd < 0) return fd; h.fd = fd; }
    const r = ((flags & REUSEADDR) && set(h, SOL_SOCKET, SO_REUSEADDR, 1)) || ((flags & REUSEPORT) && set(h, SOL_SOCKET, SO_REUSEPORT, 1)) ||
      ((flags & IPV6ONLY) && set(h, IPV6, IPV6_V6ONLY, 1)) || system(BIND, h.fd, address, lengthOf(address));
    if (r === 0) h.v6 = family === AF_INET6;
    return r === EAFNOSUPPORT ? EINVAL : r;
  }
  /** A socket for one that has none yet, at any address and port. */
  function ensure(h, family, flags = 0) {
    if (h.fd >= 0) return 0;
    const at = scratch() + kMessage;
    for (let i = 0; i < 32; i += 8) long(at + i, 0);
    word(at, family);
    return bind(h, at, flags);
  }
  /** Which events the socket is watched for: datagrams while the addon wants them, room while some wait to be sent. */
  function watch(h) {
    const events = (h.callback !== 0 ? 1 : 0) | (h.queue.length > 0 ? 4 : 0);
    if (events !== h.events) {
      if (h.events !== 0) loop.unwatchFd(h.fd);
      if (events !== 0) loop.watchFd(h.fd, events, h.ready, false);
      h.events = events;
    }
    setActive(h, events !== 0 || h.done.length > 0);
  }

  function receive(a, h) {
    const message = scratch(), name = message + kMessage, buffer = small();
    for (let left = kMost; left > 0 && h.fd >= 0 && h.callback !== 0; left--) {
      // (the callbacks may come back here, as may another socket: everything is written anew, and read before the next call)
      long(buffer, 0); long(buffer + 8, 0);
      callBare(h.alloc, a, 65536, buffer);
      const base = long(buffer), size = long(buffer + 8);
      if (h.fd < 0 || h.callback === 0) return;
      if (base === 0 || size === 0) { callBare(h.callback, a, ENOBUFS, buffer, 0, 0); return; }
      long(buffer, base); long(buffer + 8, size);
      long(message, name); long(message + 8, kNames); long(message + 16, buffer); long(message + 24, 1); long(message + 32, 0); long(message + 40, 0); long(message + 48, 0);
      for (let i = 0; i < 32; i += 8) long(name + i, 0);
      const r = system(RECVMSG, h.fd, message, 0);
      if (r >= 0) callBare(h.callback, a, r, buffer, name, word(message + 48) & MSG_TRUNC ? PARTIAL : 0);
      else callBare(h.callback, a, r === EAGAIN ? 0 : r, buffer, 0, 0);
      if (r < 0) return;
    }
  }

  /** One datagram of `count` buffers. An address of the family 0 is none. */
  function transmit(h, buffers, count, address) {
    const message = scratch(), to = address !== 0 && familyOf(address) !== AF_UNSPEC;
    const length = to ? lengthOf(address) : 0;
    if (length === undefined) return EINVAL;
    long(message, to ? address : 0); long(message + 8, length); long(message + 16, buffers); long(message + 24, count); long(message + 32, 0); long(message + 40, 0); long(message + 48, 0);
    const r = system(SENDMSG, h.fd, message, 0);
    return r === ENOBUFS ? EAGAIN : r;
  }
  const sizeOf = (buffers, count) => { let n = 0; for (let i = 0; i < count; i++) n += long(buffers + 16 * i + 8); return n; };
  /** What libuv looks at before it sends: whether there is an address, or a peer. */
  function mayNotSend(h, address) {
    if (h === undefined) return EINVAL;
    if (address !== 0 && h.connected) return EISCONN;
    if (address === 0 && !h.connected) return EDESTADDRREQ;
    if (address !== 0 && lengthOf(address) === undefined) return EINVAL;
    return address === 0 ? 0 : ensure(h, familyOf(address));
  }
  function count(a, h, size, by) { h.size += size; h.count += by; long(a + kQueueSize, h.size); long(a + kQueueCount, h.count); }
  function finished(h, sent, status) {
    if (sent.copy !== 0) { sys.addonAlloc(0, sent.copy); sent.copy = 0; }
    sent.status = status;
    h.done.push(sent);
  }
  function tell(a, h) {
    h.telling = true;
    for (const { request, callback, size, status } of h.done.splice(0)) {
      count(a, h, -size, -1);
      loop.addActive(-1);
      if (callback !== 0) callBare(callback, request, Math.min(status, 0));
    }
    h.telling = false;
    if (h.fd >= 0) watch(h);
  }
  /** Sends what waits, and calls back for all that is sent. */
  function flush(a, h) {
    if (h.fd < 0) return;
    while (h.queue.length > 0) {
      const next = h.queue[0], r = transmit(h, next.buffers, next.count, next.address);
      if (r === EAGAIN) break;
      h.queue.shift();
      finished(h, next, r);
    }
    tell(a, h);
  }
  /** As in libuv only the first of a turn goes out at once; the others follow in the next, and the callbacks with them. */
  function send(request, a, buffers, n, address, callback) {
    const h = get(a), no = mayNotSend(h, address);
    if (no !== 0) return no;
    word(request + 8, kSendRequest); long(request + 64, a); long(request + 72, callback);
    const next = { request, callback, size: sizeOf(buffers, n), buffers, count: n, address, copy: 0, status: 0 };
    const first = h.count === 0 && !h.telling;
    count(a, h, next.size, 1);
    loop.addActive(1);
    if (first) {
      const r = transmit(h, buffers, n, address);
      if (r !== EAGAIN) { finished(h, next, r); setActive(h, true); loop.queuePending(flush, a, h); return 0; }
    }
    // the addon keeps the bytes, but neither the list of buffers nor the address
    const length = address === 0 ? 0 : lengthOf(address);
    next.copy = next.buffers = sys.addonAlloc(16 * n + length + 8);
    for (let i = 0; i < 2 * n; i++) long(next.buffers + 8 * i, long(buffers + 8 * i));
    if (address !== 0) { next.address = next.buffers + 16 * n; for (let i = 0; i < length; i++) sys.addonMemory(next.address + i, 1, sys.addonMemory(address + i, 1)); }
    h.queue.push(next);
    watch(h);
    return 0;
  }

  const stop = (a) => { const h = get(a); if (h === undefined) return EINVAL; h.callback = 0; h.alloc = 0; long(a + kAlloc, 0); long(a + kReceive, 0); watch(h); return 0; };
  function start(l, a, flags) {
    const family = flags & 255;
    if (![AF_UNSPEC, AF_INET, AF_INET6].includes(family) || flags & ~0x1FF) return EINVAL;
    const fd = family === AF_UNSPEC ? -1 : open(family);
    if (fd < -1) return fd;
    // (told in the loop of the thread, whichever `l` is)
    init(l, a, kUdp, {
      own: undefined, fd, v6: false, connected: false, alloc: 0, events: 0, size: 0, count: 0, queue: [], done: [], telling: false, stop,
      ready(events) { if (events & ~4) receive(a, this); if (events & 4) flush(a, this); },
      /** uv_close() */
      release() {
        for (const next of this.queue.splice(0)) finished(this, next, ECANCELED);
        if (this.fd >= 0) { watch(this); system(CLOSE, this.fd); this.fd = -1; }
        setActive(this, false);
      },
      finish() { tell(a, this); },
    });
    const h = handles.get(a);
    h.ready = h.ready.bind(h);
    for (const at of [kQueueSize, kQueueCount, kAlloc, kReceive]) long(a + at, 0);
    return 0;
  }

  /** uv_send_buffer_size() and its twin: a value of 0 asks. */
  function bufferSize(name, a, at) {
    if (a === 0 || at === 0) return EINVAL;
    const h = get(a);
    if (h === undefined) return ENOTSUP;
    if (word(at) !== 0) return system(SETSOCKOPT, h.fd, SOL_SOCKET, name, at, 4);
    word(small(), 4);
    return system(GETSOCKOPT, h.fd, SOL_SOCKET, name, at, small());
  }
  const nameOf = (what) => (a, to, length) => { const h = get(a); return h === undefined ? EINVAL : h.fd < 0 ? EBADF : system(what, h.fd, to, length); };

  /** An address of the text at `at`: whether it is one of IPv6, its bytes as numbers of 32 bits, and the interface that a zone names. */
  const parsed = (at) => (at === 0 ? undefined : parse(at));
  function membership(a, group, via, join) {
    const h = get(a), g = parsed(group);
    if (h === undefined || g === undefined) return EINVAL;
    const r = ensure(h, g.v6 ? AF_INET6 : AF_INET, REUSEADDR);
    if (r !== 0) return r;
    const by = parsed(via);
    if ((via !== 0 && by?.v6 !== g.v6) || join > 1) return EINVAL;
    return g.v6 ? set(h, IPV6, join ? 20 : 21, ...g.words, by?.scope ?? 0) : set(h, IP, join ? 35 : 36, ...g.words, ...by?.words ?? [0]);
  }
  function sourceMembership(a, group, via, source, join) {
    const h = get(a), g = parsed(group), from = parsed(source);
    if (h === undefined || g === undefined || from?.v6 !== g.v6) return EINVAL;
    const r = ensure(h, g.v6 ? AF_INET6 : AF_INET, REUSEADDR);
    if (r !== 0) return r;
    const by = parsed(via);
    if ((via !== 0 && by?.v6 !== g.v6) || join > 1) return EINVAL;
    if (!g.v6) return set(h, IP, join ? 39 : 40, ...g.words, ...by?.words ?? [0], ...from.words);
    // a group_source_req: the interface, and two addresses with room for any
    const address = (it) => [AF_INET6, 0, ...it.words, it.scope, ...Array(25).fill(0)];
    const at = sys.addonAlloc(264), words = [by?.scope ?? 0, 0, ...address(g), ...address(from)];
    words.forEach((w, i) => word(at + 4 * i, w));
    const result = system(SETSOCKOPT, h.fd, IPV6, join ? 46 : 47, at, 264);
    sys.addonAlloc(0, at);
    return result;
  }
  const signed = (n) => n | 0;
  const upTo255 = (v4, v6, least = 0) => (a, value) => { const h = get(a), n = signed(value % 0x100000000); return h === undefined || n < least || n > 255 ? EINVAL : option(h, v4, v6, n); };

  return {
    __proto__: null,
    recv_buffer_size: (a, at) => bufferSize(SO_RCVBUF, a, at),
    send_buffer_size: (a, at) => bufferSize(SO_SNDBUF, a, at),
    udp_init: (l, a) => start(l, a, 0),
    udp_init_ex: start,
    udp_bind: (a, address, flags) => { const h = get(a); return h === undefined || ![AF_INET, AF_INET6].includes(familyOf(address)) ? EINVAL : bind(h, address, flags % 0x100000000); },
    udp_connect(a, address) {
      const h = get(a);
      if (h === undefined) return EINVAL;
      if (address === 0) {
        if (!h.connected) return ENOTCONN;
        long(small(), 0); long(small() + 8, 0);
        const r = system(CONNECT, h.fd, small(), 16);
        if (r === 0) h.connected = false;
        return r;
      }
      if (![AF_INET, AF_INET6].includes(familyOf(address))) return EINVAL;
      if (h.connected) return EISCONN;
      const r = ensure(h, familyOf(address)) || system(CONNECT, h.fd, address, lengthOf(address));
      if (r === 0) h.connected = true;
      return r;
    },
    udp_getsockname: nameOf(SOCKNAME),
    udp_getpeername: nameOf(PEERNAME),
    udp_recv_start(a, alloc, callback) {
      const h = get(a);
      if (h === undefined || alloc === 0 || callback === 0) return EINVAL;
      if (h.callback !== 0) return EALREADY;
      const r = ensure(h, AF_INET);
      if (r !== 0) return r;
      h.alloc = alloc; h.callback = callback;
      long(a + kAlloc, alloc); long(a + kReceive, callback);
      watch(h);
      return 0;
    },
    udp_recv_stop: stop,
    udp_send: send,
    udp_try_send(a, buffers, n, address) {
      const h = get(a), no = mayNotSend(h, address);
      if (no !== 0) return no;
      if (n < 1) return EINVAL;
      return h.count > 0 ? EAGAIN : transmit(h, buffers, n, address);
    },
    udp_set_membership: membership,
    udp_set_source_membership: sourceMembership,
    udp_set_multicast_loop: upTo255(34, 19),
    udp_set_multicast_ttl: upTo255(33, 18),
    udp_set_ttl: upTo255(2, 16, 1),
    udp_set_broadcast: (a, on) => { const h = get(a); return h === undefined ? EINVAL : set(h, SOL_SOCKET, SO_BROADCAST, on); },
    udp_set_multicast_interface(a, via) {
      const h = get(a), by = parsed(via);
      if (h === undefined || (via !== 0 && by === undefined)) return EINVAL;
      return (via === 0 ? h.v6 : by.v6) ? set(h, IPV6, 17, by?.scope ?? 0) : set(h, IP, 32, ...by?.words ?? [0]);
    },
    udp_get_send_queue_size: (a) => long(a + kQueueSize),
    udp_get_send_queue_count: (a) => long(a + kQueueCount),
    udp_using_recvmmsg: () => 0,
  };
};
