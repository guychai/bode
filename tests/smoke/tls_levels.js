'use strict';
// What a security level (@SECLEVEL in a list of ciphers) lets through on either side: from the third on only suites with forward secrecy and no tickets of TLS 1.2, and at each only
// ciphers and MACs of its strength. The certificates in the folder certs are made for tests and good for nothing else. Node runs this file the same.
const assert = require('assert'), fs = require('fs'), path = require('path'), tls = require('tls'), { once } = require('events');
const read = (name) => fs.readFileSync(path.join(__dirname, 'certs', name));
const rsa = { key: read('rsa.key'), cert: read('rsa.pem') }, ec = { key: read('leaf.key'), cert: read('sha256.pem') };

async function listen(options) {
  const server = tls.createServer(options, (s) => s.on('error', () => {}).write('x')).on('tlsClientError', () => {}).listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server;
}
/** The name of the suite, or the code of the error; `seen` gets the socket. */
function connect(server, options, seen = () => {}) {
  return new Promise((resolve) => {
    const s = tls.connect({ port: server.address().port, host: '127.0.0.1', rejectUnauthorized: false, ...options });
    let r;
    s.on('data', () => setImmediate(() => { r = s.getCipher().name; seen(s); s.destroy(); })).on('error', (e) => { r = e.code; }).on('close', () => resolve(r));
  });
}
(async () => {
  const none = 'ERR_SSL_NO_CIPHERS_AVAILABLE', alert = 'ERR_SSL_SSL/TLS_ALERT_HANDSHAKE_FAILURE';
  const open = await listen({ ...rsa, ciphers: 'ALL:@SECLEVEL=0', maxVersion: 'TLSv1.2' });
  // the highest level at which the client may ask for each, and at which the server takes it
  for (const [suite, most] of [['AES256-GCM-SHA384', 2], ['AES128-GCM-SHA256', 2], ['AES256-SHA', 2], ['ECDHE-RSA-AES128-GCM-SHA256', 3], ['ECDHE-RSA-AES256-SHA', 3], ['ECDHE-RSA-AES256-SHA384', 4], ['ECDHE-RSA-CHACHA20-POLY1305', 4]]) {
    for (const level of [0, 1, 2, 3, 4]) {
      assert.deepStrictEqual([suite, level, await connect(open, { ciphers: `${suite}:@SECLEVEL=${level}`, maxVersion: 'TLSv1.2' })], [suite, level, level <= most ? suite : none]);
    }
  }
  open.close();
  for (const [suite, level, want] of [['AES256-GCM-SHA384', 2, 'AES256-GCM-SHA384'], ['AES256-GCM-SHA384', 3, alert], ['ECDHE-ECDSA-AES128-GCM-SHA256', 3, 'ECDHE-ECDSA-AES128-GCM-SHA256']]) {
    const server = await listen({ ...(suite[0] === 'E' ? ec : { key: rsa.key, cert: rsa.cert }), ciphers: `${suite}:@SECLEVEL=${level}`, maxVersion: 'TLSv1.2' }).catch((e) => e);
    // the key of a certificate can be too small for the level as well
    if (server instanceof Error) { assert.strictEqual(server.code, 'ERR_SSL_EE_KEY_TOO_SMALL'); continue; }
    assert.deepStrictEqual([suite, level, await connect(server, { ciphers: 'ALL:@SECLEVEL=0' })], [suite, level, want]);
    server.close();
  }
  for (const maxVersion of ['TLSv1.2', 'TLSv1.3']) for (const [theirs, ours] of [[2, 2], [2, 3], [3, 2]]) {
    const server = await listen({ ...ec, ciphers: `ALL:@SECLEVEL=${theirs}`, maxVersion }), options = { ciphers: `ALL:@SECLEVEL=${ours}` }, want = maxVersion === 'TLSv1.3' || theirs + ours === 4;
    let session, reused;
    for (let i = 0; i < 2; i++) await connect(server, { ...options, session }, (s) => { reused = s.isSessionReused(); session = s.getSession(); });
    assert.deepStrictEqual([maxVersion, theirs, ours, reused], [maxVersion, theirs, ours, want]);
    server.close();
  }
  console.log('ok');
})();
