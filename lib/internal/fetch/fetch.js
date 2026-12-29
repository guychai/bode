'use strict';
// fetch(): data:, blob: and about: URLs, and HTTP over the http and https modules.
const { URL } = require('internal/url');
const { parseDataURL } = require('internal/data_url');
const { HeaderList } = require('internal/fetch/headers');
const { extract } = require('internal/fetch/body');
const { Request, requestStateOf } = require('internal/fetch/request');
const { makeResponse } = require('internal/fetch/response');
const { fetchAgent } = require('internal/http');
const { dispatcherOf, Dispatched } = require('internal/fetch/dispatcher');

const failed = (cause) => new TypeError('fetch failed', { cause });
const respond = (url, type, value) => { const headerList = new HeaderList(), { body } = extract(value, 'fetch'); headerList.append('Content-Type', type); if (body.length !== null) headerList.append('Content-Length', `${body.length}`); return makeResponse({ type: 'basic', statusText: 'OK', url, headerList, body }); };

function fetchData(url) {
  const data = parseDataURL(url);
  if (data === null) throw failed(new Error('invalid data: URL'));
  return respond(url.href, data.type.toString(), new Uint8Array(data.body));
}

function fetchBlob(url, s) {
  if (s.method !== 'GET') throw failed(new Error('invalid method'));
  const { blob } = s;
  if (blob === undefined) throw failed(new Error('invalid blob url'));
  const range = /^bytes=(\d*)-(\d*)$/.exec(s.headerList.get('range') ?? '');
  if (s.headerList.has('range') === false) return respond(url.href, blob.type, blob);
  if (!range || (range[1] === '' && range[2] === '')) throw failed(new Error('failed to fetch the data URL'));
  const from = range[1] === '' ? Math.max(blob.size - +range[2], 0) : +range[1], to = range[1] === '' || range[2] === '' ? blob.size - 1 : Math.min(+range[2], blob.size - 1);
  if (from >= blob.size || from > to) throw failed(new Error("Range start is greater than the blob's size."));
  const r = respond(url.href, blob.type, blob.slice(from, to + 1, blob.type));
  const headerList = new HeaderList(require('internal/fetch/headers').headerListOf(r.headers));
  headerList.set('Content-Range', `bytes ${from}-${to}/${blob.size}`);
  return makeResponse({ type: 'basic', status: 206, statusText: 'Partial Content', url: url.href, headerList, body: extract(blob.slice(from, to + 1), 'fetch').body });
}

// ports that carry other protocols: https://fetch.spec.whatwg.org/#port-blocking
const badPorts = new Set('1 7 9 11 13 15 17 19 20 21 22 23 25 37 42 43 53 69 77 79 87 95 101 102 103 104 109 110 111 113 115 117 119 123 135 137 139 143 161 179 389 427 465 512 513 514 515 526 530 531 532 540 548 554 556 563 587 601 636 989 990 993 995 1719 1720 1723 2049 3659 4045 4190 5060 5061 6000 6566 6665 6666 6667 6668 6669 6679 6697 10080'.split(' '));
const decoders = { __proto__: null, 'gzip': 'createGunzip', 'x-gzip': 'createGunzip', 'deflate': 'createInflate', 'br': 'createBrotliDecompress', 'zstd': 'createZstdDecompress' };
const hasZlib = () => require('internal/builtins').names.has('zlib');

const channels = require('internal/fetch/channels');

// methods whose requests have a body as a rule, so that one without says so
const expectBody = new Set(['PUT', 'POST', 'PATCH', 'QUERY', 'PROPFIND', 'PROPPATCH']);
const trusted = (url) => url.protocol === 'https:' || /^(127\..*|\[::1\]|(.*\.)?localhost\.?)$/.test(url.hostname);

/** The chunks of a body as a socket takes them. */
async function* chunksOf(body) {
  // whatever a socket takes, though the standard wants a Uint8Array
  for await (const chunk of body.stream) if (Buffer.byteLength(chunk) > 0) yield ArrayBuffer.isView(chunk) ? new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength) : chunk;
}

/** Sends one request and resolves with the head of the answer, an IncomingMessage. */
function send(s, url, signal) {
  const secure = url.protocol === 'https:', dispatcher = dispatcherOf(s.dispatcher), { body } = s;
  const list = new HeaderList(), defaults = { __proto__: null, 'accept': '*/*', 'accept-language': '*' };
  if (dispatcher === undefined) {
    list.set('host', s.headerList.get('host') ?? url.host);
    list.set('connection', 'keep-alive');
  }
  for (const { name, value } of s.headerList.map.values()) list.set(name, value);
  const length = body !== null ? body.length : (dispatcher === undefined ? expectBody.has(s.method) : s.method === 'POST' || s.method === 'PUT') ? 0 : null;
  if (dispatcher !== undefined && length !== null) defaults['content-length'] = `${length}`;
  if (trusted(url)) defaults['sec-fetch-mode'] = s.mode;
  defaults['user-agent'] = 'node';
  if (hasZlib()) defaults['accept-encoding'] = secure ? 'br, gzip, deflate, zstd' : 'gzip, deflate';
  for (const k in defaults) if (!list.has(k)) list.append(k, defaults[k]);
  if (dispatcher === undefined && (length > 0 || (length === 0 && expectBody.has(s.method)))) list.set('content-length', `${length}`);
  return new Promise((resolve, reject) => {
    let req;
    const abort = () => req.destroy(signal.reason);
    const watch = () => {
      signal.addEventListener('abort', abort, { once: true });
      req.on('close', () => signal.removeEventListener('abort', abort));
      req.on('error', reject);
      req.on('response', resolve);
    };
    if (dispatcher !== undefined) {
      const path = `${url.pathname}${url.search}${url.search === '' && /^[^#]*\?(#|$)/.test(url.href) ? '?' : ''}`, chunks = body === null ? null : chunksOf(body);
      req = new Dispatched();
      watch();
      req.start(dispatcher, { path, origin: url.origin, method: s.method, body: dispatcher.isMockActive ? body && (body.source || body.stream) : chunks, __mockAgentBodyForDispatch: chunks, headers: Object.fromEntries(Array.from(list.map.values(), (h) => [h.name, h.value])), maxRedirections: 0, upgrade: undefined });
      return;
    }
    const http = require(secure ? 'https' : 'http'), headers = list.raw();
    req = http.request(url, { method: s.method, headers, agent: fetchAgent(url.protocol, http), [channels.kQuiet]: body === null || length === 0 ? 'no body' : true });
    channels.watch(req, url, headers, body);
    watch();
    if (body === null || length === 0) { req.end(); return; }
    if (typeof body.source === 'string' || (body.source !== null && ArrayBuffer.isView(body.source))) { req.end(body.source); return; }
    (async () => {
      for await (const chunk of chunksOf(body)) {
        if (!req.write(chunk)) await new Promise((r) => { const go = () => { req.off('drain', go); req.off('close', go); r(); }; req.on('drain', go); req.on('close', go); });
      }
      req.end();
    })().catch((err) => req.destroy(err));
  });
}

/** The body of an answer as a byte stream, decoded as its Content-Encoding says. */
function bodyOf(message, headerList, signal, finished) {
  const codings = (headerList.get('content-encoding') ?? '').toLowerCase().split(',').map((c) => c.trim()).filter(Boolean);
  let source = message;
  if (codings.length > 0 && hasZlib() && codings.every((c) => decoders[c])) {
    const { pipeline } = require('stream'), zlib = require('zlib'), flush = { flush: zlib.constants.Z_SYNC_FLUSH, finishFlush: zlib.constants.Z_SYNC_FLUSH };
    source = pipeline([message, ...codings.reverse().map((c) => zlib[decoders[c]](/gzip|deflate/.test(c) ? flush : undefined))], () => {});
  }
  const chunks = source[Symbol.asyncIterator]();
  let stopped = false;
  const stream = new ReadableStream({
    type: 'bytes',
    start(controller) {
      const abort = () => { if (stopped) return; stopped = true; controller.error(signal.reason); message.destroy(); };
      if (signal.aborted) abort(); else signal.addEventListener('abort', abort, { once: true });
    },
    async pull(controller) {
      try {
        const { value, done } = await chunks.next();
        if (stopped) return;
        if (done) { stopped = true; finished(); controller.close(); controller.byobRequest?.respond(0); } else if (value.byteLength > 0) controller.enqueue(new Uint8Array(value));
      } catch (cause) { if (!stopped) { stopped = true; finished(); controller.error(new TypeError('terminated', { cause })); } }
    },
    async cancel() { stopped = true; message.destroy(); },
  });
  return { stream, source: null, length: null };
}

async function fetchHttp(s, signal) {
  const { performance } = require('perf_hooks');
  const timing = { startTime: performance.now() };
  let url = s.url, redirects = 0;
  s = { ...s, headerList: new HeaderList(s.headerList) };
  for (;;) {
    if (badPorts.has(url.port)) throw failed(new Error('bad port'));
    timing.finalConnectionTimingInfo = null;
    timing.finalNetworkRequestStartTime = performance.now();
    let message;
    try { message = await send(s, url, signal); } catch (err) { if (signal.aborted) throw signal.reason; throw failed(err); }
    const now = performance.now(), status = message.statusCode;
    Object.assign(timing, { finalNetworkResponseStartTime: now, finalResponseHeadersStartTime: now });
    const headerList = new HeaderList();
    for (let i = 0; i < message.rawHeaders.length; i += 2) headerList.append(message.rawHeaders[i], message.rawHeaders[i + 1]);
    const location = [301, 302, 303, 307, 308].includes(status) ? headerList.get('location') : null;
    if (location !== null && s.redirect === 'error') { message.destroy(); throw failed(new Error('unexpected redirect')); }
    if (location !== null && s.redirect === 'follow') {
      message.resume();
      let next;
      try { next = new URL(Buffer.from(location, 'latin1').toString(), url); } catch (err) { throw failed(err); }
      if (next.hash === '') next.hash = url.hash;
      if (next.protocol !== 'http:' && next.protocol !== 'https:') throw failed(new Error('URL scheme must be a HTTP(S) scheme'));
      if (++redirects > 20) throw failed(new Error('redirect count exceeded'));
      if (s.mode === 'cors' && (next.username || next.password) && next.origin !== url.origin) throw failed(new Error('cross origin not allowed for request mode "cors"'));
      if (status !== 303 && s.body !== null && s.body.source === null) throw failed(new Error('a body that is a stream cannot be sent again'));
      if (((status === 301 || status === 302) && s.method === 'POST') || (status === 303 && s.method !== 'GET' && s.method !== 'HEAD')) {
        s.method = 'GET';
        s.body = null;
        for (const k of ['content-encoding', 'content-language', 'content-location', 'content-type', 'content-length']) s.headerList.delete(k);
      }
      if (next.origin !== url.origin) for (const k of ['authorization', 'proxy-authorization', 'cookie', 'host']) s.headerList.delete(k);
      if (s.body !== null) s.body = extract(s.body.source, 'fetch').body;
      url = next;
      continue;
    }
    const empty = s.method === 'HEAD' || [101, 204, 205, 304].includes(status);
    const finished = () => {
      timing.endTime = performance.now();
      const mime = headerList.get('content-type') ?? '';
      performance.markResourceTiming(timing, s.url.href, 'fetch', globalThis, '', { encodedSize: 0, decodedSize: 0, contentType: mime.split(';')[0].trim(), contentEncoding: headerList.get('content-encoding') ?? '' }, status);
    };
    if (empty) { message.resume(); finished(); }
    const href = url.href.replace(/#.*$/, '');
    return makeResponse({ type: 'basic', status, statusText: message.statusMessage, url: href, redirected: redirects > 0, headerList, body: empty ? null : bodyOf(message, headerList, signal, finished) });
  }
}

/** Checks an answer against `integrity` metadata (https://www.w3.org/TR/sri/): one of the digests of the strongest kind named must fit. */
async function checked(response, integrity) {
  const named = [...integrity.matchAll(/(?:^|[\t\n\f\r ])sha(256|384|512)-([^?\t\n\f\r ]*)/gi)], best = Math.max(...named.map((m) => +m[1]));
  if (named.length === 0) return response;
  if (response.body === null) throw failed(undefined);
  const bytes = new Uint8Array(await response.clone().arrayBuffer());
  const plain = (s) => s.replaceAll('-', '+').replaceAll('_', '/').replace(/=+$/, ''), digest = plain(require('internal/crypto/hash').hash(`sha${best}`, bytes, 'base64'));
  if (named.some((m) => +m[1] === best && plain(m[2]) === digest)) return response;
  response.body.cancel();
  throw failed(new Error('integrity mismatch'));
}

async function fetch(input, init = undefined) {
  const request = new Request(input, init), s = requestStateOf(request), { signal, url } = s;
  signal.throwIfAborted();
  dispatcherOf(s.dispatcher);
  const response = await answer(s, url, signal);
  return s.integrity === '' ? response : checked(response, s.integrity);
}
async function answer(s, url, signal) {
  switch (url.protocol) {
    case 'http:': case 'https:': return fetchHttp(s, signal);
    case 'data:': return fetchData(url);
    case 'blob:': return fetchBlob(url, s);
    case 'about:': throw failed(new Error('about scheme is not supported'));
    case 'file:': throw failed(new Error('not implemented... yet...'));
    default: throw failed(new Error('unknown scheme'));
  }
}

module.exports = { fetch };
