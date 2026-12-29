// Calls of small built-in functions that machine code makes itself, with values of all kinds before and after it is made.
const assert = require('node:assert');
const warm = (f, list) => { let r; for (let i = 0; i < 4000; i++) r = f(...list[i % list.length]); return r; };
const starts = (s, t, at) => s.startsWith(t, at), number = (x) => Number(x), plus = (x) => Number(x > 5) + Number(x), less = (x) => 7 - Number(x === 3);
warm(starts, [['abcabc', 'bc', 1], ['abcabc', 'bc', 0]]);
const long = 'xy'.repeat(400), joined = long + String(process.pid);
for (const [s, t, at, want] of [['abcabc', 'bc', 1, true], ['abcabc', 'bc', 2, false], ['abcabc', 'bc', 4, true], ['abcabc', 'bc', 5, false], ['abcabc', 'bc', 6, false], ['abcabc', 'bc', 99, false],
  ['abcabc', '', 99, true], ['abcabc', '', 6, true], ['', '', 3, true], ['', 'a', 0, false], ['abc', 'abc', -5, true], ['abc', 'abcd', 0, false], ['abc', 'bc', undefined, false], ['abc', 'bc', 1.9, true],
  ['abc', 'abc', NaN, true], ['abc', 'c', '2', true], ['abc', 'c', Infinity, false], ['abc', 'c', 2 ** 31, false], ['abc', 'c', 2 ** 32 + 2, false], [long, 'yx', 501, true], [long, 'yx', 500, false], [joined, 'xy', 798, true],
  [joined, 'yx', 799, false], ['\u{1f600}a', 'a', 2, true]]) for (let i = 0; i < 300; i++) assert.strictEqual(starts(s, t, at), want, `${s.slice(0, 9)} ${t} ${at}`);
assert.throws(() => starts('a', /a/, 0), TypeError);
warm(number, [[true], [false]]);
for (const [x, want] of [[true, 1], [false, 0], [null, 0], [undefined, NaN], ['12', 12], [' ', 0], [-0, -0], [1.5, 1.5], [7, 7], [2 ** 40, 2 ** 40], [12n, 12], [[5], 5], [NaN, NaN]]) for (let i = 0; i < 300; i++) assert.ok(Object.is(number(x), want));
assert.throws(() => number(Symbol()), TypeError);
assert.strictEqual(warm(plus, [[3], [8]]), 9);
assert.strictEqual(warm(plus, [[3.5], [-0.5]]), -0.5);
assert.strictEqual(warm(less, [[2], [3]]), 6);
assert.ok(warm((x) => new Number(x) instanceof Number, [[true]]));
console.log('ok');
