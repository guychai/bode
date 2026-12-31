// What makes an array of `arguments`: slice.call, Array.from, spreads, new Set; with other lengths, iterators, elements and prototypes
'use strict';
const assert = require('node:assert');
const slice = Array.prototype.slice;

function all() { return slice.call(arguments); }
function but(n) { return slice.call(arguments, 1); }
function two() { return slice.call(arguments, 2); }
function part(a, b) { return slice.call(arguments, a, b); }
function from() { return Array.from(arguments); }
function spread() { return [...arguments]; }
function set() { return [...new Set(arguments)]; }
function sloppy(a) { return new Function('a', 'b', 'a = 7; return Array.prototype.slice.call(arguments, 0)').apply(null, arguments); }
const text = (a) => { assert(Array.isArray(a) && Object.getPrototypeOf(a) === Array.prototype); return JSON.stringify(a) + a.length; };

for (let i = 0; i < 3000; i++) {
  const o = { i };
  const lists = [[], [i], [i, 'b'], [i, 'b', o], [i, 'b', o, 1.5], [i, undefined, null, -0, 5, 6, 7, 8, 9]];
  const l = lists[i < 2000 ? 3 : i % 6];
  assert.deepStrictEqual(all(...l), l);
  assert.deepStrictEqual(but(...l), l.slice(1));
  assert.deepStrictEqual(two(...l), l.slice(2));
  assert.deepStrictEqual(from(...l), l);
  assert.deepStrictEqual(spread(...l), l);
  assert.deepStrictEqual(set(...l), l.map((v) => v === 0 ? 0 : v));  // (a set has no -0)
  assert.deepStrictEqual(all('x', i, o), ['x', i, o]);
  assert.strictEqual(all(i, 'b', o)[2], o);
  const grown = all(i, 2);
  for (let k = 0; k < 6; k++) grown.push(k);
  assert.strictEqual(text(grown), `[${i},2,0,1,2,3,4,5]8`);
}
assert.strictEqual(text(part(1, 3, 5, 6)), '[3,5]2');
assert.strictEqual(text(part(-2, 9, 5, 6)), '[5,6]2');
assert.strictEqual(text(part(3, 1, 5, 6)), '[]0');
assert.strictEqual(text(part(1.7, NaN, 5, 6)), '[]0');
assert.strictEqual(text(part('1', undefined, 5)), '[null,5]2');
assert.strictEqual(text(sloppy(1, 2, 3)), '[7,2,3]3');

// changed in all ways, by code that is hot
function changed(how) {
  if (how === 1) arguments.length = 2;
  if (how === 2) arguments[1] = 'new';
  if (how === 3) delete arguments[1];
  if (how === 4) Object.defineProperty(arguments, 1, { get() { return 'got'; }, configurable: true, enumerable: true });
  if (how === 5) arguments[Symbol.iterator] = function* () { yield 'own'; };
  if (how === 6) arguments[7] = 'far';
  if (how === 7) arguments.length = 5;
  if (how === 8) arguments.length = '2';
  if (how === 9) Object.setPrototypeOf(arguments, { 1: 'below' });
  if (how === 10) { delete arguments.length; arguments.length = 2; }
  if (how === 11) { delete arguments[0]; arguments[0] = 'again'; }
  if (how === 12) Object.defineProperty(arguments, 'length', { get() { return 1; } });
  if (how === 13) arguments.constructor = { [Symbol.species]: class {} };
  if (how === 14) Object.freeze(arguments);
  return text(slice.call(arguments)) + text(slice.call(arguments, 1)) + text(Array.from(arguments)) + text([...arguments]) + text([...new Set(arguments)]);
}
const five = (a, b, c, d, e) => [a, b, c, d, e].map((x) => JSON.stringify(x) + x.length).join('');
const wanted = [
  five([0, 1, 2], [1, 2], [0, 1, 2], [0, 1, 2], [0, 1, 2]),
  five([1, 1], [1], [1, 1], [1, 1], [1]),
  five([2, 'new', 2], ['new', 2], [2, 'new', 2], [2, 'new', 2], [2, 'new']),
  '[3,null,2]3[null,2]2[3,null,2]3[3,null,2]3[3,null,2]3',
  five([4, 'got', 2], ['got', 2], [4, 'got', 2], [4, 'got', 2], [4, 'got', 2]),
  five([5, 1, 2], [1, 2], ['own'], ['own'], ['own']),
  five([6, 1, 2], [1, 2], [6, 1, 2], [6, 1, 2], [6, 1, 2]),
  '[7,1,2,null,null]5[1,2,null,null]4[7,1,2,null,null]5[7,1,2,null,null]5[7,1,2,null]4',
  five([8, 1], [1], [8, 1], [8, 1], [8, 1]),
  five([9, 1, 2], [1, 2], [9, 1, 2], [9, 1, 2], [9, 1, 2]),
  five([10, 1], [1], [10, 1], [10, 1], [10, 1]),
  five(['again', 1, 2], [1, 2], ['again', 1, 2], ['again', 1, 2], ['again', 1, 2]),
  five([12], [], [12], [12], [12]),
  five([13, 1, 2], [1, 2], [13, 1, 2], [13, 1, 2], [13, 1, 2]),
  five([14, 1, 2], [1, 2], [14, 1, 2], [14, 1, 2], [14, 1, 2]),
];
for (let round = 0; round < 40; round++) {
  for (let i = 0; i < 200; i++) assert.strictEqual(changed(0, 1, 2), wanted[0]);
  for (let how = 0; how < wanted.length; how++) assert.strictEqual(changed(how, 1, 2), wanted[how], `way ${how}`);
}

// objects that look like them
const like = { 0: 'a', 1: 'b' };
Object.defineProperty(like, 'length', { value: 2, writable: true, configurable: true });
assert.strictEqual(text(slice.call(like)), '["a","b"]2');

// iterators of arrays that do something else, seen by code that is hot
const proto = Object.getPrototypeOf([][Symbol.iterator]());
const next = proto.next;
let seen = 0;
proto.next = function () { seen++; return next.call(this); };
const made = [from(1, 2), spread(1, 2), set(1, 2)];
proto.next = next;
assert.deepStrictEqual(made, [[1, 2], [1, 2], [1, 2]]);
assert(seen >= 9, `next was called ${seen} times`);
assert.deepStrictEqual(all(1, 2), [1, 2]);
