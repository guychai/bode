// Results of 32 bits stay in registers whose upper halves mean nothing. Each of these reads such a result in another way right after it was made: as an index, in a comparison, as a
// double, in arithmetic of more than 32 bits, in calls, objects and closures, over a call, and out of a loop. What is expected is calculated with BigInts.
const assert = require('node:assert');
const wrap = (x) => Number(BigInt.asIntN(32, BigInt(x)));
const edges = [0, 1, -1, 2, 7, -7, 255, 32768, -32768, 65535, 65536, -65536, 2 ** 30, -(2 ** 30), 2 ** 31 - 1, -(2 ** 31), 0x55555555, -0x55555556];
const bits = { xor: (a, b) => Number(BigInt.asIntN(32, BigInt(a) ^ BigInt(b))), sum: (a, b) => wrap(a + b), less: (a, b) => wrap(a - b), left: (a) => wrap(BigInt(a) << 7n), not: (a) => -1 - a, times: (a, b) => wrap(BigInt(a) * BigInt(b)) };
const text = { xor: 'a ^ b', sum: '(a + b) | 0', less: '(a - b) | 0', left: 'a << 7', not: '~a', times: 'Math.imul(a, b)' };
/** What is done with the result `x`, and what that gives. */
const uses = {
  'x + 1': (x) => x + 1, 'x * 4096': (x) => (x === 0 ? 0 : x * 4096), 'x / 2': (x) => x / 2, 'x < a': (x, a) => x < a, 'x > 5': (x) => x > 5, 'x === b': (x, a, b) => x === b, '7 >= x': (x) => x <= 7,
  'x >>> 0': (x) => (x < 0 ? x + 2 ** 32 : x), 'x + a + b': (x, a, b) => x + a + b, 'x < 3e9': () => true, 'x - 0.5': (x) => x - 0.5, 'id(x)': (x) => x, 'big[x & 15]': (x) => (((x % 16) + 16) % 16) * 3,
  '(big[x] ?? -1)': (x) => (x >= 0 && x < 16 ? x * 3 : -1), '(words[x] ?? -1)': (x) => (x >= 0 && x < 16 ? x * 5 : -1), '(o.p = x, o.p + 1)': (x) => x + 1, '[x, x][1]': (x) => x, '(() => x)()': (x) => x,
  '`${x}`': (x) => String(x), 'Math.max(x, a)': (x, a) => Math.max(x, a), 'Math.abs(x)': (x) => Math.abs(x), 'x === 0 ? 1 : -x': (x) => (x === 0 ? 1 : -x), 'x % 10 | 0': (x) => x % 10 | 0,
  'o.ints.fill(x)[2]': (x) => x, 'o.bytes.fill(x)[5]': (x) => ((x % 256) + 256) % 256, 'o.doubles.fill(x)[1]': (x) => x, 'o.ints.fill(7, x & 3)[3]': () => 7, 'Math.clz32(x)': (x) => Math.clz32(x),
  '(o.view.setInt32(4, x), o.view.getInt32(4))': (x) => x, '(o.view.setFloat64(8, x), o.view.getFloat64(8))': (x) => x, '(o.view.setInt16(x & 7, x, true), o.view.getInt16(x & 7, true))': (x) => (x << 16) >> 16,
};
const id = (x) => x, big = Array.from({ length: 16 }, (_, i) => i * 3), words = new Int32Array(big.map((_, i) => i * 5)), o = { p: 0, ints: new Int32Array(4), bytes: new Uint8Array(9), doubles: new Float64Array(3), view: new DataView(new ArrayBuffer(16)) };
for (const [k, of32] of Object.entries(text)) {
  for (const [use, want] of Object.entries(uses)) {
    const f = new Function('id', 'big', 'words', 'o', `return function (a, b) { const x = ${of32}; return ${use}; }`)(id, big, words, o);
    // the same with the result alive over a call, in a sum, and where two paths meet
    const g = new Function('id', 'big', 'words', 'o', `return function (a, b, n) { let s = 0, y = 0; for (let i = 0; i < n; i++) { const x = ${of32}; if (i & 1) y = x; else y ^= 5; id(i); s += x; if (x !== id(x)) throw 0; } return [s, y].join(); }`)(id, big, words, o);
    for (let r = 0; r < 12; r++) for (const a of edges) for (const b of edges) assert.strictEqual(f(a, b), want(bits[k](a, b), a, b), `${of32} with ${a}, ${b}: ${use}`);
    if (use === 'x + 1') for (const a of edges) for (const b of edges) { const x = bits[k](a, b); assert.strictEqual(g(a, b, 41), [x * 41, Number(BigInt(x) ^ 5n)].join(), `${of32} with ${a}, ${b} in a loop`); }
  }
}
// 2 ** 31 fits no signed half, though it has no more bits than its opposite
const shorts = new Int16Array([-32768, 5]), least = new Int32Array([-(2 ** 31), 9]);
const product = (i, y) => { const x = shorts[i] * -65536; return [x > y, x === 2147483648, x + 1]; }, opposite = (i, y) => { const x = -least[i]; return [x > y, x === 2147483648, x + 1]; };
const size = (i, y) => { const x = Math.abs(least[i]); return [x > y, x === 2147483648, x + 1]; };
for (let r = 0; r < 3000; r++) {
  assert.deepStrictEqual(product(r & 1, 3), r & 1 ? [false, false, -327679] : [true, true, 2147483649]);
  assert.deepStrictEqual(opposite(r & 1, 3), r & 1 ? [false, false, -8] : [true, true, 2147483649]);
  assert.deepStrictEqual(size(r & 1, 3), r & 1 ? [true, false, 10] : [true, true, 2147483649]);
}
