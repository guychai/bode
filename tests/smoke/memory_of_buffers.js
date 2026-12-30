'use strict';
// Which buffers have memory of their own, and which a part of the pool.
const assert = require('node:assert');
const own = (b) => b.byteOffset === 0 && b.buffer.byteLength === b.length;
assert.deepStrictEqual([Buffer.of(1, 2, 3), Buffer.alloc(3), Buffer.allocUnsafeSlow(3), Buffer.from(new Uint8Array(3).buffer)].map(own), [true, true, true, true]);
assert.deepStrictEqual([Buffer.from('abc'), Buffer.from([1, 2, 3]), Buffer.allocUnsafe(3), Buffer.concat([Buffer.of(1), Buffer.of(2)])].map(own), [false, false, false, false]);

const module_ = require('node:module');
assert.throws(() => module_.enableCompileCache(5), { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'cacheDir should be a string' });
console.log('ok');
