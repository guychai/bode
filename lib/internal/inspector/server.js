'use strict';
// The WebSocket endpoint of the inspector: --inspect and its relatives, inspector.open() and SIGUSR1.
//
// It works on descriptors itself, without net and http, for three reasons: it has to go on while the program
// is paused in the middle of a function, it must not show in the program's handles, and it must not be affected
// by what a program does to those modules. It listens on the loopback interface unless told otherwise, and
// answers only requests whose Host is an address or localhost, so that no web page can get at it by DNS rebinding.
const loop = require('internal/loop');
const { getOption } = require('internal/options');
const { inetAddr, address, startsListening, stopsListening, isFull } = require('internal/stream_handle');

const POLLIN = 1, POLLOUT = 4;
const SOCKET = 0, BIND = 1, LISTEN = 2, ACCEPT = 3, SOCKNAME = 5, SETOPT = 7;
const SOL_SOCKET = 1, SO_REUSEADDR = 2, IPPROTO_TCP = 6, TCP_NODELAY = 1;
const EAGAIN = -11, EINTR = -4;
const kMaxRequest = 65536, kMaxMessage = 512 * 1024 * 1024;
const kHelp = 'For help, see: https://nodejs.org/learn/getting-started/debugging\n';
const on = new Uint8Array(new Int32Array([1]).buffer);
const agent = () => require('internal/inspector/agent');

let server; // { fds, id, host, port, sockets, hadSession }

const isIPv4 = (host) => /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.|$)){4}$/.test(host) && !host.endsWith('.');
const isIPv6 = (host) => require('net').isIPv6(host);
/** Whether a request with this Host may be answered: only addresses and localhost, which no foreign name server controls. */
function isAllowedHost(value) {
  if (value === undefined) return true;
  const host = value.replace(/:\d+$/, '');
  if (host === '' || /^localhost$/i.test(host)) return true;
  return isIPv4(host) || (host.startsWith('[') && host.endsWith(']') && isIPv6(host.slice(1, -1)));
}

// ---- one connection

const kAcceptKey = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
class Socket {
  session; ended = false;
  #in = Buffer.alloc(0); #more = []; #size = 0; #need = 0; // what is read, what came since, both in bytes, and how many it takes to go on
  #out = []; #parts = []; #partLength = 0;
  constructor(fd) {
    this.fd = fd;
    this.#watch();
  }
  get events() { return this.#out.length > 0 ? POLLIN | POLLOUT : POLLIN; }
  #watch() { loop.watchFd(this.fd, this.events, (ready) => this.ready(ready), false); }
  ready(events) {
    if (this.fd < 0) return;
    if (events & POLLOUT) this.#flush();
    if (this.fd >= 0 && events & ~POLLOUT) this.#read();
  }
  #read() {
    const chunk = Buffer.allocUnsafe(65536);
    for (;;) {
      if (this.fd < 0) return;
      const n = sys.read(this.fd, chunk, 0, chunk.length, -1);
      if (n === EINTR) continue;
      if (n === EAGAIN) return;
      if (n <= 0) { this.close(); return; }
      this.#more.push(Buffer.from(chunk.subarray(0, n)));
      this.#size += n;
      if (this.#size < this.#need) continue;
      this.#in = Buffer.concat([this.#in, ...this.#more]);
      this.#more = [];
      if (this.session === undefined) this.#request(); else this.#frames();
      this.#size = this.#in.length;
    }
  }
  /** Writes what the socket takes now, the rest once it takes more. */
  write(bytes) {
    if (this.fd < 0) return;
    this.#out.push(typeof bytes === 'string' ? Buffer.from(bytes) : bytes);
    this.#flush();
  }
  #flush() {
    const waited = this.waits;
    while (this.#out.length > 0) {
      const [first] = this.#out, n = sys.write(this.fd, first, 0, first.length, -1);
      if (n === EINTR) continue;
      if (n === EAGAIN) break;
      if (n < 0) { this.close(); return; }
      if (n === first.length) this.#out.shift(); else this.#out[0] = first.subarray(n);
    }
    this.waits = this.#out.length > 0;
    if (this.waits !== waited) this.#watch();
    if (this.ended && !this.waits) this.close();
  }
  /** Closes once everything is written. */
  end() { this.ended = true; this.#flush(); }
  /** Asks the client to go. */
  farewell() { if (this.session === undefined) this.close(); else { this.leaving = true; this.#send(8, Buffer.alloc(0)); } }
  close() {
    if (this.fd < 0) return;
    loop.unwatchFd(this.fd);
    sys.close(this.fd);
    this.fd = -1;
    const it = server;
    it?.sockets.delete(this);
    if (this.session === undefined) return;
    this.session.end();
    if (it !== undefined && !it.closing && it.fds.length > 0 && ![...it.sockets].some((s) => s.session !== undefined)) announce('Debugger ending on', it);
  }

  // -- HTTP
  #request() {
    const end = this.#in.indexOf('\r\n\r\n');
    if (end < 0) { if (this.#in.length > kMaxRequest) this.close(); return; }
    const [line, ...rest] = this.#in.toString('latin1', 0, end).split('\r\n'), [, method, path] = /^(\S+) (\S+) HTTP\/1\.[01]$/.exec(line) ?? [];
    this.#in = this.#in.subarray(end + 4);
    const headers = { __proto__: null };
    for (const h of rest) { const colon = h.indexOf(':'); if (colon > 0) headers[h.slice(0, colon).trim().toLowerCase()] = h.slice(colon + 1).trim(); }
    if (method !== 'GET' || !isAllowedHost(headers.host)) { this.#refuse(); return; }
    if (/^websocket$/i.test(headers.upgrade ?? '')) { this.#upgrade(path, headers['sec-websocket-key']); return; }
    const json = describe(path, headers.host ?? `${server.host}:${server.port}`);
    if (json === undefined) { this.#refuse(); return; }
    const body = Buffer.from(json);
    this.write(`HTTP/1.0 200 OK\r\nContent-Type: application/json; charset=UTF-8\r\nCache-Control: no-cache\r\nContent-Length: ${body.length}\r\n\r\n`);
    this.write(body);
    this.end();
  }
  #refuse() {
    this.write('HTTP/1.0 400 Bad Request\r\nContent-Type: text/html; charset=UTF-8\r\n\r\nWebSockets request was expected\r\n');
    this.end();
  }
  #upgrade(path, key) {
    if (path !== `/${server.id}` || !key) { this.#refuse(); return; }
    const accept = require('crypto').createHash('sha1').update(key + kAcceptKey).digest('base64');
    this.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    sys.rawDebug('Debugger attached.\n');
    const { InspectorSession } = agent();
    this.session = new InspectorSession((text) => this.#send(1, Buffer.from(text)), { isRemote: true });
    if (this.#in.length > 0) this.#frames();
  }

  // -- WebSocket
  #send(opcode, data) {
    const n = data.length, head = Buffer.alloc(n < 126 ? 2 : n < 65536 ? 4 : 10);
    head[0] = 0x80 | opcode;
    if (n < 126) head[1] = n; else if (n < 65536) { head[1] = 126; head.writeUInt16BE(n, 2); } else { head[1] = 127; head.writeBigUInt64BE(BigInt(n), 2); }
    this.write(Buffer.concat([head, data]));
  }
  #frames() {
    this.#need = 0;
    for (;;) {
      const b = this.#in;
      if (this.fd < 0 || b.length < 2) return;
      let n = b[1] & 127, at = 2;
      if (n === 126) { if (b.length < 4) return; n = b.readUInt16BE(2); at = 4; } else if (n === 127) { if (b.length < 10) return; n = Number(b.readBigUInt64BE(2)); at = 10; }
      const last = (b[0] & 0x80) !== 0, opcode = b[0] & 15;
      // clients have to mask what they send; there are no extensions
      if ((b[1] & 0x80) === 0 || (b[0] & 0x70) !== 0 || n + this.#partLength > kMaxMessage) { if (!this.leaving) this.#send(8, Buffer.from([3, 234])); this.close(); return; }
      if (b.length < at + 4 + n) { this.#need = at + 4 + n; return; }
      const mask = b.subarray(at, at + 4), data = Buffer.from(b.subarray(at + 4, at + 4 + n));
      for (let i = 0; i < n; i++) data[i] ^= mask[i & 3];
      this.#in = b.subarray(at + 4 + n);
      if (opcode === 8) { if (!this.leaving) this.#send(8, data.subarray(0, 2)); this.end(); this.close(); return; }
      if (this.leaving) continue;
      if (opcode === 9) { this.#send(10, data); continue; }
      if (opcode > 2) continue;
      this.#parts.push(data);
      this.#partLength += n;
      if (!last) continue;
      const text = Buffer.concat(this.#parts).toString();
      this.#parts = [];
      this.#partLength = 0;
      this.session.dispatch(text);
    }
  }
}

// ---- what /json answers

const publishes = (where) => (getOption('--inspect-publish-uid') ?? 'stderr,http').split(',').includes(where);
function title() { return `${process.title === process.argv0 || process.title === '' ? 'node' : process.title}[${process.pid}]`; }
function describe(path, host) {
  const [, command] = /^\/json(?:\/(.*?))?$/i.exec(path) ?? [];
  if (!/^\/json(?:\/|$)/i.test(path)) return undefined;
  const format = (o) => `{\n${Object.entries(o).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n')}\n}`;
  if (command === undefined || /^list$/i.test(command) || command === '') {
    if (!publishes('http')) return undefined;
    const script = process.argv[1] ?? '', target = `${host}/${server.id}`, tools = 'devtools://devtools/bundled/';
    return `[ ${format({
      description: 'node.js instance', devtoolsFrontendUrl: `${tools}js_app.html?experiments=true&v8only=true&ws=${target}`, devtoolsFrontendUrlCompat: `${tools}inspector.html?experiments=true&v8only=true&ws=${target}`,
      faviconUrl: 'https://nodejs.org/static/images/favicons/favicon.ico', id: server.id, title: script === '' ? title() : script, type: 'node', url: `file://${script}`, webSocketDebuggerUrl: `ws://${target}`,
    })} ]\n\n`;
  }
  if (/^version$/i.test(command)) return `${format({ Browser: `node.js/${process.version}`, 'Protocol-Version': '1.1' })}\n`;
  if (/^protocol$/i.test(command)) return JSON.stringify(require('internal/inspector/protocol').describeProtocol(agent().domains));
  return undefined;
}

// ---- opening and closing

const source = {
  fds: () => (server === undefined ? [] : [...server.fds.map((fd) => [fd, POLLIN]), ...[...server.sockets].map((s) => [s.fd, s.events])]),
  ready(fd, events) { if (server.fds.includes(fd)) accept(fd); else for (const s of server.sockets) if (s.fd === fd) s.ready(events); },
};
function accept(fd) {
  for (;;) {
    const r = sys.sock(ACCEPT, fd);
    if (r === EINTR) continue;
    if (typeof r === 'number') { isFull(r, fd); return; }
    sys.nonblock(r[0], true);
    sys.sock(SETOPT, r[0], IPPROTO_TCP, TCP_NODELAY, on);
    server.sockets.add(new Socket(r[0]));
  }
}
/** The addresses of a host name: only what the hosts file says, since this must not wait for a server. */
function addressesOf(host) {
  if (isIPv4(host) || isIPv6(host)) return [host];
  const { hosts, allOfHosts } = require('internal/dns/config');
  const known = hosts().filter(([, ...names]) => names.some((n) => n.toLowerCase() === host.toLowerCase())).map(([ip]) => ip);
  if (known.length === 0 && /^localhost$/i.test(host)) return ['127.0.0.1'];
  // as the C library has them: one alone if host.conf wants it so, and those of IPv6 first
  return allOfHosts() ? [...new Set(known)].sort((a, b) => isIPv6(b) - isIPv6(a)) : known.slice(0, 1);
}
const { debugPort } = require('internal/inspector/start');
const strerror = (errno) => require('internal/errors').errnoEntry(errno)[1] ?? `error ${errno}`;

const announce = (what, { ports, host, id }) => { if (publishes('stderr')) sys.rawDebug(`${ports.map((p) => `${what} ws://${host}:${p}/${id}\n`).join('')}${kHelp}`); };
/** Starts to listen, and says so; prints what went wrong otherwise. */
function open(port = debugPort.get(), host = '127.0.0.1') {
  if (server !== undefined) return true;
  port = Number(port);
  host = `${host ?? '127.0.0.1'}`.replace(/^\[|\]$/g, '') || '127.0.0.1';
  const addresses = addressesOf(host), id = require('crypto').randomUUID(), shown = isIPv6(host) ? `[${host}]` : host;
  if (addresses.length === 0) { sys.rawDebug(`Unable to resolve "${host}": unknown node or service\n`); return false; }
  const fds = [], ports = [];
  let problem = 0;
  for (const ip of addresses) {
    const family = isIPv6(ip) ? 6 : 4, r = sys.sock(SOCKET, family === 6 ? 10 : 2, 1, 0), fd = typeof r === 'number' ? r : r[0];
    if (fd < 0) { problem = fd; continue; }
    sys.nonblock(fd, true);
    sys.sock(SETOPT, fd, SOL_SOCKET, SO_REUSEADDR, on);
    const failed = sys.sock(BIND, fd, inetAddr(ip, port, family)) || sys.sock(LISTEN, fd, 128);
    if (failed < 0) { problem = failed; sys.close(fd); continue; }
    fds.push(fd);
    ports.push(address(sys.sock(SOCKNAME, fd)).port);
  }
  if (fds.length === 0) { sys.rawDebug(`Starting inspector on ${shown}:${port} failed: ${strerror(problem)}\n`); return false; }
  startsListening();
  server = { fds, id, host: shown, port: ports[0], ports, sockets: new Set(), closing: false };
  debugPort.set(ports[0]);
  for (const fd of fds) loop.watchFd(fd, POLLIN, () => accept(fd), false);
  agent().state.server = server;
  agent().state.sources.add(source);
  require('internal/inspector/console').listen();
  announce('Debugger listening on', server);
  watchExit();
  const emit = [process.emit, process, ['internalMessage', { cmd: 'NODE_DEBUG_ENABLED' }]];
  if (loop.withoutContext) loop.withoutContext(...emit); else Reflect.apply(...emit);
  return true;
}
const url = () => (server === undefined ? undefined : `ws://${server.host}:${server.port}/${server.id}`);
function close() {
  if (server === undefined) return;
  const it = server;
  it.closing = true;
  for (const fd of it.fds) { loop.unwatchFd(fd); sys.close(fd); }
  // as in Node, the program stands still until the clients are gone
  for (const s of [...it.sockets]) s.farewell();
  while (it.sockets.size > 0) {
    const all = [...it.sockets], ready = sys.poll(all.flatMap((s) => [s.fd, s.events]), -1);
    if (typeof ready !== 'number') all.forEach((s, i) => { if (ready[i] !== 0) s.ready(ready[i]); });
  }
  stopsListening();
  server = undefined;
  agent().state.server = undefined;
  agent().state.sources.delete(source);
}

/** Before the process ends, clients that are still there get the time to read what they want. */
let watchingExit = false;
function watchExit() {
  if (watchingExit) return;
  watchingExit = true;
  const { exit } = sys;
  sys.exit = (code) => { waitForDisconnect(); exit(code); };
}
function waitForDisconnect() {
  const { sessions, state, waitForClients, hasRemote } = agent();
  if (state.ending) return;
  state.ending = true;
  if (hasRemote() && require('internal/worker').state.isMainThread) sys.rawDebug('Waiting for the debugger to disconnect...\n');
  // clients that asked for it keep the context alive for all others, as long as they stay
  const keeping = new Set([...sessions].filter((s) => s.wantsWaitingForDisconnect)), told = keeping.size > 0;
  for (const s of keeping) {
    s.disposers.set('waiting', () => { keeping.delete(s); if (keeping.size === 0) agent().contextDestroyed(); });
    s.notify('NodeRuntime.waitingForDisconnect', {});
  }
  if (!told) agent().contextDestroyed();
  if (told && !require('internal/worker').state.isMainThread) waitForClients(() => keeping.size === 0);
  if (server !== undefined) {
    for (const fd of server.fds) { loop.unwatchFd(fd); sys.close(fd); }
    server.fds = [];
    waitForClients(() => !hasRemote());
  }
  close();
}

module.exports = { watchExit, open, close, url, isListening: () => server !== undefined, waitForDisconnect };
