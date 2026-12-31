// A Diffie-Hellman key that says how large its group is does not take public values from outside of it: with those of small order, somebody would learn the private key piece by piece.
// (Node has no use at all for such keys, of X9.42, in diffieHellman().)
'use strict';
const assert = require('assert'), c = require('crypto');
const q = 0xc64713057d9824939aafb3036153c6adb1739d052f6983f95b8712f27ef5255dn, p = 0x63238982becc1249cd57d981b0a9e356d8b9ce8297b4c1fcadc389793f7a92ae8000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000325998628aee9c79c36dd1d341bd0819a769bdc58b142955583002ddb8213c66e7bbn;
const pow = (b, e) => { let r = 1n; for (b %= p; e > 0n; e >>= 1n) { if (e & 1n) r = r * b % p; b = b * b % p; } return r; };
const buf = (n) => { const h = n.toString(16); return Buffer.from(h.length % 2 ? `0${h}` : h, 'hex'); };
const len = (n) => (n < 128 ? Buffer.from([n]) : n < 256 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 255]));
const tlv = (tag, ...parts) => { const b = Buffer.concat(parts); return Buffer.concat([Buffer.from([tag]), len(b.length), b]); };
const int = (n) => { const b = buf(n); return tlv(2, ...(b[0] & 128 ? [Buffer.from([0])] : []), b); };
const g = pow(2n, (p - 1n) / q);
const algorithm = tlv(0x30, tlv(6, Buffer.from('2a8648ce3e0201', 'hex')), tlv(0x30, int(p), int(g), int(q)));
const open = (y) => c.createPublicKey({ key: tlv(0x30, algorithm, tlv(3, Buffer.from([0]), int(y))), format: 'der', type: 'spki' });
const own = (x) => c.createPrivateKey({ key: tlv(0x30, int(0n), algorithm, tlv(4, int(x))), format: 'der', type: 'pkcs8' });
const x = 0x123456789abcdef0fedcba987654321n, z = 0xfedcba9876543210123456789abcdefn;
if (process.versions.bode) {
  const secret = c.diffieHellman({ privateKey: own(x), publicKey: open(pow(g, z)) });
  assert.ok(secret.equals(c.diffieHellman({ privateKey: own(z), publicKey: open(pow(g, x)) })));
  assert.strictEqual(BigInt(`0x${secret.toString('hex')}`), pow(g, x * z));
}
for (const order of [2n, 3n, 5n, 7n, 2n * q, 3n * q, p - 1n]) {
  let y = 1n;
  for (let h = 2n; y <= 1n || pow(y, q) === 1n; h++) y = pow(h, (p - 1n) / order);
  assert.throws(() => c.diffieHellman({ privateKey: own(x), publicKey: open(y) }), Error, `order ${order}`);
}
