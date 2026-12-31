// AES in counter mode and GCM: machine code takes 1, 8 or 16 blocks at once, depending on the length and on the processor. All lengths around these, in one piece and in
// several, and counters that run over, against what Node gave (a hash over all of it); and the same without machine code.
'use strict';
const { strictEqual, ok } = require('node:assert');
const crypto = require('node:crypto');
let seed = 1;
const bytes = (n) => { const b = Buffer.alloc(n); for (let i = 0; i < n; i++) { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; b[i] = seed >>> 16; } return b; };
const cut = (c, text, sizes) => { const out = []; for (let at = 0, i = 0; at < text.length; i++) { const n = sizes[i % sizes.length]; out.push(c.update(text.subarray(at, at + n))); at += n; } out.push(c.final()); return Buffer.concat(out); };
const lengths = [0, 1, 15, 16, 17, 31, 32, 33];
for (const n of [7, 8, 9, 15, 16, 17, 23, 24, 25, 31, 32, 33, 40, 48, 64, 100, 257, 1024]) lengths.push(16 * n - 1, 16 * n, 16 * n + 5);
const all = crypto.createHash('sha256');
for (const bits of [128, 192, 256]) {
  for (const n of lengths) {
    const key = bytes(bits / 8), text = bytes(n);
    // GCM counts in 32 bits, from 1 with a nonce of 12 bytes and from anywhere with another; CTR counts in 128
    for (const nonce of [bytes(12), bytes(20)]) {
      const aad = bytes(n % 300), name = `aes-${bits}-gcm`, c = crypto.createCipheriv(name, key, nonce).setAAD(aad), sealed = cut(c, text, [n || 1]), tag = c.getAuthTag();
      all.update(sealed).update(tag);
      for (const sizes of [[n || 1], [256, 1, 300], [5, 128, 16]]) {
        const d = crypto.createDecipheriv(name, key, nonce).setAAD(aad).setAuthTag(tag);
        ok(cut(d, sealed, sizes).equals(text), `${name}, ${n} bytes`);
        const again = crypto.createCipheriv(name, key, nonce).setAAD(aad);
        ok(cut(again, text, sizes).equals(sealed) && again.getAuthTag().equals(tag), `${name}, ${n} bytes in pieces`);
      }
    }
    for (const back of [0, 1, 5, 16, 17, 40]) {
      const iv = Buffer.alloc(16, 255);
      iv[3] = back; iv[15] = 255 - back;
      if (back === 5) iv.fill(7, 0, 12);
      const name = `aes-${bits}-ctr`, out = cut(crypto.createCipheriv(name, key, iv), text, [n || 1]);
      all.update(out);
      ok(cut(crypto.createDecipheriv(name, key, iv), out, [272, 3, 256]).equals(text), `${name}, ${n} bytes, ${back} before the end`);
    }
  }
}
const digest = all.digest('hex');
strictEqual(digest, 'fc4fe1e3703a227ab06efd1c75be73c775201500bc8c004c9529d602c4e0c125');
if (process.argv[2] === 'plain') { console.log(digest); return; }
// a counter of GCM that runs over in the middle of the blocks taken together: a nonce that is made for it is hard to find, so many are tried
{
  const key = bytes(16), zero = Buffer.alloc(16), block = crypto.createCipheriv('aes-128-ecb', key, null).setAutoPadding(false);
  const next = (b) => { const n = Buffer.from(b); n.writeUInt32BE((n.readUInt32BE(12) + 1) >>> 0, 12); return n; };
  // J0 = GHASH(nonce of 16 bytes, its length) can be solved for the nonce: ((nonce * H) + length) * H = J0. Multiplication is by the bits of GCM
  const big = (b) => BigInt(`0x${b.toString('hex')}`), R = 0xe1n << 120n;
  const times = (x, y) => { let z = 0n; for (let i = 127n; i >= 0n; i--) { if (x >> i & 1n) z ^= y; y = y & 1n ? (y >> 1n) ^ R : y >> 1n; } return z; };
  const h = big(block.update(zero));
  let inverse = 1n << 127n;
  for (let i = 0, square = h; i < 127; i++) { square = times(square, square); inverse = times(inverse, square); }
  strictEqual(times(inverse, h), 1n << 127n);
  for (const left of [0, 1, 2, 7, 8, 9, 15, 16, 17, 31, 40]) {
    const j0 = bytes(16);
    j0.writeUInt32BE(0xffffffff - left, 12);
    const nonce = Buffer.from(times(times(big(j0), inverse) ^ 128n, inverse).toString(16).padStart(32, '0'), 'hex'), out = crypto.createCipheriv('aes-128-gcm', key, nonce).update(Buffer.alloc(16 * 70));
    let at = j0;
    for (let i = 0; i < 70; i++) { at = next(at); ok(block.update(at).equals(out.subarray(16 * i, 16 * i + 16)), `block ${i}, ${left} before the end`); }
  }
}
const { status, stdout, stderr } = require('node:child_process').spawnSync(process.execPath, ['--jitless', __filename, 'plain'], { encoding: 'utf8' });
strictEqual(stdout.trim(), digest, stderr);
strictEqual(status, 0);
