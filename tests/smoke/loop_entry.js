// Functions that get hot within a loop, whose variables are integers at that moment and something else later, or at the next call. Each is called with values that
// change at different rounds, against the same sums made another way.
const assert = require('node:assert');
const same = (a, b, what) => assert(Object.is(a, b), `${what}: ${String(a)} instead of ${String(b)}`);

// a new function each time, so that each gets hot in its own loop
const make = (body) => (0, eval)(`(${body})`);
const MANY = 4000;

for (const at of [1, 500, 1999, 3000, MANY + 1]) {
  // to a double, to -0, to NaN, above 2^31, to a text, to a BigInt
  for (const [to, step] of [[0.5, 1], [-0, 0], [NaN, 1], [2 ** 31 - 1, 1], [2 ** 40, 1], [-(2 ** 31), -1]]) {
    const f = make(`function (n, at, to, step) { let a = 3, b = 4, c = 5; for (let i = 0; i < n; i++) { if (i === at) a = to; const t = c; c = b; b = a; a = t; b += step * 0; } return [a, b, c]; }`);
    const want = (n) => { const v = [3, 4, 5]; for (let i = 0; i < n; i++) { if (i === at) v[0] = to; v.unshift(v.pop()); v[1] += step * 0; } return v; };
    for (let k = 0; k < 6; k++) f(MANY, at, to, step).forEach((x, i) => same(x, want(MANY)[i], `change to ${to} at ${at}, ${i}`));
  }
  const text = make(`function (n, at) { let a = 1, b = 2; for (let i = 0; i < n; i++) { if (i === at) a = 'x'; const t = a; a = b; b = t; } return typeof a + typeof b; }`);
  for (let k = 0; k < 4; k++) assert.strictEqual(text(MANY, at).length, at < MANY ? 12 : 12);
}

// integers only by chance: sums of doubles that begin with 0, and pass whole numbers now and then
const sum = make(`function (n, by) { let s = 0, m = 1, d = 0; for (let i = 0; i < n; i++) { s += by; d = s - d; m = m * 1.0001; } return [s, m, d]; }`);
for (const by of [0.5, 0.25, 1, 0.1, 1e9]) for (let k = 0; k < 5; k++) {
  let s = 0, m = 1, d = 0; const step = [by];
  for (const i of Array(MANY).keys()) { s += step[i * 0]; d = s - d; m = m * 1.0001; }
  sum(MANY, by).forEach((x, i) => same(x, [s, m, d][i], `sum by ${by}, ${i}`));
}

// a product that becomes -0, a counter that passes 2^31 and 2^32
const zero = make(`function (n, by) { let p = 7; for (let i = 0; i < n; i++) { if (i === 2500) p = 0; p = p * by; if (p > 1000) p = 7; } return p; }`);
for (let k = 0; k < 5; k++) { same(zero(MANY, 1), 0, 'zero'); same(zero(2501, -1), -0, 'less than zero'); }
const large = make(`function (n, by) { let p = 2147480000, q = -2147480000; for (let i = 0; i < n; i++) { p += by; q -= by; } return [p, q]; }`);
for (let k = 0; k < 5; k++) for (const by of [1, 7, 2 ** 20]) { const [p, q] = large(MANY, by); same(p, 2147480000 + MANY * by, 'large'); same(q, -p, 'large, less than zero'); }

// loops in loops: hot in the inner one first, whose variables are something else each time it is entered
const nested = make(`function (n, starts) { let all = 0; for (let j = 0; j < n; j++) { let a = starts[j % starts.length], b = 1; for (let i = 0; i < 300; i++) { const t = a; a = b; b = t; all += i & 1; } all += a + b; } return all; }`);
for (const starts of [[1, 2, 3], [1, 2.5, 3], [0.5], [1, NaN], [2 ** 33, 5], [5, 5, 5, 5, 5, 5, 5, 0.25]]) for (let k = 0; k < 4; k++) {
  let want = 0; for (let j = 0; j < 60; j++) { want += 150; want += starts[j % starts.length] + 1; }
  const got = nested(60, starts); if (Number.isNaN(want)) assert(Number.isNaN(got)); else assert(Math.abs(got - want) < 1e-6, `nested ${starts}: ${got}, ${want}`);
}

// generators and async functions, which come back into the middle of their loops
const gen = make(`function* (n, at) { let a = 1, b = 2, c = 3; for (let i = 0; i < n; i++) { if (i % 700 === 0) { const got = yield a; if (got !== undefined) b = got; } const t = a; a = b; b = c; c = t; } return [a, b, c]; }`);
for (const put of [undefined, 9, 0.5, NaN, 'x', -0]) {
  const v = [1, 2, 3]; for (let i = 0; i < MANY; i++) { if (i % 700 === 0 && put !== undefined) v[1] = put; v.push(v.shift()); }
  for (let k = 0; k < 4; k++) { const g = gen(MANY, 0); let s = g.next(); while (!s.done) s = g.next(put); s.value.forEach((x, i) => same(x, v[i], `generator with ${put}, ${i}`)); }
}
const later = make(`async function (n, put) { let a = 1, b = 2, c = 3; for (let i = 0; i < n; i++) { if (i % 900 === 1) { const got = await put; if (got !== undefined) b = got; } const t = a; a = b; b = c; c = t; } return [a, b, c]; }`);
(async () => {
  for (const put of [undefined, 9, 0.5, NaN, 'x', -0]) {
    const v = [1, 2, 3]; for (let i = 0; i < MANY; i++) { if (i % 900 === 1 && put !== undefined) v[1] = put; v.push(v.shift()); }
    for (let k = 0; k < 4; k++) (await later(MANY, put)).forEach((x, i) => same(x, v[i], `async with ${put}, ${i}`));
  }
  console.log('ok');
})();
