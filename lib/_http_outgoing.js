'use strict';
// OutgoingMessage: what client requests and server responses share: headers, framing of the body,
// and holding on to output until there is a socket.
const Stream = require('stream');
const { Buffer } = require('buffer');
const { captureRejectionSymbol } = require('events');
const { isUint8Array } = require('util/types');
const { extend, members, asKey, kOutHeaders, kNeedDrain, utcDateHeader } = require('internal/http');
const { _checkIsHttpToken: isToken, _checkInvalidHeaderChar: invalidText, chunkExpression, isLenient } = require('_http_common');
const {
  codes: { ERR_HTTP_BODY_NOT_ALLOWED, ERR_HTTP_CONTENT_LENGTH_MISMATCH, ERR_HTTP_HEADERS_SENT, ERR_HTTP_INVALID_HEADER_VALUE, ERR_HTTP_TRAILER_INVALID, ERR_INVALID_ARG_TYPE,
           ERR_INVALID_ARG_VALUE, ERR_INVALID_CHAR, ERR_INVALID_HTTP_TOKEN, ERR_METHOD_NOT_IMPLEMENTED, ERR_STREAM_ALREADY_FINISHED, ERR_STREAM_CANNOT_PIPE, ERR_STREAM_DESTROYED,
           ERR_STREAM_NULL_VALUES, ERR_STREAM_WRITE_AFTER_END, ERR_UNKNOWN_ENCODING },
} = require('internal/errors');
const { validateObject, validateOneOf, validateString } = require('internal/validators');
let debug = require('util').debuglog('http', (fn) => { debug = fn; });

const kCorked = Symbol('corked'), kSocket = Symbol('kSocket'), kErrored = Symbol('errored'), kHighWaterMark = Symbol('kHighWaterMark'), kUniqueHeaders = Symbol('kUniqueHeaders');
const kChunks = Symbol('kChunkedBuffer'), kChunksLength = Symbol('kChunkedLength'); // chunks written while corked: { chunk, encoding, callback }
const kBytesWritten = Symbol('kBytesWritten'), kLenient = Symbol('kLenientCache'), kRejectBody = Symbol('kRejectNonStandardBodyWrites');
const kWritableFinished = Symbol('kWritableFinished'), kEndCallbacks = Symbol('kEndCallbacks'), kFlushError = Symbol('kFlushError');
const nop = () => {};
const crlf = Buffer.from('\r\n');

function OutgoingMessage(options) {
  this._events ??= { close: undefined, error: undefined, finish: undefined, prefinish: undefined, drain: undefined }; // (events: these places are kept when listeners go)
  Stream.call(this);
  this.outputData = []; // written before there was a socket: { data, encoding, callback }
  this.outputSize = 0;
  this.writable = true;
  this.destroyed = false;
  this._last = false;
  this.chunkedEncoding = false;
  this.shouldKeepAlive = true;
  this.maxRequestsOnConnectionReached = false;
  this._defaultKeepAlive = true;
  this.useChunkedEncodingByDefault = true;
  this.sendDate = false;
  this._removedConnection = false;
  this._removedContLen = false;
  this._removedTE = false;
  this.strictContentLength = false;
  this[kBytesWritten] = 0;
  this._contentLength = null;
  this._hasBody = true;
  this._trailer = '';
  this[kNeedDrain] = false;
  this.finished = false;
  this._headerSent = false;
  this[kCorked] = 0;
  this[kChunks] = [];
  this[kChunksLength] = 0;
  this._closed = false;
  this[kSocket] = null;
  this._header = null; // the first line and headers as text, once settled
  this[kOutHeaders] = null; // lower-case name -> [name, value]
  this._keepAliveTimeout = 0;
  this._onPendingData = nop;
  this[kErrored] = null;
  this[kWritableFinished] = false;
  this[kEndCallbacks] = null;
  this[kFlushError] = null;
  this[kHighWaterMark] = options?.highWaterMark ?? Stream.getDefaultHighWaterMark();
  this[kRejectBody] = options?.rejectNonStandardBodyWrites ?? false;
  this[kLenient] = null;
}

/** Whether text in this encoding goes out together with the head. */
const joins = (encoding) => !encoding || encoding === 'utf8' || encoding === 'latin1';
const byteLength = (chunk, encoding) => (typeof chunk === 'string' ? Buffer.byteLength(chunk, encoding) : chunk.byteLength);
/** Throws unless headers can still be changed. */
function checkUnsent(msg, what) { if (msg._header) throw new ERR_HTTP_HEADERS_SENT(what); }
function drained(msg) {
  msg[kNeedDrain] = false;
  msg.emit('drain');
}

/** The headers that say something about the message itself (as in src/node_fast.blood), their values, and how many there are. */
const kTelling = ['connection', 'transfer-encoding', 'content-length', 'keep-alive', 'date', 'expect', 'trailer'], told = [...kTelling.map(nop), 0];
const lastHead = { first: '', date: '', connection: '', body: '', text: '\r\n' };
let countedFor = -1, counted = '';
function lengthHeader(length) {
  if (length !== countedFor) { counted = `Content-Length: ${length}\r\n`; countedFor = length; }
  return counted;
}
// The last one made: a server says the same each time.
let keptFor = null, keptMax = 0, kept = '';
function keepAliveHeader(timeout, max) {
  if (timeout !== keptFor || max !== keptMax) {
    kept = timeout ? `Connection: keep-alive\r\nKeep-Alive: timeout=${Math.floor(timeout / 1000)}${max > 0 ? `, max=${max}` : ''}\r\n` : 'Connection: keep-alive\r\n';
    keptFor = timeout;
    keptMax = max;
  }
  return kept;
}

extend(OutgoingMessage, Stream, {
  /** Whether header values may have control characters: as this message says, or its server, or the command line. */
  _isLenientHeaderValidation: (0, function() {
    if (this[kLenient] === null) {
      const server = this.req?.socket?.server;
      const validation = this.httpValidation ?? server?.httpValidation;
      if (validation !== undefined) this[kLenient] = validation !== 'strict';
      else {
        const own = this.insecureHTTPParser, all = server?.insecureHTTPParser;
        this[kLenient] = typeof own === 'boolean' ? own : typeof all === 'boolean' ? all : isLenient();
      }
    }
    return this[kLenient];
  }),
}, {
  errored: { get() { return this[kErrored]; } },
  closed: { get() { return this._closed; } },
  writableFinished: { get() { return this[kWritableFinished]; } },
  writableObjectMode: { get() { return false; } },
  writableLength: { get() {
    let length = this[kChunksLength];
    // The size line, its line ends and the headers that go with them.
    if (length !== 0) length += length.toString(16).length + 4 + (!this._headerSent && this._header !== null ? this._header.length : 0);
    return this.outputSize + length + (this[kSocket] ? this[kSocket].writableLength : 0);
  } },
  writableHighWaterMark: { get() { return this[kSocket] ? this[kSocket].writableHighWaterMark : this[kHighWaterMark]; } },
  writableCorked: { get() { return this[kCorked]; } },
  connection: { get() { return this[kSocket]; }, set(value) { this.socket = value; } },
  socket: {
    get() { return this[kSocket]; },
    set(value) {
      for (let n = 0; n < this[kCorked]; n++) { value?.cork(); this[kSocket]?.uncork(); }
      this[kSocket] = value;
    },
  },
}, {
  _renderHeaders() {
    checkUnsent(this, 'render');
    return Object.fromEntries(Object.values(this[kOutHeaders] ?? {}));
  },
  cork() {
    this[kCorked]++;
    this[kSocket]?.cork();
  },
  /** Sends the chunks written while corked, as one chunk. */
  uncork() {
    this[kCorked]--;
    const socket = this[kSocket], chunks = this[kChunks];
    try {
      if (this[kCorked] || chunks.length === 0) return;
      const length = this[kChunksLength];
      this[kChunks] = [];
      this[kChunksLength] = 0;
      if (this.destroyed || socket?.destroyed) {
        const err = this[kErrored] || socket?._writableState?.errored || new ERR_STREAM_DESTROYED('write');
        for (const { callback } of chunks) if (callback !== nop) process.nextTick(callback, err);
        return;
      }
      this._send(length.toString(16), 'latin1', null);
      this._send(crlf, null, null);
      for (const { chunk, encoding } of chunks) this._send(chunk, encoding, null);
      this._send(crlf, null, (err) => {
        for (const { callback } of chunks) callback(err);
        if (!err && this.writableNeedDrain && this.writableLength === 0) drained(this);
      });
    } finally { socket?.uncork(); }
    if (this[kNeedDrain] && this.writableLength === 0) drained(this);
  },
  setTimeout(msecs, callback) {
    if (callback) this.on('timeout', callback);
    if (this[kSocket]) this[kSocket].setTimeout(msecs);
    else this.once('socket', (socket) => { socket.setTimeout(msecs); });
    return this;
  },
  /** Assigned by users to end the connection at once. */
  destroy(error) {
    if (this.destroyed) return this;
    this.destroyed = true;
    this[kErrored] = error;
    if (this[kChunks].length !== 0) { this[kCorked] = 1; this.uncork(); } // tells their callbacks
    if (this[kSocket]) this[kSocket].destroy(error);
    else process.nextTick(emitClose, this);
    return this;
  },
  /** Writes data, after the header when that has not gone out yet. */
  _send(data, encoding, callback, length) {
    if (!this._headerSent && this._header !== null) {
      const header = this._header;
      if (typeof data === 'string' && joins(encoding)) data = header + data;
      else {
        const socket = this[kSocket];
        if (this.outputData.length === 0 && socket && socket._httpMessage === this && !socket.destroyed && socket.writable) {
          socket.write(header, 'latin1', null);
        } else {
          this.outputData.unshift({ data: header, encoding: 'latin1', callback: null });
          this.outputSize += header.length;
          this._onPendingData(header.length);
        }
      }
      this._headerSent = true;
    }
    return this._writeRaw(data, encoding, callback, length);
  },
  _writeRaw(data, encoding, callback, size) {
    size ??= data.length;
    const socket = this[kSocket];
    if (socket?.destroyed) return false; // the error is on its way to the message
    if (typeof encoding === 'function') { callback = encoding; encoding = null; }
    if (socket && socket._httpMessage === this && socket.writable) {
      if (this.outputData.length > 0) this._flushOutput(socket);
      return socket.write(data, encoding, callback);
    }
    this.outputData.push({ data, encoding, callback });
    this.outputSize += size;
    this._onPendingData(size);
    return this.outputSize < this[kHighWaterMark];
  },
  /** Settles the header text, and with it how the body is framed and whether the connection stays open. */
  _storeHeader(firstLine, headers) {
    const state = { header: firstLine, connection: false, contentLength: false, transferEncoding: false, date: false, expect: false, trailer: false };
    if (headers) {
      const plain = headers !== this[kOutHeaders];
      const text = plain && this._isLenientHeaderValidation() ? undefined : sys.headText(firstLine, headers, told, plain);
      if (text !== undefined) {
        state.header = text;
        if (told[kTelling.length] !== 0) for (let i = 0; i < kTelling.length; i++) if (told[i] !== undefined) noteHeader(this, state, kTelling[i], told[i]);
      } else addHeaders(this, state, headers);
    }
    // What comes last is short, and put together first: adding to a long text costs more.
    const date = this.sendDate && !state.date ? utcDateHeader() : '';
    let connection = '', body = '';
    // These have no body, and the chunk that ends one would be taken for the next response.
    if (this.chunkedEncoding && (this.statusCode === 204 || this.statusCode === 304)) {
      debug('%d response should not use chunked encoding, closing connection.', this.statusCode);
      this.chunkedEncoding = false;
      this.shouldKeepAlive = false;
    }
    if (this._removedConnection) this._last = !this.shouldKeepAlive;
    else if (!state.connection) {
      const keep = this.shouldKeepAlive && (state.contentLength || this.useChunkedEncodingByDefault || this.agent);
      if (keep && !this.maxRequestsOnConnectionReached) connection = keepAliveHeader(this._keepAliveTimeout && this._defaultKeepAlive ? this._keepAliveTimeout : 0, this._maxRequestsPerSocket === undefined ? 0 : ~~this._maxRequestsPerSocket);
      else {
        if (!keep) this._last = true;
        connection = 'Connection: close\r\n';
      }
    }
    if (!state.contentLength && !state.transferEncoding) {
      if (!this._hasBody) this.chunkedEncoding = false;
      else if (!this.useChunkedEncodingByDefault) this._last = true;
      else if (!state.trailer && !this._removedContLen && typeof this._contentLength === 'number') body = lengthHeader(this._contentLength);
      else if (!this._removedTE) {
        body = 'Transfer-Encoding: chunked\r\n';
        this.chunkedEncoding = true;
      } else this._last = true; // only the end of the connection can end the body
    }
    if (this.chunkedEncoding !== true && state.trailer) throw new ERR_HTTP_TRAILER_INVALID();
    // Many answers in a row begin alike.
    if (state.header !== lastHead.first || date !== lastHead.date || connection !== lastHead.connection || body !== lastHead.body) {
      lastHead.text = `${lastHead.first = state.header}${lastHead.date = date}${lastHead.connection = connection}${lastHead.body = body}\r\n`;
    }
    this._header = lastHead.text;
    this._headerSent = false;
    if (state.expect) this._send(''); // the other side answers before the body
  },
  setHeader(name, value) {
    checkUnsent(this, 'set');
    const key = keyOf(name);
    validateHeaderValue(name, value, this._isLenientHeaderValidation());
    const headers = this[kOutHeaders] ??= { __proto__: null };
    headers[key] = [name, value];
    return this;
  },
  setHeaders(headers) {
    checkUnsent(this, 'set');
    if (!headers || Array.isArray(headers) || typeof headers.keys !== 'function' || typeof headers.get !== 'function') throw new ERR_INVALID_ARG_TYPE('headers', ['Headers', 'Map'], headers);
    let cookies; // a Headers object gives them one by one
    for (const [name, value] of headers) if (name === 'set-cookie') (cookies ??= []).push(...(Array.isArray(value) ? value : [value])); else this.setHeader(name, value);
    if (cookies !== undefined) this.setHeader('set-cookie', cookies);
    return this;
  },
  appendHeader(name, value) {
    checkUnsent(this, 'append');
    const key = keyOf(name);
    validateHeaderValue(name, value, this._isLenientHeaderValidation());
    const entry = this[kOutHeaders]?.[key];
    if (!entry) return this.setHeader(name, value);
    if (!Array.isArray(entry[1])) entry[1] = [entry[1]];
    if (Array.isArray(value)) entry[1].push(...value); else entry[1].push(value);
    return this;
  },
  getHeader(name) {
    validateString(name, 'name');
    return this[kOutHeaders]?.[keptNames.get(name) ?? name.toLowerCase()]?.[1];
  },
  getHeaderNames() { return Object.keys(this[kOutHeaders] ?? {}); },
  getRawHeaderNames() { return Object.values(this[kOutHeaders] ?? {}).map((entry) => entry[0]); },
  getHeaders() {
    const out = { __proto__: null }, headers = this[kOutHeaders];
    for (const name in headers) out[name] = headers[name][1];
    return out;
  },
  hasHeader(name) {
    validateString(name, 'name');
    return !!this[kOutHeaders]?.[keptNames.get(name) ?? name.toLowerCase()];
  },
  removeHeader(name) {
    validateString(name, 'name');
    checkUnsent(this, 'remove');
    const key = name.toLowerCase();
    // Do not add these by default, either.
    if (key === 'connection') this._removedConnection = true;
    else if (key === 'content-length') this._removedContLen = true;
    else if (key === 'transfer-encoding') this._removedTE = true;
    else if (key === 'date') this.sendDate = false;
    if (this[kOutHeaders] !== null) delete this[kOutHeaders][key];
  },
  _implicitHeader() { throw new ERR_METHOD_NOT_IMPLEMENTED('_implicitHeader()'); },
});
Object.defineProperty(OutgoingMessage.prototype, 'headersSent', { __proto__: null, configurable: true, enumerable: true, get() { return !!this._header; } });
members(OutgoingMessage, {}, {
  writableEnded: { get() { return this.finished; } },
  writableNeedDrain: { get() { return !this.destroyed && !this.finished && this[kNeedDrain]; } },
}, {
  write(chunk, encoding, callback) {
    if (typeof encoding === 'function') { callback = encoding; encoding = null; }
    const ok = write(this, chunk, encoding, callback, false);
    if (!ok) this[kNeedDrain] = true;
    return ok;
  },
  addTrailers(headers) {
    this._trailer = '';
    const lenient = this._isLenientHeaderValidation();
    for (const [name, given] of Array.isArray(headers) ? headers : Object.entries(headers)) {
      validateHeaderName(name, 'Trailer name');
      const separate = Array.isArray(given) && given.length > 1 && !this[kUniqueHeaders]?.has(name.toLowerCase());
      for (const value of separate ? given : [Array.isArray(given) ? given.join('; ') : given]) {
        if (invalidText(value, lenient)) throw new ERR_INVALID_CHAR('trailer content', name);
        this._trailer += `${name}: ${value}\r\n`;
      }
    }
  },
  end(chunk, encoding, callback) {
    if (typeof chunk === 'function') { callback = chunk; chunk = encoding = null; } else if (typeof encoding === 'function') { callback = encoding; encoding = null; }
    let flushed = false; // whether the write of `chunk` tells that all was sent
    if (chunk) {
      if (this.finished) { fail(this, new ERR_STREAM_WRITE_AFTER_END(), typeof callback === 'function' ? callback : nop); return this; }
      chunk = decodeText(chunk, encoding);
      if (isWholeBody(this, chunk, encoding)) {
        if (typeof callback === 'function') { queueEndCallback(this, callback); callback = undefined; }
        flushed = true;
      }
      // Head and body are one text, and one write, most of the time.
      if (!flushed || this._headerSent || typeof chunk !== 'string' || !joins(encoding)) this[kSocket]?.cork();
      write(this, chunk, encoding, flushed ? flushedOf(this) : null, true);
    } else if (this.finished) {
      if (typeof callback === 'function') queueEndCallback(this, callback);
      return this;
    } else if (!this._header) {
      this[kSocket]?.cork();
      this._contentLength = 0;
      this._implicitHeader();
    }
    if (typeof callback === 'function') queueEndCallback(this, callback);
    if (countsLength(this) && this[kBytesWritten] !== this._contentLength) throw new ERR_HTTP_CONTENT_LENGTH_MISMATCH(this[kBytesWritten], this._contentLength);
    if (this[kChunks].length !== 0) {
      this[kSocket]?.cork();
      this[kCorked] = 1;
      this.uncork();
    }
    if (!flushed) {
      const done = flushedOf(this);
      if (this._hasBody && this.chunkedEncoding) this._send(`0\r\n${this._trailer}\r\n`, 'latin1', done);
      else if (!this._headerSent || this.writableLength || chunk) this._send('', 'latin1', done);
      else process.nextTick(done);
    }
    const socket = this[kSocket];
    if (socket) { // whatever its corks were
      socket._writableState.corked = 1;
      socket.uncork();
    }
    this[kCorked] = 1;
    this.uncork();
    this.finished = true;
    debug('outgoing message end.');
    if (this.outputData.length === 0 && this[kSocket]?._httpMessage === this) this._finish();
    return this;
  },
  /** Everything was handed to the socket. */
  _finish() { this.emit('prefinish'); },
  /** The message got its socket. */
  _flush() {
    const socket = this[kSocket];
    if (!socket?.writable) return;
    const ok = this._flushOutput(socket);
    if (this.finished) this._finish();
    else if (this[kNeedDrain] && ok !== false) drained(this);
  },
  _flushOutput(socket) {
    const output = this.outputData;
    if (output.length === 0) return undefined;
    let ok;
    socket.cork();
    for (const { data, encoding, callback } of output) ok = socket.write(data, encoding, callback);
    socket.uncork();
    this.outputData = [];
    this._onPendingData(-this.outputSize);
    this.outputSize = 0;
    return ok;
  },
  flushHeaders() {
    if (!this._header) this._implicitHeader();
    this._send('');
  },
  pipe() { this.emit('error', new ERR_STREAM_CANNOT_PIPE()); }, // only writable
  [captureRejectionSymbol]: (0, function(err, event) { void event; this.destroy(err); }),
});

function emitClose(msg) {
  if (msg._closed) return;
  msg._closed = true;
  msg.emit('close');
}

// ---- headers

/** Checks a header name; `label` names it in the message. */
function validateHeaderName(name, label) { if (!isValidHeaderName(name)) throw new ERR_INVALID_HTTP_TOKEN(label || 'Header name', name); }
function validateHeaderValue(name, value, lenient) {
  if (value === undefined) throw new ERR_HTTP_INVALID_HEADER_VALUE(value, name);
  if (invalidText(value, lenient)) {
    debug('Header "%s" contains invalid characters', name);
    throw new ERR_INVALID_CHAR('header content', name);
  }
}
for (const f of [validateHeaderName, validateHeaderValue]) Object.defineProperty(f, 'length', { __proto__: null, value: 0 });
const isValidHeaderName = (name) => typeof name === 'string' && isToken(name);
function isValidHeaderValue(value, options) {
  let validation = 'strict';
  if (options !== undefined) {
    validateObject(options, 'options');
    ({ httpValidation: validation = 'strict' } = options);
    validateOneOf(validation, 'options.httpValidation', ['strict', 'relaxed']);
  }
  return value !== undefined && typeof value !== 'symbol' && !invalidText(value, validation === 'relaxed');
}
/** Names of headers that are allowed, with what they are in lower case. The same few come all the time; when others have filled it, it begins anew. */
const keptNames = new Map(), kNamesMost = 200;
/** A header name in lower case. Throws if it is not allowed. */
function keyOf(name) {
  const key = keptNames.get(name);
  return key === undefined ? newKey(name) : key;
}
function newKey(name) {
  validateHeaderName(name);
  const key = asKey(name.toLowerCase());
  if (name.length < 64) {
    if (keptNames.size >= kNamesMost) keptNames.clear();
    keptNames.set(name, key);
  }
  return key;
}

/** Adds headers set before, which need no check, or those of a flat list, a list of pairs or an object. */
function addHeaders(msg, state, headers) {
  if (headers === msg[kOutHeaders]) for (const key in headers) { const entry = headers[key]; addHeader(msg, state, entry[0], entry[1], false); }
  else if (!Array.isArray(headers)) for (const name of Object.keys(headers)) addHeader(msg, state, name, headers[name], true);
  else if (Array.isArray(headers[0])) for (const [name, value] of headers) addHeader(msg, state, name, value, true);
  else {
    if (headers.length % 2 !== 0) throw new ERR_INVALID_ARG_VALUE('headers', headers);
    for (let i = 0; i < headers.length; i += 2) addHeader(msg, state, headers[i], headers[i + 1], true);
  }
}
/** Adds one header to the text in `state`, on a line of its own for each value where that is right. */
function addHeader(msg, state, name, value, check) {
  const key = check ? keyOf(name) : name.toLowerCase();
  // With a known length the header goes out as UTF-8 together with the body, so keep latin1 text intact.
  if (key === 'content-disposition' && msg._contentLength) value = asLatin1(value);
  if (Array.isArray(value)) {
    if ((value.length < 2 || key !== 'cookie') && !msg[kUniqueHeaders]?.has(key)) {
      for (const v of value) addLine(msg, state, name, key, v, check);
      return;
    }
    value = value.join('; ');
  }
  addLine(msg, state, name, key, value, check);
}
function asLatin1(value) {
  if (!Array.isArray(value)) return Buffer.from(value, 'latin1');
  value.forEach((v, i) => { value[i] = Buffer.from(v, 'latin1'); });
  return value;
}
function addLine(msg, state, name, key, value, check) {
  if (check) validateHeaderValue(name, value, msg._isLenientHeaderValidation());
  state.header += `${name}: ${value}\r\n`;
  noteHeader(msg, state, key, value);
}
function noteHeader(msg, state, key, value) {
  switch (key) {
    case 'connection':
      state.connection = true;
      msg._removedConnection = false;
      if (/(?:^|\W)close(?:$|\W)/i.test(value)) msg._last = true; else msg.shouldKeepAlive = true;
      break;
    case 'transfer-encoding':
      state.transferEncoding = true;
      msg._removedTE = false;
      if (chunkExpression.test(value)) msg.chunkedEncoding = true;
      break;
    case 'content-length':
      state.contentLength = true;
      msg._contentLength = +value;
      msg._removedContLen = false;
      break;
    case 'keep-alive': msg._defaultKeepAlive = false; break;
    case 'date': state.date = true; break;
    case 'expect': state.expect = true; break;
    case 'trailer': state.trailer = true; break;
  }
}
const parseUniqueHeadersOption = (names) => (Array.isArray(names) ? new Set(names.map((n) => n.toLowerCase())) : null);

// ---- the body

function fail(msg, err, callback) {
  if (msg.destroyed) return;
  process.nextTick(() => {
    callback(err);
    if (typeof msg.emit === 'function' && !msg.destroyed) msg.emit('error', err);
  });
}
/** Whether the bytes written have to add up to the Content-Length. */
const countsLength = (msg) => msg.strictContentLength && msg._contentLength != null && msg._hasBody && !msg._removedContLen && !msg.chunkedEncoding && !msg.hasHeader('transfer-encoding');
/** The bytes of text in an encoding whose length is not that of the text. */
const decodeText = (chunk, encoding) => (typeof chunk === 'string' && typeof encoding === 'string' && /^(?:base64|base64url|hex)$/i.test(encoding) ? Buffer.from(chunk, encoding) : chunk);

// (Made here, as a function that makes one itself needs a scope each time it runs.)
const flushedOf = (msg) => (err) => onFlushed(msg, err);
function uncorkLater(msg) { if (msg[kCorked]) msg.uncork(); }

function write(msg, chunk, encoding, callback, isLast) {
  if (typeof callback !== 'function') callback = nop;
  if (chunk === null) throw new ERR_STREAM_NULL_VALUES();
  if (typeof chunk !== 'string' && !isUint8Array(chunk)) throw new ERR_INVALID_ARG_TYPE('chunk', ['string', 'Buffer', 'Uint8Array'], chunk);
  chunk = decodeText(chunk, encoding);
  if (msg.finished) {
    const err = new ERR_STREAM_WRITE_AFTER_END();
    if (msg.destroyed) process.nextTick(callback, err); else fail(msg, err, callback);
    return false;
  }
  if (msg.destroyed) { process.nextTick(callback, new ERR_STREAM_DESTROYED('write')); return false; }
  if (msg.strictContentLength) {
    const total = msg[kBytesWritten] + byteLength(chunk, encoding);
    if (countsLength(msg) && (isLast ? total !== msg._contentLength : total > msg._contentLength)) throw new ERR_HTTP_CONTENT_LENGTH_MISMATCH(total, msg._contentLength);
    msg[kBytesWritten] = total;
  }
  if (!msg._header) {
    if (isLast) msg._contentLength = byteLength(chunk, encoding);
    msg._implicitHeader();
  }
  if (!msg._hasBody) {
    if (msg[kRejectBody]) throw new ERR_HTTP_BODY_NOT_ALLOWED();
    debug('This type of response MUST NOT have a body. Ignoring write() calls.');
    process.nextTick(callback);
    return true;
  }
  // Chunk sizes are computed first, so an unknown encoding has to be refused here.
  if (msg.chunkedEncoding && typeof chunk === 'string' && encoding && !Buffer.isEncoding(encoding)) throw new ERR_UNKNOWN_ENCODING(encoding);
  if (!isLast && msg.socket && !msg.socket.writableCorked) {
    msg.cork();
    process.nextTick(uncorkLater, msg);
  }
  if (!msg.chunkedEncoding) return msg._send(chunk, encoding, callback);
  if (msg[kCorked] && (chunk.length !== 0 || msg[kChunks].length !== 0)) {
    if (typeof chunk !== 'string' && !(chunk instanceof Buffer)) chunk = Stream._uint8ArrayToBuffer(chunk);
    msg[kChunks].push({ chunk, encoding, callback });
    msg[kChunksLength] += byteLength(chunk, encoding);
    return msg.writableLength < msg.writableHighWaterMark;
  }
  if (chunk.length === 0) return msg._send(chunk, encoding, callback); // an empty chunk would end the body
  msg._send(byteLength(chunk, encoding).toString(16), 'latin1', null);
  msg._send(crlf, null, null);
  msg._send(chunk, encoding, null);
  return msg._send(crlf, null, callback);
}
/** Settles the headers for a body that is given to end() whole; false when it is sent another way. */
function isWholeBody(msg, chunk, encoding) {
  if ((typeof chunk !== 'string' && !isUint8Array(chunk)) || msg.destroyed || msg.strictContentLength) return false;
  if (!msg._header) {
    msg._contentLength = byteLength(chunk, encoding);
    msg._implicitHeader();
  }
  return !!msg._header && msg._hasBody && !msg.chunkedEncoding;
}

function queueEndCallback(msg, callback) {
  if (msg[kWritableFinished]) callback(new ERR_STREAM_ALREADY_FINISHED('end'));
  else if (msg[kFlushError] !== null) process.nextTick(callback, msg[kFlushError]);
  else (msg[kEndCallbacks] ??= []).push(callback);
}
/** The last of the message has gone out, or failed to. */
function onFlushed(msg, err) {
  const socket = msg[kSocket], callbacks = msg[kEndCallbacks] ?? [];
  msg[kEndCallbacks] = null;
  if (err || msg[kErrored] || socket?.errored || socket?._hadError) {
    err = msg[kFlushError] = err ?? msg[kErrored] ?? socket?.errored ?? new ERR_STREAM_DESTROYED('end');
    for (const fn of callbacks) fn(err);
    return;
  }
  msg[kWritableFinished] = true;
  for (const fn of callbacks) fn(null);
  msg.emit('finish');
}

module.exports = { kHighWaterMark, kUniqueHeaders, parseUniqueHeadersOption, isValidHeaderName, isValidHeaderValue, validateHeaderName, validateHeaderValue, OutgoingMessage };
