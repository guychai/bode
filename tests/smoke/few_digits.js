// toFixed with less than 10 digits, exact also where the last one hangs on the last bit of the number: compared with BigInts
'use strict';
const assert = require('node:assert');
const bits = new BigUint64Array(1), number = new Float64Array(bits.buffer);

/** What toFixed has to give, from the number as m / 2 ** k. */
function exact(x, f) {
  number[0] = x;
  const e = Number(bits[0] >> 52n & 2047n), k = BigInt(1075 - (e || 1)), m = (bits[0] & (1n << 52n) - 1n) | (e ? 1n << 52n : 0n);
  const n = String(((m * 10n ** BigInt(f) << 1n) + (1n << k)) >> (k + 1n)).padStart(f + 1, '0');
  return (x < 0 ? '-' : '') + (f ? `${n.slice(0, -f)}.${n.slice(-f)}` : n);
}
const look = (x, f) => { const t = x.toFixed(f); if (t !== exact(x, f)) assert.fail(`${x}.toFixed(${f}) is ${t}, not ${exact(x, f)}`); };
for (let f = 0; f < 12; f++) {
  for (const x of [0, -0, 0.5, 1.5, 2.5, 0.05, 0.005, 1.005, 1.45, 8.345, 0.1, 0.7, 9.5, 99.5, 0.995, 9.995, 999999999.5, 999999999.9999999, 999999999, 1e9 - 2 ** -20, 5e-324, 2.2250738585072014e-308, 1e-7, 1e-10, 4.9999999999999994e-10, 5e-10,
    2 ** -53, 2 ** -32, 2 ** -31, 2 ** -12, 2 ** -11, 0.000001, 0.0000005, 1234.5678, 25, 1e8, 123456789.125]) { look(x, f); look(-x, f); }
  for (let i = 1; i < 3000; i++) {
    look(i / 8, f); look(i * 0.1, f); look(-i / 1000, f); look(Math.sin(i) * 10 ** (i % 10), f); look(i / 10 ** (f + 1) + 0.5 / 10 ** f, f);
    // the numbers next to one between two results
    number[0] = (i + 0.5) / 10 ** f; bits[0] += BigInt(i % 3) - 1n; if (number[0] < 1e9) look(number[0], f);
  }
}
assert.strictEqual((1e9).toFixed(2), '1000000000.00');
assert.strictEqual((1e21).toFixed(2), '1e+21');
assert.strictEqual((-1.5).toFixed(0), '-2');
assert.strictEqual((-0.0000001).toFixed(2), '-0.00');
assert.strictEqual((-0).toFixed(2), '0.00');
assert.deepStrictEqual([NaN, Infinity, -Infinity].map((x) => x.toFixed(1)), ['NaN', 'Infinity', '-Infinity']);
assert.strictEqual((1.25).toFixed(), '1');
assert.strictEqual((1.25).toFixed('1'), '1.3');
assert.throws(() => (1).toFixed(-1), RangeError);
assert.throws(() => (1).toFixed(101), RangeError);
