// Signatures, keys and certificates have one encoding: what has bits left over, or a frame of PEM that is not as OpenSSL wants it, is refused.
'use strict';
const assert = require('assert'), crypto = require('crypto');
const der = (tag, ...parts) => {
  const body = Buffer.concat(parts.map((p) => (typeof p === 'string' ? Buffer.from(p, 'hex') : p))), n = body.length;
  return Buffer.concat([Buffer.from(n < 128 ? [tag, n] : n < 256 ? [tag, 0x81, n] : [tag, 0x82, n >> 8, n & 255]), body]);
};
const name = der(0x30, der(0x31, der(0x30, '0603550403', der(0x0c, Buffer.from('test')))));
const time = (s) => der(0x17, Buffer.from(s));
const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const spki = publicKey.export({ type: 'spki', format: 'der' });
const algorithm = der(0x30, '06082a8648ce3d040302'), other = der(0x30, '06082a8648ce3d040303');
const tbs = der(0x30, der(0xa0, '020102'), '020101', algorithm, name, der(0x30, time('260101000000Z'), time('360101000000Z')), name, spki);
const signature = crypto.sign('sha256', tbs, privateKey);
const cert = (outer = algorithm, unused = '00', sig = signature) => der(0x30, tbs, outer, der(0x03, unused, sig));
const verified = (d) => new crypto.X509Certificate(d).verify(publicKey);
assert.strictEqual(verified(cert()), true);
assert.strictEqual(new crypto.X509Certificate(cert()).checkIssued(new crypto.X509Certificate(cert())), true);
// the algorithm outside is not signed: it has to be the one inside
assert.strictEqual(verified(cert(other)), false);
for (const unused of ['01', '03', '07']) assert.strictEqual(verified(cert(algorithm, unused)), false, unused);
for (const bad of [der(0x30, tbs, algorithm), der(0x30, algorithm, tbs, der(0x03, '00', signature)), Buffer.concat([cert().subarray(0, -1)])]) assert.throws(() => new crypto.X509Certificate(bad));
{ // a public key with bits left over
  const at = spki.length - 66, copy = Buffer.from(spki);
  assert.strictEqual(copy[at], 0);
  copy[at] = 1;
  assert.throws(() => crypto.createPublicKey({ key: copy, format: 'der', type: 'spki' }));
}

const pem = publicKey.export({ type: 'spki', format: 'pem' }), ok = (t) => { try { return crypto.createPublicKey(t).equals(publicKey); } catch { return false; } };
const [begin, ...rest] = pem.trimEnd().split('\n'), end = rest.pop();
for (const [text, want] of [[pem, true], [`text before\n${pem}text behind`, true], [pem.replaceAll('\n', '\r\n'), true], [` ${pem}`, false], [pem.replaceAll('\n', ''), false],
  [[begin, ...rest].join('\n'), false], [[begin, ...rest, end.replace('PUBLIC', 'PRIVATE')].join('\n'), false], [`${begin} x\n${rest.join('\n')}\n${end}\n`, false]]) assert.strictEqual(ok(text), want, JSON.stringify(text));
{ // looking for the frame takes time in proportion to the text
  const t = performance.now();
  assert.strictEqual(ok('-----BEGIN '.repeat(200000)), false);
  assert.ok(performance.now() - t < 5000);
}

{ // SM3 has a name of its own in signatures by RSA
  const { publicKey: p, privateKey: k } = crypto.generateKeyPairSync('rsa', { modulusLength: 1024 });
  const raw = crypto.publicDecrypt(p, crypto.sign('sm3', Buffer.from('a'), k));
  assert.strictEqual(raw.subarray(0, -32).toString('hex'), '3030300c06082a811ccf550183780500'.padEnd(32, '0') + '0420');
  assert.strictEqual(raw.subarray(-32).toString('hex'), crypto.hash('sm3', 'a'));
}
