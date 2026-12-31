'use strict';
// ML-KEM: the public keys of many seeds, what they close and open, and what damaged ciphertexts open to. The hash is that of Node.
const assert = require('assert'), crypto = require('crypto');
const all = crypto.createHash('sha256');
for (const [name, id] of [['ml-kem-512', 1], ['ml-kem-768', 2], ['ml-kem-1024', 3]]) for (let i = 0; i < 200; i++) {
  const seed = crypto.createHash('shake256', { outputLength: 64 }).update(`${name} ${i}`).digest();
  const key = crypto.createPrivateKey({ key: Buffer.concat([Buffer.from([0x30, 0x54, 2, 1, 0, 0x30, 0x0b, 6, 9, 0x60, 0x86, 0x48, 1, 0x65, 3, 4, 4, id, 4, 0x42, 0x80, 0x40]), seed]), format: 'der', type: 'pkcs8' });
  const open = crypto.createPublicKey(key);
  all.update(open.export({ type: 'spki', format: 'der' }));
  const { sharedKey, ciphertext } = crypto.encapsulate(open);
  assert.deepStrictEqual(crypto.decapsulate(key, ciphertext), sharedKey, `${name} ${i}`);
  ciphertext[i * 7 % ciphertext.length] ^= 1 << i % 8;
  assert.notDeepStrictEqual(crypto.decapsulate(key, ciphertext), sharedKey);
  // the same bytes for all, which nobody made with the key
  all.update(crypto.decapsulate(key, Buffer.alloc(ciphertext.length, i)));
}
assert.strictEqual(all.digest('hex'), '21df30f0dd124768cce44b4256472f3453c733cb058899516d852752faad1685');
console.log('ok');
