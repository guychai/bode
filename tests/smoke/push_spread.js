'use strict';
// a.push(...list): in machine code all at once, and by the interpreter wherever something is not as usual.
const assert = require('node:assert');
const push = (a, l) => a.push(...l), more = (a, x, l) => a.push(x, ...l), of = (o, a) => a.push(...o.list), part = (a, l) => { let n = 0; for (const x of l) n += a.push(...x); return n; };
for (let round = 0; round < 3000; round++) {
  const a = [], l = Array.from({ length: round % 9 }, (_, i) => round % 2 ? i : `${i}`);
  assert.strictEqual(push(a, l), l.length);
  assert.strictEqual(push(a, l), 2 * l.length);
  assert.strictEqual(more(a, 'x', l), 3 * l.length + 1);
  assert.strictEqual(of({ list: l }, a), 4 * l.length + 1);
  assert.deepStrictEqual(a, [...l, ...l, 'x', ...l, ...l]);
  if (round % 100 === 0) assert.strictEqual(part([], [l, [1], [], [2, 3], l]), l.length + (l.length + 1) * 2 + l.length + 3 + 2 * l.length + 3);
}
// into itself, and long ones
const own = [1, 2, 3];
for (let i = 0; i < 9; i++) assert.strictEqual(push(own, own), 3 * 2 ** (i + 1));
assert.deepStrictEqual(own.slice(-3), [1, 2, 3]);
const long = Array.from({ length: 3000 }, (_, i) => ({ i })), to = [];
for (let i = 0; i < 20; i++) push(to, long);
assert.strictEqual(to.length, 60000);
assert.ok(to.every((x, i) => x === long[i % 3000]));
// holes are read from the prototype
assert.deepStrictEqual((() => { const a = []; push(a, [1, , 3]); return [a, 1 in a]; })(), [[1, undefined, 3], true]);
// what cannot be pushed to, or tells about it
assert.throws(() => push(Object.freeze([]), [1]), TypeError);
assert.throws(() => push(Object.preventExtensions([1]), [1]), TypeError);
assert.throws(() => push(Object.defineProperty([1], 'length', { writable: false }), [1]), TypeError);
assert.strictEqual(push(Object.freeze([1]).slice(), []), 1);
const like = { length: 2, push: Array.prototype.push };
assert.strictEqual(push(like, [7, 8]), 4);
assert.deepStrictEqual({ ...like, push: 0 }, { 2: 7, 3: 8, length: 4, push: 0 });
class Sub extends Array { push(...x) { return super.push(...x, 'sub'); } }
const sub = new Sub();
for (let i = 0; i < 300; i++) push(sub, [i]);
assert.deepStrictEqual([sub.length, sub[0], sub[1]], [600, 0, 'sub']);
class Bare extends Array {}
const bare = new Bare();
for (let i = 0; i < 300; i++) assert.strictEqual(push(bare, [i, i]), 2 * i + 2);
assert.throws(() => push([], 5), TypeError);
assert.strictEqual(push([], 'abc'), 3);
assert.strictEqual(push([], new Set([1, 2])), 2);
// setters for indexes, and another way to go through arrays, from now on
const seen = [];
Object.defineProperty(Array.prototype, 1, { configurable: true, set(v) { seen.push(v); } });
const quiet = [0]; // (its next place is the setter's)
push(quiet, ['set']);
delete Array.prototype[1];
assert.deepStrictEqual([quiet.length, 1 in quiet, seen], [2, false, ['set']]);
const values = Array.prototype[Symbol.iterator];
Array.prototype[Symbol.iterator] = function* () { yield 'other'; };
const odd = [];
push(odd, [1, 2, 3]);
Array.prototype[Symbol.iterator] = values;
assert.deepStrictEqual(odd, ['other']);
Array.prototype.push = function() { return -1; };
assert.strictEqual(push([], [1]), -1);
