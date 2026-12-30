'use strict';
// fetch(): data:, blob: and about: URLs, and HTTP over a dispatcher. WebSocket and EventSource make their requests here as well.
const { URL } = require('internal/url');
const DOMException = require('internal/domexception');
const { parseDataURL } = require('internal/data_url');
const { HeaderList } = require('internal/fetch/headers');
const { extract } = require('internal/fetch/body');
const { Request, requestStateOf } = require('internal/fetch/request');
const { makeResponse } = require('internal/fetch/response');
const { dispatcherOf, headersOf } = require('internal/fetch/dispatcher');
const { kPlain } = require('internal/fetch/connection');
const { InformationalError, SocketError } = require('internal/fetch/errors');

const failed = (cause) => new TypeError('fetch failed', { cause });
const refused = (why) => failed(new Error(why));
const isError = (e) => e instanceof Error || e?.constructor?.name === 'Error' || e?.constructor?.name === 'DOMException';
const cancelled = () => new DOMException('The operation was aborted.', 'AbortError');

// ---- URLs that need no network

/** An answer made here. `headers` is a flat list. */
function made(value, headers, more) {
  const headerList = new HeaderList();
  for (let i = 0; i < headers.length; i += 2) headerList.append(headers[i], headers[i + 1]);
  return { type: 'basic', status: 200, statusText: 'OK', headerList, body: extract(value, 'fetch').body, ...more };
}
function fetchData(url) {
  const data = parseDataURL(url);
  if (data === null) throw refused('failed to fetch the data URL');
  return made(new Uint8Array(data.body), ['Content-Type', data.type.toString()], { url: url.href });
}
function fetchBlob(url, s) {
  const { blob } = s;
  if (url.search !== '') throw refused('NetworkError when attempting to fetch resource.');
  if (s.method !== 'GET' || blob === undefined) throw refused('invalid method');
  const range = s.headerList.get('range'), { size, type } = blob;
  if (range === null) return made(blob, ['content-length', `${size}`, 'content-type', type], { url: url.href });
  const m = /^bytes[\t ]*=[\t ]*(\d*)[\t ]*-[\t ]*(\d*)$/.exec(range);
  let from = m?.[1] ? Number(m[1]) : null, to = m?.[2] ? Number(m[2]) : null;
  if ((from === null && to === null) || (from !== null && to !== null && from > to)) throw refused('failed to fetch the data URL');
  if (from === null) { from = Math.max(size - to, 0); to = size - 1; } else if (from >= size) throw refused("Range start is greater than the blob's size.");
  if (to === null || to >= size) to = size - 1;
  const part = blob.slice(from, to + 1, type);
  return made(part, ['content-length', `${part.size}`, 'content-type', type, 'content-range', `bytes ${from}-${to}/${size}`], { url: url.href, status: 206, statusText: 'Partial Content' });
}

// ---- HTTP

// ports that carry other protocols: https://fetch.spec.whatwg.org/#port-blocking
const badPorts = new Set('1 7 9 11 13 15 17 19 20 21 22 23 25 37 42 43 53 69 77 79 87 95 101 102 103 104 109 110 111 113 115 117 119 123 135 137 139 143 161 179 389 427 465 512 513 514 515 526 530 531 532 540 548 554 556 563 587 601 636 989 990 993 995 1719 1720 1723 2049 3659 4045 4190 5060 5061 6000 6566 6665 6666 6667 6668 6669 6679 6697 10080'.split(' '));
const redirects = new Set([301, 302, 303, 307, 308]), withoutBody = new Set([101, 204, 205, 304]);
const conditions = ['if-modified-since', 'if-none-match', 'if-unmodified-since', 'if-match', 'if-range'];
const isHttp = (url) => url.protocol === 'http:' || url.protocol === 'https:';
const trusted = (url) => url.protocol === 'https:' || /^(127(\.\d+){3}|\[::1\]|(.*\.)?localhost\.?)$/.test(url.hostname);
const mostWaiting = 65536; // bytes of an answer that wait to be read before its connection has to

/** One fetch, over all the requests that it takes. */
class Flight {
  state = 'ongoing'; reason; onEnd = null;
  stop = null; // ends the request on its way
  stream = null; // the controller of the stream with the body
  upload = null; // the reader of the body of the request
  constructor(dispatcher) { this.dispatcher = dispatcher; }
  /** Ends the request on its way; there may be another one. */
  drop(reason = cancelled()) { const { stop } = this; this.stop = null; stop?.(reason); }
  /** The program wants no more. */
  abort(reason = cancelled()) { if (this.state !== 'ongoing') return; this.state = 'aborted'; this.reason = reason; this.#end(reason, reason); }
  /** It cannot go on. */
  terminate(reason) { if (this.state !== 'ongoing') return; this.state = 'terminated'; this.#end(reason ?? undefined, new TypeError('terminated', { cause: isError(reason) ? reason : undefined })); }
  /** Tells the source of the request's body that no more of it is wanted. */
  dropUpload(reason) { const { upload } = this; this.upload = null; upload?.cancel(reason).catch(() => {}); }
  #end(reason, error) {
    this.drop(reason);
    this.dropUpload(reason);
    const { stream } = this;
    this.stream = null;
    if (stream !== null) { try { stream.error(error); } catch { /* closed already */ } this.ended(); }
  }
  ended() { const { onEnd } = this; this.onEnd = null; onEnd?.(); }
}

/** What came of an answer and was not read yet. `more` lets the connection go on. */
class Inbox {
  #chunks = []; #size = 0; #over = false; #error; #wake = null; #more;
  constructor(more) { this.#more = more; }
  #tell() { const wake = this.#wake; this.#wake = null; wake?.(); }
  push(chunk) {
    if (this.#over) return true;
    if (chunk === null) this.#over = true; else { this.#chunks.push(chunk); this.#size += chunk.byteLength; }
    this.#tell();
    return this.#size < mostWaiting;
  }
  destroy(error) { if (this.#over) return; this.#over = true; this.#error = error; this.#chunks = []; this.#tell(); }
  async next() {
    while (this.#chunks.length === 0) {
      if (this.#error !== undefined) throw this.#error;
      if (this.#over) return { value: undefined, done: true };
      const wait = new Promise((resolve) => { this.#wake = resolve; });
      this.#more();
      await wait;
    }
    const value = this.#chunks.shift();
    this.#size -= value.byteLength;
    if (this.#size < mostWaiting) this.#more();
    return { value, done: false };
  }
}

/** Decodes deflate with the header of zlib or, as some servers send it, without. */
function inflate(zlib, options) {
  const { Transform } = require('stream');
  let to = null;
  return new Transform({
    transform(chunk, encoding, callback) {
      if (to === null) {
        if (chunk.length === 0) { callback(); return; }
        to = (chunk[0] & 15) === 8 ? zlib.createInflate(options) : zlib.createInflateRaw(options);
        to.on('data', (d) => this.push(d)).on('end', () => this.push(null)).on('error', (err) => this.destroy(err));
      }
      to.write(chunk, encoding, callback);
    },
    final(callback) { to?.end(); callback(); },
  });
}
/** Streams that undo the Content-Encoding of an answer; none if one of the codings is not known. */
function decodersFor(codings) {
  if (codings.length === 0 || !require('internal/builtins').names.has('zlib')) return [];
  const zlib = require('zlib'), { constants: c } = zlib, out = [];
  const lenient = { flush: c.Z_SYNC_FLUSH, finishFlush: c.Z_SYNC_FLUSH }; // some servers leave out the end
  for (const coding of codings.reverse()) {
    switch (coding.trim()) {
      case 'gzip': case 'x-gzip': out.push(zlib.createGunzip(lenient)); break;
      case 'deflate': out.push(inflate(zlib, lenient)); break;
      case 'br': out.push(zlib.createBrotliDecompress({ flush: c.BROTLI_OPERATION_FLUSH, finishFlush: c.BROTLI_OPERATION_FLUSH })); break;
      case 'zstd': out.push(zlib.createZstdDecompress({ flush: c.ZSTD_e_continue, finishFlush: c.ZSTD_e_end, params: { [c.ZSTD_d_windowLogMax]: 23 } })); break; // RFC 9659
      default: return [];
    }
  }
  return out;
}

/** The chunks of a body for a dispatcher. */
async function* chunksOf(body, flight) {
  const reader = flight.upload = body.stream.getReader();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) { flight.upload = null; return; }
      if (flight.state !== 'ongoing') return;
      yield value;
    }
  } catch (err) { flight.upload = null; if (err?.name === 'AbortError') flight.abort(); else flight.terminate(err); } finally { flight.dropUpload(); }
}

/** Sends one request. Resolves with the head of the answer: { status, statusText, headerList, next(), socket }. */
function exchange(flight, s, url, list, timing, allowH2) {
  const { dispatcher } = flight, chunks = s.body === null ? null : chunksOf(s.body, flight);
  const path = `${url.pathname}${url.search}${url.search === '' && /^[^#]*\?(#|$)/.test(url.href) ? '?' : ''}`, headers = {};
  for (const { name, value } of list.map.values()) headers[name] = value;
  return new Promise((resolve, reject) => {
    let controller, inbox = null, stopped = false, why, empty = false;
    const stop = flight.stop = (reason) => { if (stopped) return; stopped = true; why = reason; controller?.abort(reason); };
    const over = () => { if (flight.stop === stop) flight.stop = null; };
    const fail = (c, error) => {
      over();
      if (empty) return;
      if (s.mode === 'websocket' && allowH2 !== false && error?.code === 'UND_ERR_INFO' && error.message === 'HTTP/2: Extended CONNECT protocol not supported by server') { resolve(exchange(flight, s, url, list, timing, false)); return; }
      inbox?.destroy(error);
      if (!c?.aborted) flight.terminate(error);
      reject(error);
    };
    const listOf = (c, given) => { const out = new HeaderList(), flat = headersOf(c, given); for (let i = 0; i < flat.length; i += 2) out.append(flat[i].toLowerCase(), flat[i + 1]); return out; };
    const handler = {
      [kPlain]: true, body: null, abort: null,
      onRequestStart(c) {
        controller = c;
        const { postRedirectStartTime: t } = timing;
        timing.finalConnectionTimingInfo = { domainLookupStartTime: t, domainLookupEndTime: t, connectionStartTime: t, connectionEndTime: t, secureConnectionStartTime: t, ALPNNegotiatedProtocol: undefined };
        timing.finalNetworkRequestStartTime = performance.now();
        if (stopped) c.abort(why);
      },
      onResponseStarted() { timing.finalNetworkResponseStartTime = performance.now(); },
      onResponseStart(c, status, given, statusText) {
        if (status < 200) return;
        const headerList = listOf(c, given), bare = s.method === 'HEAD' || s.method === 'CONNECT';
        empty = withoutBody.has(status);
        let decoders = [];
        if (!bare && !empty && !(redirects.has(status) && s.redirect === 'follow' && headerList.get('location'))) {
          const codings = (headerList.get('content-encoding') ?? '').toLowerCase().split(',').filter((v, i, all) => all.length > 1 || v !== '');
          if (codings.length > 5) { c.abort(new Error(`too many content-encodings in response: ${codings.length}, maximum allowed is 5`)); return; }
          decoders = decodersFor(codings);
        }
        const more = () => c.resume?.();
        if (decoders.length === 0) { inbox = new Inbox(more); resolve({ status, statusText, headerList, next: () => inbox.next() }); return; }
        const { Readable, pipeline } = require('stream'), wrong = (err) => fail(c, err);
        inbox = new Readable({ read: more });
        const it = pipeline(inbox, ...decoders, (err) => { if (err) wrong(err); }).on('error', wrong)[Symbol.asyncIterator]();
        resolve({ status, statusText, headerList, next: () => it.next() });
      },
      onResponseData(c, chunk) {
        if (empty) { c.abort(new InformationalError('response with null body status has content')); return; }
        if (s.method === 'HEAD' || inbox === null) return;
        timing.encodedBodySize += chunk.byteLength;
        if (inbox.push(chunk) === false) c.pause();
      },
      onResponseEnd() { over(); flight.whole = true; inbox?.push(null); },
      onResponseError: fail,
      onRequestUpgrade(c, status, given, socket) {
        if (socket.session != null ? status !== 200 : status !== 101) { if (socket.session != null) c.abort(new SocketError('bad upgrade', null)); return false; }
        over();
        resolve({ status, statusText: require('http').STATUS_CODES[status], headerList: listOf(c, given), socket });
        return true;
      },
    };
    dispatcher.dispatch({
      path, origin: url.origin, method: s.method, body: dispatcher.isMockActive ? s.body && (s.body.source || s.body.stream) : chunks, __mockAgentBodyForDispatch: chunks,
      headers, maxRedirections: 0, upgrade: s.mode === 'websocket' ? 'websocket' : undefined, ...(allowH2 === false && { allowH2 }),
    }, handler);
  });
}

/** What the Referer header tells: https://w3c.github.io/webappsec-referrer-policy/#determine-requests-referrer */
function refererOf(s, url) {
  if (s.referrer === 'no-referrer' || s.referrer === 'about:client') return null;
  const whole = new URL(s.referrer);
  if (!isHttp(whole)) return null;
  whole.username = whole.password = whole.hash = '';
  const origin = `${whole.origin}/`, same = whole.origin === url.origin, down = trusted(whole) && !trusted(url), full = whole.href.length > 4096 ? origin : whole.href;
  switch (s.referrerPolicy || 'strict-origin-when-cross-origin') {
    case 'no-referrer': return null;
    case 'origin': return origin;
    case 'unsafe-url': return full;
    case 'strict-origin': return down ? null : origin;
    case 'strict-origin-when-cross-origin': return same ? full : down ? null : origin;
    case 'same-origin': return same ? full : null;
    case 'origin-when-cross-origin': return same ? full : origin;
    default: return down ? null : full; // no-referrer-when-downgrade
  }
}

/** The headers of a request as they go out. */
function headersFor(s, url, credentials) {
  const list = new HeaderList(s.headerList), add = (name, value) => { if (!list.has(name)) list.append(name, value); };
  const length = s.body !== null ? s.body.length : s.method === 'POST' || s.method === 'PUT' ? 0 : null, referer = refererOf(s, url);
  if (length !== null) add('content-length', `${length}`);
  if (referer !== null) list.append('referer', referer);
  if (trusted(url)) list.set('sec-fetch-mode', s.mode);
  add('user-agent', 'node');
  const cache = s.cache === 'default' && conditions.some((k) => list.has(k)) ? 'no-store' : s.cache;
  if (cache === 'no-cache') add('cache-control', 'max-age=0');
  if (cache === 'no-store' || cache === 'reload') { add('pragma', 'no-cache'); add('cache-control', 'no-cache'); }
  if (list.has('range')) list.append('accept-encoding', 'identity');
  add('accept-encoding', url.protocol === 'https:' ? 'br, gzip, deflate, zstd' : 'gzip, deflate');
  list.delete('host');
  if (credentials) add('Authorization', `Basic ${Buffer.from(`${url.username}:${url.password}`).toString('base64')}`);
  return list;
}

/** Turns a rejection of a dispatcher into what a fetch fails with. */
function wrap(flight, error) {
  if (flight.state === 'aborted') return flight.reason;
  if (error?.name === 'AbortError') return failed(Object.assign(new DOMException('Request was cancelled.'), { cause: error }));
  return failed(isError(error) ? error : new Error(error ? String(error) : error));
}

/** Gets the answer to a request over HTTP, following redirects. What it returns are values for makeResponse(), and `socket` after an upgrade. */
async function load(flight, given, timing) {
  const s = { ...given, headerList: new HeaderList(given.headerList) }, first = s.url;
  if (!s.headerList.has('accept')) s.headerList.append('accept', '*/*');
  if (!s.headerList.has('accept-language')) s.headerList.append('accept-language', '*');
  let url = first, count = 0, type = 'basic';
  for (;;) {
    if (badPorts.has(url.port)) throw refused('bad port');
    if (url.origin !== first.origin || type !== 'basic') {
      if (s.mode === 'same-origin') throw refused('request mode cannot be "same-origin"');
      type = s.mode === 'no-cors' ? 'opaque' : 'cors';
    }
    let answer;
    for (let login = false, again = false; ;) {
      try { answer = await exchange(flight, s, url, headersFor(s, url, login && url.username !== '' && !s.headerList.has('authorization')), timing); } catch (err) { throw wrap(flight, err); }
      const { status } = answer;
      if (status === 407) { flight.drop(); throw failed(new Error()); }
      if (status === 401 && s.useURLCredentials && !login && type !== 'cors' && s.credentials !== 'omit') login = true;
      else if (status === 421 && !again && (s.body === null || s.body.source !== null)) again = true;
      else break;
      flight.drop();
      if (s.body !== null) s.body = extract(s.body.source, 'fetch').body;
    }
    const { status, headerList } = answer;
    if (redirects.has(status) && s.redirect !== 'manual') {
      flight.drop();
      if (s.redirect === 'error') throw refused('unexpected redirect');
      const location = headerList.get('location');
      if (location !== null) {
        let next;
        try { next = new URL(/[^\x20-\x7e]/.test(location) ? Buffer.from(location, 'latin1').toString() : location, url); } catch (err) { throw failed(err); }
        if (next.hash === '') next.hash = url.hash;
        if (!isHttp(next)) throw refused('URL scheme must be a HTTP(S) scheme');
        if (count === 20) throw refused('redirect count exceeded');
        count++;
        if (s.mode === 'cors' && (next.username || next.password)) throw refused('cross origin not allowed for request mode "cors"');
        if (status !== 303 && s.body !== null && s.body.source === null) throw failed(new Error()); // it cannot be sent again
        if (((status === 301 || status === 302) && s.method === 'POST') || (status === 303 && s.method !== 'GET' && s.method !== 'HEAD')) {
          s.method = 'GET';
          s.body = null;
          for (const k of ['content-encoding', 'content-language', 'content-location', 'content-type', 'content-length']) s.headerList.delete(k);
        }
        if (next.origin !== url.origin) for (const k of ['authorization', 'proxy-authorization', 'cookie', 'host']) s.headerList.delete(k);
        if (s.body !== null) s.body = extract(s.body.source, 'fetch').body;
        timing.redirectEndTime = timing.postRedirectStartTime = performance.now();
        if (timing.redirectStartTime === 0) timing.redirectStartTime = timing.startTime;
        const policy = (headerList.get('referrer-policy') ?? '').split(',').map((v) => v.trim()).findLast((v) => policies.includes(v));
        if (policy) s.referrerPolicy = policy;
        url = next;
        continue;
      }
    }
    if (type === 'opaque') { flight.drop(); return { type, status: 0, statusText: '', url: '', redirected: count > 0, headerList: new HeaderList(), body: null }; }
    const empty = answer.socket !== undefined || s.method === 'HEAD' || withoutBody.has(status);
    return { type, status, statusText: answer.statusText ?? '', url: url.href.replace(/#.*$/, ''), redirected: count > 0, headerList, body: empty ? null : streamOf(flight, answer.next, timing), socket: answer.socket };
  }
}
const policies = ['no-referrer', 'no-referrer-when-downgrade', 'same-origin', 'origin', 'strict-origin', 'origin-when-cross-origin', 'strict-origin-when-cross-origin', 'unsafe-url'];

/** The body of an answer: a byte stream that takes a chunk whenever it is read. */
function streamOf(flight, next, timing) {
  const stream = new ReadableStream({
    type: 'bytes',
    start(controller) { flight.stream = controller; },
    async pull(controller) {
      for (;;) {
        let value, done;
        try { ({ value, done } = await next()); } catch (err) {
          if (flight.stream === null) return;
          if (!flight.whole || timing.encodedBodySize > 0) { flight.terminate(err); return; }
          done = true;
        }
        if (flight.stream === null) return;
        if (done) { flight.stream = null; controller.close(); controller.byobRequest?.respond(0); flight.ended(); return; }
        timing.decodedBodySize += value.byteLength;
        if (value.byteLength > 0) { controller.enqueue(new Uint8Array(value)); return; } // a copy: the reader may transfer it away
      }
    },
    async cancel(reason) { flight.stream = null; flight.abort(reason); flight.ended(); },
  });
  return { stream, source: null, length: null };
}

/** Checks a body against `integrity` metadata (https://www.w3.org/TR/sri/): one of the digests of the strongest kind named must fit. */
async function check(values, integrity) {
  const named = [...integrity.matchAll(/(?:^|[\t\n\f\r ])sha(256|384|512)-([^?\t\n\f\r ]*)/gi)], best = Math.max(...named.map((m) => +m[1]));
  if (values.body === null) throw failed(new Error());
  const bytes = new Uint8Array(await makeResponse({ body: values.body }).arrayBuffer().catch((err) => { throw failed(err); }));
  const plain = (v) => v.replaceAll('-', '+').replaceAll('_', '/').replace(/=+$/, ''), digest = named.length === 0 ? '' : plain(require('internal/crypto/hash').hash(`sha${best}`, bytes, 'base64'));
  if (named.length > 0 && !named.some((m) => +m[1] === best && plain(m[2]) === digest)) throw refused('integrity mismatch');
  values.body = extract(bytes, 'fetch').body;
}

const local = {
  '__proto__': null,
  'data:': fetchData, 'blob:': fetchBlob,
  'about:'() { throw refused('about scheme is not supported'); },
  'file:'() { throw refused('not implemented... yet...'); },
};

/** What the clock says during a request, by the names of the standard. */
const timingFrom = (now) => ({
  startTime: now, redirectStartTime: 0, redirectEndTime: 0, postRedirectStartTime: now, finalServiceWorkerStartTime: 0, finalNetworkResponseStartTime: 0,
  finalNetworkRequestStartTime: 0, endTime: 0, encodedBodySize: 0, decodedBodySize: 0, finalConnectionTimingInfo: null,
});

async function fetch(input, init = undefined) {
  const s = requestStateOf(new Request(input, init)), { signal, url } = s;
  const giveUp = () => { s.body?.stream.cancel(signal.reason).catch(() => {}); };
  if (signal.aborted) { giveUp(); throw signal.reason; }
  const flight = new Flight(dispatcherOf(s.dispatcher)), { promise, reject, resolve } = Promise.withResolvers();
  const abort = () => { flight.abort(signal.reason); reject(signal.reason); giveUp(); };
  signal.addEventListener('abort', abort, { once: true });
  const done = () => signal.removeEventListener('abort', abort);
  const run = async () => {
    if (!isHttp(url)) { const get = local[url.protocol]; if (get === undefined) throw refused('unknown scheme'); return get(url, s); }
    const timing = timingFrom(performance.now());
    const values = await load(flight, s, timing);
    flight.onEnd = () => { timing.endTime = performance.now(); done(); require('perf_hooks').performance.markResourceTiming(timing, url.href, 'fetch', globalThis, '', '', values.status); };
    if (values.body === null) flight.ended();
    return values;
  };
  run().then(async (values) => { if (s.integrity !== '') await check(values, s.integrity); if (!isHttp(url) || values.body === null) done(); resolve(makeResponse(values)); }).catch((err) => { done(); reject(err); });
  return promise;
}

module.exports = { fetch, load, Flight, timingFrom };
