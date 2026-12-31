'use strict';
// Digests as text in hexadecimal are made without a buffer: they are those of the buffer, with every length of input
// around the ends of blocks, and what comes after the digest goes on as before.
const crypto = require('crypto'), assert = require('assert');
for (const name of ['md5', 'sha1', 'sha224', 'sha256', 'sha384', 'sha512', 'sha512-224', 'sha512-256', 'ripemd160', 'sha3-256', 'blake2b512', 'blake2s256', 'sm3', 'md5-sha1']) {
  if (!crypto.getHashes().includes(name)) continue;
  let all = '';
  for (let n = 0; n < 300; n++) {
    const bytes = Buffer.alloc(n, n), hash = crypto.createHash(name).update(bytes.subarray(0, n >> 1)).update(bytes.subarray(n >> 1));
    const text = hash.copy().digest('hex');
    assert.strictEqual(hash.digest().toString('hex'), text);
    assert.strictEqual(crypto.hash(name, bytes), text);
    assert.strictEqual(crypto.hash(name, bytes, 'buffer').toString('hex'), text);
    assert.strictEqual(crypto.createHmac(name, 'key').update(bytes).digest('hex'), crypto.createHmac(name, 'key').update(bytes).digest().toString('hex'));
    all += text;
  }
  console.log(name, crypto.hash(name, all));
}
const ended = crypto.createHash('md5').update('abc');
console.log(ended.digest('hex'));
assert.throws(() => ended.digest('hex'), { code: 'ERR_CRYPTO_HASH_FINALIZED' });
assert.throws(() => ended.update('d'), { code: 'ERR_CRYPTO_HASH_FINALIZED' });
const hmac = crypto.createHmac('md5', 'k').update('abc');
console.log(hmac.digest('hex'), JSON.stringify(hmac.digest('hex')));
const stream = crypto.createHash('sha1').update('abc');
stream.digest('hex');
stream.on('data', (d) => console.log('data', d.toString('hex'))).on('error', (e) => console.log('error', e.code));
stream.end();
console.log(crypto.createHash('shake128', { outputLength: 5 }).update('a').digest('hex'), crypto.hash('shake256', 'a', { outputLength: 7 }));
