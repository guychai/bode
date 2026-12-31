// `sort` and `toSorted` without a function compare texts. Here against a comparison in JavaScript, for lists of all lengths and kinds of values, with equal texts in the order they were in.
const assert = require('assert');
let seed = 11;
const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
const text = (a, b) => { a = String(a); b = String(b); return a < b ? -1 : a > b ? 1 : 0; };
const ten = (n) => 10 ** random(n + 1), sign = () => (random(3) ? 1 : -1);
const kinds = {
  small: () => random(30), signs: () => random(200) - 100, whole: () => sign() * Math.floor(random(1000) / 999 * ten(15)), powers: () => sign() * ten(16), near: () => sign() * (ten(16) - random(3)),
  zeros: () => [0, -0, 1, -1][random(4)], doubles: () => sign() * random(1e6) / ten(6), odd: () => [NaN, Infinity, -Infinity, 1e21, 1e-7, 2 ** 53, -(2 ** 53), 999999999999999, 1e15, -1e15][random(10)],
  texts: () => 'x' + random(50), mixed: () => [random(20), String(random(20)), true, null, 'true', undefined, -random(20), 1.5, '1.5', 'null', ''][random(11)],
  joined: () => 'a longer text that is joined ' + random(9) + ' of several ' + random(9), holes: () => (random(4) ? random(50) : undefined),
};
for (const kind in kinds) {
  for (let round = 0; round < 60; round++) {
    const n = round < 40 ? round : random(400), list = Array.from({ length: n }, kinds[kind]);
    const want = list.slice().sort(text), some = list.slice();
    // (undefined is not compared, and comes last)
    assert.deepStrictEqual(list.toSorted(), want, `${kind} of ${n}`);
    assert.strictEqual(some.sort(), some);
    assert.ok(some.length === n && some.every((x, i) => Object.is(x, want[i])), `${kind} of ${n}: ${some}`);
  }
}
// holes come after undefined, and are none in toSorted
const holes = [3, , 10, undefined, 1, , 2];
assert.deepStrictEqual(Object.keys(holes.sort()), ['0', '1', '2', '3', '4']);
assert.deepStrictEqual(holes.slice(0, 5), [1, 10, 2, 3, undefined]);
// what has a function is asked for each comparison, as before
const asked = [], thing = (s) => ({ toString() { asked.push(s); return s; } });
assert.deepStrictEqual([thing('c'), 2, thing('a'), 1].sort().map(String), ['1', '2', 'a', 'c']);
assert.ok(asked.length >= 4);
assert.throws(() => [3, Symbol('s'), 1].sort(), TypeError);
assert.deepStrictEqual([10n, 9, 1n, '5'].sort(), [10n, 1n, '5', 9].sort((a, b) => text(a, b)));
assert.deepStrictEqual(Array.prototype.sort.call({ length: 4, 0: 10, 1: 9, 3: 1 }), { length: 4, 0: 1, 1: 10, 2: 9 });
const frozen = Object.freeze([2, 1]);
assert.throws(() => frozen.sort(), TypeError);

// with a function: each comparison, in this order
for (const n of [0, 1, 2, 3, 7, 8, 9, 20, 63, 64, 65, 130, 500]) {
  for (const f of [(a, b) => a - b, (a, b) => a > b, () => 0, (a, b) => b - a, () => -1]) {
    const list = Array.from({ length: n }, () => random(50)), one = [], two = [];
    const a = list.toSorted((x, y) => { one.push(x, y); return f(x, y); }), b = list.slice().sort((x, y) => { two.push(x, y); return f(x, y); });
    console.log(n, String(f), one.reduce((h, x) => (h * 31 + x) % 1000003, 7), two.reduce((h, x) => (h * 31 + x) % 1000003, 7), a.reduce((h, x) => (h * 31 + x) % 1000003, 7), b.reduce((h, x) => (h * 31 + x) % 1000003, 7));
  }
}
