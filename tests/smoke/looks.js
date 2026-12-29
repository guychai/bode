// Loops over what a call has just given: machine code finds out within the loop what that is, and what comes later may be something else.
'use strict';
const assert = require('node:assert');
const make = [
  (n) => Uint8Array.from({ length: n }, (_, i) => i), (n) => Float64Array.from({ length: n }, (_, i) => i + 0.5), (n) => Array.from({ length: n }, (_, i) => i),
  (n) => Array.from({ length: n }, (_, i) => `${i}`), (n) => 'x'.repeat(n), (n) => ({ length: n, 0: 1, 1: 2 }), (n) => Array.from({ length: n }, (_, i) => (i % 3 ? i : undefined)),
];
function sum(k, n) { const a = make[k](n); let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; }
function plain(k, n) { const a = make[k](n); let s = 0; for (const key of Array(a.length).keys()) s = Reflect.apply((x, y) => x + y, null, [s, a[key]]); return s; }
const swap = (n) => { let a = 1, b = 2.5; for (let i = 0; i < n; i++) [a, b] = [b, a]; return a * 10 + b; };
const parts = (list, n) => { let s = 0; for (let i = 0; i < n; i++) { const [a, b] = list(i); s += a + b; } return s; };
const inner = (n) => { let s = 0; for (let i = 0; i < n; i++) { const o = JSON.parse(`{"a":${i},"b":[${i},1]}`); for (let j = 0; j < o.b.length; j++) s += o.b[j] * o.a; } return s; };
const awaited = async (list) => { let s = 0; for (let i = 0; i < list.length; i++) s += await list[i]; return s; };
(async () => {
  for (let round = 0; round < 40; round++) {
    for (let k = 0; k < make.length; k++) { const n = 1 + (round * 7 + k) % 60; assert.strictEqual(sum(k, n), plain(k, n), `${k}, ${n}`); }
    assert.strictEqual(swap(1000 + round), round % 2 ? 26 : 12.5);
    assert.strictEqual(parts(round < 30 ? (i) => [i, 1] : (i) => new Set([i, 1.5]), 101), round < 30 ? 5151 : 5050 + 151.5 - (1.5 * 0));
    assert.strictEqual(inner(20), 2470 + 190);
    assert.strictEqual(await awaited([1, 2, Promise.resolve(3), 0.5]), 6.5);
    assert.strictEqual(await awaited(round % 5 ? [1, 2] : ['a', 2, null]), round % 5 ? 3 : '0a2null');
    if (round % 10 === 9) globalThis.gc?.();
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
