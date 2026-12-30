'use strict';
// The client under fetch(): what goes over the wire, when connections are kept, what an answer that is wrong or cut off is refused with,
// limits and timeouts of a dispatcher, HTTP/2, a proxy, and bodies of forms. Node runs this file the same.
const assert = require('assert');
const http = require('http');
const net = require('net');

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
/** A server that answers each request with the bytes that `answer(head, socket)` gives, and keeps what it got. */
async function raw(answer) {
  const got = [], sockets = new Set();
  const server = net.createServer((s) => {
    sockets.add(s);
    let text = '';
    s.on('error', () => {});
    s.on('data', (d) => {
      text += d.latin1Slice();
      for (let end; (end = text.indexOf('\r\n\r\n')) !== -1;) {
        const head = text.slice(0, end), length = Number(/content-length: (\d+)/i.exec(head)?.[1] ?? 0);
        if (text.length < end + 4 + length) return;
        got.push([head, text.slice(end + 4, end + 4 + length)]);
        text = text.slice(end + 4 + length);
        const out = answer(head, s, got.length);
        if (out !== undefined) s.write(out, 'latin1');
      }
    });
  });
  const port = await listen(server);
  return { url: `http://127.0.0.1:${port}`, port, got, sockets, close() { for (const s of sockets) s.destroy(); server.close(); } };
}
const ok = (body = 'ok', more = '') => `HTTP/1.1 200 OK\r\ncontent-length: ${body.length}\r\n${more}\r\n${body}`;
/** What a fetch fails with: its message, and code and message of the cause. */
const fails = async (p) => { try { await (await p).text(); } catch (e) { return [e.message, e.cause?.code, e.cause?.message]; } return undefined; };

async function wire() {
  const s = await raw(() => ok());
  await (await fetch(`${s.url}/a?b#c`, { headers: { 'X-B': '2', accept: 'text/plain' } })).text();
  await (await fetch(s.url, { method: 'POST', body: 'é', keepalive: true })).text();
  await (await fetch(s.url, { method: 'PATCH', body: new Blob(['x'], { type: 'a/b' }) }).catch((e) => e)).text();
  const own = ['accept-language: *', 'sec-fetch-mode: cors', 'user-agent: node', 'accept-encoding: gzip, deflate'], host = [`host: 127.0.0.1:${s.port}`, 'connection: keep-alive'];
  assert.deepStrictEqual(s.got.map(([head]) => head.split('\r\n')), [
    ['GET /a?b HTTP/1.1', ...host, 'X-B: 2', 'accept: text/plain', ...own],
    ['POST / HTTP/1.1', ...host, 'content-type: text/plain;charset=UTF-8', 'accept: */*', ...own, 'content-length: 2'],
    ['PATCH / HTTP/1.1', ...host, 'content-type: a/b', 'accept: */*', ...own, 'content-length: 1'],
  ]);
  await new Promise(setImmediate);
  const before = s.sockets.size;
  await (await fetch(s.url)).text();
  assert.strictEqual(s.sockets.size, before); // one that has nothing to do is taken
  await Promise.all([1, 2, 3].map(async () => (await fetch(s.url)).text()));
  assert.ok(s.sockets.size >= 3); // and as many as are needed at once
  s.close();
}

async function answers() {
  const say = {
    '/100': 'HTTP/1.1 100 Continue\r\n\r\n',
    '/early': 'HTTP/1.1 103 Early Hints\r\nlink: x\r\n\r\nHTTP/1.1 200 Fine\r\ntransfer-encoding: chunked\r\n\r\n2\r\nab\r\n0\r\nx-t: 1\r\n\r\n',
    '/short': 'HTTP/1.1 200 OK\r\ncontent-length: 9\r\nconnection: close\r\n\r\nabc',
    '/large': `HTTP/1.1 200 OK\r\nx: ${'y'.repeat(20000)}\r\n\r\n`,
    '/junk': 'garbage\r\n\r\n',
    '/both': 'HTTP/1.1 200 OK\r\ncontent-length: 2\r\ntransfer-encoding: chunked\r\n\r\n0\r\n\r\n',
    '/nothing': '',
    '/304': 'HTTP/1.1 304 Not Modified\r\ncontent-length: 5\r\n\r\n',
  };
  const s = await raw((head, socket) => {
    const path = head.split(' ')[1];
    if (['/short', '/nothing'].includes(path)) { socket.end(say[path], 'latin1'); return undefined; }
    return say[path];
  });
  const early = await fetch(`${s.url}/early`);
  assert.deepStrictEqual([early.status, early.statusText, early.headers.get('link'), await early.text()], [200, 'Fine', null, 'ab']);
  assert.deepStrictEqual(await fails(fetch(`${s.url}/100`)), ['fetch failed', 'UND_ERR_SOCKET', 'bad response']); // nobody asked for it
  assert.deepStrictEqual(await fails(fetch(`${s.url}/short`)), ['terminated', 'UND_ERR_RES_CONTENT_LENGTH_MISMATCH', 'Response body length does not match content-length header']);
  assert.deepStrictEqual(await fails(fetch(`${s.url}/large`)), ['fetch failed', 'UND_ERR_HEADERS_OVERFLOW', 'Headers Overflow Error']);
  assert.match((await fails(fetch(`${s.url}/junk`)))[2], /^Response does not match the HTTP\/1\.1 protocol/);
  assert.strictEqual((await fails(fetch(`${s.url}/both`)))[1], 'UND_ERR_RES_CONTENT_LENGTH_MISMATCH');
  assert.deepStrictEqual(await fails(fetch(`${s.url}/nothing`)), ['fetch failed', 'UND_ERR_SOCKET', 'other side closed']);
  assert.strictEqual((await fetch(`${s.url}/304`)).status, 304);
  s.close();
  assert.strictEqual((await fails(fetch(s.url)))[1], 'ECONNREFUSED');
}

async function limits() {
  void Headers;
  const Agent = globalThis[Symbol.for('undici.globalDispatcher.2')].constructor;
  const s = await raw((head) => (head.includes('/slow ') ? undefined : head.includes('/stuck ') ? 'HTTP/1.1 200 OK\r\ncontent-length: 5\r\n\r\nab' : ok('12345')));
  const d = new Agent({ headersTimeout: 50, bodyTimeout: 50, maxResponseSize: 4, connections: 1 });
  assert.strictEqual((await fails(fetch(`${s.url}/slow`, { dispatcher: d })))[1], 'UND_ERR_HEADERS_TIMEOUT');
  assert.strictEqual((await fails(fetch(`${s.url}/stuck`, { dispatcher: d })))[1], 'UND_ERR_BODY_TIMEOUT');
  assert.strictEqual((await fails(fetch(`${s.url}/`, { dispatcher: d })))[1], 'UND_ERR_RES_EXCEEDED_MAX_SIZE');
  await d.close();
  assert.strictEqual((await fails(fetch(`${s.url}/`, { dispatcher: d })))[1], 'UND_ERR_DESTROYED');
  const bad = new Agent({ keepAliveTimeout: 0 });
  assert.strictEqual((await fails(fetch(s.url, { dispatcher: bad })))[2], 'invalid keepAliveTimeout');
  // one connection for all of them
  const one = new Agent({ connections: 1 }), before = s.sockets.size;
  await Promise.all([1, 2, 3].map(async () => (await fetch(s.url, { dispatcher: one })).text()));
  assert.strictEqual(s.sockets.size, before + 1);
  await one.close();
  s.close();
}

/** Bodies that a server does not wait for, and answers that nobody reads. */
async function bodies() {
  const server = http.createServer((q, r) => { let n = 0; q.on('data', (c) => { n += c.length; }); q.on('end', () => r.end(`${n} ${q.headers['transfer-encoding']} ${q.headers['content-length']}`)); });
  const url = `http://127.0.0.1:${await listen(server)}`;
  const stream = new ReadableStream({ start(c) { for (let i = 0; i < 64; i++) c.enqueue(new Uint8Array(16384)); c.close(); } });
  assert.strictEqual(await (await fetch(url, { method: 'POST', body: stream, duplex: 'half' })).text(), '1048576 chunked undefined');
  const form = new FormData();
  form.append('a', ''); form.append('f', new File([], 'e')); form.append('g', new File(['x\r\n'], 'n"\n.txt', { type: 'text/plain' })); form.append('é', 'ü');
  const read = await new Response(form).formData();
  assert.deepStrictEqual([...read].map(([k, v]) => [k, typeof v === 'string' ? v : [v.name, v.size, v.type]]), [['a', ''], ['f', ['e', 0, 'application/octet-stream']], ['g', ['n"\n.txt', 3, 'text/plain']], ['é', 'ü']]);
  await assert.rejects(new Response('--x\r\nfoo', { headers: { 'content-type': 'multipart/form-data; boundary=x' } }).formData(), TypeError);
  server.close();
}

async function proxied() {
  const seen = [];
  const target = await raw(() => ok('through'));
  const proxy = http.createServer((q, r) => { seen.push(`${q.method} ${q.url} ${q.headers['proxy-authorization']}`); r.end('forwarded'); });
  proxy.on('connect', (q, socket) => { seen.push(`${q.method} ${q.headers['proxy-authorization']}`); socket.on('error', () => {}); const t = net.connect(target.port, '127.0.0.1', () => { socket.write('HTTP/1.1 200 OK\r\n\r\n'); t.pipe(socket).pipe(t); }); t.on('error', () => {}); });
  const url = `http://u:p@127.0.0.1:${await listen(proxy)}`;
  const program = `(async () => { const r = await fetch('${target.url}/x'); process.stdout.write(await r.text()); process.exit(); })()`;
  const run = (env) => new Promise((resolve) => require('child_process').execFile(process.execPath, ['-e', program], { env: { ...process.env, NODE_USE_ENV_PROXY: '1', ...env } }, (err, out, text) => resolve(err ? text : out)));
  const outs = await Promise.all([run({ http_proxy: url, no_proxy: '' }), run({ http_proxy: url, no_proxy: '127.0.0.1' })]);
  assert.strictEqual(outs[1], 'through');
  assert.ok(['forwarded', 'through'].includes(outs[0]));
  assert.strictEqual(seen.length, 1);
  assert.match(seen[0], /Basic dTpw$/);
  target.close();
  proxy.closeAllConnections();
  proxy.close();
}

/** What some library puts on Object.prototype does not make a list of the headers of a request. */
async function inherited() {
  const s = await raw(() => ok('x'));
  Object.prototype[Symbol.iterator] = function* () { yield ['x-injected', 'yes']; };
  try {
    await (await fetch(s.url)).text();
    const dispatcher = globalThis[Symbol.for('undici.globalDispatcher.2')];
    await new Promise((resolve, reject) => dispatcher.dispatch({ origin: s.url, path: '/', method: 'GET', headers: { b: '2' } }, { onRequestStart() {}, onResponseStart() {}, onResponseData() {}, onResponseEnd: resolve, onResponseError: (c, e) => reject(e) }));
  } finally { delete Object.prototype[Symbol.iterator]; }
  assert.match(`${s.got[0][0]}\r\n`, /^accept: /m);
  assert.match(`${s.got[1][0]}\r\n`, /^b: 2\r$/m);
  assert.doesNotMatch(s.got.join(''), /injected/);
  s.close();
}

(async () => {
  for (const f of [wire, answers, limits, bodies, proxied, inherited]) await f();
  console.log('ok');
  process.exit();
})();
