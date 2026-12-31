'use strict';
// HTTPParser and ConnectionsList: what Node's native http_parser binding offers, over the
// scanner in src/node_http.blood.
const { Buffer } = require('buffer');
const { getOption } = require('internal/options');
const { AsyncContextFrame } = require('internal/async_context');
const { AsyncWrap, kShown, emitBefore, emitAfter } = require('internal/async_hooks');
const { processTicksAndRejections } = require('internal/process/task_queues');

const methods = ['DELETE', 'GET', 'HEAD', 'POST', 'PUT', 'CONNECT', 'OPTIONS', 'TRACE', 'COPY', 'LOCK', 'MKCOL', 'MOVE', 'PROPFIND', 'PROPPATCH', 'SEARCH', 'UNLOCK', 'BIND',
  'REBIND', 'UNBIND', 'ACL', 'REPORT', 'MKACTIVITY', 'CHECKOUT', 'MERGE', 'M-SEARCH', 'NOTIFY', 'SUBSCRIBE', 'UNSUBSCRIBE', 'PATCH', 'PURGE', 'MKCALENDAR', 'LINK', 'UNLINK', 'SOURCE'];
const allMethods = [...methods, 'PRI', 'DESCRIBE', 'ANNOUNCE', 'SETUP', 'PLAY', 'PAUSE', 'TEARDOWN', 'GET_PARAMETER', 'SET_PARAMETER', 'REDIRECT', 'RECORD', 'FLUSH', 'QUERY'];
methods.push('QUERY');

// Registers of the scanner.
const STATE = 0, POS = 1, FLAGS = 2, TYPE = 3, METHOD = 4, MAJOR = 5, MINOR = 6, STATUS = 7, UPGRADE = 8, LENIENT = 10, FINISH = 13, FROM = 17, UNTIL = 18, FIELDS = 19, VALUES = 20,
  NREAD = 21, MAX = 22, EXTENSIONS = 23, PAIRS = 24, MAXPAIRS = 25, ERROR = 26, PLAN = 30, SEEN = 31, CLOCK = 32, COUNT = 34;
const LEFT = 11, F_SKIP_BODY = 64, REQUEST = 1, RESPONSE = 2;
// States: at the start of a message, and after the end of one.
const S_START = 1, S_CLEANUP = 102;
// What sys.httpHead() says will follow the headers.
const PLAN_DONE = 1, PLAN_BODY = 2, PLAN_KEEP = 4;
// Events it stops for.
const END = 0, BEGIN = 1, HEADERS = 2, BODY = 3, COMPLETE = 4, FAILED = 5, FLUSH = 6, UPGRADED = 7, LIMIT = 10;
const UNKNOWN = 0xffffffff;
const maxBufferedBody = 65536;

const kOnMessageBegin = 0, kOnHeaders = 1, kOnHeadersComplete = 2, kOnBody = 3, kOnMessageComplete = 4, kOnExecute = 5, kOnTimeout = 6;
const HPE_PAUSED = 21;
const kExecuting = Symbol('executing');
const paused = { code: 'HPE_PAUSED', reason: 'Paused' };
// For sys.httpHead(): where it puts the URL, and texts of earlier messages.
const headText = [''], keptTexts = Array(512).fill('');

const kStarted = Symbol('started');
class HTTPParser {
  #w = new Uint32Array(COUNT);
  #headers = []; #text = [];
  #flushed = false;
  #generation = 0; // of initialize()
  #handle = null; #onread = null; // of consume()
  #error = null; // { code, reason } once parsing stopped for good, or while paused
  #freed = false;
  #input = null;
  #body = null; #bodyLength = 0; // consecutive pieces of a chunked body, delivered together
  #list = null;
  #frame; // the async context that callbacks run in
  #resource = null; // the same for async_hooks, while there are hooks
  // read by ConnectionsList
  received = false; headersDone = false; active = false; #running = false;
  /** Which headers of SEEN_* the message has; -1 if that is not known. */
  seen = -1;

  constructor() {
    for (const k of ['received', 'headersDone', 'active', 'seen']) Object.defineProperty(this, k, { enumerable: false });
  }
  /** When the message began, from sys.hrtime(); 0 between messages. */
  get [kStarted]() { return this.#running ? this.#w[CLOCK + 1] * 4294967296 + this.#w[CLOCK] : 0; }
  #start() {
    const now = sys.hrtime();
    this.#w[CLOCK] = now % 4294967296;
    this.#w[CLOCK + 1] = now / 4294967296;
    this.#running = true;
  }
  initialize(type, resource, maxHeaderSize = 0, lenient = 0, list = null) {
    const w = this.#w;
    w.fill(0);
    w[STATE] = 1;
    w[TYPE] = type;
    w[MAX] = Math.min(maxHeaderSize || getOption('--max-http-header-size'), 0xffffffff);
    w[LENIENT] = lenient;
    w[MAXPAIRS] = UNKNOWN;
    this.#generation++;
    this.#headers = [];
    this.#text = [];
    this.#flushed = this.#freed = this.headersDone = false;
    this.#error = this.#body = null;
    this.#list = list ?? null;
    this.#frame = AsyncContextFrame.current();
    this.#endResource();
    // hooks see an object of its own, which holds the socket or the request
    const provider = type === REQUEST ? 'HTTPINCOMINGMESSAGE' : 'HTTPCLIENTREQUEST';
    this.#resource = new AsyncWrap(provider, !resource ? this : type === REQUEST ? { type: provider, socket: resource } : { type: provider, req: resource });
    if (this.#list !== null) {
      // Counts from now, so that a client that never sends anything times out too.
      this.received = false;
      this.#start();
      this.#list.push(this);
    }
  }
  /** Parses a buffer. Returns the bytes used (an error for bad input); exceptions of callbacks pass through. */
  execute(data) {
    const w = this.#w, outer = this.#input, outerPos = w[POS];
    if (this.#error !== null) return w[UPGRADE] === 1 ? 0 : this.#failure(0);
    this.#input = data;
    w[POS] = 0;
    w[FROM] = 0;
    let consumed;
    try { consumed = this.#run(data); } finally { this.#input = outer; if (outer !== null) w[POS] = outerPos; }
    if (this.#error !== null && this.#error !== paused && w[UPGRADE] === 0) return this.#failure(consumed);
    return consumed;
  }
  #run(data) {
    const w = this.#w, generation = this.#generation;
    for (;;) {
      if (this.#generation !== generation || this.#input !== data) return w[POS]; // used for another connection meanwhile
      if ((w[STATE] === S_START || w[STATE] === S_CLEANUP) && w[POS] < data.length && typeof this[kOnMessageBegin] !== 'function' && !this.#freed) {
        const max = this.maxHeaderPairs, headers = sys.httpHead(w, data, headText, keptTexts, typeof max === 'number' && max > 0 ? max : 0);
        if (headers !== undefined) {
          if (!this.#plain(headers, data, generation)) return w[POS];
          if (w[POS] === data.length && w[FINISH] === 0 && this.#generation === generation && this.#input === data) return w[POS];
          continue;
        }
      }
      const event = sys.httpParse(w, data, this.#headers, this.#text);
      if (this.#freed && event !== FAILED && event !== END && event !== UPGRADED) {
        // Freed by one of its callbacks: read on without telling anyone.
        this.#headers = [];
        this.#text = [];
        w[FIELDS] = w[VALUES] = 0;
        continue;
      }
      switch (event) {
        case BEGIN: this.#begin(); break;
        case HEADERS: if (!this.#headersComplete()) { this.#flushBody(); return w[POS]; } break;
        case BODY: this.#addBody(data); break;
        case COMPLETE:
          this.#complete();
          // The scanner would only say that this is the end. It may end here, too.
          if (w[POS] === data.length && w[STATE] === S_CLEANUP && w[UPGRADE] === 0 && this.#generation === generation && this.#input === data) { w[FINISH] = 0; return w[POS]; }
          break;
        case FLUSH: this.#flush(); break;
        case LIMIT: this.#limitPairs(); break;
        case FAILED: {
          this.#flushBody();
          const text = sys.httpError(w[ERROR]), colon = text.indexOf(':');
          this.#error = { code: `HPE_${text.slice(0, colon)}`, reason: text.slice(colon + 1) };
          return w[POS];
        }
        default: this.#flushBody(); return w[POS]; // END or UPGRADED
      }
    }
  }
  /** A message whose head was read in one go. False when the parser has to stop there. */
  #plain(headers, data, generation) {
    const w = this.#w, plan = w[PLAN], text = headText[0], fn = this[kOnHeadersComplete];
    this.received = this.headersDone = this.active = this.#running = true;
    this.seen = w[SEEN];
    if (this.#headers.length > 0) this.#headers = [];
    if (this.#text.length > 0) this.#text = [];
    w[FIELDS] = w[VALUES] = w[PAIRS] = w[NREAD] = w[EXTENSIONS] = 0;
    w[MAXPAIRS] = UNKNOWN;
    if (typeof fn === 'function') {
      let url = text;
      if (this.#flushed && typeof this[kOnHeaders] === 'function') {
        // once some came in pieces, all do
        this.#call(kOnHeaders, headers, w[TYPE] === REQUEST ? text : '');
        if (this.#generation !== generation) return false;
        headers = url = undefined;
      }
      const resource = this.#resource, prior = this.#enter(resource);
      let result, ok = false;
      try {
        if (w[TYPE] === REQUEST) result = fn.call(this, 1, w[MINOR], headers, w[METHOD], url, undefined, undefined, false, (plan & PLAN_KEEP) !== 0);
        else result = fn.call(this, 1, w[MINOR], headers, undefined, undefined, w[STATUS], text, false, (plan & PLAN_KEEP) !== 0);
        ok = true;
      } finally { this.#leave(resource, prior, ok); }
      if (result !== 0 && !this.#goesOn(result)) return false;
    }
    this.seen = -1;
    if ((plan & (PLAN_DONE | PLAN_BODY)) === 0 && headers !== undefined && w[TYPE] === REQUEST && this.#generation === generation) this.#text = [text]; // comes again with trailers
    if ((plan & (PLAN_DONE | PLAN_BODY)) === 0 || (w[FLAGS] & F_SKIP_BODY) !== 0 || w[UPGRADE] !== 0 || this.#freed || this.#generation !== generation || this.#input !== data) return true;
    // The rest is known, too.
    if ((plan & PLAN_BODY) !== 0) {
      this.#addBody(data);
      w[POS] = w[UNTIL];
      w[LEFT] = w[LEFT + 1] = 0;
    }
    w[STATE] = S_CLEANUP;
    this.#complete();
    if (this.#generation === generation) w[FINISH] = 0;
    return true;
  }
  /** Into the async context of the parser and back, around a callback. After an error the ids stay, for the handler. */
  #enter(resource) {
    if (resource !== null) emitBefore(resource.id, resource.trigger, resource[kShown]);
    return AsyncContextFrame.exchange(this.#frame);
  }
  #leave(resource, prior, ok) {
    AsyncContextFrame.exchange(prior);
    if (!ok) { this.#body = null; this.#error = { code: 'HPE_JS_EXCEPTION', reason: 'JS Exception' }; } else if (resource !== null) emitAfter(resource.id);
  }
  /** Runs a callback with up to two arguments; one that throws ends the parse for good. */
  #call(index, a, b) {
    const fn = this[index];
    if (typeof fn !== 'function') return;
    const resource = this.#resource, prior = this.#enter(resource);
    let ok = false;
    try {
      if (index === kOnMessageComplete || index === kOnMessageBegin) fn.call(this); else if (index === kOnBody) fn.call(this, a); else fn.call(this, a, b);
      ok = true;
    } finally { this.#leave(resource, prior, ok); }
    // Straight from the event loop, a piece of the body or of the headers is a turn of its own. The
    // others are not: what follows in the same packet may still show that the request was bad.
    if (this.#handle !== null && (index === kOnBody || index === kOnHeaders)) Reflect.apply(processTicksAndRejections, process, []);
  }
  #begin() {
    const w = this.#w;
    w[FIELDS] = w[VALUES] = w[EXTENSIONS] = 0;
    w[MAXPAIRS] = UNKNOWN;
    this.#headers = [];
    this.#text = [];
    this.headersDone = false;
    this.received = this.active = true;
    this.seen = -1;
    this.#start();
    if (typeof this[kOnMessageBegin] === 'function') this.#call(kOnMessageBegin);
    this.#limitPairs(); // so that the scanner need not ask
  }
  #limitPairs() {
    const max = this.maxHeaderPairs;
    this.#w[MAXPAIRS] = typeof max === 'number' && max > 0 ? max : 0;
  }
  #flush() {
    const headers = this.#headers, w = this.#w;
    const url = w[TYPE] === REQUEST ? this.#text[0] ?? '' : '';
    this.#headers = [];
    if (w[TYPE] === REQUEST) this.#text = [];
    w[FIELDS] = w[VALUES] = 0;
    if (typeof this[kOnHeaders] !== 'function') return;
    this.#flushed = true;
    this.#call(kOnHeaders, headers, url);
  }
  #headersComplete() {
    const w = this.#w, request = w[TYPE] === REQUEST, generation = this.#generation;
    this.headersDone = true;
    w[NREAD] = 0;
    if (typeof this[kOnHeadersComplete] !== 'function') return true;
    let headers, url;
    const text = this.#text[0] ?? '';
    if (this.#flushed) {
      this.#flush();
      if (this.#generation !== generation) return false; // used for another connection meanwhile
    } else {
      headers = this.#headers;
      if (request) url = text;
    }
    this.#headers = [];
    w[FIELDS] = w[VALUES] = w[PAIRS] = 0;
    w[MAXPAIRS] = UNKNOWN;
    const fn = this[kOnHeadersComplete], resource = this.#resource, prior = this.#enter(resource);
    let result, ok = false;
    try {
      result = fn.call(this, w[MAJOR], w[MINOR], headers, request ? w[METHOD] : undefined, url, request ? undefined : w[STATUS], request ? undefined : text, w[UPGRADE] === 1, sys.httpKeepAlive(w));
      ok = true;
    } finally { this.#leave(resource, prior, ok); }
    return this.#goesOn(result);
  }
  /** Heeds what the callback for the headers returned: 0 to go on, 1 for a message without a body, 2 for an upgrade, or an error. False after one. */
  #goesOn(given) {
    const w = this.#w, result = Math.trunc(Number(given)) || 0;
    if (result === 0) return true;
    if (result === 1 || result === 2) {
      if (result === 2) w[UPGRADE] = 1;
      w[FLAGS] |= F_SKIP_BODY;
      return true;
    }
    this.#error = result === HPE_PAUSED ? { code: 'HPE_PAUSED', reason: 'Paused by on_headers_complete' } : { code: 'HPE_CB_HEADERS_COMPLETE', reason: 'User callback error' };
    return false;
  }
  #addBody(data) {
    const w = this.#w, piece = data.subarray(w[FROM], w[UNTIL]);
    if (this.#body !== null && this.#bodyLength + piece.length > maxBufferedBody) this.#flushBody();
    if (this.#body === null) { this.#body = []; this.#bodyLength = 0; }
    this.#body.push(piece);
    this.#bodyLength += piece.length;
  }
  #flushBody() {
    const pieces = this.#body;
    if (pieces === null) return;
    this.#body = null;
    if (!this.#freed) this.#call(kOnBody, pieces.length === 1 && Buffer.isBuffer(pieces[0]) ? pieces[0] : Buffer.concat(pieces));
  }
  #complete() {
    const generation = this.#generation;
    this.#flushBody();
    if (this.#generation !== generation) return;
    this.active = this.#running = false;
    if (this.#w[FIELDS] > 0) this.#flush(); // trailers
    if (this.#generation !== generation) return;
    this.#w[PAIRS] = 0;
    this.#call(kOnMessageComplete);
  }
  #failure(bytesParsed) {
    const err = new Error('Parse Error');
    err.bytesParsed = bytesParsed;
    err.code = this.#error.code;
    err.reason = this.#error.reason;
    return err;
  }
  /** The input ended. */
  finish() {
    const w = this.#w;
    if (this.#error !== null) return undefined;
    if (w[FINISH] === 1) this.#freed || this.#complete();
    else if (w[FINISH] === 2 && w[UPGRADE] === 0) return Object.assign(new Error('Parse Error'), { bytesParsed: 0, code: 'HPE_INVALID_EOF_STATE', reason: 'Invalid EOF state' });
    return undefined;
  }
  pause() { this.#error ??= paused; }
  resume() { if (this.#error?.code === 'HPE_PAUSED') this.#error = null; }
  /** Reads from a handle itself, past the stream it belongs to. */
  consume(handle) {
    if (handle === null || typeof handle !== 'object') { sys.rawDebug('Assertion failed: consume() needs a stream handle\n'); process.abort(); }
    this.#onread = handle.onread;
    this.#handle = handle;
    handle.onread = (nread, buf) => {
      if (nread < 0) { this.#onread?.(nread, buf); return; }
      if (nread === 0) return;
      const ret = this.execute(buf);
      if (typeof this[kOnExecute] !== 'function') return;
      this.#input = buf;
      try { this[kOnExecute](ret); } finally { this.#input = null; }
    };
  }
  unconsume() {
    if (this.#handle === null) return;
    if (!this.#handle.closed) this.#handle.onread = this.#onread;
    this.#handle = this.#onread = null;
  }
  getCurrentBuffer() { return this.#input === null ? Buffer.alloc(0) : Buffer.from(this.#input); }
  // Not in terms of each other: they are public, and get replaced.
  close() { this.#endResource(); }
  free() { this.#endResource(); }
  #endResource() {
    this.#resource?.destroy();
    this.#resource = null;
  }
  remove() { this.#freed = true; this.#frame = undefined; this.#list?.pop(this); }
  get [kExecuting]() { return this.#input !== null; }
}
Object.assign(HTTPParser, {
  REQUEST, RESPONSE, kOnMessageBegin, kOnHeaders, kOnHeadersComplete, kOnBody, kOnMessageComplete, kOnExecute, kOnTimeout, HPE_PAUSED,
  kLenientNone: 0, kLenientHeaders: 1, kLenientChunkedLength: 2, kLenientKeepAlive: 4, kLenientTransferEncoding: 8, kLenientVersion: 16, kLenientDataAfterClose: 32,
  kLenientOptionalLFAfterCR: 64, kLenientOptionalCRLFAfterChunk: 128, kLenientOptionalCRBeforeLF: 256, kLenientSpacesAfterChunkSize: 512, kLenientHeaderValueRelaxed: 1024, kLenientAll: 1023,
});

/** The parsers of a server: all of them, and those in the middle of a request (oldest first). */
class ConnectionsList {
  #all = new Set();
  push(parser) { this.#all.add(parser); parser.active = true; }
  pop(parser) { this.#all.delete(parser); parser.active = false; }
  all() { return [...this.#all]; }
  active() { return [...this.#all].filter((p) => p.active).sort((a, b) => a[kStarted] - b[kStarted]); }
  idle() { return [...this.#all].filter((p) => p[kStarted] === 0 || !p.received); }
  /** Removes and returns the parsers whose headers or whole request take longer than allowed (ms). */
  expired(headersTimeout, requestTimeout) {
    if (requestTimeout > 0 && headersTimeout > requestTimeout) [headersTimeout, requestTimeout] = [requestTimeout, headersTimeout];
    const now = sys.hrtime(), out = [];
    for (const p of this.active()) {
      const age = (now - p[kStarted]) / 1e6;
      if ((!p.headersDone && headersTimeout > 0 && age > headersTimeout) || (requestTimeout > 0 && age > requestTimeout)) { out.push(p); p.active = false; }
    }
    return out;
  }
}
require('internal/util').likeNative(HTTPParser);
module.exports = { HTTPParser, ConnectionsList, methods, allMethods };
