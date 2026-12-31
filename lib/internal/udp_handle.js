'use strict';
// Datagram sockets over descriptors. Results are 0 or a negated errno, as from libuv.
const loop = require('internal/loop');
const { Handle, inetAddr, address } = require('internal/stream_handle');
const { AsyncWrap } = require('internal/async_hooks');
const { isIP } = require('internal/net');
const { getOption } = require('internal/options');

const SOCKET = 0, BIND = 1, CONNECT = 4, SOCKNAME = 5, PEERNAME = 6, SETOPT = 7, GETOPT = 8, SENDTO = 9, RECVFROM = 10;
const EAGAIN = -11, EINTR = -4, EBADF = -9, EINVAL = -22, EEXIST = -17, ECANCELED = -125;
const REUSEADDR = 4, REUSEPORT = 8, IPV6ONLY = 1;
const SOL_SOCKET = 1, SO_REUSEADDR = 2, SO_TYPE = 3, SO_BROADCAST = 6, SO_SNDBUF = 7, SO_RCVBUF = 8, SO_REUSEPORT = 15, SO_DOMAIN = 39;
const IP = 0, IPV6 = 41, IPV6_V6ONLY = 26;
/** Option numbers by address family. */
const kOptions = {
  4: { ttl: 2, multicastIf: 32, multicastTTL: 33, multicastLoop: 34, join: 35, leave: 36, joinSource: 39, leaveSource: 40, multicastAll: 49 },
  6: { ttl: 16, multicastIf: 17, multicastTTL: 18, multicastLoop: 19, join: 20, leave: 21, joinSource: 46, leaveSource: 47, multicastAll: 29 },
};
const kBatch = 32; // datagrams read before other work gets a turn

const int32 = (n) => new Uint8Array(new Int32Array([n]).buffer);
const v4Bytes = (host) => inetAddr(host, 0, 4).subarray(4, 8);
/** Index of the interface named by the zone of an IPv6 address; 0 for any, and for a name that there is not, which a number is too. */
const scopeOf = (host) => new Uint8Array(inetAddr(host.replace(/%\d+$/, ''), 0, 6)).subarray(24, 28);

class UdpHandle extends Handle {
  /** onmessage(bytes or a negated errno, handle, data, sender), as in Node: some programs put their own there. */
  constructor(family, onmessage = () => {}) {
    super(-1, 'UDPWRAP');
    this.family = family;
    this.level = family === 4 ? IP : IPV6;
    this.options = kOptions[family];
    this.onmessage = onmessage;
    this.receiving = false;
    this.queue = []; // { data, to, done } waiting for room in the socket's buffer
  }
  #set(level, name, value) { return this.fd < 0 ? EBADF : sys.sock(SETOPT, this.fd, level, name, typeof value === 'number' ? int32(value) : value); }
  #create() {
    if (this.fd >= 0) return 0;
    const fd = sys.sock(SOCKET, this.family === 4 ? 2 : 10, 2, 0);
    if (fd < 0) return fd;
    this.#adopt(fd);
    return 0;
  }
  #adopt(fd) {
    this.fd = fd;
    // only datagrams of groups this very socket joined
    this.#set(this.level, this.options.multicastAll, 0);
  }
  /** Takes over a descriptor. */
  open(fd) { if (loop.pollers.has(fd)) return EEXIST; this.#adopt(fd); return 0; }
  bind(ip, port, flags) {
    if (isIP(ip) !== this.family) return EINVAL;
    if ((flags & IPV6ONLY) && this.family === 4) return EINVAL;
    let r = this.#create();
    if (r === 0 && (flags & REUSEADDR)) r = this.#set(SOL_SOCKET, SO_REUSEADDR, 1);
    if (r === 0 && (flags & REUSEPORT)) r = this.#set(SOL_SOCKET, SO_REUSEPORT, 1);
    if (r === 0 && (flags & IPV6ONLY)) r = this.#set(IPV6, IPV6_V6ONLY, 1);
    return r || sys.sock(BIND, this.fd, inetAddr(ip, port, this.family));
  }
  connect(ip, port) {
    if (isIP(ip) !== this.family) return EINVAL;
    const peer = inetAddr(ip, port, this.family);
    const r = this.#create() || sys.sock(CONNECT, this.fd, peer);
    if (r === 0) this.peer = peer;
    return r;
  }
  disconnect() { this.peer = undefined; return sys.sock(CONNECT, this.fd, new Uint8Array(16)); }
  address(ofPeer) { return this.fd < 0 ? EBADF : address(sys.sock(ofPeer ? PEERNAME : SOCKNAME, this.fd)); }

  start() { this.receiving = true; this.#update(); }
  #update() {
    const events = (this.receiving ? 1 : 0) | (this.queue.length > 0 ? 4 : 0);
    if (events !== this.events) this.watch(events);
  }
  ready(events) {
    if (events & 4) this.#flush();
    if (events & ~4) this.#receive();
  }
  #receive() {
    for (let i = 0; i < kBatch && !this.closed && this.receiving; i++) {
      const buffer = Buffer.allocUnsafeSlow(65536);
      const r = sys.sock(RECVFROM, this.fd, buffer);
      if (r === EINTR) continue;
      if (r === EAGAIN) return;
      if (typeof r === 'number') { this.notify(this.onmessage, r, this); return; }
      this.notify(this.onmessage, r[0], this, Buffer.from(buffer.subarray(0, r[0])), address(r[1]));
    }
  }

  /** Sends one datagram: bytes sent, a negated errno, or undefined when it has to wait (then `done` is called). */
  send(data, ip, port, done) {
    if (ip && isIP(ip) !== this.family) return EINVAL;
    const to = ip ? inetAddr(ip, port, this.family) : this.peer;
    if (this.queue.length === 0 && !getOption('--test-udp-no-try-send')) {
      const r = this.#transmit(data, to);
      if (r !== EAGAIN) return r;
    }
    this.queue.push({ data, to, done, wrap: new AsyncWrap('UDPSENDWRAP', { address: ip, port }) });
    this.#update();
    return undefined;
  }
  #transmit(data, to) {
    let r;
    do r = sys.sock(SENDTO, this.fd, data, to); while (r === EINTR);
    return r;
  }
  #flush() {
    while (this.queue.length > 0) {
      const { data, to, done, wrap } = this.queue[0];
      const r = this.#transmit(data, to);
      if (r === EAGAIN) return;
      this.queue.shift();
      loop.makeCallbackIn(wrap, done ?? (() => {}), undefined, r < 0 ? r : 0, r < 0 ? 0 : r);
      wrap.destroy();
      if (this.closed) return;
    }
    this.#update();
  }
  getSendQueueSize() { return this.queue.reduce((n, each) => n + each.data.length, 0); }
  /** Datagrams still waiting are cancelled. */
  release() {
    for (const { done, wrap } of this.queue.splice(0)) loop.queueClose(() => { if (done) wrap.run(done, undefined, [ECANCELED, 0]); wrap.destroy(); });
  }
  close() {
    super.close();
  }

  // ---- options

  setBroadcast(on) { return this.#set(SOL_SOCKET, SO_BROADCAST, on ? 1 : 0); }
  setTTL(ttl) { return ttl < 1 || ttl > 255 ? EINVAL : this.#set(this.level, this.options.ttl, ttl); }
  setMulticastTTL(ttl) { return ttl < 0 || ttl > 255 ? EINVAL : this.#set(this.level, this.options.multicastTTL, ttl); }
  setMulticastLoopback(on) { return this.#set(this.level, this.options.multicastLoop, on ? 1 : 0); }
  setMulticastInterface(host) {
    // the kind of the address decides, and the kernel says whether that fits the socket
    const family = isIP(host);
    if (family === 0) return EINVAL;
    return family === 4 ? this.#set(IP, kOptions[4].multicastIf, v4Bytes(host)) : this.#set(IPV6, kOptions[6].multicastIf, scopeOf(host));
  }
  /** Group options need a socket; bind one to any address if there is none. */
  #ready() { return this.fd >= 0 ? 0 : this.bind(this.family === 4 ? '0.0.0.0' : '::', 0, 0); }
  membership(join, group, via) {
    const family = isIP(group);
    if (family === 0 || (via && isIP(via) !== family)) return EINVAL;
    const request = family === 4 ? Buffer.concat([v4Bytes(group), v4Bytes(via || '0.0.0.0')]) : Buffer.concat([inetAddr(group, 0, 6).subarray(8, 24), scopeOf(via || '::')]);
    return this.#ready() || this.#set(family === 4 ? IP : IPV6, kOptions[family][join ? 'join' : 'leave'], request);
  }
  sourceMembership(join, source, group, via) {
    if (isIP(group) !== this.family || isIP(source) !== this.family || (via && isIP(via) !== this.family)) return EINVAL;
    let request;
    if (this.family === 4) request = Buffer.concat([v4Bytes(group), v4Bytes(via || '0.0.0.0'), v4Bytes(source)]);
    else {
      // struct group_source_req: interface index, then two padded socket addresses
      request = Buffer.alloc(8 + 128 * 2);
      request.set(scopeOf(via || '::'), 0);
      request.set(inetAddr(group, 0, 6), 8);
      request.set(inetAddr(source, 0, 6), 136);
    }
    return this.#ready() || this.#set(this.level, join ? this.options.joinSource : this.options.leaveSource, request);
  }
  bufferSize(size, receive) {
    if (this.fd < 0) return EBADF;
    if (size > 0x7fffffff) return EINVAL;
    const name = receive ? SO_RCVBUF : SO_SNDBUF;
    return size > 0 ? this.#set(SOL_SOCKET, name, size) : sys.sock(GETOPT, this.fd, SOL_SOCKET, name);
  }
}

/** What kind of handle a descriptor would need. */
function handleType(fd) {
  const type = sys.sock(GETOPT, fd, SOL_SOCKET, SO_TYPE);
  if (type >= 0) {
    const domain = sys.sock(GETOPT, fd, SOL_SOCKET, SO_DOMAIN), inet = domain === 2 || domain === 10;
    if (type === 2) return inet ? 'UDP' : 'UNKNOWN';
    return type !== 1 ? 'UNKNOWN' : inet ? 'TCP' : 'PIPE';
  }
  if (require('tty').isatty(fd)) return 'TTY';
  let stat;
  try { stat = require('fs').fstatSync(fd); } catch { return 'UNKNOWN'; }
  return stat.isFIFO() ? 'PIPE' : stat.isFile() || stat.isCharacterDevice() ? 'FILE' : 'UNKNOWN';
}

module.exports = { UdpHandle, handleType, REUSEADDR, REUSEPORT, IPV6ONLY };
