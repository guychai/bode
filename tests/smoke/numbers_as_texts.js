// x.toString(radix) of whole numbers, which machine code does itself, against the digits worked out by hand.
'use strict';
const assert = require('assert');
const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz';
function byHand(x, base) {
  if (x === 0) return '0';
  let s = '', n = Math.abs(x);
  while (n > 0) { s = DIGITS[n % base] + s; n = Math.floor(n / base); }
  return x < 0 ? '-' + s : s;
}
const some = [0, 1, 7, 9, 10, 11, 15, 16, 35, 36, 37, 255, 256, 1023, 65535, 2 ** 31 - 1, 2 ** 31, 2 ** 32, 2 ** 32 + 5, 2 ** 52, Number.MAX_SAFE_INTEGER];
const all = some.concat(some.map((x) => -x));
const by2 = (x) => x.toString(2), by8 = (x) => x.toString(8), by16 = (x) => x.toString(16), by36 = (x) => x.toString(36), by10 = (x) => x.toString(10);
const plain = (x) => x.toString();
for (let round = 0; round < 400; round++) {
  for (const x of all) {
    assert.strictEqual(by2(x), byHand(x, 2));
    assert.strictEqual(by8(x), byHand(x, 8));
    assert.strictEqual(by16(x), byHand(x, 16));
    assert.strictEqual(by36(x), byHand(x, 36));
    assert.strictEqual(by10(x), byHand(x, 10));
    assert.strictEqual(plain(x), byHand(x, 10));
  }
}
// as keys and joined, where a text of one unit is looked up
const seen = {};
for (let i = 0; i < 4000; i++) seen[by16(i & 15)] = (seen[by16(i & 15)] || 0) + 1;
assert.strictEqual(Object.keys(seen).join(''), '0123456789abcdef');
let hex = '';
for (let i = 0; i < 256; i++) hex += by16(i).padStart(2, '0');
assert.strictEqual(hex, Buffer.from(Array.from({ length: 256 }, (_, i) => i)).toString('hex'));
// others than whole numbers, after the code is made
assert.strictEqual(by16(0.5), '0.8');
assert.strictEqual(by16(-255.75), '-ff.c');
assert.strictEqual(by16(NaN), 'NaN');
assert.strictEqual(by2(-Infinity), '-Infinity');
assert.strictEqual(by16(2 ** 60), '1000000000000000');
assert.strictEqual(by16(255n), 'ff');
assert.strictEqual(by16({ toString: (b) => 'own ' + b }), 'own 16');
assert.throws(() => (1).toString(1), RangeError);
assert.throws(() => (1).toString(37), RangeError);
for (let i = 0; i < 300; i++) assert.throws(() => (i).toString(1), RangeError);
console.log('ok');
