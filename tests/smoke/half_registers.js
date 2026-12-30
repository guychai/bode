// Results of 32 bits are left in registers whose upper halves mean nothing. Here such numbers are let go right before an object is made, whose number comes in one of these
// registers: with BODE_JIT=check the program ended there, as the register still passed for a half; otherwise the function stayed with the interpreter.
'use strict';
const assert = require('assert');

// (another class at each call, so that the shared code makes the object; numbers that are read again afterwards, and others that are not)
const kinds = Array.from({ length: 6 }, (_, k) => class { constructor(v) { this.v = v; this.k = k; } });
function made(C, a, b) {
  const p = (a << 3) ^ b, q = (a + b) | 0, r = Math.imul(a, 0x9E3779B1) ^ p, s = (q << 7) | 1, t = (r >> 3) ^ s, u = (t + p) | 0;
  const one = new C((u ^ q) | 0), two = new C((p ^ r) + (s & t));
  return [one.v, one.k, two.v, two.k, p, r | 0, u].join();
}
function spread(C, list, a) { const h = (a << 5) - a | 0, g = h ^ (a >> 2), o = new C(...list, g | 0); return o.v + ':' + ((h ^ g) | 0) + o.k; }
function native(a, b) { const h = (a << 9) ^ b, g = (h + a) | 0, m = new Map([[h ^ g, 1]]), d = Math.max(g ^ b, h | 1); return [...m.keys(), d, g].join(); }
function truths(a, b, x) { const h = (a << 9) ^ b, g = Math.imul(h, 31) | 0, is = (h ^ g) === b, nan = isNaN(x), less = (g + h | 0) < a; return [is, nan, less, !is === less, h, g].join(); }

const ways = [
  (i) => made(kinds[i % 6], i * 7919, ~i), (i) => spread(kinds[i % 6], i & 1 ? [i] : [], i * 104729), (i) => native(i * 65537, -i), (i) => truths(i * 31, i, i & 1 ? NaN : i),
];
const { createHash } = require('crypto');
assert.deepStrictEqual(ways.map((way) => { const all = []; for (let i = 0; i < 6000; i++) all.push(way(i)); return createHash('sha256').update(all.join('|')).digest('hex').slice(0, 16); }), ['6ef90f8038a05e11', 'a64ce154b4a19e5a', 'ca7ecb6b5d0dcfc2', '6dd67474f7ebf04e']);

// More numbers alive than there are registers, and a remainder for which C is called: that puts a register aside which may be a half, and is one again afterwards.
const long = new Function('a', 'b', 'c', 'd', `let ${Array.from({ length: 26 }, (_, i) => `v${i} = (${'abcd'[i % 4]} + ${i * 7919}) | 0`).join(', ')};
  for (let r = 0; r < 20; r++) {
    ${Array.from({ length: 104 }, (_, i) => `v${i % 26} = (Math.imul(v${(i * 7 + 3) % 26}, ${i * 2 + 1}) ^ (v${(i * 5 + 1) % 26} >>> ${i % 31})) + v${(i * 11 + 2) % 26} | 0;`).join('\n    ')}
    if (r === a % 23) v3 = v3 + 0.5;
  }
  return [${Array.from({ length: 26 }, (_, i) => `v${i}`)}].join();`);
const all = [];
for (let i = 0; i < 400; i++) all.push(long(i, i * 3, -i, i ^ 77));
all.push(long(1.5, 2e9, NaN, '7'));
assert.strictEqual(createHash('sha256').update(all.join('|')).digest('hex').slice(0, 16), 'b725e6c0bfe536d7');
console.log('done');
