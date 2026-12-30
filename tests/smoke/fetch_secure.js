'use strict';
// fetch() over TLS: one HTTP/2 session for many requests where the server speaks it, HTTP/1.1 where not, streams that a server resets,
// servers that go away, and certificates that do not fit; WebSocket as a stream of HTTP/2. Node runs this file the same.
const assert = require('assert');
const fs = require('fs');
const http2 = require('http2');
const https = require('https');
const path = require('path');

const keys = path.join(__dirname, '../../third_party/node/test/fixtures/keys');
if (!fs.existsSync(keys)) process.exit(0);
const read = (name) => fs.readFileSync(path.join(keys, name));
const own = { key: read('agent1-key.pem'), cert: read('agent1-cert.pem') }, connect = { ca: [read('ca1-cert.pem')], servername: 'agent1' };
void Headers;
const Agent = globalThis[Symbol.for('undici.globalDispatcher.2')].constructor;

async function serve(make, answer) {
  const server = make(own, answer);
  server.sessions = 0;
  server.on('secureConnection', (s) => { server.sessions++; s.on('error', () => {}); });
  server.on('sessionError', () => {});
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return [`https://127.0.0.1:${server.address().port}`, server];
}
const fails = async (p) => { try { await (await p).text(); } catch (e) { return [e.message, e.cause?.code, e.cause?.http2ErrorCode]; } return undefined; };
const echo = (q, r) => { let n = 0; q.on('data', (d) => { n += d.length; }).on('end', () => { r.setHeader('x-version', q.httpVersion); r.end(`${q.method} ${q.url} ${n}`); }); };

/** The first thing on a new connection is a WebSocket: it has to wait until the server has said that it takes such streams. */
async function sockets() {
  const make = (options) => http2.createSecureServer({ ...own, allowHTTP1: true, ...options });
  for (const enableConnectProtocol of [true, false]) {
    const [url, server] = await serve(() => make({ settings: { enableConnectProtocol } }), () => {}), seen = [], dispatcher = new Agent({ connect });
    server.on('stream', (stream, h) => {
      seen.push(`${h[':method']} ${h[':protocol']}`);
      stream.respond({ ':status': 200 });
      stream.write(Buffer.from('\x81\x02hi', 'latin1'));
      stream.on('error', () => {}).on('data', () => stream.end(Buffer.from([0x88, 0])));
    });
    server.on('upgrade', (q, s) => { seen.push(`${q.method} ${q.headers.upgrade}`); s.destroy(); });
    await new Promise((resolve) => {
      const w = new WebSocket(url, { dispatcher });
      w.onmessage = (e) => { seen.push(e.data); w.close(); };
      w.onclose = (e) => { seen.push(e.code); resolve(); };
    });
    // a server that does not is asked in the old way
    assert.deepStrictEqual(seen, enableConnectProtocol ? ['CONNECT websocket', 'hi', 1005] : ['GET websocket', 1006]);
    await dispatcher.destroy();
    server.close();
  }
}

(async () => {
  const dispatcher = new Agent({ connect, connections: 1 });
  const ask = async (url, init) => { const r = await fetch(url, { dispatcher, ...init }); return [r.status, r.statusText, r.headers.get('x-version'), await r.text()]; };

  const [url, server] = await serve(http2.createSecureServer, (q, r) => {
    const { stream } = r;
    if (q.url === '/reset') stream.close(http2.constants.NGHTTP2_INTERNAL_ERROR);
    else if (q.url === '/half') { r.writeHead(200); r.write('abc'); setTimeout(() => stream.close(http2.constants.NGHTTP2_INTERNAL_ERROR), 20); }
    else if (q.url === '/away') { stream.session.goaway(0); r.end('last'); }
    else if (q.url === '/short') { r.writeHead(200, { 'content-length': '5' }); r.end('ab'); }
    else echo(q, r);
  });
  assert.deepStrictEqual(await ask(`${url}/a`), [200, '', '2.0', 'GET /a 0']);
  assert.deepStrictEqual(await ask(`${url}/b`, { method: 'POST', body: 'x'.repeat(300000) }), [200, '', '2.0', 'POST /b 300000']);
  const many = await Promise.all(Array.from({ length: 50 }, (_, i) => ask(`${url}/${i}`)));
  assert.ok(many.every(([status, , , text], i) => status === 200 && text === `GET /${i} 0`));
  assert.strictEqual(server.sessions, 1);
  assert.deepStrictEqual(await fails(fetch(`${url}/reset`, { dispatcher })), ['fetch failed', 'ERR_HTTP2_STREAM_ERROR', 2]);
  assert.deepStrictEqual(await fails(fetch(`${url}/half`, { dispatcher })), ['terminated', 'ERR_HTTP2_STREAM_ERROR', 2]);
  assert.strictEqual((await fails(fetch(`${url}/short`, { dispatcher })))[1], 'UND_ERR_RES_CONTENT_LENGTH_MISMATCH');
  assert.strictEqual(server.sessions, 1);
  assert.strictEqual((await ask(`${url}/away`))[3], 'last');
  assert.strictEqual((await ask(`${url}/again`))[3], 'GET /again 0');
  assert.strictEqual(server.sessions, 2);

  // refused streams are tried once more, and no oftener
  let tries = 0;
  const [no, refusing] = await serve(http2.createSecureServer, (q, r) => { tries++; r.stream.close(http2.constants.NGHTTP2_REFUSED_STREAM); });
  assert.deepStrictEqual(await fails(fetch(no, { dispatcher })), ['fetch failed', 'ERR_HTTP2_STREAM_ERROR', 7]);
  assert.strictEqual(tries, 2);
  refusing.close();
  await sockets();

  const [old, plain] = await serve(https.createServer, echo);
  assert.deepStrictEqual(await ask(`${old}/c`, { method: 'PUT', body: 'abc' }), [200, 'OK', '1.1', 'PUT /c 3']);
  // the name, the authority and the validity of a certificate count
  assert.strictEqual((await fails(fetch(old)))[1], 'UNABLE_TO_VERIFY_LEAF_SIGNATURE');
  for (const [options, code] of [[{ ca: connect.ca, servername: 'other' }, 'ERR_TLS_CERT_ALTNAME_INVALID'], [{ servername: 'agent1' }, 'UNABLE_TO_VERIFY_LEAF_SIGNATURE']]) {
    const d = new Agent({ connect: options });
    assert.strictEqual((await fails(fetch(old, { dispatcher: d })))[1], code);
    await d.destroy();
  }
  await dispatcher.close();
  plain.closeAllConnections();
  plain.close();
  server.close();
  console.log('ok');
  process.exit();
})();
