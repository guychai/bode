'use strict';
// What Node's native http2 binding offers: sessions and streams over the protocol engine in
// src/h2_session.blood. The engine takes bytes and stops at each event; the classes here pass events on, write
// what it wants to send, and decide when. The order of these steps follows Node's node_http2.cc.
const loop = require('internal/loop');
const { runThenTicks, triggerUncaughtException } = require('internal/process/task_queues');
const { AsyncContextFrame } = require('internal/async_context');
const { AsyncWrap } = require('internal/async_hooks');
const { hasObserver, report, now } = require('internal/perf_observe');
const { EOF, letGo } = require('internal/stream_handle');
const constants = require('internal/http2/constants');

const ECANCELED = -125, EPIPE = -32;
const PROTOCOL = -505; // NGHTTP2_ERR_PROTO
const CANCEL = 8, REFUSED_STREAM = 7;
const { NGHTTP2_SESSION_SERVER: SERVER } = constants;

// Events of the engine.
const HEADERS = 1, DATA = 2, END = 3, CLOSE = 4, SETTINGS = 5, SETTINGS_ACK = 6, PING = 7, PING_ACK = 8, GOAWAY = 9, ALTSVC = 10, ORIGIN = 11, ERROR = 12, FLUSH = 13, FRAME_ERROR = 14, TRAILERS = 15;
const EVENT_NAMES = { __proto__: null, 1: 'headers', 2: 'data', 3: 'data', 5: 'settings', 9: 'goaway', 10: 'altsvc', 11: 'origin' };
// The registers it leaves behind: the fields of the event, then what the session wants, then the bytes to write.
const ID = 0, A = 1, B = 2, WANTS = 4, WAITING = 5;
const W_READ = 1, W_WRITE = 2, W_ABANDONED = 4, W_OWN_GOAWAY = 8, W_FULL = 16, W_TOO_MANY = 32;
// Operations of sys.h2Op() and sys.h2Headers(), and the parts of sys.h2State().
const O_RST = 0, O_TERMINATE = 1, O_READ_START = 2, O_READ_STOP = 3, O_CONSUMED = 4, O_SHUTDOWN = 5, O_DEAD = 6, O_REMOVE = 7, O_NEXT_ID = 8, O_WINDOW = 9, O_CLOSING = 10, O_LIMITS = 11, O_WAITING = 13, O_CUSTOM = 14, O_ABORT = 16;
const H_REQUEST = 0, H_RESPOND = 1, H_INFO = 2, H_PUSH = 3, H_TRAILERS = 4;
const S_SESSION = 0, S_STREAM = 1, S_LOCAL = 2, S_REMOTE = 3, S_COUNTS = 4, S_STREAM_COUNTS = 5;

// ---- numbers shared with internal/http2/util

const sessionState = new Float64Array(9), streamState = new Float64Array(6);
const settingsBuffer = new Uint32Array(29), optionsBuffer = new Uint32Array(15);
const FLAGS = 7, CUSTOM = 8; // in settingsBuffer: which ones are set, and how many of the user's own follow
// Identifiers of the settings in the order of a frame, and the place of each in settingsBuffer.
const settingIds = [1, 2, 3, 4, 5, 6, 8], settingPlaces = [0, 1, 4, 2, 3, 5, 6];

function refreshDefaultSettings() {
  const d = (name) => constants[`DEFAULT_SETTINGS_${name}`];
  settingsBuffer.set([d('HEADER_TABLE_SIZE'), d('ENABLE_PUSH'), d('INITIAL_WINDOW_SIZE'), d('MAX_FRAME_SIZE'), d('MAX_CONCURRENT_STREAMS'), d('MAX_HEADER_LIST_SIZE'), d('ENABLE_CONNECT_PROTOCOL')]);
  settingsBuffer[FLAGS] = 0b1111111;
}
/** The payload of a SETTINGS frame with what is in settingsBuffer. */
function packSettings() {
  const list = [];
  settingPlaces.forEach((at, i) => { if (settingsBuffer[FLAGS] & (1 << at)) list.push(settingIds[i], settingsBuffer[at]); });
  for (let i = 0; i < settingsBuffer[CUSTOM]; i++) list.push(settingsBuffer[CUSTOM + 1 + 2 * i], settingsBuffer[CUSTOM + 2 + 2 * i]);
  const out = Buffer.alloc(list.length * 3);
  for (let i = 0; i < list.length; i += 2) { out.writeUInt16BE(list[i] & 0xffff, i * 3); out.writeUInt32BE(list[i + 1], i * 3 + 2); }
  return out;
}
const numbers = new Float64Array(64);
function readSettings(n, what) {
  const count = sys.h2State(n, what, 0, numbers);
  for (let i = 0; i < 7; i++) settingsBuffer[settingPlaces[i]] = numbers[i];
  settingsBuffer[CUSTOM] = Math.min(10, (count - 7) / 2);
  for (let i = 0; i < settingsBuffer[CUSTOM] * 2; i++) settingsBuffer[CUSTOM + 1 + i] = numbers[7 + i];
}

/** The options for sys.h2New(), from optionsBuffer. */
function sessionOptions(server) {
  const o = optionsBuffer, flags = o[14];
  const get = (i, otherwise) => (flags & (1 << i) ? o[i] : otherwise);
  const limited = (flags & (1 << 10)) && (flags & (1 << 11));
  return [
    get(4, 0), get(12, 0), Math.max(get(5, 128), server ? 4 : 1), get(2, 65536), get(9, 32), get(8, 10) * 1000000, get(0, 4096), get(3, 100),
    limited ? o[11] : 1000, limited ? o[10] : 33, 1000, 100, get(13, 0), get(1, 200),
  ];
}

// ---- callbacks

let onError, onPriority, onSettings, onPing, onHeaders, onFrameError, onGoaway, onAltsvc, onOrigin, onTrailers, onClose;
/** The functions of internal/http2/core for the events. */
function setCallbackFunctions(...fns) { [onError, onPriority, onSettings, onPing, onHeaders, onFrameError, onGoaway, onAltsvc, onOrigin, onTrailers, onClose] = fns; }

function attempt(wrap, fn, self, args) {
  const prior = AsyncContextFrame.current();
  try { return wrap.run(fn, self, args); } catch (err) { triggerUncaughtException(err, false); AsyncContextFrame.exchange(prior); return undefined; }
}
const kOwner = Symbol('owner_symbol');
const kUint8Fields = 12, kInvalid = 4;
const latin1 = (s) => Buffer.from(s, 'latin1');
function lengthAndText(s) { const b = Buffer.allocUnsafe(2 + s.length); b.writeUInt16BE(s.length); b.write(s, 2, 'latin1'); return b; }

// NODE_DEBUG_NATIVE=http2, worded as in Node.
let debugs;
const seeDebugs = () => { debugs = /\bhttp2\b/i.test(process.env.NODE_DEBUG_NATIVE ?? ''); };
seeDebugs();
require('internal/moment').holds({ renew: seeDebugs });
const debug = (who, text) => sys.rawDebug(`${who.describe()} ${text}\n`);

/** Cuts output into the pieces Node writes one by one: whole frames, but header, padding and data of DATA. */
function pieces(bytes) {
  const list = [];
  let at = bytes.length >= 24 && bytes.latin1Slice(0, 3) === 'PRI' ? 24 : 0;
  if (at > 0) list.push(bytes.subarray(0, at));
  while (at < bytes.length) {
    const end = at + 9 + bytes.readUIntBE(at, 3);
    if (bytes[at + 3] !== 0) { list.push(bytes.subarray(at, end)); at = end; continue; }
    list.push(bytes.subarray(at, at + 9));
    at += 9;
    let last = end;
    if (bytes[at - 5] & 8) { list.push(bytes.subarray(at, at + 1)); last -= bytes[at++]; }
    if (last > at) list.push(bytes.subarray(at, last));
    if (end > last) list.push(bytes.subarray(last, end));
    at = end;
  }
  return list;
}

class Http2Session {
  #n; #type; #regs = new Uint32Array(6);
  #limits; #invalid = 1000; #rejected = 100;
  #out = [undefined, undefined]; // where the engine puts lists and payloads
  #handle = null; #previous = null; #listener = null; #native = true; // of the socket
  #link = { session: this }; // what a write knows of us
  #top = false; // whether callbacks come straight from the event loop: each is a turn of its own then, with its ticks after it
  #inScope = false; #scheduled = false; #receiving = false; #sending = false; #writing = false; #closing = false; #destroyed = false; #aborted = false; #stopped = false; #graceful = false;
  #pendingClose = null;
  #resets = new Set(); // streams with an RST_STREAM that waits for the current write
  #finished = []; // the writes of streams that are done when the current write is
  #finishedSet = new Set(); #inSet = 0; // the same, as far as somebody asked
  #writes = new Map(); #nextWrite = 1;
  #pings = []; #settings = []; #maxPings; #maxSettings;
  #chunks = 0;
  #started = now(); #received = 0; #sent = 0; #rtt = 0; #average = 0;
  constructor(type) {
    this.#type = type;
    this.fields = new Uint8Array(kUint8Fields);
    this.#limits = new Uint32Array(this.fields.buffer, kInvalid, 2);
    this.#limits.set([1000, 100]);
    this.chunksSentSinceLastWrite = 0;
    const flags = optionsBuffer[14];
    this.#maxPings = flags & (1 << 6) ? optionsBuffer[6] : 10;
    this.#maxSettings = flags & (1 << 7) ? optionsBuffer[7] : 10;
    this.wrap = new AsyncWrap('HTTP2SESSION', this);
    this.#n = sys.h2New(type === SERVER, this.#regs, sessionOptions(type === SERVER));
    for (let i = 0; i < settingsBuffer[CUSTOM]; i++) this.#op(O_CUSTOM, settingsBuffer[CUSTOM + 1 + 2 * i] & 0xffff);
    for (const [name, value] of [['streams', new Map()], ['wrap', this.wrap]]) Object.defineProperty(this, name, { __proto__: null, value, enumerable: false });
  }
  getAsyncId() { return this.wrap.id; }
  describe() { return `Http2Session ${this.#type === SERVER ? 'server' : 'client'} (${this.wrap.id})`; }

  #op(op, id = 0, a = 0, b = 0) { return sys.h2Op(this.#n, op, id, a, b); }
  #call(wrap, fn, self, ...args) {
    if (!this.#top) { attempt(wrap, fn, self, args); return; }
    // what the function itself brings about, such as the end of a stream, is part of the same turn
    this.#top = false;
    try { runThenTicks(attempt, wrap, fn, self, args); } finally { this.#top = true; }
  }

  // ---- the socket

  /** Takes over a socket's handle: what it reads goes to the engine, past the stream. */
  consume(handle) {
    this.#handle = handle;
    this.#previous = handle.onread;
    let bottom = handle;
    while (bottom._parent) bottom = bottom._parent; // of TLS
    const native = this.#native = bottom.kind !== 'js';
    handle.onread = this.#listener = (nread, buf) => {
      if (nread < 0) { this.#previous?.call(handle, nread, buf); this.#maybeSchedule(); return; }
      if (nread === 0) return;
      const outer = this.#top;
      this.#top = native;
      try { this.#read(buf); } finally { this.#top = outer; }
    };
  }
  /** Bytes that the stream of the socket had read already. */
  receive(buf) { this.#read(buf); }
  #read(buf) {
    if (this.#aborted || this.#destroyed || this.#handle === null || this.#handle.closed) return;
    const outermost = !this.#inScope && !this.#scheduled;
    if (outermost) this.#inScope = true;
    this.#received += buf.length;
    if (debugs) debug(this, `receiving ${buf.length} bytes`);
    if (this.#limits[0] !== this.#invalid || this.#limits[1] !== this.#rejected) {
      [this.#invalid, this.#rejected] = this.#limits;
      this.#op(O_LIMITS, 0, this.#invalid, this.#rejected);
    }
    this.#receiving = true;
    let r;
    while ((r = sys.h2Recv(this.#n, buf, this.#out)) > 0) {
      this.#event(r, buf);
      // Destroyed by what was just called: the rest of this frame is delivered, the next ones are not.
      if (!this.#aborted && (this.#handle === null || this.#handle.closed)) { this.#aborted = true; this.#op(O_ABORT); }
    }
    this.#receiving = false;
    const tooMany = (this.#regs[WANTS] & W_TOO_MANY) !== 0;
    if (this.#pendingClose !== null && !this.#destroyed) {
      const [code, socketClosed] = this.#pendingClose;
      this.#pendingClose = null;
      this.#finishClose(code, socketClosed);
    }
    if (this.#aborted) { if (outermost) this.#inScope = false; this.#release(); return; }
    if (r >= 0 && !this.#destroyed) this.#send();
    if (r < 0) this.#call(this.wrap, onError, this, r, tooMany ? 'ERR_HTTP2_TOO_MANY_INVALID_FRAMES' : null);
    this.#maybeStopReading();
    if (outermost) { this.#inScope = false; this.#maybeSchedule(); }
    this.#release();
  }
  #flushing() { return this.#graceful && !this.#wants(W_READ) && (this.#wants(W_WRITE) || this.#writing); }
  #wants(flag) { return (this.#regs[WANTS] & flag) !== 0; }
  #maybeStopReading() {
    if (this.#handle === null || this.#stopped || this.#closing) return;
    // While the last frames go out, so that the other side closing does not end the session before that; or with
    // as much DATA waiting for its readers as the session may hold.
    if (this.#flushing() || this.#wants(W_FULL)) { this.#stopped = true; this.#handle.readStop(); }
  }
  #maybeStartReading() {
    if (this.#handle === null || !this.#stopped || this.#closing || this.#destroyed) return;
    if (!this.#flushing() && !this.#writing && !this.#wants(W_FULL)) { this.#stopped = false; this.#handle.readStart(); }
  }

  // ---- events

  #event(kind, buf) {
    const r = this.#regs, id = r[ID], a = r[A], b = r[B], out = this.#out;
    if (debugs && kind in EVENT_NAMES) debug(this, `handling ${EVENT_NAMES[kind]} frame for stream ${id}`);
    switch (kind) {
      case HEADERS: {
        const stream = this.streams.get(id) ?? new Http2Stream(this, id);
        stream.sawHeaders();
        const [headers, sensitive] = out;
        this.#call(this.wrap, onHeaders, this, stream, id, a, b, headers, sensitive);
        break;
      }
      case DATA: { const stream = this.streams.get(id); stream?.sawData(); this.#deliver(stream, b - a, buf.subarray(a, b)); break; }
      case END: this.#deliver(this.streams.get(id), EOF, undefined); break;
      case CLOSE: {
        const stream = this.streams.get(id);
        if (stream === undefined) { this.#op(O_DEAD, id); this.#op(O_REMOVE, id); break; } // it never came to anyone's notice
        this.#call(stream.wrap, closeStream, stream, a, b !== 0);
        break;
      }
      case SETTINGS:
        this.fields[0] &= ~(1 << binding.kSessionRemoteSettingsIsUpToDate);
        if (this.fields[0] & (1 << binding.kSessionHasRemoteSettingsListeners)) this.#call(this.wrap, onSettings, this);
        break;
      case SETTINGS_ACK: {
        const settings = this.#settings.shift();
        if (settings === undefined) this.#call(this.wrap, onError, this, PROTOCOL); else this.#endSettings(settings, true);
        break;
      }
      case PING: if (this.fields[0] & (1 << binding.kSessionHasPingListeners)) this.#call(this.wrap, onPing, this, Buffer.from(out[0])); break;
      case PING_ACK: {
        const ping = this.#pings.shift();
        if (ping === undefined) this.#call(this.wrap, onError, this, PROTOCOL); else this.#endPing(ping, true, Buffer.from(out[0]));
        break;
      }
      case GOAWAY: this.#call(this.wrap, onGoaway, this, a, b | 0, out[0] === undefined ? undefined : Buffer.from(out[0])); break;
      case ALTSVC: {
        if (!(this.fields[0] & (1 << binding.kSessionHasAltsvcListeners))) break;
        const text = Buffer.from(out[0] ?? '').latin1Slice();
        this.#call(this.wrap, onAltsvc, this, id, text.slice(0, a), text.slice(a));
        break;
      }
      case ORIGIN: {
        const origins = [], data = Buffer.from(out[0] ?? '');
        for (let at = 0; at + 2 <= data.length;) { const end = at + 2 + data.readUInt16BE(at); origins.push(data.subarray(at + 2, end).latin1Slice()); at = end; }
        this.#call(this.wrap, onOrigin, this, origins);
        break;
      }
      case ERROR: this.#call(this.wrap, onError, this, a | 0); break;
      case FLUSH: this.#send(); break;
      case FRAME_ERROR: this.#call(this.wrap, onFrameError, this, id, a, b); break;
      case TRAILERS: { const stream = this.streams.get(id); if (stream !== undefined && !stream.dead) this.#call(stream.wrap, onTrailers, stream); break; }
    }
    out[0] = out[1] = undefined;
  }
  #deliver(stream, nread, data) {
    if (stream !== undefined && !stream.dead && typeof stream.onread === 'function') this.#call(stream.wrap, stream.onread, stream, nread, data);
  }

  // ---- sending

  #maybeSchedule() {
    if (this.#inScope || this.#scheduled || !this.#wants(W_WRITE)) return;
    this.#scheduled = true;
    loop.queueNative(this.#onScheduled);
  }
  // Closing or resetting something may have sent it in the meantime.
  #onScheduled = () => { if (this.#n >= 0 && this.#scheduled) attempt(this.wrap, this.#send, this, []); };
  /** Collects what the engine has to send and writes it. Returns whether that is under way already. */
  #send() {
    if (this.#destroyed) return false;
    this.#scheduled = false;
    if (this.#sending) return true;
    this.#sending = true;
    let kind;
    while ((kind = sys.h2Send(this.#n, this.#out)) > 0) this.#event(kind, null);
    const own = this.#wants(W_OWN_GOAWAY), size = this.#regs[WAITING];
    let bytes;
    if (size > 0 || this.#writes.size > 0) bytes = sys.h2Output(this.#n, this.#finished);
    if (this.#handle === null || size === 0) { this.#clear(); return false; }
    this.#chunks++;
    this.#sent += size;
    this.#writing = true;
    let last = Buffer.from(bytes);
    if (this.#handle.kind === 'js') { const list = pieces(last); last = list.pop(); for (const piece of list) this.#handle.write(piece, () => {}); }
    if (debugs) debug(this, `sending ${size} bytes`);
    const handle = this.#handle, wrote = handle.write(last, Http2Session.#whenWritten(this.#link));
    if (handle.keepsNothing) letGo(last);
    if (wrote !== false) {
      this.#writing = false;
      this.#clear();
      this.#notifyGraceful(own);
    }
    this.#maybeStopReading();
    // The engine ended the session by itself: an error, once its GOAWAY is written.
    if ((own || this.#wants(W_ABANDONED)) && !this.#closing && !this.#destroyed) this.#call(this.wrap, onError, this, PROTOCOL);
    return false;
  }
  // Not an arrow function in #send(), which would hold the session.
  static #whenWritten(link) { return () => { link.session?.#onWritten(); }; }
  #onWritten() {
    const outer = this.#top;
    this.#top = this.#native;
    try { this.#written(); } finally { this.#top = outer; }
  }
  #written() {
    this.#notifyGraceful(false);
    this.#writing = false;
    this.#clear();
    this.#maybeStartReading();
    if (this.#destroyed) { this.#done(); this.#release(); return; }
    this.#maybeSchedule();
  }
  /** The end of a write: tells the streams whose data it had, then sends resets that waited for it. */
  #clear() {
    this.#sending = false;
    if (this.#finished.length > 0) {
      const done = this.#finished;
      this.#finished = [];
      if (this.#inSet > 0) { this.#finishedSet = new Set(); this.#inSet = 0; }
      for (const number of done) this.#endWrite(number, 0);
    }
    if (this.#resets.size > 0) {
      const streams = this.#resets;
      this.#resets = new Set();
      this.#send();
      for (const stream of streams) if (this.streams.get(stream.number) === stream) this.#flushReset(stream);
    }
  }
  #notifyGraceful(own) {
    if (!this.#graceful || own || this.#n < 0 || this.#wants(W_READ | W_WRITE)) return;
    if (typeof this.ongracefulclosecomplete === 'function') this.#call(this.wrap, this.ongracefulclosecomplete, this);
  }
  #endWrite(number, status) {
    const write = this.#writes.get(number);
    if (write === undefined) return;
    this.#writes.delete(number);
    const { writes } = write.stream;
    writes.splice(writes.indexOf(number), 1);
    this.#call(write.wrap, write.done, write.stream, status);
    write.wrap.destroy();
  }

  // ---- closing

  destroy(code, socketClosed) {
    if (debugs) debug(this, 'closing session');
    if (this.#closing) return;
    this.#closing = true;
    this.#op(O_CLOSING);
    // Not from inside the engine: its GOAWAY goes out when the bytes at hand are used up.
    if (this.#receiving) this.#pendingClose = [code >>> 0, socketClosed === true]; else this.#finishClose(code >>> 0, socketClosed === true);
  }
  #finishClose(code, socketClosed) {
    if (this.#handle !== null) { this.#stopped = true; this.#handle.readStop(); }
    if (!socketClosed) {
      this.#op(O_TERMINATE, 0, code);
      this.#send();
    } else if (this.#handle !== null) {
      if (this.#handle.onread === this.#listener) this.#handle.onread = this.#previous;
      // Nothing waits for a write that is still under way, and that does not keep the session.
      this.#handle = this.#link.session = null;
      this.#writing = false;
    }
    this.#destroyed = true;
    if (!this.#writing || this.#handle === null) this.#done();
    for (const ping of this.#pings.splice(0)) loop.queueNative(() => this.#endPing(ping, false));
    if (hasObserver('http2')) {
      sys.h2State(this.#n, S_COUNTS, 0, numbers);
      const [streamCount, maxConcurrentStreams, framesReceived, framesSent] = numbers;
      const detail = {
        bytesWritten: this.#sent, bytesRead: this.#received, framesReceived, framesSent, maxConcurrentStreams, pingRTT: this.#rtt, streamAverageDuration: this.#average, streamCount,
        type: this.#type === SERVER ? 'server' : 'client',
      };
      reportLater('Http2Session', this.#started, detail);
    }
    this.#release();
  }
  #done() {
    if (typeof this.ondone === 'function') this.#call(this.wrap, this.ondone, this);
    if (this.#handle === null) return;
    // Read on, to notice when the other side is done.
    this.#stopped = false;
    this.#handle.readStart();
  }
  /** Gives the engine's session back when nothing runs in it any more. */
  #release() {
    if (!this.#destroyed || this.#receiving || this.#sending || this.#writing || this.#n < 0) return;
    sys.h2Free(this.#n);
    this.#n = -1;
    this.#regs.fill(0);
    this.wrap.destroy();
  }

  // ---- what internal/http2/core asks for

  hasPendingData() { return this.#wants(W_READ | W_WRITE); }
  setGracefulClose() { this.#graceful = true; }
  setNextStreamID(id) { return this.#op(O_NEXT_ID, 0, id | 0) === 1; }
  setLocalWindowSize(size) { return this.#op(O_WINDOW, 0, size | 0); }
  updateChunksSent() { return this.chunksSentSinceLastWrite = this.#chunks; }
  refreshState() { sys.h2State(this.#n, S_SESSION, 0, sessionState); }
  localSettings() { readSettings(this.#n, S_LOCAL); }
  remoteSettings() { readSettings(this.#n, S_REMOTE); }
  request(headers, options) {
    const id = sys.h2Headers(this.#n, H_REQUEST, 0, headers[0], headers[1], options);
    this.#maybeSchedule();
    return id > 0 ? new Http2Stream(this, id) : id;
  }
  goaway(code, lastStreamId, data) {
    if (this.#destroyed) return;
    sys.h2Bytes(this.#n, 1, lastStreamId > 0 ? lastStreamId : 0, data ?? new Uint8Array(0), code >>> 0);
    this.#maybeSchedule();
  }
  ping(payload, callback) {
    const ping = { wrap: null, callback, start: sys.hrtime() };
    ping.wrap = new AsyncWrap('HTTP2PING', ping);
    if (this.#pings.length >= this.#maxPings) { this.#endPing(ping, false); return false; }
    if (!payload) new Float64Array((payload = Buffer.alloc(8)).buffer, payload.byteOffset, 1)[0] = ping.start;
    this.#pings.push(ping);
    sys.h2Bytes(this.#n, 0, 0, payload, 0);
    this.#maybeSchedule();
    return true;
  }
  #endPing(ping, ack, payload) {
    this.#rtt = (sys.hrtime() - ping.start) / 1e6;
    this.#call(ping.wrap, ping.callback, ping, ack, this.#rtt, payload);
    ping.wrap.destroy();
  }
  /** Sends what is in settingsBuffer. */
  settings(callback) {
    const settings = { wrap: null, callback, start: sys.hrtime() };
    settings.wrap = new AsyncWrap('HTTP2SETTINGS', settings);
    if (this.#settings.length >= this.#maxSettings) { this.#endSettings(settings, false); return false; }
    sys.h2Bytes(this.#n, 2, 0, packSettings(), 0);
    this.#settings.push(settings);
    this.#maybeSchedule();
    return true;
  }
  #endSettings(settings, ack) {
    this.#call(settings.wrap, settings.callback, settings, ack, (sys.hrtime() - settings.start) / 1e6);
    settings.wrap.destroy();
  }
  altsvc(id, origin, value) { sys.h2Bytes(this.#n, 3, id, Buffer.concat([lengthAndText(origin), latin1(value)]), 0); this.#maybeSchedule(); }
  origin(list) { sys.h2Bytes(this.#n, 4, 0, Buffer.concat(list.split('\0').slice(0, -1).map(lengthAndText)), 0); this.#maybeSchedule(); }

  // ---- what its streams ask for

  streamOp(op, id, a) { const r = this.#op(op, id, a); this.#maybeSchedule(); return r; }
  streamHeaders(op, id, headers, options) { const r = sys.h2Headers(this.#n, op, id, headers[0], headers[1], options); this.#maybeSchedule(); return r; }
  streamState(what, id, to) { sys.h2State(this.#n, what, id, to); }
  resumeReading() { this.#maybeStartReading(); }
  /** Queues data; `done(status)` is called once it is written, unless the stream takes none any more (a negative result). */
  streamWrite(stream, chunks, done) {
    const number = this.#nextWrite;
    this.#nextWrite = number === 0xffffffff ? 1 : number + 1;
    let bytes = 0;
    if (chunks.length === 0) chunks = [''];
    for (let i = 0; i < chunks.length; i++) {
      const n = sys.h2Write(this.#n, stream.number, chunks[i], i === chunks.length - 1 ? number : 0);
      if (n === undefined || n < 0) return EOF;
      bytes += n;
    }
    stream.writes.push(number);
    this.#writes.set(number, { stream, done, wrap: new AsyncWrap('WRITEWRAP') });
    this.#maybeSchedule();
    return bytes;
  }
  #isFinished(number) {
    for (; this.#inSet < this.#finished.length; this.#inSet++) this.#finishedSet.add(this.#finished[this.#inSet]);
    return this.#finishedSet.has(number);
  }
  /** Ends the writes of a stream that are not on their way to the socket. */
  cancelWrites(stream) {
    for (const number of stream.writes.slice()) if (!this.#isFinished(number)) this.#endWrite(number, ECANCELED);
  }
  reset(stream, code) {
    stream.code = code >>> 0;
    const waits = () => { this.#resets.add(stream); };
    if (this.#n < 0) return;
    if (this.#receiving && this.#op(O_WAITING, stream.number) === 0) { if (code === CANCEL) waits(); else this.#flushReset(stream); return; }
    if (this.#inScope && code === CANCEL) { waits(); return; }
    if (this.#inScope && code === REFUSED_STREAM) { this.#flushReset(stream); return; }
    // What was written before goes out before: an RST_STREAM would overtake it.
    if (this.#send()) { waits(); return; }
    this.#flushReset(stream);
  }
  #flushReset(stream) {
    this.#resets.delete(stream);
    if (debugs) debug(stream, `sending rst_stream with code ${stream.code}`);
    this.streamOp(O_RST, stream.number, stream.code);
  }
  destroyStream(stream) {
    this.#op(O_DEAD, stream.number);
    if (this.#receiving) loop.queueNative(() => this.#removeStream(stream)); else this.#removeStream(stream);
  }
  #removeStream(stream) {
    if (this.#resets.has(stream)) this.#flushReset(stream);
    if (debugs) debug(stream, 'tearing down stream');
    if (hasObserver('http2')) stream.report();
    this.streamOp(O_REMOVE, stream.number);
    if (this.streams.get(stream.number) === stream) this.streams.delete(stream.number);
    this.#maybeStartReading();
    this.#average = (now() - stream.started) / (++this.#removed);
    loop.queueNative(() => { this.cancelWrites(stream); stream.wrap.destroy(); });
  }
  #removed = 0;
}

function closeStream(code, peerReset) {
  if (debugs) debug(this, `closed with code ${code}`);
  if (onClose.call(this, code, peerReset) === false) this.destroy();
}
/** An entry of perf_hooks, for the observers there are a little later. */
function reportLater(name, start, detail) {
  const duration = now() - start;
  loop.queueNative(() => { if (hasObserver('http2')) report('http2', name, start, detail, undefined, duration); });
}

class Http2Stream {
  #session; #wrap; #owner;
  constructor(session, id) {
    this.#session = session;
    this.#wrap = new AsyncWrap('HTTP2STREAM', this);
    this.number = id;
    this.dead = false;
    this.code = 0;
    this.writes = []; // the numbers of those that are not done
    this.started = now();
    this.firstHeader = this.firstByte = 0;
    session.streams.set(id, this);
  }
  get wrap() { return this.#wrap; }
  get [kOwner]() { return this.#owner; }
  set [kOwner](stream) { this.#owner = stream; }
  id() { return this.number; }
  describe() { return `HttpStream ${this.number} (${this.#wrap.id}) [${this.#session.describe()}]`; }
  getAsyncId() { return this.#wrap.id; }
  sawHeaders() { if (this.firstHeader === 0) this.firstHeader = now(); }
  sawData() { if (this.firstByte === 0) this.firstByte = now(); }
  report() {
    this.#session.streamState(S_STREAM_COUNTS, this.number, numbers);
    const [bytesWritten, bytesRead, sent] = numbers, { started } = this;
    const since = (t) => (t === 0 ? 0 : t - started);
    reportLater('Http2Stream', started, { bytesRead, bytesWritten, id: this.number, timeToFirstByte: since(this.firstByte), timeToFirstByteSent: sent === 0 ? 0 : Math.max(0, sent - sys.hrtime() / 1e6 + now() - started), timeToFirstHeader: since(this.firstHeader) });
  }
  /** Lets go of the stream. What it still has to send after its end is dropped. */
  destroy() {
    if (this.dead) return;
    this.dead = true;
    this.#session.destroyStream(this);
  }
  priority() {}
  rstStream(code) { this.#session.reset(this, code); }
  respond(headers, options) { return this.#session.streamHeaders(H_RESPOND, this.number, headers, options); }
  info(headers) { return this.#session.streamHeaders(H_INFO, this.number, headers, 0); }
  trailers(headers) { return this.#session.streamHeaders(H_TRAILERS, this.number, headers, 0); }
  pushPromise(headers, options) {
    const id = this.#session.streamHeaders(H_PUSH, this.number, headers, options);
    return id > 0 ? new Http2Stream(this.#session, id) : id;
  }
  refreshState() { this.#session.streamState(S_STREAM, this.number, streamState); }
  readStart() { if (debugs) debug(this, 'reading starting'); this.#session.streamOp(O_READ_START, this.number); this.#session.resumeReading(); return 0; }
  readStop() { this.#session.streamOp(O_READ_STOP, this.number); return 0; }
  /** The reader has taken all but `left` of the bytes that came. */
  consumeInbound(left) { if (this.dead) return; this.#session.streamOp(O_CONSUMED, this.number, left); this.#session.resumeReading(); }
  write(chunks, done) { return this.dead ? EOF : this.#session.streamWrite(this, chunks, done); }
  shutdown() { if (this.dead) return EPIPE; this.#session.streamOp(O_SHUTDOWN, this.number); return 1; }
}

const nameForErrorCode = ['NO_ERROR', 'PROTOCOL_ERROR', 'INTERNAL_ERROR', 'FLOW_CONTROL_ERROR', 'SETTINGS_TIMEOUT', 'STREAM_CLOSED', 'FRAME_SIZE_ERROR', 'REFUSED_STREAM', 'CANCEL', 'COMPRESSION_ERROR',
  'CONNECT_ERROR', 'ENHANCE_YOUR_CALM', 'INADEQUATE_SECURITY', 'HTTP_1_1_REQUIRED'].map((name) => `NGHTTP2_${name}`);
void onPriority; // PRIORITY frames are ignored

const binding = module.exports = {
  kBitfield: 0, kSessionPriorityListenerCount: 1, kSessionFrameErrorListenerCount: 2, kSessionMaxInvalidFrames: kInvalid, kSessionMaxRejectedStreams: 8, kSessionUint8FieldCount: kUint8Fields,
  kSessionHasRemoteSettingsListeners: 0, kSessionRemoteSettingsIsUpToDate: 1, kSessionHasPingListeners: 2, kSessionHasAltsvcListeners: 3,
  sessionState, streamState, settingsBuffer, optionsBuffer, constants, nameForErrorCode, nghttp2ErrorString: (code) => sys.h2Error(code), refreshDefaultSettings, packSettings, setCallbackFunctions,
  Http2Session, Http2Stream, kOwner,
};
