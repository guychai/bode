// One unit of AES-XTS has 2 ** 20 blocks at most (IEEE 1619): OpenSSL, and so Node, takes no more at once.
'use strict';
const assert = require('assert'), crypto = require('crypto');
const most = 2 ** 24, iv = Buffer.alloc(16);
for (const [name, size] of [['aes-128-xts', 32], ['aes-256-xts', 64]]) for (const make of ['createCipheriv', 'createDecipheriv']) {
  const key = Uint8Array.from({ length: size }, (_, i) => i), start = () => crypto[make](name, key, iv);
  assert.strictEqual(start().update(Buffer.alloc(most)).length, most);
  const over = start();
  assert.throws(() => over.update(Buffer.alloc(most + 1)), /^Error: Trying to add data in unsupported state$/);
  assert.strictEqual(over.update(Buffer.alloc(16)).length, 16);
}
