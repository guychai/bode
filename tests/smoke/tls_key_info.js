// What a client says about the keys it agreed on: in a session of TLS 1.2 that goes on none are, and the group is that of the first connection by its name in TLS.
'use strict';
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const tls = require('node:tls');

const own = { key: fs.readFileSync(path.join(__dirname, 'certs/rsa.key')), cert: fs.readFileSync(path.join(__dirname, 'certs/rsa.pem')) };

async function infos(group, version, ids, ciphers) {
  const kept = new Map(), out = [];
  const server = tls.createServer({ ...own, ciphers, ecdhCurve: group, dhparam: 'auto', maxVersion: version, secureOptions: ids ? 0x4000 : 0 }, (c) => c.end('x'));
  server.on('newSession', (id, data, done) => { kept.set(id.toString('hex'), data); done(); });
  server.on('resumeSession', (id, done) => done(null, kept.get(id.toString('hex')) ?? null));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  let session;
  for (let i = 0; i < 2; i++) {
    await new Promise((resolve, reject) => {
      const c = tls.connect({ port: server.address().port, host: '127.0.0.1', ecdhCurve: group, rejectUnauthorized: false, session }, () => {
        assert.strictEqual(c.isSessionReused(), i === 1);
        out.push(c.getEphemeralKeyInfo());
      });
      c.on('session', (s) => { session = s; });
      c.on('error', reject).resume().on('close', resolve);
    });
  }
  server.close();
  return out;
}

(async () => {
  for (const [group, name, size, old] of [['X25519', 'X25519', 253, 'x25519'], ['P-256', 'prime256v1', 256, 'secp256r1'], ['P-384', 'secp384r1', 384, 'secp384r1'], ['P-521', 'secp521r1', 521, 'secp521r1'], ['X448', 'X448', 448, 'x448']]) {
    const first = { type: 'ECDH', name, size };
    for (const ids of [false, true]) assert.deepStrictEqual(await infos(group, 'TLSv1.2', ids), [first, { type: 'TLSGroup', name: old, size: undefined }]);
    // keys are agreed on each time
    assert.deepStrictEqual(await infos(group, 'TLSv1.3', false), [first, first]);
  }
  const none = { type: undefined, name: undefined, size: undefined };
  assert.deepStrictEqual(await infos('P-256', 'TLSv1.2', false, 'DHE-RSA-AES256-GCM-SHA384'), [{ type: 'DH', name: undefined, size: 2048 }, none]);
  assert.deepStrictEqual(await infos('P-256', 'TLSv1.2', false, 'AES256-GCM-SHA384'), [none, none]);
})();
