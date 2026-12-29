'use strict';
// WebSocket (https://websockets.spec.whatwg.org/ and RFC 6455), over an HTTP upgrade. No extensions
// are offered.
const { EventTarget, Event, defineEventHandler } = require('internal/event_target');
const { MessageEvent } = require('internal/worker/messaging');
const { Blob, isBlob } = require('internal/blob');
const { URL } = require('internal/url');
const DOMException = require('internal/domexception');
const channels = require('internal/fetch/channels');
const { dispatcherOf, Dispatched } = require('internal/fetch/dispatcher');
const { CloseEvent, ErrorEvent } = require('internal/fetch/events');
const { token, needArgs, expose } = require('internal/fetch/headers');

const CONNECTING = 0, OPEN = 1, CLOSING = 2, CLOSED = 3;
const TEXT = 1, BINARY = 2, CLOSE = 8, PING = 9, PONG = 10;
const random = (n) => { const b = Buffer.alloc(n); sys.cryptoRandom(b, 0, n); return b; };
/** What a server answers to a key to show that it speaks the protocol. */
const acceptOf = (key) => require('internal/crypto/hash').hash('sha1', `${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`, 'base64');

function frame(opcode, data) {
  const n = data.length, wide = n > 65535 ? 8 : n > 125 ? 2 : 0;
  const out = Buffer.allocUnsafe(6 + wide + n), key = random(4);
  out[0] = 0x80 | opcode;
  out[1] = 0x80 | (wide === 8 ? 127 : wide === 2 ? 126 : n);
  if (wide === 2) out.writeUInt16BE(n, 2); else if (wide === 8) out.writeBigUInt64BE(BigInt(n), 2);
  out.set(key, 2 + wide);
  for (let i = 0, at = 6 + wide; i < n; i++) out[at + i] = data[i] ^ key[i & 3];
  return out;
}

const kRef = Symbol.for('nodejs.ref'), kUnref = Symbol.for('nodejs.unref');
let binaryType; // comes after the handlers of events
class WebSocket extends EventTarget {
  static {
    binaryType = Object.getOwnPropertyDescriptor({
      get binaryType() { return this.#binaryType; },
      set binaryType(v) { this.#binaryType = v === 'arraybuffer' ? v : 'blob'; },
    }, 'binaryType');
  }
  #refed = true;
  #url; #state = CONNECTING; #socket; #protocol = ''; #binaryType = 'blob'; #buffered = 0; #request;
  #chunks = []; #size = 0; #parts = []; #kind = 0; #closeSent = false; #code = 1006; #reason = ''; #clean = false; #sending = Promise.resolve(); #waiting = 0;
  constructor(url, protocols = []) {
    needArgs('WebSocket constructor', arguments.length, 1);
    super();
    const options = protocols !== null && typeof protocols === 'object' && typeof protocols[Symbol.iterator] !== 'function' ? protocols : { protocols };
    let u;
    try { u = new URL(`${url}`); } catch (e) { throw new DOMException(e.message, 'SyntaxError'); }
    if (u.protocol === 'http:') u.protocol = 'ws:'; else if (u.protocol === 'https:') u.protocol = 'wss:';
    if (u.protocol !== 'ws:' && u.protocol !== 'wss:') throw new DOMException(`Expected a ws: or wss: protocol, got ${u.protocol}`, 'SyntaxError');
    if (u.hash !== '' || u.href.endsWith('#')) throw new DOMException('Got fragment', 'SyntaxError');
    const offered = typeof options.protocols === 'string' ? [options.protocols] : Array.from(options.protocols ?? [], String);
    if (new Set(offered.map((p) => p.toLowerCase())).size !== offered.length || offered.some((p) => !token.test(p))) throw new DOMException('Invalid Sec-WebSocket-Protocol value', 'SyntaxError');
    this.#url = u;
    this.#open(offered, options.headers, dispatcherOf(options.dispatcher));
  }
  #open(offered, extra, dispatcher) {
    const u = this.#url, secure = u.protocol === 'wss:';
    const key = random(16).toString('base64');
    const headers = { ...Object.fromEntries(new Headers(extra ?? {})), ...(dispatcher === undefined && { 'Connection': 'Upgrade', 'Upgrade': 'websocket' }), 'Sec-WebSocket-Key': key, 'Sec-WebSocket-Version': '13' };
    if (offered.length > 0) headers['Sec-WebSocket-Protocol'] = offered.join(', ');
    const target = new URL(u.href.replace(/^ws/, 'http'));
    const req = this.#request = dispatcher === undefined ? require(secure ? 'https' : 'http').request(target, { headers, agent: false, [channels.kQuiet]: true }) : new Dispatched();
    req.on('error', (err) => this.#fail(err));
    req.on('response', (res) => { res.destroy(); this.#fail(new Error('Received network error or non-101 status code.')); });
    req.on('upgrade', (res, socket, head) => {
      const chosen = res.headers['sec-websocket-protocol'];
      if (res.headers.upgrade?.toLowerCase() !== 'websocket' || res.headers['sec-websocket-accept'] !== acceptOf(key) || res.headers['sec-websocket-extensions'] || (chosen !== undefined && !offered.includes(chosen))) { socket.destroy(); this.#fail(new Error('The server did not accept the WebSocket handshake.')); return; }
      if (this.#state === CLOSED) { socket.destroy(); return; }
      this.#socket = socket;
      this.#protocol = chosen ?? '';
      socket.setNoDelay(true);
      socket.setTimeout(0);
      socket.on('data', (d) => this.#receive(d));
      socket.on('error', () => {});
      socket.on('close', () => this.#ended());
      if (!this.#refed) socket.unref();
      if (this.#state === CONNECTING) { this.#state = OPEN; channels.opened(this, res); this.dispatchEvent(new Event('open')); }
      if (head.length > 0) this.#receive(head);
    });
    if (dispatcher === undefined) req.end(); else req.start(dispatcher, { path: `${target.pathname}${target.search}`, origin: target.origin, method: 'GET', body: null, headers, maxRedirections: 0, upgrade: 'websocket' });
  }
  #fail(error, code = 1006, reason = '') {
    if (this.#state === CLOSED) return;
    this.#code = code; this.#reason = reason;
    if (error) { this.#state = CLOSING; this.dispatchEvent(new ErrorEvent('error', { error, message: error.message })); }
    if (this.#socket) this.#socket.destroy(); else { this.#request.destroy(); this.#ended(); }
  }
  #ended() {
    if (this.#state === CLOSED) return;
    this.#state = CLOSED;
    if (this.#socket) channels.closed(this, this.#code, this.#reason);
    this.dispatchEvent(new CloseEvent('close', { wasClean: this.#clean, code: this.#code, reason: this.#reason }));
  }
  #receive(data) {
    if (this.#clean) return; // nothing counts after the close frame
    this.#chunks.push(data); this.#size += data.length;
    while (this.#size >= 2 && this.#state !== CLOSED && !this.#clean) {
      if (this.#size < this.#waiting) return;
      if (this.#chunks.length > 1) this.#chunks = [Buffer.concat(this.#chunks)];
      const [b] = this.#chunks, opcode = b[0] & 15, fin = b[0] >= 128;
      let n = b[1] & 127, at = 2;
      const bad = (why) => this.#protocolError(1002, why);
      if (b[0] & 0x70) { bad('Expected RSV to be clear.'); return; }
      if (b[1] & 128) { bad('Frame cannot be masked'); return; }
      if (opcode >= CLOSE && (!fin || n > 125 || opcode > PONG)) { bad('Invalid control frame.'); return; }
      if (opcode < CLOSE && (opcode > BINARY || (opcode === 0) === (this.#kind === 0))) { bad('Unexpected frame'); return; }
      if (n === 126) { if (b.length < 4) return; n = b.readUInt16BE(2); at = 4; } else if (n === 127) { if (b.length < 10) return; n = Number(b.readBigUInt64BE(2)); at = 10; }
      if (b.length < at + n) { this.#waiting = at + n; return; }
      this.#waiting = 0;
      const payload = b.subarray(at, at + n);
      this.#chunks = [b.subarray(at + n)]; this.#size = b.length - at - n;
      if (opcode >= CLOSE) { this.#control(opcode, payload); continue; }
      if (opcode !== 0) this.#kind = opcode;
      this.#parts.push(payload);
      if (fin) { const kind = this.#kind, whole = this.#parts.length === 1 ? this.#parts[0] : Buffer.concat(this.#parts); this.#kind = 0; this.#parts = []; this.#deliver(kind, whole); }
    }
  }
  #protocolError(code, why) { if (!this.#closeSent) this.#sendClose(code, why); this.#fail(new Error(why), code === 1007 ? 1007 : 1006); }
  #deliver(kind, bytes) {
    if (this.#state !== OPEN) return;
    let data;
    if (kind === TEXT) { try { data = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { this.#protocolError(1007, 'Received invalid UTF-8 in text frame.'); return; } } else data = this.#binaryType === 'blob' ? new Blob([bytes]) : new Uint8Array(bytes).buffer;
    this.dispatchEvent(new MessageEvent('message', { data, origin: this.#url.origin }));
  }
  #control(opcode, payload) {
    if (opcode === PING) { if (!this.#closeSent) this.#socket.write(frame(PONG, payload)); return; }
    if (opcode === PONG) return;
    const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1005;
    if (payload.length === 1 || (payload.length >= 2 && (code < 1000 || code >= 5000 || [1004, 1005, 1006, 1015].includes(code)))) { this.#protocolError(1002, 'Invalid status code'); return; }
    this.#code = code; this.#reason = payload.toString('utf8', 2); this.#clean = true;
    if (this.#state === OPEN) this.#state = CLOSING;
    if (!this.#closeSent) this.#sendClose(code === 1005 ? undefined : code, '');
    this.#socket.end();
  }
  #sendClose(code, reason) {
    this.#closeSent = true;
    const text = Buffer.from(reason), body = Buffer.alloc(code === undefined ? 0 : 2 + text.length);
    if (code !== undefined) { body.writeUInt16BE(code, 0); body.set(text, 2); }
    this.#socket?.write(frame(CLOSE, body));
  }
  [kRef]() { this.#refed = true; this.#socket?.ref(); }
  [kUnref]() { this.#refed = false; this.#socket?.unref(); }
  close(code = undefined, reason = undefined) {
    if (code !== undefined) { code = Math.min(Math.max(Math.round(Number(code)) || 0, 0), 65535); if (code !== 1000 && (code < 3000 || code > 4999)) throw new DOMException('invalid code', 'InvalidAccessError'); }
    reason = reason === undefined ? '' : `${reason}`.toWellFormed();
    if (Buffer.byteLength(reason) > 123) throw new DOMException(`Reason must be less than 123 bytes; received ${Buffer.byteLength(reason)}`, 'SyntaxError');
    if (this.#state >= CLOSING) return;
    if (this.#state === CONNECTING) { this.#state = CLOSING; queueMicrotask(() => { this.#state = CONNECTING; this.#fail(new Error('WebSocket was closed before the connection was established')); }); return; }
    this.#state = CLOSING;
    // what send() was given before still goes out first
    this.#sending = this.#sending.then(() => { if (!this.#closeSent) this.#sendClose(code ?? (reason ? 1000 : undefined), reason); });
  }
  send(data) {
    needArgs('WebSocket.send', arguments.length, 1);
    if (this.#state === CONNECTING) throw new DOMException('Sent before connected.', 'InvalidStateError');
    let kind = BINARY, bytes, size;
    if (isBlob(data)) { size = data.size; bytes = data.bytes(); } else if (ArrayBuffer.isView(data)) bytes = new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
    else if (data !== null && typeof data === 'object' && sys.kindOf(data) === 'ArrayBuffer') bytes = new Uint8Array(data.slice(0));
    else { kind = TEXT; bytes = Buffer.from(`${data}`.toWellFormed()); }
    size ??= bytes.length;
    this.#buffered += size;
    if (this.#state !== OPEN) return;
    this.#sending = this.#sending.then(() => bytes).then((b) => { if (!this.#closeSent) this.#socket.write(frame(kind, b), () => { this.#buffered -= size; }); });
  }
  get readyState() { return this.#state; }
  get bufferedAmount() { return this.#buffered; }
  get url() { return this.#url.href; }
  get extensions() { void this.#url; return ''; }
  get protocol() { return this.#protocol; }
}
for (const name of ['open', 'error', 'close', 'message']) defineEventHandler(WebSocket.prototype, name);
Object.defineProperty(WebSocket.prototype, 'binaryType', binaryType);
for (const [name, value] of Object.entries({ CONNECTING, OPEN, CLOSING, CLOSED })) for (const o of [WebSocket, WebSocket.prototype]) Object.defineProperty(o, name, { __proto__: null, value, enumerable: true });
expose(WebSocket, 'close', 'send', 'url', 'readyState', 'bufferedAmount', 'extensions', 'protocol', 'binaryType');

module.exports = { WebSocket };
