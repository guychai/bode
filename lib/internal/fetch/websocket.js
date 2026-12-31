'use strict';
// WebSocket (https://websockets.spec.whatwg.org/ and RFC 6455), over a request of fetch. Messages may come compressed (RFC 7692); ours are not.
const { EventTarget, Event } = require('internal/event_target');
const { MessageEvent } = require('internal/worker/messaging');
const { Blob, isBlob } = require('internal/blob');
const { URL } = require('internal/url');
const DOMException = require('internal/domexception');
const { channels } = require('internal/fetch/channels');
const { dispatcherOf } = require('internal/fetch/dispatcher');
const { CloseEvent, ErrorEvent, defineHandlers } = require('internal/fetch/events');
const { isBufferSource } = require('internal/fetch/body');
const { Headers, HeaderList, headerListOf, token, needArgs, toInteger, wrongThis, expose } = require('internal/fetch/headers');
const { load, Flight, timingFrom } = require('internal/fetch/fetch');
const { markTransferMode } = require('internal/worker/js_transferable');

const CONNECTING = 0, OPEN = 1, CLOSING = 2, CLOSED = 3;
const TEXT = 1, BINARY = 2, CLOSE = 8, PING = 9, PONG = 10;
const { randomBytes: random } = require('internal/util');
/** What a server answers to a key to show that it speaks the protocol. */
const acceptOf = (key) => require('internal/crypto/hash').hash('sha1', `${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`, 'base64');
const none = Buffer.alloc(0), tail = Buffer.from([0, 0, 255, 255]);
const mostWaiting = 65536; // bytes that wait while a message is decompressed, before the socket has to

function frame(opcode, data) {
  const n = data.byteLength, wide = n > 65535 ? 8 : n > 125 ? 2 : 0;
  const out = Buffer.allocUnsafe(6 + wide + n), key = random(4);
  out[0] = 0x80 | opcode;
  out[1] = 0x80 | (wide === 8 ? 127 : wide === 2 ? 126 : n);
  if (wide === 2) out.writeUInt16BE(n, 2); else if (wide === 8) out.writeBigUInt64BE(BigInt(n), 2);
  out.set(key, 2 + wide);
  if (n > 0) sys.httpMask(data, out, 6 + wide, n, key);
  return out;
}
/** The parameters of the extension that a server chose. */
function parseExtensions(text) {
  const out = new Map();
  for (const part of text.split(';')) { const [name, value = ''] = part.split('=', 2); out.set(name.trim(), value.trim()); }
  return out;
}
const decoder = new TextDecoder('utf-8', { fatal: true });

/** Undoes the compression of messages; what came before counts for the next unless the server said otherwise. */
class Inflater {
  #inflate = null; #bits; #most; #parts = []; #size = 0; #done = null;
  constructor(bits, most) { this.#bits = bits; this.#most = most; }
  #end(err) { const done = this.#done; this.#done = null; this.#parts = []; this.#size = 0; const inflate = this.#inflate; this.#inflate = null; inflate?.destroy(); done?.(err); }
  /** Calls back with (error, bytes). An error with `tooBig` is about the limit. */
  run(data, fin, done) {
    this.#done = done;
    if (this.#inflate === null) {
      if (this.#bits !== undefined && !(/^\d+$/.test(this.#bits) && this.#bits >= 8 && this.#bits <= 15)) { this.#end(new Error('Invalid server_max_window_bits')); return; }
      try { this.#inflate = require('zlib').createInflateRaw({ windowBits: this.#bits === undefined ? 15 : Number(this.#bits) }); } catch (err) { this.#end(err); return; }
      this.#inflate.on('data', (chunk) => {
        this.#size += chunk.length;
        if (this.#most > 0 && this.#size > this.#most) this.#end(Object.assign(new Error('Max decompressed message size exceeded'), { tooBig: true })); else this.#parts.push(chunk);
      }).on('error', (err) => this.#end(err));
    }
    const inflate = this.#inflate;
    inflate.write(data);
    if (fin) inflate.write(tail);
    inflate.flush(() => {
      if (this.#done === null || this.#inflate !== inflate) return;
      const whole = this.#parts.length === 1 ? this.#parts[0] : Buffer.concat(this.#parts, this.#size);
      this.#done = null; this.#parts = []; this.#size = 0;
      done(null, whole);
    });
  }
  close() { this.#done = null; this.#end(); }
}

const kRef = Symbol.for('nodejs.ref'), kUnref = Symbol.for('nodejs.unref');
let binaryType, own; // the first comes after the handlers of events
let warned = false;
class WebSocket extends EventTarget {
  static {
    binaryType = Object.getOwnPropertyDescriptor({
      get binaryType() { return own(this).#binaryType; },
      set binaryType(v) { own(this).#binaryType = v === 'arraybuffer' ? v : 'blob'; },
    }, 'binaryType');
    own = (w) => { if (w === null || typeof w !== 'object' || !(#url in w)) throw wrongThis(); return w; };
  }
  #refed = true;
  #url; #state = CONNECTING; #socket = null; #protocol = ''; #extensions = ''; #binaryType = 'blob'; #buffered = 0; #flight;
  #chunks = []; #size = 0; #waiting = 0; #busy = false; #paused = false; // what came and is not looked at yet
  #parts = []; #partsSize = 0; #kind = 0; #compressed = false; #inflater = null; #mostParts; #mostBytes;
  #closeSent = false; #closeGot = false; #code = 1005; #reason = ''; #sending = null;
  constructor(url, protocols = []) {
    super();
    markTransferMode(this, false, false);
    needArgs('WebSocket constructor', arguments.length, 1);
    const options = protocols !== null && typeof protocols === 'object' && !(Symbol.iterator in protocols) ? protocols : { protocols };
    const { protocols: names = [], headers } = options;
    const offered = names !== null && typeof names === 'object' && Symbol.iterator in names ? Array.from(names, String) : [`${names}`];
    let u;
    try { u = new URL(`${url}`.toWellFormed()); } catch (e) { throw new DOMException(e, 'SyntaxError'); }
    if (u.protocol === 'http:') u.protocol = 'ws:'; else if (u.protocol === 'https:') u.protocol = 'wss:';
    if (u.protocol !== 'ws:' && u.protocol !== 'wss:') throw new DOMException('expected a ws: or wss: url', 'SyntaxError');
    if (u.hash !== '' || u.href.endsWith('#')) throw new DOMException('hash', 'SyntaxError');
    if (new Set(offered.map((p) => p.toLowerCase())).size !== offered.length || offered.some((p) => !token.test(p))) throw new DOMException('Invalid Sec-WebSocket-Protocol value', 'SyntaxError');
    this.#url = u;
    const headerList = headers === undefined || headers === null ? new HeaderList() : headerListOf(new Headers(headers));
    this.#flight = new Flight(dispatcherOf(options.dispatcher));
    this.#open(offered, headerList);
  }
  async #open(offered, headerList) {
    const key = random(16).toString('base64'), url = new URL(this.#url.href.replace(/^ws/, 'http'));
    headerList.append('sec-websocket-key', key);
    headerList.append('sec-websocket-version', '13');
    for (const p of offered) headerList.append('sec-websocket-protocol', p);
    headerList.append('sec-websocket-extensions', 'permessage-deflate; client_max_window_bits');
    let answer;
    try {
      answer = await load(this.#flight, {
        method: 'GET', url, headerList, body: null, mode: 'websocket', credentials: 'include', useURLCredentials: true, cache: 'no-store', redirect: 'error', referrer: 'no-referrer', referrerPolicy: '',
      }, timingFrom(performance.now()));
    } catch { this.#fail(); return; }
    const { socket } = answer;
    if (this.#state !== CONNECTING) { socket?.destroy(); return; }
    if (socket === undefined) { this.#fail(); return; }
    const get = (name) => answer.headerList.get(name), chosen = get('sec-websocket-protocol'), extensions = get('sec-websocket-extensions'), overH1 = socket.session == null;
    if (!overH1 && !warned) { warned = true; process.emitWarning('WebSocket over HTTP2 is experimental, and subject to change.', 'ExperimentalWarning'); }
    const fits = (chosen === null ? offered.length === 0 : offered.includes(chosen)) && (extensions === null || parseExtensions(extensions).has('permessage-deflate')) && (!overH1 ||
      (get('upgrade')?.toLowerCase() === 'websocket' && (get('connection') ?? '').toLowerCase().split(',').some((v) => v.trim() === 'upgrade') && get('sec-websocket-accept') === acceptOf(key)));
    if (!fits) { socket.on('error', () => {}).destroy(); this.#fail(); return; }
    this.#connected(socket, answer, chosen ?? '', extensions);
  }
  #connected(socket, { status, statusText, headerList }, protocol, extensions) {
    const { webSocketOptions: limits } = this.#flight.dispatcher;
    this.#mostParts = limits?.maxFragments ?? 131072;
    this.#mostBytes = limits?.maxPayloadSize ?? 134217728;
    if (extensions !== null) this.#inflater = new Inflater(parseExtensions(extensions).get('server_max_window_bits') || undefined, this.#mostBytes);
    if (socket.session != null) socket.allowHalfOpen = false;
    this.#socket = socket;
    this.#protocol = protocol;
    this.#extensions = extensions ?? '';
    socket.on('data', (d) => this.#receive(d)).on('close', () => this.#ended()).on('error', (err) => {
      if (this.#state < CLOSING) this.#state = CLOSING;
      if (channels.socketError.hasSubscribers) channels.socketError.publish(err);
      socket.destroy();
    });
    if (!this.#refed) socket.unref?.();
    this.#state = OPEN;
    this.dispatchEvent(new Event('open'));
    if (!channels.open.hasSubscribers) return;
    const address = socket.address?.() ?? socket.session?.socket?.address?.() ?? null, headers = Object.fromEntries(Array.from(headerList.map, ([name, { value }]) => [name, value]));
    channels.open.publish({ address, protocol, extensions: this.#extensions, websocket: this, handshakeResponse: { status, statusText, headers } });
  }
  /** Ends the connection for a reason of ours. */
  #fail(code, reason = '') {
    if (this.#state === OPEN && !this.#closeSent) { this.#state = CLOSING; this.#sendClose(code, reason); }
    this.#flight.abort();
    if (this.#state === CONNECTING) this.#ended(); else if (this.#socket?.destroyed === false) this.#socket.destroy();
  }
  #ended() {
    if (this.#state === CLOSED) return;
    this.#state = CLOSED;
    this.#inflater?.close();
    this.#chunks = []; this.#parts = [];
    const code = this.#closeGot ? this.#code : 1006, reason = this.#closeGot ? this.#reason : '';
    if (!this.#closeGot) this.dispatchEvent(new ErrorEvent('error', { error: new TypeError('') }));
    this.dispatchEvent(new CloseEvent('close', { wasClean: this.#closeSent && this.#closeGot, code, reason }));
    if (channels.close.hasSubscribers) channels.close.publish({ websocket: this, code, reason });
  }

  // ---- receiving

  #receive(data) {
    if (this.#closeGot || this.#state === CLOSED) return; // nothing counts after the close frame
    this.#chunks.push(data); this.#size += data.length;
    if (!this.#busy) this.#parse(); else if (this.#size > mostWaiting && !this.#paused) { this.#paused = true; this.#socket.pause(); }
  }
  /** Goes on after a message was decompressed or the socket has room again. */
  #goOn() {
    this.#busy = false;
    this.#parse();
    if (this.#paused && !this.#busy) { this.#paused = false; this.#socket.resume(); }
  }
  #parse() {
    while (this.#size >= 2 && !this.#busy && !this.#closeGot && !this.#socket.destroyed) {
      if (this.#size < this.#waiting) return;
      if (this.#chunks.length > 1) this.#chunks = [Buffer.concat(this.#chunks, this.#size)];
      const [b] = this.#chunks, opcode = b[0] & 15, fin = b[0] >= 128, packed = (b[0] & 0x40) !== 0, control = opcode >= CLOSE;
      const bad = (why, code = 1002) => this.#fail(code, why);
      let n = b[1] & 127, at = 2;
      if (opcode > PONG || (opcode > BINARY && !control)) { bad('Invalid opcode received'); return; }
      if (b[1] & 128) { bad('Frame cannot be masked'); return; }
      if (packed && (this.#inflater === null || control || opcode === 0)) { bad('Expected RSV1 to be clear.'); return; }
      if (b[0] & 0x30) { bad('RSV1, RSV2, RSV3 must be clear'); return; }
      if (control && !fin) { bad('Invalid frame type was fragmented.'); return; }
      if (control && n > 125) { bad('Control frame either too large or fragmented'); return; }
      if (!control && opcode !== 0 && this.#kind !== 0) { bad('Expected continuation frame'); return; }
      if (opcode === 0 && this.#kind === 0) { bad('Unexpected continuation frame'); return; }
      if (n === 126) { if (b.length < 4) { this.#waiting = 4; return; } n = b.readUInt16BE(2); at = 4; } else if (n === 127) {
        if (b.length < 10) { this.#waiting = 10; return; }
        if (b.readUInt32BE(2) !== 0 || b.readUInt32BE(6) > 0x7fffffff) { bad('Received payload length > 2^31 bytes.', 1009); return; }
        n = b.readUInt32BE(6); at = 10;
      }
      if (!control && this.#mostBytes > 0 && n + this.#partsSize > this.#mostBytes) { bad('Payload size exceeds maximum allowed size', 1009); return; }
      if (b.length < at + n) { this.#waiting = at + n; return; }
      this.#waiting = 0;
      const payload = b.subarray(at, at + n);
      this.#size = b.length - at - n;
      this.#chunks = this.#size === 0 ? [] : [b.subarray(at + n)];
      if (control) { this.#control(opcode, payload); continue; }
      if (opcode !== 0) { this.#kind = opcode; this.#compressed = packed; }
      if (!this.#compressed) { this.#part(payload, fin); continue; }
      this.#busy = true;
      this.#inflater.run(payload, fin, (err, bytes) => {
        if (this.#socket.destroyed) return;
        if (err) { this.#fail(err.tooBig ? 1009 : 1007, err.message); return; }
        if (this.#mostBytes > 0 && this.#partsSize + bytes.length > this.#mostBytes) { this.#fail(1009, 'Max decompressed message size exceeded'); return; }
        this.#part(bytes, fin);
        this.#goOn();
      });
    }
  }
  #part(bytes, fin) {
    if (this.#mostParts > 0 && this.#parts.length === this.#mostParts) { this.#fail(1008, 'Too many message fragments'); return; }
    this.#parts.push(bytes);
    this.#partsSize += bytes.length;
    if (!fin) return;
    const kind = this.#kind, whole = this.#parts.length === 1 ? bytes : Buffer.concat(this.#parts, this.#partsSize);
    this.#kind = this.#partsSize = 0;
    this.#parts = [];
    if (this.#state !== OPEN) return;
    let data;
    if (kind === TEXT) { try { data = decoder.decode(whole); } catch { this.#fail(1007, 'Received invalid UTF-8 in text frame.'); return; } } else data = this.#binaryType === 'blob' ? new Blob([whole]) : new Uint8Array(whole).buffer;
    this.dispatchEvent(new MessageEvent('message', { data, origin: this.#url.origin }));
  }
  #control(opcode, payload) {
    if (opcode === PONG) { if (channels.pong.hasSubscribers) channels.pong.publish({ payload, websocket: this }); return; }
    if (opcode === PING) {
      this.#socket.write(frame(PONG, payload));
      if (channels.ping.hasSubscribers) channels.ping.publish({ payload, websocket: this });
      // a server that asks and asks, but does not read, waits
      if (this.#socket.writableNeedDrain) { this.#busy = true; this.#socket.once('drain', () => this.#goOn()); }
      return;
    }
    if (payload.length === 1) { this.#fail(1002, 'Received close frame with a 1-byte body.'); return; }
    const code = payload.length === 0 ? 1005 : payload.readUInt16BE(0);
    if (payload.length > 0 && !((code >= 1000 && code < 1015 && code !== 1004 && code !== 1005 && code !== 1006) || (code >= 3000 && code <= 4999))) { this.#fail(1002, 'Invalid status code'); return; }
    try { this.#reason = decoder.decode(payload.subarray(2)); } catch { this.#fail(1007, 'Invalid UTF-8'); return; }
    this.#code = code;
    if (!this.#closeSent) this.#sendClose(payload.length === 0 ? undefined : code);
    this.#closeGot = true;
    this.#state = CLOSING;
  }

  // ---- sending

  #sendClose(code, reason = '') {
    this.#closeSent = true;
    if (code === undefined) { this.#socket.write(frame(CLOSE, none)); return; }
    const body = Buffer.allocUnsafe(2 + Buffer.byteLength(reason));
    body.writeUInt16BE(code, 0);
    body.write(reason, 2);
    this.#socket.write(frame(CLOSE, body));
  }
  [kRef]() { own(this).#refed = true; this.#socket?.ref?.(); }
  [kUnref]() { own(this).#refed = false; this.#socket?.unref?.(); }
  close(code = undefined, reason = undefined) {
    own(this);
    if (code !== undefined) { code = toInteger(code, 16, true); if (code !== 1000 && (code < 3000 || code > 4999)) throw new DOMException('invalid code', 'InvalidAccessError'); }
    reason = reason === undefined ? '' : `${reason}`.toWellFormed();
    if (Buffer.byteLength(reason) > 123) throw new DOMException(`Reason must be less than 123 bytes; received ${Buffer.byteLength(reason)}`, 'SyntaxError');
    if (this.#state >= CLOSING) return;
    if (this.#state === CONNECTING) { this.#state = CLOSING; this.#flight.abort(); queueMicrotask(() => this.#ended()); return; }
    this.#state = CLOSING;
    code ??= reason === '' ? undefined : 1000;
    // what send() was given before still goes out first
    if (this.#sending === null) { this.#sendClose(code, reason); return; }
    this.#sending.then(() => { if (!this.#closeSent && !this.#socket.destroyed) this.#sendClose(code, reason); });
  }
  send(data) {
    own(this);
    needArgs('WebSocket.send', arguments.length, 1);
    let kind = BINARY, bytes, size;
    if (isBlob(data)) size = data.size; else if (isBufferSource(data) && ArrayBuffer.isView(data)) bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    else if (isBufferSource(data)) bytes = new Uint8Array(data);
    else { kind = TEXT; bytes = Buffer.from(`${data}`.toWellFormed()); }
    if (this.#state === CONNECTING) throw new DOMException('Sent before connected.', 'InvalidStateError');
    if (this.#state !== OPEN) return;
    size ??= bytes.byteLength;
    this.#buffered += size;
    const write = (out) => { if (!this.#closeSent) this.#socket.write(out, () => { this.#buffered -= size; }); };
    if (bytes !== undefined && this.#sending === null) { write(frame(kind, bytes)); return; }
    // the bytes of a Blob take a while; what is sent after it waits
    const ready = bytes === undefined ? data.bytes().then((b) => frame(kind, b)) : frame(kind, bytes);
    const mine = this.#sending = Promise.all([ready, this.#sending]).then(([out]) => { write(out); if (this.#sending === mine) this.#sending = null; });
  }
  get readyState() { return own(this).#state; }
  get bufferedAmount() { return own(this).#buffered; }
  get url() { return own(this).#url.href; }
  get extensions() { return own(this).#extensions; }
  get protocol() { return own(this).#protocol; }
}
defineHandlers(WebSocket, own, 'open', 'error', 'close', 'message');
Object.defineProperty(WebSocket.prototype, 'binaryType', binaryType);
for (const [name, value] of Object.entries({ CONNECTING, OPEN, CLOSING, CLOSED })) for (const o of [WebSocket, WebSocket.prototype]) Object.defineProperty(o, name, { __proto__: null, value, enumerable: true });
expose(WebSocket, 'close', 'send', 'url', 'readyState', 'bufferedAmount', 'extensions', 'protocol', 'binaryType');

module.exports = { WebSocket };
