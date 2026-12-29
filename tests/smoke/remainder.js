// `%` of all kinds of numbers, in machine code too: the result is exact and has the sign of the dividend, also where it is 0.
// tools/mathfuzz.mjs compares many more with Node.
'use strict';
const assert = require('assert');
const cases = [
  [7, 3, 1], [-7, 3, -1], [7, -3, 1], [-7, -3, -1], [6, 3, 0], [-6, 3, -0], [-6, -3, -0], [0, 5, 0], [-0, 5, -0], [-0, -5, -0], [3, 7, 3], [-3, 7, -3],
  [1, 0, NaN], [1, -0, NaN], [0, 0, NaN], [NaN, 1, NaN], [1, NaN, NaN], [Infinity, 2, NaN], [-Infinity, 2, NaN], [5, Infinity, 5], [-5, -Infinity, -5], [-0, Infinity, -0], [Infinity, Infinity, NaN],
  [5.5, 2, 1.5], [-5.5, 2, -1.5], [5.5, -0.5, 0], [-5.5, 0.5, -0], [0.3, 0.1, 0.09999999999999998], [1e-7, 1, 1e-7],
  [2 ** 53, 3, 2], [2 ** 53 - 1, 2 ** 32, 2 ** 32 - 1], [-(2 ** 53), 10, -2], [2 ** 32, 2 ** 31 - 1, 2], [2 ** 32 - 1, 2 ** 32, 2 ** 32 - 1], [48271 * 2147483646, 2147483647, 2147435376],
  [2 ** 63, 3, 2], [-(2 ** 63), 3, -2], [-(2 ** 63), 2 ** 63, -0], [2 ** 62, -(2 ** 63), 2 ** 62], [-(2 ** 63), -(2 ** 63), -0], [5, -(2 ** 63), 5], [-(2 ** 63), 1000, -808], [-(2 ** 63), 2 ** 63 - 1024, -1024],
  [2 ** 64, 7, 2], [1e300, 7, 1], [1e21, 1e5 + 1, 1e21 % 100001], [Number.MAX_VALUE, 3, 2],
  [Number.MIN_VALUE, 1, Number.MIN_VALUE], [1, Number.MIN_VALUE, 0], [-1, Number.MIN_VALUE, -0], [3 * Number.MIN_VALUE, 2 * Number.MIN_VALUE, Number.MIN_VALUE], [1, 2 ** -1022 * 1.5, 2 ** -1022],
];
const left = new Float64Array(cases.map((c) => c[0])), right = new Float64Array(cases.map((c) => c[1]));
const plain = (x, y) => x % y;
const assign = (x, y) => { x %= y; return x; };
/** The result in the middle of a sum, with other numbers in registers on both sides. */
const among = (x, y, a, b) => { const c = a * 1.5, d = b + 0.25, r = x % y; return c + d === a * 1.5 + b + 0.25 ? r : 'other numbers changed'; };
for (const f of [plain, assign, among]) {
  for (let round = 0; round < 3000; round++) {
    for (let i = 0; i < left.length; i++) {
      const r = f(left[i], right[i], round, i);
      if (!Object.is(r, cases[i][2])) assert.fail(`${left[i]} % ${right[i]} is ${Object.is(r, -0) ? '-0' : r}, not ${Object.is(cases[i][2], -0) ? '-0' : cases[i][2]}`);
    }
  }
}
// divisors that the compiler knows, and dividends that become negative or fractions only later
const known = [(x) => x % 7, (x) => x % 8, (x) => x % -7, (x) => x % 1, (x) => x % 4294967296, (x) => x % 0];
const slow = [7, 8, -7, 1, 4294967296, 0].map((y) => (x) => Number(BigInt(x) % BigInt(y)));
known.forEach((f, k) => {
  for (let i = 0; i < 20000; i++) {
    const x = i < 10000 ? i : i < 15000 ? 5000 - i : i * 1234567890;
    const r = f(x);
    if (k === 5) { assert(r !== r); continue; }
    const want = slow[k](x);
    if (r !== want || (r === 0 && Object.is(r, -0) !== x < 0)) assert.fail(`${x} by function ${k}: ${r}, not ${want}`);
  }
  assert(Object.is(f(-0.5), k === 5 ? NaN : -0.5));
});
// integers of more than 32 bits that the compiler knows as such
for (const c of [7, 8, 1000003, 2147483647, 4294967291, 4294967311]) {
  const f = new Function('n', 'm', `let s = 0; for (let i = 0; i < n; i++) s = (s + i * m) % ${c}; return s;`);
  const g = (n, m, c) => { let s = 0; for (let i = 0; i < n; i++) s = (s + i * m) % c; return s; };
  for (const m of [7, 1000000007, -3]) {
    let want = 0n;
    for (let i = 0n; i < 20000n; i++) want = (want + i * BigInt(m)) % BigInt(c);
    assert.strictEqual(f(20000, m) + 0, Number(want));
    assert.strictEqual(g(20000, m, c) + 0, Number(want));
  }
}
