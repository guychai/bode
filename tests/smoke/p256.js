'use strict';
// The curve P-256, which has code of its own: known answers, numbers at the edges, and that everything fits together whether tables are there or not. Node runs this file the same.
const assert = require('assert');
const crypto = require('crypto');

const P = 2n ** 256n - 2n ** 224n + 2n ** 192n + 2n ** 96n - 1n, N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const B = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn;
const G = [0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296n, 0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5n];
const bytes = (n) => Buffer.from(n.toString(16).padStart(64, '0'), 'hex'), num = (b) => BigInt(`0x${b.toString('hex')}`);
const mod = (a, m) => ((a % m) + m) % m;
function inverse(a, m) {
  let [r, s, x, y] = [mod(a, m), m, 1n, 0n];
  while (r > 1n) { const q = r / s; [r, s, x, y] = [s, r - q * s, y, x - q * y]; if (s === 0n) break; }
  return mod(x, m);
}
function add(p, q) {
  if (p === null) return q;
  if (q === null) return p;
  if (p[0] === q[0] && mod(p[1] + q[1], P) === 0n) return null;
  const l = p[0] === q[0] ? mod((3n * p[0] * p[0] - 3n) * inverse(2n * p[1], P), P) : mod((q[1] - p[1]) * inverse(q[0] - p[0], P), P);
  const x = mod(l * l - p[0] - q[0], P);
  return [x, mod(l * (p[0] - x) - p[1], P)];
}
function times(k, p) { let r = null; for (; k > 0n; k >>= 1n) { if (k & 1n) r = add(r, p); p = add(p, p); } return r; }
const point = ([x, y]) => Buffer.concat([Buffer.from([4]), bytes(x), bytes(y)]);
const publicKey = ([x, y]) => crypto.createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: bytes(x).toString('base64url'), y: bytes(y).toString('base64url') } });
function own(d) { const e = crypto.createECDH('prime256v1'); e.setPrivateKey(bytes(d)); return e; }
const verify = (key, digest, r, s) => crypto.verify(null, digest, { key, dsaEncoding: 'ieee-p1363' }, Buffer.concat([bytes(r), bytes(s)]));

// multiples of the base point, and of others: small ones, those around the order and its half, and long runs of the same bits
const other = times(0x123456789abcdefn, G);
const scalars = [1n, 2n, 3n, 15n, 16n, 17n, 31n, 32n, 255n, 256n, N - 1n, N - 2n, N - 16n, (N - 1n) / 2n, (N + 1n) / 2n, 2n ** 255n, 2n ** 128n - 1n, 2n ** 192n, 0xf0f0f0f0f0f0f0f0n << 190n, 1n << 252n];
for (let i = 0; i < 10; i++) scalars.push(num(crypto.randomBytes(32)) % (N - 1n) + 1n);
for (const k of scalars) {
  assert.ok(own(k).getPublicKey().equals(point(times(k, G))), `${k} G`);
  assert.ok(own(k).computeSecret(point(other)).equals(bytes(times(k, other)[0])), `${k} P`);
}

// what is no private number, and no point
for (const d of [0n, N, N + 1n, 2n ** 256n - 1n]) assert.throws(() => own(d), { code: 'ERR_CRYPTO_INVALID_KEYTYPE' }, `${d}`);
const [x, y] = other;
for (const bad of [[x, mod(y + 1n, P)], [0n, 0n], [P, y], [x, P], [2n ** 256n - 1n, 1n]]) assert.throws(() => own(5n).computeSecret(point(bad)), { code: 'ERR_CRYPTO_ECDH_INVALID_PUBLIC_KEY' });
assert.throws(() => publicKey([x, mod(y + 1n, P)]));
assert.strictEqual(mod(y * y - x * x * x + 3n * x - B, P), 0n);

// signatures that are made here from numbers with a purpose: where the sum of two points is the double of one, or nothing at all
const sha = (text) => crypto.createHash('sha256').update(text).digest();
for (const [d, k] of [[1n, 1n], [1n, 2n], [2n, 1n], [N - 1n, 1n], [N - 1n, N - 1n], [7n, 0x1234567n], [scalars.at(-1), scalars.at(-2)]]) {
  const digest = sha(`${d} ${k}`), z = num(digest), r = times(k, G)[0] % N, s = mod((z + r * d) * inverse(k, N), N), key = publicKey(times(d, G));
  assert.strictEqual(verify(key, digest, r, s), false); // the digest is hashed once more
  const hashed = num(sha(digest)), t = mod((hashed + r * d) * inverse(k, N), N);
  assert.strictEqual(verify(key, digest, r, t), true, `${d} ${k}`);
  assert.strictEqual(verify(key, digest, r, N - t), true); // as good, by the standard
  for (const [a, b] of [[0n, t], [r, 0n], [N, t], [r, N], [r + 1n, t], [r, t + 1n], [2n ** 256n - 1n, t]]) assert.strictEqual(verify(key, digest, a, b), false);
}

// many times, so that tables are made on the way
const { privateKey, publicKey: open } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
for (let i = 0; i < 40; i++) {
  const text = crypto.randomBytes(i), hash = ['sha1', 'sha256', 'sha512'][i % 3], signature = crypto.sign(hash, text, privateKey);
  assert.strictEqual(crypto.verify(hash, text, open, signature), true);
  assert.strictEqual(crypto.verify(hash, Buffer.concat([text, Buffer.from('x')]), open, signature), false);
}
// and on other threads
let left = 20;
for (let i = 0; i < 20; i++) {
  crypto.sign('sha256', Buffer.from([i]), privateKey, (err, signature) => {
    assert.ifError(err);
    crypto.verify('sha256', Buffer.from([i]), open, signature, (err, good) => { assert.ifError(err); assert.strictEqual(good, true); if (--left === 0) console.log('ok'); });
  });
}
