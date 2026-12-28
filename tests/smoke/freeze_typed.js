// A typed array with elements cannot be frozen or sealed: that throws, but the properties it has besides them are frozen, as in Node. Prints "ok".
//   bode tests/smoke/freeze_typed.js
'use strict';
const assert = require('assert');
for (const [how, writable] of [['freeze', false], ['seal', true]]) for (const n of [0, 2]) {
  const u = new Uint8Array(n);
  u.k = 1;
  if (n === 0) Object[how](u); else assert.throws(() => Object[how](u), { name: 'TypeError', message: `Cannot ${how} array buffer views with elements` });
  assert.strictEqual(Object.isExtensible(u), false);
  assert.deepStrictEqual(Object.getOwnPropertyDescriptor(u, 'k'), { value: 1, writable, enumerable: true, configurable: false });
  if (n > 0) assert.deepStrictEqual(Object.getOwnPropertyDescriptor(u, 0), { value: 0, writable: true, enumerable: true, configurable: true });
}
console.log('ok');
