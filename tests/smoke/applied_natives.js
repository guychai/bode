'use strict';
// Built-in functions called by `call`, `apply`, Reflect.apply and spreads, from code that is hot: the result, `this`, the
// errors and what changes meanwhile are as in a plain call.
const assert = require('assert'), vm = require('vm');
const { apply } = Reflect, P = Object.getPrototypeOf(Uint8Array.prototype);
const size = Object.getOwnPropertyDescriptor(P, 'byteLength').get, tag = Object.getOwnPropertyDescriptor(P, Symbol.toStringTag).get;
const bytes = new Uint8Array(5), words = new Uint32Array(3), none = [];
const warm = (f, n = 400) => { let r; for (let i = 0; i < n; i++) r = f(i); return r; };

// getters, with and without a list
const measure = (v) => apply(size, v, none) + size.apply(v) + size.apply(v, none) + size.call(v);
assert.strictEqual(warm((i) => measure(i & 1 ? bytes : words)), 20);
const named = (v) => apply(tag, v, []);
assert.strictEqual(warm(() => named(bytes)), 'Uint8Array');
assert.strictEqual(named({}), undefined);
assert.throws(() => measure({}), TypeError);
assert.throws(() => measure(null), TypeError);
assert.strictEqual(measure(new Uint8Array(1)), 4);

// lists that grow, have holes, or are none
const most = (list) => Math.max.apply(null, list), text = (list) => String.fromCharCode(...list), put = (to, list) => { [].push.apply(to, list); return to; };
for (let n = 0; n < 300; n++) {
  const list = Array.from({ length: n % 90 }, (_, i) => 65 + (i * 7) % 26);
  assert.strictEqual(most(list), list.length === 0 ? -Infinity : list.slice().sort((a, b) => b - a)[0]);
  assert.strictEqual(text(list), Buffer.from(list).toString('latin1'));
  assert.deepStrictEqual(put([1], list), [1].concat(list));
}
const own = Object.prototype.hasOwnProperty, has = (o, list) => own.apply(o, list), o = { a: 1, undefined: 2 };
assert.strictEqual(warm((i) => has(o, i & 1 ? ['a'] : ['b'])), true);
assert.strictEqual(has(o, [, 1]), true); // a hole is `undefined`
Array.prototype[0] = 'b';
try { assert.strictEqual(has(o, [, 1]), false); } finally { delete Array.prototype[0]; }
assert.strictEqual(has(o, { length: 1, 0: 'a' }), true);
assert.strictEqual(has(o), true);
assert.strictEqual(has(o, null), true);
assert.throws(() => has(o, 'a'), TypeError);
assert.throws(() => most(new Array(1e8)), RangeError);

// another function at the same place, a closure as well, and `apply` itself another one
const any = (f, self, list) => f.apply(self, list);
assert.strictEqual(warm(() => any(own, o, ['a'])), true);
assert.strictEqual(any(Array.prototype.join, [1, 2], ['-']), '1-2');
assert.strictEqual(any(function (x) { return this === o && x; }, o, [7]), 7);
assert.strictEqual(any(Array.prototype.map, [1, 2], [(v) => v * 2]).join(), '2,4');
assert.strictEqual(any(Function.prototype.call, own, [o, 'a']), true);
assert.strictEqual(any({ apply: () => 'mine' }), 'mine');
assert.throws(() => any({ apply: Function.prototype.apply }), TypeError);
own.apply = () => 'changed';
try { assert.strictEqual(has(o, ['a']), 'changed'); } finally { delete own.apply; }
assert.strictEqual(has(o, ['a']), true);

// errors keep their place, and the values around the call stay
const fails = (i, list) => { const before = [i]; try { return [before, apply(own, i > 350 ? null : o, list)]; } catch (e) { return [before, e.name]; } };
for (let i = 0; i < 400; i++) assert.deepStrictEqual(fails(i, ['a']), [[i], i > 350 ? 'TypeError' : true]);

// functions of another realm give objects of that one
const far = vm.runInNewContext('({ slice: Array.prototype.slice, of: Array.of, FarArray: Array })');
const made = (f, list) => f.apply(Array, list);
assert.ok(warm(() => made(Array.of, [1, 2])) instanceof Array);
assert.ok(made(far.of, [1, 2]) instanceof Array);
assert.ok(any(far.of, undefined, [1]) instanceof far.FarArray);

// slice.call of arrays, with each of the hooks it looks at changed
const slice = Array.prototype.slice, part = (l, a, b) => [slice.call(l), slice.call(l, 1), slice.call(l, a, b)];
const list = [1, 'b', null, 4.5];
const plain = [[1, 'b', null, 4.5], ['b', null, 4.5], ['b', null]];
assert.deepStrictEqual(warm(() => part(list, 1, 3)), plain);
assert.notStrictEqual(slice.call(list), list);
assert.deepStrictEqual(part('text', 1, 3), [['t', 'e', 'x', 't'], ['e', 'x', 't'], ['e', 'x']]);
assert.deepStrictEqual(part({ length: 2, 0: 'x', 1: 'y' }, 0, 1), [['x', 'y'], ['y'], ['x']]);
assert.strictEqual(1 in slice.call([1, , 2]), false);
class Mine extends Array {}
assert.ok(part(Mine.from(list), 1, 3).every((l) => l instanceof Mine));
const special = [1, 2, 3];
special.constructor = { [Symbol.species]: Mine };
assert.ok(part(special, 1, 3).every((l) => l instanceof Mine));
const species = Object.getOwnPropertyDescriptor(Array, Symbol.species);
Object.defineProperty(Array, Symbol.species, { get: () => Mine, configurable: true });
try { assert.ok(part(list, 1, 3).every((l) => l instanceof Mine)); } finally { Object.defineProperty(Array, Symbol.species, species); }
assert.deepStrictEqual(part(list, 1, 3), plain);
assert.ok(!(part(list, 1, 3)[0] instanceof Mine));
console.log('ok');
