'use strict';
// charCodeAt is often asked for what is behind the end of a text: NaN, also from machine code, where it is a number like others.
const assert = require('node:assert');
const at = (s, i) => s.charCodeAt(i);
const sum = (s) => { let n = 0; for (let i = 0; i <= s.length; i++) { const c = s.charCodeAt(i); if (c > 127) n += 1000; else if (c === c) n += c; else n += 0.5; } return n; };
const digits = (s) => { let i = 0, n = 0, c; while ((c = s.charCodeAt(i++)) >= 48 && c <= 57) n = n * 10 + c - 48; return n; };
const typed = new Uint8Array(4), known = [1, 2, 3, 4];
for (let round = 0; round < 400; round++) {
  assert.deepStrictEqual([-1, 0, 1, 2, 3, 2 ** 31, 0.5, NaN, undefined].map((i) => at('aé', i)), [NaN, 97, 233, NaN, NaN, NaN, 97, 97, 97]);
  assert.strictEqual(sum('ab'), 195.5);
  assert.strictEqual(sum('aé\u{1F600}'), 3097.5);
  assert.strictEqual(sum(''), 0.5);
  assert.strictEqual(digits('123'), 123);
  assert.strictEqual(digits('12x'), 12);
  const c = 'a'.charCodeAt(round & 1);
  assert.strictEqual(c | 0, round & 1 ? 0 : 97);
  assert.strictEqual(`${c}`, round & 1 ? 'NaN' : '97');
  assert.strictEqual(known['\u0001'.charCodeAt(round & 1)], round & 1 ? undefined : 2);
  typed[0] = c; assert.strictEqual(typed[0], round & 1 ? 0 : 97);
  assert.strictEqual(c ? 1 : 0, round & 1 ? 0 : 1);
  assert.strictEqual(new Map([[NaN, 'none']]).get(c), round & 1 ? 'none' : undefined);
}
console.log('ok');
