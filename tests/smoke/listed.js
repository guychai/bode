// Array-like objects with a length that no list can have: refused at once, not after gigabytes of `undefined`.
'use strict';
const assert = require('assert');

const refused = { name: 'RangeError', message: 'Invalid array length' };
for (const length of [2 ** 27 + 1, 1e9, 2 ** 32, 2 ** 53, Infinity]) {
  const like = { length, get 0() { throw new Error('asked'); } };
  assert.throws(() => Reflect.apply(Math.max, null, like), refused);
  assert.throws(() => Math.max.apply(null, like), refused);
  assert.throws(() => Reflect.construct(Array, like), refused);
  assert.throws(() => Reflect.ownKeys(new Proxy({}, { ownKeys: () => like })), refused);
}
assert.throws(() => Reflect.apply(Math.max, null, { length: 2 ** 27, get 0() { throw new Error('asked'); } }), { message: 'asked' });
assert.strictEqual(Reflect.apply(Math.max, null, { length: 2, 0: 5, 1: 7 }), 7);
