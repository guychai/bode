'use strict';
// Certificates are read once and kept for the next connection. Nothing that a program does with what it was given, and nothing that one connection found, may decide about another.
// The certificates in the folder certs are made for these tests and good for nothing else. Node runs this file the same.
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const tls = require('tls');
const { once } = require('events');

const read = (name) => fs.readFileSync(path.join(__dirname, 'certs', name));
const key = read('leaf.key'), cert = read('sha256.pem'), ca = read('root.pem'), lists = JSON.parse(read('lists.json'));
let port;

/** Connects and gives what the client says of the server, and lets `look` have the socket. */
async function verdict(options, look = () => {}) {
  const s = tls.connect({ port, host: '127.0.0.1', servername: 'a.test', rejectUnauthorized: false, ...options });
  await once(s, 'secureConnect');
  const r = s.authorized ? 'fine' : s.authorizationError.code ?? s.authorizationError;
  look(s);
  s.destroy();
  await once(s, 'close');
  return r;
}
/** Writes over everything that can be reached. */
function spoil(v, seen = new Set()) {
  if (v === null || typeof v !== 'object' || seen.has(v)) return;
  seen.add(v);
  if (ArrayBuffer.isView(v)) { v.fill(0x41); return; }
  if (Array.isArray(v)) { v.splice(0, v.length, 'spoilt'); return; }
  for (const k of Object.keys(v)) { spoil(v[k], seen); try { v[k] = 'spoilt'; } catch { /* only to be read */ } }
}
/** A certificate that signs itself and is valid until then. */
function briefly(until) {
  const tlv = (tag, ...parts) => { const b = Buffer.concat(parts), n = b.length; return Buffer.concat([Buffer.from(n < 128 ? [tag, n] : [tag, 0x82, n >> 8, n & 255]), b]); }, hex = (s) => Buffer.from(s, 'hex');
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }), algorithm = hex('300a06082a8648ce3d040302'), time = (t) => tlv(0x17, Buffer.from(`${new Date(t).toISOString().replace(/[-:T]/g, '').slice(2, 14)}Z`));
  const name = tlv(0x30, tlv(0x31, tlv(0x30, hex('0603550403'), tlv(0x0c, Buffer.from('a.test')))));
  const tbs = tlv(0x30, hex('a003020102020101'), algorithm, name, tlv(0x30, time(until - 86400000), time(until)), name, publicKey.export({ format: 'der', type: 'spki' }), tlv(0xa3, tlv(0x30, tlv(0x30, hex('0603551d11'), tlv(4, tlv(0x30, tlv(0x82, Buffer.from('a.test'))))))));
  return { key: privateKey.export({ format: 'pem', type: 'pkcs8' }), cert: `-----BEGIN CERTIFICATE-----\n${tlv(0x30, tbs, algorithm, tlv(3, Buffer.alloc(1), crypto.sign('sha256', tbs, privateKey))).toString('base64')}\n-----END CERTIFICATE-----\n` };
}
(async () => {
  const server = tls.createServer({ key, cert }, (s) => s.on('error', () => {})).on('tlsClientError', () => {}).listen(0, '127.0.0.1');
  await once(server, 'listening');
  ({ port } = server.address());

  // who is trusted, revoked and meant is for each connection to say
  const other = read('rsa.pem');
  for (let i = 0; i < 3; i++) {
    assert.strictEqual(await verdict({ ca }), 'fine');
    assert.strictEqual(await verdict({ ca: other }), 'UNABLE_TO_VERIFY_LEAF_SIGNATURE');
    assert.strictEqual(await verdict({ ca: lists.signer, crl: lists.revoked }), 'CERT_REVOKED');
    assert.strictEqual(await verdict({ ca: lists.signer, crl: lists.none }), 'fine');
    assert.strictEqual(await verdict({ ca: ca.toString() }), 'fine');
    assert.strictEqual(await verdict({ ca, servername: 'b.test' }), 'ERR_TLS_CERT_ALTNAME_INVALID');
    assert.strictEqual(await verdict({ ca, ciphers: `${tls.DEFAULT_CIPHERS}:@SECLEVEL=5` }).catch((e) => e.code), 'ERR_SSL_NO_SUITABLE_KEY_SHARE');
  }

  // what a program does with a certificate
  let first;
  for (let i = 0; i < 3; i++) {
    assert.strictEqual(await verdict({ ca }, (s) => {
      const x = s.getPeerX509Certificate(), all = [s.getPeerCertificate(true), s.getPeerCertificate(), s.getPeerX509Certificate().toLegacyObject(), x.raw, x.keyUsage, x.publicKey.export({ format: 'der', type: 'spki' }), x.publicKey.export({ format: 'jwk' }), s.getSession()];
      const text = JSON.stringify([all[0].raw, all[0].pubkey, all[0].fingerprint256, all[0].issuerCertificate?.raw, all[0].ext_key_usage, x.toString(), x.publicKey.export({ format: 'pem', type: 'spki' }), x.subjectAltName]);
      first ??= text;
      assert.strictEqual(text, first);
      for (const v of all) spoil(v);
    }), 'fine');
  }
  // a text that is changed in place is another text
  const mine = Buffer.from(ca);
  assert.strictEqual(await verdict({ ca: mine }), 'fine');
  mine.set(Buffer.from('-----BEGIN NOTHING'));
  assert.strictEqual(await verdict({ ca: mine }), 'UNABLE_TO_VERIFY_LEAF_SIGNATURE');
  // a certificate with one bit changed is not taken for the one it was, though its parts are
  const der = new crypto.X509Certificate(cert).raw;
  der[der.length - 1] ^= 1;
  const bad = `-----BEGIN CERTIFICATE-----\n${der.toString('base64')}\n-----END CERTIFICATE-----\n`;
  const forged = tls.createServer({ key, cert: bad }, (s) => s.on('error', () => {})).on('tlsClientError', () => {}).listen(0, '127.0.0.1');
  await once(forged, 'listening');
  const { port: good } = server.address();
  for (let i = 0; i < 2; i++) {
    ({ port } = forged.address());
    assert.strictEqual(await verdict({ ca }), 'CERT_SIGNATURE_FAILURE');
    port = good;
    assert.strictEqual(await verdict({ ca }), 'fine');
  }
  // nor does it stay valid for ever
  const until = Math.floor(Date.now() / 1000) * 1000 + 3000, brief = briefly(until), passing = tls.createServer({ key: brief.key, cert: brief.cert }, (c) => c.on('error', () => {})).on('tlsClientError', () => {}).listen(0, '127.0.0.1');
  await once(passing, 'listening');
  ({ port } = passing.address());
  for (let i = 0; i < 2; i++) assert.strictEqual(await verdict({ ca: brief.cert }), 'fine');
  await new Promise((resolve) => { setTimeout(resolve, until + 1100 - Date.now()); });
  for (let i = 0; i < 2; i++) assert.strictEqual(await verdict({ ca: brief.cert }), 'CERT_HAS_EXPIRED');
  passing.close();
  forged.close();
  server.close();
  console.log('ok');
})();
