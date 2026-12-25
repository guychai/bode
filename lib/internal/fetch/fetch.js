'use strict';
// fetch(): data:, blob: and about: URLs, and HTTP over the http and https modules.
const { basicParse, serializePath, URL } = require('internal/url');
const { MIMEType } = require('internal/mime');
const { HeaderList } = require('internal/fetch/headers');
const { extract } = require('internal/fetch/body');
const { Request, requestStateOf } = require('internal/fetch/request');
const { makeResponse } = require('internal/fetch/response');

const failed = (cause) => new TypeError('fetch failed', { cause });
const respond = (url, type, value) => { const headerList = new HeaderList(), { body } = extract(value, 'fetch'); headerList.append('Content-Type', type); if (body.length !== null) headerList.append('Content-Length', `${body.length}`); return makeResponse({ type: 'basic', statusText: 'OK', url, headerList, body }); };

function fetchData(url) {
  const text = serializePath(basicParse(url.href)) + url.search, comma = text.indexOf(',');
  if (comma === -1) throw failed(new Error('invalid data: URL'));
  let type = text.slice(0, comma).trim(), data = Buffer.from(percentBytes(text.slice(comma + 1)));
  const encoded = /; *base64$/i.exec(type);
  if (encoded) {
    type = type.slice(0, encoded.index);
    const s = data.latin1Slice().replace(/[\t\n\f\r ]/g, '');
    if (/[^A-Za-z0-9+/=]/.test(s) || s.replace(/={1,2}$/, '').includes('=') || s.replace(/=+$/, '').length % 4 === 1 || (s.endsWith('=') && s.length % 4 !== 0)) throw failed(new Error('invalid base64 in data: URL'));
    data = Buffer.from(s, 'base64');
  }
  if (type.startsWith(';')) type = `text/plain${type}`;
  let mime;
  try { mime = new MIMEType(type).toString(); } catch { mime = 'text/plain;charset=US-ASCII'; }
  return respond(url.href, mime, new Uint8Array(data));
}
/** Percent-decodes to bytes; percentDecode() gives text, so it cannot be used for binary data. */
const percentBytes = (s) => Buffer.from(s.replace(/%([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1');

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
const agents = { __proto__: null };
const decoders = { __proto__: null, 'gzip': 'createGunzip', 'x-gzip': 'createGunzip', 'deflate': 'createInflate', 'br': 'createBrotliDecompress', 'zstd': 'createZstdDecompress' };
const hasZlib = () => require('internal/builtins').names.has('zlib');

/** Sends one request and resolves with the head of the answer, an IncomingMessage. */
function send(s, url, signal) {
  const secure = url.protocol === 'https:', http = require(secure ? 'https' : 'http');
  const agent = agents[url.protocol] ??= new http.Agent({ keepAlive: true });
  const list = new HeaderList(), defaults = { 'accept': '*/*', 'accept-language': '*', 'sec-fetch-mode': s.mode, 'user-agent': 'node' };
  list.set('host', s.headerList.get('host') ?? url.host);
  list.set('connection', 'keep-alive');
  for (const { name, value } of s.headerList.map.values()) list.set(name, value);
  if (hasZlib()) defaults['accept-encoding'] = secure ? 'br, gzip, deflate' : 'gzip, deflate';
  for (const k in defaults) if (!list.has(k)) list.append(k, defaults[k]);
  const { body } = s;
  if (body !== null && body.length !== null) list.set('content-length', `${body.length}`);
  else if (body === null && (s.method === 'POST' || s.method === 'PUT')) list.set('content-length', '0');
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method: s.method, headers: list.raw(), agent });
    const abort = () => req.destroy(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    req.on('close', () => signal.removeEventListener('abort', abort));
    req.on('error', reject);
    req.on('response', resolve);
    if (body === null) { req.end(); return; }
    if (typeof body.source === 'string' || (body.source !== null && ArrayBuffer.isView(body.source))) { req.end(body.source); return; }
    (async () => {
      for await (const chunk of body.stream) {
        if (sys.kindOf(chunk) !== 'Uint8Array') throw new TypeError('Received non-Uint8Array chunk');
        if (!req.write(chunk)) await new Promise((r) => { req.once('drain', r); req.once('close', r); });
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
  if (arguments.length === 0) throw new TypeError('fetch: 1 argument required, but 0 found.');
  const request = new Request(input, init), s = requestStateOf(request), { signal, url } = s;
  signal.throwIfAborted();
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
