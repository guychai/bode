// A connection of TLS inside of another one, whose writes follow each other before the first is over: HTTP/2 through a proxy.
'use strict';
const assert = require('node:assert');
const fs = require('node:fs');
const http2 = require('node:http2');
const net = require('node:net');
const path = require('node:path');
const tls = require('node:tls');

const keys = path.join(__dirname, '../../third_party/node/test/fixtures/keys');
if (!fs.existsSync(keys)) process.exit(0);
const own = { key: fs.readFileSync(path.join(keys, 'agent1-key.pem')), cert: fs.readFileSync(path.join(keys, 'agent1-cert.pem')) };
const inner = http2.createSecureServer(own, (req, res) => res.end(req.url));
const outer = tls.createServer(own, (s) => { const up = net.connect(inner.address().port); s.pipe(up).pipe(s); s.on('error', () => {}); up.on('error', () => {}); });
const got = [];
process.on('exit', () => assert.deepStrictEqual(got.sort(), ['/0', '/1', '/2']));
const late = setTimeout(() => process.exit(), 10000).unref();
inner.listen(0, () => outer.listen(0, () => {
  const below = tls.connect({ port: outer.address().port, rejectUnauthorized: false }, () => {
    const above = tls.connect({ socket: below, rejectUnauthorized: false, ALPNProtocols: ['h2'] });
    const session = http2.connect('https://localhost', { createConnection: () => above });
    const ask = (i) => { let text = ''; session.request({ ':path': `/${i}` }).setEncoding('utf8').on('data', (s) => { text += s; }).on('end', () => { got.push(text); if (got.length === 3) { clearTimeout(late); session.close(); inner.close(); outer.close(); } }); };
    session.once('remoteSettings', () => { for (let i = 0; i < 3; i++) setImmediate(ask, i); });
  });
}));
