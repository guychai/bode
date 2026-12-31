'use strict';
// Powers modulo long numbers, by the code for lengths of 16 words and more and by the one for others, against BigInt; and RSA with keys of these lengths.
const assert = require('assert'), crypto = require('crypto');
const big = (b) => BigInt(`0x${b.toString('hex')}`), bytes = (v, n) => Buffer.from(v.toString(16).padStart(2 * n, '0'), 'hex');
function power(x, e, n) { let r = 1n; for (x %= n; e > 0n; e >>= 1n, x = x * x % n) if (e & 1n) r = r * x % n; return r; }
/** Words that are random, or often all zeros or all ones, where carries go furthest. */
function number(size, kind) {
  const b = crypto.randomBytes(size);
  if (kind > 0) for (let i = 0; i < size; i += 8) { const x = crypto.randomInt(kind === 1 ? 2 : 4); if (x < 2) b.fill(x === 0 ? 0 : 255, i, i + 8); }
  return b;
}
{
  // Keys of others that tell nothing: 0, 1 and p - 1 are refused as such.
  const p = number(64, 0), dh = (p[0] |= 0x80, p[63] |= 1, crypto.createDiffieHellman(p, 2));
  dh.setPrivateKey(bytes(12345n, 8));
  for (const [key, message] of [[0n, /too small/], [1n, /too small/], [big(p) - 1n, /too large/]]) assert.throws(() => dh.computeSecret(bytes(key, 64)), { code: 'ERR_CRYPTO_INVALID_KEYLEN', message });
}
for (const words of [8, 11, 12, 16, 17, 24, 32, 40, 48, 64]) for (let kind = 0; kind < 3; kind++) {
  const size = 8 * words, p = number(size, kind);
  p[0] |= 0x80;
  p[size - 1] |= 1;
  const n = big(p);
  for (const x of [number(size, 2), bytes(n - 2n, size), number(size, 1)]) {
    const base = big(x) % n, e = number(words > 32 ? 8 : 24, kind);
    // (nor n - 1, which is refused as a key that is too large before anything is computed: see above)
    if (base < 2n || base === n - 1n) continue;
    e[0] |= 1;
    const dh = crypto.createDiffieHellman(p, 2);
    dh.setPrivateKey(e);
    const wanted = power(base, big(e), n);
    let got;
    try { got = dh.computeSecret(bytes(base, size)); } catch (error) {
      // (no prime is asked for here, so that a secret can be one of those that are refused, as they tell nothing)
      if (wanted < 2n || wanted === n - 1n) assert.strictEqual(error.code, 'ERR_CRYPTO_OPERATION_FAILED'); else assert.strictEqual(error.code, 'ERR_CRYPTO_INVALID_KEYLEN');
      continue;
    }
    assert.strictEqual(big(got), wanted, `${words} words`);
  }
}
for (const bits of [1024, 1536, 2048, 2056, 3072, 4096]) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: bits }), jwk = privateKey.export({ format: 'jwk' });
  const n = big(Buffer.from(jwk.n, 'base64url')), d = big(Buffer.from(jwk.d, 'base64url')), key = { key: privateKey, padding: crypto.constants.RSA_NO_PADDING };
  for (const m of [0n, 1n, n - 1n, n >> 1n, big(crypto.randomBytes(bits / 8 - 1))]) {
    const out = crypto.privateEncrypt(key, bytes(m, bits / 8));
    assert.strictEqual(big(crypto.publicDecrypt({ ...key, key: publicKey }, out)), m);
    if (bits <= 2048) assert.strictEqual(big(out), power(m, d, n));
  }
  assert.throws(() => crypto.privateEncrypt(key, bytes(n, bits / 8)), /data too large for modulus/);
  const signature = crypto.sign('sha256', 'text', privateKey);
  assert.ok(crypto.verify('sha256', 'text', publicKey, signature));
}
console.log('ok');
