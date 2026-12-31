// `split` with a species that gives a RegExp of its own choice, also one that is not sticky: that finds what is further on, and the part ends where the search began.
const assert = require('node:assert');
const split = (made, ...rest) => {
  const re = /./gy, seen = [];
  re.constructor = { [Symbol.species]: function (source, flags) { seen.push(source === re, flags); return made; } };
  const parts = re[Symbol.split](...rest);
  assert.deepStrictEqual(seen, [true, 'gy']);
  return parts;
};
for (let i = 0; i < 300; i++) {
  assert.deepStrictEqual(split(/b/g, 'abab'), ['', '', '']);
  assert.deepStrictEqual(split(/b/y, 'abab'), ['a', 'a', '']);
  assert.deepStrictEqual(split(/b/gy, 'abab'), ['a', 'a', '']);
  assert.deepStrictEqual(split(/(b)/g, 'abab', 3), ['', 'b', '']);
  assert.deepStrictEqual(split(/(b)/y, 'abab', 3), ['a', 'b', 'a']);
  assert.deepStrictEqual(split(/x/g, 'abab'), ['abab']);
  assert.deepStrictEqual(split(/x/y, 'abab'), ['abab']);
  assert.deepStrictEqual(split(/b/g, ''), ['']);
}
class Own extends RegExp {}
assert.deepStrictEqual(new Own('b', 'g')[Symbol.split]('abab'), ['a', 'a', '']);
console.log('ok');
