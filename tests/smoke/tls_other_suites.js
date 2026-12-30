// Suites of TLS 1.2 and older that have to be asked for: certificates with DSA keys, and none at all, which is only for level 0 and never makes a peer an authorized one.
'use strict';
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const tls = require('node:tls');

const read = (name) => fs.readFileSync(path.join(__dirname, 'certs', name));
const own = { key: read('dsa.key'), cert: read('dsa.pem') };

/** Two connections, the second of which goes on with the session of the first: what both sides say. */
async function talk(server, client) {
  const said = [], out = [], failed = [];
  const s = tls.createServer({ ...own, dhparam: 'auto', maxVersion: 'TLSv1.2', ...server }, (c) => {
    said.push([c.authorized, c.authorizationError, c.getPeerCertificate()?.subject?.CN]);
    c.on('error', () => {});
    c.on('data', (b) => { if (b.length > 0) c.end(b); });
  });
  s.on('tlsClientError', (e) => failed.push(e.code));
  await new Promise((resolve) => s.listen(0, '127.0.0.1', resolve));
  let session;
  for (let i = 0; i < 2; i++) {
    await new Promise((resolve) => {
      const chunks = [];
      const c = tls.connect({ port: s.address().port, host: '127.0.0.1', rejectUnauthorized: false, session, ...client }, () => {
        out.push([c.getProtocol(), c.getCipher().name, c.isSessionReused(), c.authorized, c.authorizationError]);
        c.write(Buffer.alloc(20000, 'x'));
      });
      c.on('session', (x) => { session = x; }).on('data', (b) => chunks.push(b));
      c.on('error', (e) => failed.push(e.code)).on('close', () => { if (failed.length === 0) assert.strictEqual(chunks[0].toString(), 'x'.repeat(chunks[0].length)); resolve(); });
    });
  }
  s.close();
  return { said, out, failed };
}

(async () => {
  const self = 'DEPTH_ZERO_SELF_SIGNED_CERT', none = 'UNABLE_TO_GET_ISSUER_CERT', low = ':@SECLEVEL=0';
  // a certificate with a DSA key needs nothing but parameters for Diffie-Hellman
  let r = await talk({}, {});
  assert.deepStrictEqual(r.out[0], ['TLSv1.2', 'DHE-DSS-AES256-GCM-SHA384', false, false, self]);
  assert.strictEqual(r.out[1][2], true);
  r = await talk({ requestCert: true, rejectUnauthorized: false, ca: own.cert }, { ...own, ca: own.cert, checkServerIdentity() {} });
  assert.deepStrictEqual(r.out.map((x) => x.slice(3)), [[true, null], [true, null]]);
  assert.deepStrictEqual(r.said, [[true, null, 'dsa'], [true, null, 'dsa']]);
  assert.deepStrictEqual((await talk({ dhparam: undefined }, {})).failed.filter((e) => e === 'ERR_SSL_NO_SHARED_CIPHER').length, 2);
  // the client does not sign with DSA where the server does not take it
  assert.strictEqual((await talk({ ...{ key: read('rsa.key'), cert: read('rsa.pem') }, requestCert: true, rejectUnauthorized: false, sigalgs: 'RSA-PSS+SHA256' }, own)).said[0][1], none);
  for (const name of ['DHE-DSS-AES128-GCM-SHA256', 'DHE-DSS-AES256-SHA256', 'DHE-DSS-AES128-SHA256', 'DHE-DSS-AES256-SHA', 'DHE-DSS-AES128-SHA']) assert.strictEqual((await talk({}, { ciphers: name })).out[0]?.[1], name);
  // other ciphers, with the MAC over what is sent and over what is encrypted
  const rsa = { key: read('rsa.key'), cert: read('rsa.pem') }, names = {
    'ECDHE-ARIA256-GCM-SHA384': 'TLS_ECDHE_RSA_WITH_ARIA_256_GCM_SHA384', 'DHE-RSA-ARIA128-GCM-SHA256': 'TLS_DHE_RSA_WITH_ARIA_128_GCM_SHA256', 'ARIA128-GCM-SHA256': 'TLS_RSA_WITH_ARIA_128_GCM_SHA256',
    'ECDHE-RSA-CAMELLIA256-SHA384': 'TLS_ECDHE_RSA_WITH_CAMELLIA_256_CBC_SHA384', 'DHE-RSA-CAMELLIA128-SHA256': 'TLS_DHE_RSA_WITH_CAMELLIA_128_CBC_SHA256', 'CAMELLIA256-SHA': 'TLS_RSA_WITH_CAMELLIA_256_CBC_SHA',
  };
  for (const [name, standard] of Object.entries(names)) {
    for (const secureOptions of name.includes('GCM') ? [0] : [0, 0x80000]) assert.strictEqual((await talk({ ...rsa, ciphers: 'ALL' }, { ciphers: name, secureOptions })).out[1]?.[1], name);
    assert.strictEqual((await talk({ ...rsa, ciphers: standard }, { ciphers: standard })).out[0]?.[1], name);
  }
  // nobody shows a certificate: a session that goes on does not make up for it
  for (const name of ['ADH-AES256-GCM-SHA384', 'ADH-AES128-GCM-SHA256', 'ADH-AES256-SHA256', 'ADH-AES128-SHA256', 'ADH-AES256-SHA', 'ADH-AES128-SHA', 'AECDH-AES256-SHA', 'AECDH-AES128-SHA']) {
    r = await talk({ ciphers: name + low }, { ciphers: name + low });
    assert.deepStrictEqual(r.out, [['TLSv1.2', name, false, false, none], ['TLSv1.2', name, true, false, none]]);
    assert.deepStrictEqual((await talk({ ciphers: name + low }, { ciphers: name + low, rejectUnauthorized: true })).failed.includes(none), true);
  }
  assert.strictEqual((await talk({ ciphers: 'aNULL' + low, requestCert: true }, { ciphers: 'aNULL' + low })).failed.includes('ERR_SSL_UNEXPECTED_MESSAGE'), true);
  // above level 0 they are not even offered, whatever the list says
  for (const level of ['', ':@SECLEVEL=1']) assert.strictEqual((await talk({ ciphers: 'ALL' + low }, { ciphers: 'aNULL' + level, maxVersion: 'TLSv1.2' })).failed[0], 'ERR_SSL_NO_CIPHERS_AVAILABLE');
  r = await talk({ ciphers: 'ALL' }, { ciphers: 'aNULL' + low });
  assert.strictEqual(r.out.length, 0);
  // in TLS 1.0 and 1.1 with their own way of signing; what is sent does not fall into pieces that can be seen
  for (const v of ['TLSv1', 'TLSv1.1']) {
    r = await talk({ ciphers: 'ALL' + low, minVersion: v, maxVersion: v }, { ciphers: 'DHE-DSS-AES128-SHA' + low, minVersion: v, maxVersion: v });
    assert.deepStrictEqual(r.out.map((x) => x.slice(0, 3)), [[v, 'DHE-DSS-AES128-SHA', false], [v, 'DHE-DSS-AES128-SHA', true]]);
  }
  await new Promise((resolve) => {
    const old = { minVersion: 'TLSv1', maxVersion: 'TLSv1', ciphers: 'ALL' + low }, s = tls.createServer({ ...own, dhparam: 'auto', ...old }, (c) => c.end(Buffer.alloc(3000, 'y')));
    s.listen(0, '127.0.0.1', () => {
      const c = tls.connect({ port: s.address().port, host: '127.0.0.1', rejectUnauthorized: false, ...old });
      c.once('data', (b) => { assert.strictEqual(b.length, 3000); c.destroy(); s.close(resolve); });
    });
  });
})();
