'use strict';
// fetch() over TLS: one HTTP/2 session for many requests where the server speaks it, HTTP/1.1 where not, streams that a server resets,
// servers that go away, and certificates that do not fit. Node runs this file the same.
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
