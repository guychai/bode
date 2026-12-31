'use strict';
// Powers with long exponents modulo numbers of 16, 24 and 32 words, for which processors with 52-bit multiplication have code of their own, against BigInt.
const assert = require('assert'), crypto = require('crypto');
const big = (b) => BigInt(`0x${b.toString('hex')}`), bytes = (v, n) => Buffer.from(v.toString(16).padStart(2 * n, '0'), 'hex');
function power(x, e, n) { let r = 1n; for (x %= n; e > 0n; e >>= 1n, x = x * x % n) if (e & 1n) r = r * x % n; return r; }
/** Pieces of 13 bits, which are random, all zeros or all ones: two borders of words of 64 and of 52 bits are never alike. */
function number(size, kind) {
  if (kind === 0) return crypto.randomBytes(size);
  let v = 0n;
  for (let i = 0; i < size * 8; i += 13) { const x = crypto.randomInt(kind === 1 ? 2 : 3); v = v << 13n | (x === 0 ? 0n : x === 1 ? 8191n : BigInt(crypto.randomInt(8192))); }
  return bytes(v & (1n << BigInt(size * 8)) - 1n, size);
}
let checked = 0;
for (const words of [16, 24, 32]) for (let kind = 0; kind < 4; kind++) {
  const size = 8 * words, p = kind === 3 ? Buffer.alloc(size, 255) : number(size, kind);
  p[0] |= 0x80;
  p[size - 1] |= 1;
  const n = big(p);
  for (const x of [bytes(n - 2n, size), number(size, 1), number(size, 2), bytes(3n, size), bytes(n >> 1n, size)]) {
    const base = big(x) % n, e = kind === 3 ? Buffer.alloc(56, 255) : number(words === 16 ? size : 40, kind);
    if (base < 2n) continue;
    e[0] |= 1;
    const dh = crypto.createDiffieHellman(p, 2);
    dh.setPrivateKey(e);
    const wanted = power(base, big(e), n);
    let got;
    try { got = dh.computeSecret(bytes(base, size)); } catch (error) {
      // (no prime is asked for here, so that a secret can be one of those that are refused)
      if (wanted < 2n || wanted === n - 1n) assert.strictEqual(error.code, 'ERR_CRYPTO_OPERATION_FAILED'); else assert.strictEqual(error.code, 'ERR_CRYPTO_INVALID_KEYLEN');
      continue;
    }
    checked++;
    assert.strictEqual(big(got), wanted, `${words} words, kind ${kind}, modulus ${n.toString(16)}, base ${base.toString(16)}, exponent ${e.toString('hex')}`);
  }
}
assert(checked > 40, String(checked));
console.log('ok');
