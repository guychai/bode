'use strict';
// Records of all lengths with each kind of encryption, and what happens when somebody changes one bit of them. Node runs this file the same.
const assert = require('assert');
const fs = require('fs');
const net = require('net');
const path = require('path');
const tls = require('tls');
const { once } = require('events');
const { randomBytes } = require('crypto');

const read = (name) => fs.readFileSync(path.join(__dirname, 'certs', name));
const server = tls.createServer({ key: read('rsa.key'), cert: read('rsa.pem'), ciphers: `ALL:@SECLEVEL=0:${tls.DEFAULT_CIPHERS}` }, (s) => { s.on('error', () => {}).pipe(s); });
server.on('tlsClientError', () => {});
const sizes = [...Array(50).keys(), 255, 256, 257, 4095, 4096, 4097, 16382, 16383, 16384, 16385, 40000].slice(1);

/** Lies between both sides; `change` may change a record of the server before it is passed on. */
function between(port, change) {
  return net.createServer({ allowHalfOpen: true }, (a) => {
    const b = net.connect({ port, host: '127.0.0.1', allowHalfOpen: true });
    let rest = Buffer.alloc(0), count = 0;
    a.on('error', () => {}).on('close', () => b.destroy()).pipe(b);
    b.on('error', () => {}).on('close', () => a.destroy()).on('data', (d) => {
      rest = Buffer.concat([rest, d]);
      while (rest.length >= 5 && rest.length >= 5 + rest.readUInt16BE(3)) {
        const n = 5 + rest.readUInt16BE(3), record = Buffer.from(rest.subarray(0, n));
        if (record[0] === 23) change(record, ++count);
        a.write(record);
        rest = rest.subarray(n);
      }
    });
  }).listen(0, '127.0.0.1');
}
const dial = (port, options) => tls.connect({ port, host: '127.0.0.1', ca: read('rsa.pem'), servername: 'a.test', ...options });

(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  const kinds = [
    ...['TLS_AES_128_GCM_SHA256', 'TLS_AES_256_GCM_SHA384', 'TLS_CHACHA20_POLY1305_SHA256'].map((ciphers) => ({ ciphers, minVersion: 'TLSv1.3' })),
    ...['ECDHE-RSA-AES128-GCM-SHA256', 'ECDHE-RSA-AES256-GCM-SHA384', 'ECDHE-RSA-CHACHA20-POLY1305', 'ECDHE-RSA-AES128-SHA', 'ECDHE-RSA-AES256-SHA384'].map((ciphers) => ({ ciphers, maxVersion: 'TLSv1.2' })),
  ];
  for (const options of kinds) {
    const s = dial(port, options);
    await once(s, 'secureConnect');
    assert.strictEqual(s.getCipher().name, options.ciphers);
    let got = [], length = 0, wanted, done;
    s.on('data', (d) => { got.push(d); length += d.length; if (length >= wanted) done(); });
    for (const n of sizes) {
      const data = randomBytes(n);
      got = []; length = 0; wanted = n;
      const all = new Promise((resolve) => { done = resolve; });
      s.write(data);
      await all;
      assert.ok(Buffer.concat(got).equals(data), `${options.ciphers} ${n}`);
    }
    s.destroy();

    // one bit, in the header, the first byte after it, the middle and the tag
    for (const place of [(r) => 5, (r) => r.length >> 1, (r) => r.length - 1, (r) => r.length - 16]) {
      const proxy = between(port, (record, count) => { if (record.length > 1000) record[place(record)] ^= 1 << (count & 7); });
      await once(proxy, 'listening');
      const t = dial(proxy.address().port, options);
      let seen = 0;
      t.on('data', (d) => { seen += d.length; });
      const failed = once(t, 'close').catch((e) => e);
      const code = new Promise((resolve) => { t.on('error', (e) => resolve(e.code)); });
      await once(t, 'secureConnect');
      t.write(randomBytes(9000));
      assert.strictEqual(await code, /-GCM-/.test(options.ciphers) ? 'ERR_SSL_CIPHER_OPERATION_FAILED' : 'ERR_SSL_DECRYPTION_FAILED_OR_BAD_RECORD_MAC', options.ciphers);
      await failed;
      assert.strictEqual(seen, 0);
      proxy.close();
    }
  }
  server.close();
  console.log('ok');
})();
