// Integers of 32 bits without a sign in loops, as hash functions have them: right, and without leaving machine code all the time.
'use strict';
const assert = require('assert');

/** SHA-256 as programs write it, against the built-in one. */
const K = [], primes = []; for (let n = 2; primes.length < 64; n++) if (primes.every((p) => n % p)) primes.push(n);
for (const p of primes) K.push(Math.floor((Math.cbrt(p) % 1) * 4294967296));
function sha256(bytes) {
  const h = primes.slice(0, 8).map((p) => Math.floor((Math.sqrt(p) % 1) * 4294967296)), w = new Array(64), n = bytes.length, all = new Uint8Array(((n + 72) >> 6) << 6);
  all.set(bytes); all[n] = 0x80; new DataView(all.buffer).setUint32(all.length - 4, n * 8);
  for (let at = 0; at < all.length; at += 64) {
    for (let i = 0; i < 16; i++) w[i] = ((all[at + i * 4] << 24) | (all[at + i * 4 + 1] << 16) | (all[at + i * 4 + 2] << 8) | all[at + i * 4 + 3]) >>> 0;
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15], y = w[i - 2];
      w[i] = (w[i - 16] + ((x >>> 7 | x << 25) ^ (x >>> 18 | x << 14) ^ x >>> 3) + w[i - 7] + ((y >>> 17 | y << 15) ^ (y >>> 19 | y << 13) ^ y >>> 10)) >>> 0;
    }
    let [a, b, c, d, e, f, g, k] = h;
    for (let i = 0; i < 64; i++) {
      const t = k + ((e >>> 6 | e << 26) ^ (e >>> 11 | e << 21) ^ (e >>> 25 | e << 7)) + ((e & f) ^ (~e & g)) + K[i] + w[i];
      const u = ((a >>> 2 | a << 30) ^ (a >>> 13 | a << 19) ^ (a >>> 22 | a << 10)) + ((a & b) ^ (a & c) ^ (b & c));
      k = g; g = f; f = e; e = (d + t) >>> 0; d = c; c = b; b = a; a = (t + u) >>> 0;
    }
    [a, b, c, d, e, f, g, k].forEach((x, i) => { h[i] = (h[i] + x) >>> 0; });
  }
  return h.map((x) => x.toString(16).padStart(8, '0')).join('');
}
for (let i = 0; i < 300; i++) {
  const text = Buffer.from('bode'.repeat(i));
  assert.strictEqual(sha256(text), require('crypto').createHash('sha256').update(text).digest('hex'));
}

// such a variable may also get something else on the way
function mixed(n, odd) {
  let a = 1, b = 4000000000, seen = [];
  for (let i = 0; i < n; i++) {
    b = a;
    a = (a * 5 + 3000000000) >>> 0;
    if (i === odd) a = [-1, -0, 0.5, NaN, 'x', undefined, 2 ** 40, -(2 ** 40), 2 ** 53, null][i % 10];
    if (i > n - 4 || i === odd || i === odd + 1) seen.push(Object.is(a, -0) ? '-0' : `${a}`, Object.is(b, -0) ? '-0' : `${b}`, b > a, b + a, b - a, a | 0);
  }
  return seen.join();
}
const slow = (n, odd) => new Function(`${mixed}\nreturn mixed(${n}, ${odd})`)();
for (let i = 0; i < 40; i++) assert.strictEqual(mixed(3000, 1000 + i), slow(3000, 1000 + i).toString());
const digest = require('crypto').createHash('sha1');
for (let i = 0; i < 40; i++) digest.update(mixed(2000, 1500 + i));
assert.strictEqual(digest.digest('hex'), '56d1537717766daa71ee1125d5ff849df603e0e5');
