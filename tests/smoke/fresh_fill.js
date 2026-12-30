'use strict';
// (A file of its own: other uses of typed arrays before it change what is known of them.)
// `fill` of what was just made, in functions that meet one kind after another: converted as for any other array, or refused
const assert = require('assert');
{
  const join = (a) => a.join();
  for (const kinds of [[BigInt64Array, BigUint64Array], [Float16Array, BigInt64Array, BigUint64Array], [Int8Array, Float32Array, Uint8ClampedArray, Float16Array]]) for (const K of kinds) {
    for (const [text, from, to] of [['a.slice().fill(v, 1, 5)', 1, 5], ['a.subarray(1).fill(v)', 0, 5], ['a.slice(1, 5).fill(v, 1)', 1, 4]]) {
      const way = new Function('a', 'v', `return ${text}`);
      for (const v of [128, -3, 7]) {
        const big = K.name.startsWith('Big'), one = new K(1), a = new K(6);
        if (!big) one[0] = v;
        const n = text.includes('subarray') ? 5 : text.includes('(1') && !text.includes('()') ? 4 : 6, want = big ? 'TypeError' : join(Array.from({ length: n }, (_, k) => k >= from && k < to ? one[0] : 0)), got = new Set();
        for (let i = 0; i < 4000; i++) { let r; try { r = way(a, v).join(); } catch (e) { r = e.name; } got.add(r); }
        assert.deepStrictEqual([...got], [want], `${K.name} ${v} ${text}`);
      }
    }
  }
}
console.log('ok');
