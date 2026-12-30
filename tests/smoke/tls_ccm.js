'use strict';
// AES-CCM: all its suites, what happens to records that somebody changes on the way, and when a short tag is good enough. Node runs this file the same.
const assert = require('assert');
const fs = require('fs');
const net = require('net');
const path = require('path');
const tls = require('tls');
const { once } = require('events');
const { randomBytes } = require('crypto');

const read = (name) => fs.readFileSync(path.join(__dirname, 'certs', name));
const own = { key: [read('leaf.key'), read('rsa.key')], cert: [read('sha256.pem'), read('rsa.pem')] };
const psk = randomBytes(16), kAny = 'ALL:PSK:@SECLEVEL=0';

async function listen(options, f) {
  const server = tls.createServer({ ...own, dhparam: 'auto', pskCallback: () => psk, ...options }, f).on('tlsClientError', () => {}).listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server;
}
/** The suite that is agreed on, or the code of the error. */
async function connect(port, options, data) {
  const s = tls.connect({ port, host: '127.0.0.1', rejectUnauthorized: false, checkServerIdentity() {}, ...(/PSK/.test(options.ciphers) ? { pskCallback: () => ({ psk, identity: 'x' }) } : {}), ...options });
  try {
    await once(s, 'secureConnect');
    const { name } = s.getCipher(), got = [];
    if (data !== undefined) {
      s.write(data.subarray(0, 1));
      s.end(data.subarray(1));
      for await (const d of s) got.push(d);
      assert.ok(Buffer.concat(got).equals(data), name);
    }
    return name;
  } catch (e) {
    return e.code ?? e;
  } finally { s.destroy(); }
}
/** Passes on what comes, with the last byte of the nth record of data from the server changed. */
async function changer(port, nth) {
  const proxy = net.createServer({ allowHalfOpen: true }, (a) => {
    const b = net.connect({ port, host: '127.0.0.1', allowHalfOpen: true });
    let rest = Buffer.alloc(0), seen = 0;
    a.on('error', () => {}).on('close', () => b.destroy()).pipe(b);
    b.on('error', () => {}).on('close', () => a.destroy()).on('data', (d) => {
      rest = Buffer.concat([rest, d]);
      while (rest.length >= 5 && rest.length >= 5 + rest.readUInt16BE(3)) {
        const n = 5 + rest.readUInt16BE(3), record = Buffer.from(rest.subarray(0, n));
        if (record[0] === 23 && ++seen === nth) record[n - 1] ^= 1;
        a.write(record);
        rest = rest.subarray(n);
      }
    });
  }).listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  return proxy;
}

(async () => {
  const server = await listen({ ciphers: kAny }, (s) => s.on('error', () => {}).pipe(s)), { port } = server.address(), data = randomBytes(40000);
  for (const bits of [128, 256]) {
    for (const tag of ['', '8']) {
      for (const who of ['ECDHE-ECDSA-', 'DHE-RSA-', '', 'PSK-', 'DHE-PSK-']) {
        const name = `${who}AES${bits}-CCM${tag}`;
        assert.strictEqual(await connect(port, { ciphers: `${name}:@SECLEVEL=0`, maxVersion: 'TLSv1.2' }, data), name);
      }
    }
  }

  for (const [ciphers, maxVersion] of [['AES128-CCM', 'TLSv1.2'], ['AES256-CCM8:@SECLEVEL=0', 'TLSv1.2'], ['TLS_AES_128_CCM_SHA256', 'TLSv1.3']]) {
    const strict = await listen({ ciphers: maxVersion === 'TLSv1.3' ? ciphers : kAny }, (s) => s.on('error', () => {}).pipe(s));
    const proxy = await changer(strict.address().port, maxVersion === 'TLSv1.3' ? 1 : 2);
    // the second is what OpenSSL says where its cipher fails before it has a look at the tag
    assert.match(await connect(proxy.address().port, { ciphers, maxVersion }, data), /^ERR_SSL_(DECRYPTION_FAILED_OR_BAD_RECORD_MAC|CIPHER_OPERATION_FAILED)$/, ciphers);
    proxy.close(); strict.close();
  }

  // A tag of eight bytes is only good enough at level 0, for both sides and in TLS 1.3 too.
  const none = 'ERR_SSL_NO_CIPHERS_AVAILABLE', refused = 'ERR_SSL_SSL/TLS_ALERT_HANDSHAKE_FAILURE';
  assert.strictEqual(await connect(port, { ciphers: 'AES128-CCM8', maxVersion: 'TLSv1.2' }), none);
  assert.strictEqual(await connect(port, { ciphers: 'TLS_AES_128_CCM_8_SHA256' }), none);
  const short = 'TLS_AES_128_CCM_8_SHA256:AES128-CCM8';
  for (const [level, old, now] of [[1, refused, refused], [0, 'AES128-CCM8', 'TLS_AES_128_CCM_8_SHA256']]) {
    const s = await listen({ ciphers: `${short}:AES128-CCM:@SECLEVEL=${level}` }, (c) => c.on('error', () => {}).end());
    assert.strictEqual(await connect(s.address().port, { ciphers: `${short}:@SECLEVEL=0`, maxVersion: 'TLSv1.2' }), old);
    assert.strictEqual(await connect(s.address().port, { ciphers: `${short}:@SECLEVEL=0` }), now);
    s.close();
  }

  // They have to be asked for, and standard names do too.
  assert.deepStrictEqual(tls.getCiphers().filter((c) => c.includes('ccm')), ['tls_aes_128_ccm_8_sha256', 'tls_aes_128_ccm_sha256']);
  assert.strictEqual(await connect(port, { ciphers: 'DEFAULT', maxVersion: 'TLSv1.2' }).then((n) => n.includes('CCM')), false);
  assert.strictEqual(await connect(port, { ciphers: 'TLS_RSA_WITH_AES_128_CCM', maxVersion: 'TLSv1.2' }), 'AES128-CCM');
  assert.strictEqual(await connect(port, { ciphers: 'TLS_RSA_WITH_AES_128_GCM_SHA256:AES256-SHA', maxVersion: 'TLSv1.2' }), 'AES128-GCM-SHA256');
  server.close();
  console.log('ok');
})();
