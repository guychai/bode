'use strict';
// IncomingMessage: a request as the server sees it, or a response as the client does.
const { Readable, finished } = require('stream');
const { extend, members, kSeen, asKey } = require('internal/http');
const { READING_MORE } = require('internal/streams/state');

const kHeaders = Symbol('kHeaders'), kHeadersDistinct = Symbol('kHeadersDistinct'), kHeadersCount = Symbol('kHeadersCount');
const kTrailers = Symbol('kTrailers'), kTrailersDistinct = Symbol('kTrailersDistinct'), kTrailersCount = Symbol('kTrailersCount');
const kAbort = Symbol('kAbortController'); // { controller, socket, listener }
const kDetached = Symbol('kAbortSignalDetached');
const kDetachAbortSignal = Symbol('kDetachAbortSignal');

function readStart(socket) { if (socket && !socket._paused && socket.readable) socket.resume(); }
function readStop(socket) { if (socket) socket.pause(); }

function IncomingMessage(socket) {
  Readable.call(this);
  const state = this._readableState;
  if (socket && state.highWaterMark !== socket.readableHighWaterMark) state.highWaterMark = socket.readableHighWaterMark;
  state.bits |= READING_MORE;
  this.socket = socket;
  this.httpVersionMajor = null;
  this.httpVersionMinor = null;
  this.httpVersion = null;
  this.complete = false;
  this[kHeaders] = null;
  this[kHeadersCount] = 0;
  this[kSeen] = -1;
  this.rawHeaders = [];
  this[kTrailers] = null;
  this[kTrailersCount] = 0;
  this.rawTrailers = [];
  this.joinDuplicateHeaders = false;
  this.aborted = false;
  this.upgrade = null;
  // Of requests.
  this.url = '';
  this.method = null;
  // Of responses.
  this.statusCode = null;
  this.statusMessage = null;
  this.client = socket;
  this._consuming = false;
  this._dumped = false; // nobody can read the body any more
  this[kAbort] = null;
  this[kDetached] = false;
}

/** An accessor for headers or trailers that are gathered from the raw list on first use. */
const addLine = (msg, field, value, dest) => msg._addHeaderLine(field, value, dest), addLineDistinct = (msg, field, value, dest) => msg._addHeaderLineDistinct(field, value, dest);
const gathered = (key, raw, count, add, proto) => ({
  get() {
    if (!this[key]) {
      const out = this[key] = proto === null ? { __proto__: null } : {}, list = this[raw];
      for (let i = 0, n = this[count]; i < n; i += 2) add(this, list[i], list[i + 1], out);
    }
    return this[key];
  },
  set(value) { this[key] = value; },
});

extend(IncomingMessage, Readable, {}, {
  connection: { get() { return this.socket; }, set(value) { this.socket = value; } },
});
Object.defineProperties(IncomingMessage.prototype, {
  headers: gathered(kHeaders, 'rawHeaders', kHeadersCount, addLine),
  headersDistinct: gathered(kHeadersDistinct, 'rawHeaders', kHeadersCount, addLineDistinct, null),
  trailers: gathered(kTrailers, 'rawTrailers', kTrailersCount, addLine),
  trailersDistinct: gathered(kTrailersDistinct, 'rawTrailers', kTrailersCount, addLineDistinct, null),
  /** Aborts when the connection closes before the message is dealt with. */
  signal: {
    __proto__: null, configurable: true,
    get() {
      if (this[kAbort] === null) {
        const { AbortController } = require('internal/abort_controller');
        const a = this[kAbort] = { controller: new AbortController(), socket: this.socket, listener: null };
        if (this.destroyed && (!this.readableEnded || !this.complete)) a.controller.abort();
        else if (!this[kDetached] && a.socket) {
          if (a.socket.destroyed) abort(this);
          else a.socket.once('close', a.listener = () => abort(this));
        }
      }
      return this[kAbort].controller.signal;
    },
  },
});
members(IncomingMessage, {
  setTimeout(msecs, callback) {
    if (callback) this.on('timeout', callback);
    this.socket.setTimeout(msecs);
    return this;
  },
  _read() {
    if (!this._consuming) {
      this._readableState.bits &= ~READING_MORE;
      this._consuming = true;
    }
    // The parser fills the buffer; all there is to do is to let the socket flow.
    if (this.socket.readable) readStart(this.socket);
  },
  _destroy(err, cb) {
    if (!this.readableEnded || !this.complete) {
      this.aborted = true;
      this.emit('aborted');
      abort(this);
    }
    const { socket } = this;
    if (socket && !socket.destroyed && this.aborted) {
      socket.destroy(err);
      const cleanup = finished(socket, (e) => {
        cleanup();
        process.nextTick(finishDestroy, this, (e?.code === 'ERR_STREAM_PREMATURE_CLOSE' ? null : e) || err, cb);
      });
    } else if (err == null && !this.aborted) cb();
    else process.nextTick(finishDestroy, this, err, cb);
  },
  /** Takes over the header lines of the parser: headers at first, trailers when the body is complete. */
  _addHeaderLines(headers, n) {
    if (!headers?.length) return;
    let dest;
    if (this.complete) { this.rawTrailers = headers; this[kTrailersCount] = n; dest = this[kTrailers]; } else { this.rawHeaders = headers; this[kHeadersCount] = n; dest = this[kHeaders]; }
    if (dest) for (let i = 0; i < n; i += 2) this._addHeaderLine(headers[i], headers[i + 1], dest);
  },
  _addHeaderLine(field, value, dest) {
    const { key, kind } = keptFields.get(field) ?? newField(field), before = dest[key];
    if (before === undefined) dest[key] = kind === SET_COOKIE ? [value] : value;
    else if (kind === SET_COOKIE) before.push(value);
    else if (kind === FIRST_WINS) { if (this.joinDuplicateHeaders) dest[key] = `${before}, ${value}`; } else if (typeof before === 'string') dest[key] = before + (key === 'cookie' ? '; ' : ', ') + value;
    else dest[key] = value;
  },
  _addHeaderLineDistinct(field, value, dest) {
    field = field.toLowerCase();
    if (dest[field]) dest[field].push(value); else dest[field] = [value];
  },
  _dumpAndCloseReadable() {
    this._dumped = true;
    const r = this._readableState;
    r.ended = true; r.endEmitted = true; r.destroyed = true; r.closed = true; r.closeEmitted = true;
  },
  /** Reads the rest of the body and drops it. */
  _dump() {
    if (this._dumped) return;
    this._dumped = true;
    this.removeAllListeners('data'); // resume() would hand them what is buffered
    if (this.complete && !this.destroyed && this.readableLength === 0) this.read(0);
    else this.resume();
  },
  [kDetachAbortSignal]() {
    this[kDetached] = true;
    const a = this[kAbort];
    if (a?.listener) { a.socket.removeListener('close', a.listener); a.listener = null; }
  },
});
function abort(msg) {
  msg[kDetachAbortSignal]();
  msg[kAbort]?.controller.abort();
}
/** Emits an error only when someone listens for it. */
function finishDestroy(msg, err, cb) { if (msg.listenerCount('error') === 0) cb(); else cb(err); }

// Fields that make no sense as a list: the first one counts, unless joinDuplicateHeaders is set.
const firstWins = new Set(['age', 'authorization', 'content-length', 'content-type', 'etag', 'expires', 'from', 'host', 'if-modified-since', 'if-unmodified-since', 'last-modified', 'location',
  'max-forwards', 'proxy-authorization', 'referer', 'retry-after', 'server', 'user-agent']);

const SET_COOKIE = 1, FIRST_WINS = 2;
/** What is known of the names of fields that came before: their name in lower case, and what becomes of several. When there are many, it begins anew. */
const keptFields = new Map(), kFieldsMost = 200;
function newField(field) {
  const short = field.length < 64, key = asKey(field.toLowerCase()), known = { key, kind: key === 'set-cookie' ? SET_COOKIE : firstWins.has(key) ? FIRST_WINS : 0 };
  if (short) {
    if (keptFields.size >= kFieldsMost) keptFields.clear();
    keptFields.set(field, known);
  }
  return known;
}

/** The value of a raw header (`name` in lower case), or its values joined when `all` is set. */
function getRawHeader(msg, name, all) {
  const raw = msg.rawHeaders;
  let out;
  for (let i = 0, n = msg[kHeadersCount]; i < n; i += 2) {
    if (raw[i].length !== name.length || raw[i].toLowerCase() !== name) continue;
    if (!all) return raw[i + 1];
    out = out === undefined ? raw[i + 1] : `${out}, ${raw[i + 1]}`;
  }
  return out;
}

module.exports = { IncomingMessage, kDetachAbortSignal, getRawHeader, readStart, readStop };
