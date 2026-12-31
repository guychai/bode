'use strict';
// Object.keys, values and entries where code is hot: of objects made just before, of many shapes, and what must not be
// taken from the shape alone.
const assert = require('assert');
const hot = (f, n = 500) => { let r; for (let i = 0; i < n; i++) r = f(i); return r; };
const make = (i) => ({ a: i, b: 'b', c: [i] });

assert.deepStrictEqual(hot((i) => Object.entries(make(i))), [['a', 499], ['b', 'b'], ['c', [499]]]);
assert.deepStrictEqual(hot((i) => Object.entries({ x: i, y: -i })), [['x', 499], ['y', -499]]);
assert.deepStrictEqual(hot((i) => Object.keys({ x: i, y: -i })), ['x', 'y']);
assert.deepStrictEqual(hot((i) => Object.values(make(i))), [499, 'b', [499]]);
assert.deepStrictEqual(hot(() => Object.entries({})), []);
const wide = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`k${i}`, i * 0.5]));
for (const n of [4, 5, 8, 9, 20]) {
  const o = Object.fromEntries(Object.entries(wide).slice(0, n));
  assert.deepStrictEqual(hot(() => Object.entries(o)), Object.keys(o).map((k) => [k, o[k]]));
}
// all are arrays of their own, that a program may change
const mine = hot((i) => { const l = Object.entries(make(i)); l[0].push('more'); l[1][0] = 'other'; l.length = 2; return l; });
assert.deepStrictEqual(mine, [['a', 499, 'more'], ['other', 'b']]);
assert.deepStrictEqual(Object.entries(make(1)), [['a', 1], ['b', 'b'], ['c', [1]]]);
// loops over them, while the object changes
const sum = (o) => { let s = 0, names = ''; for (const [k, v] of Object.entries(o)) { s += v; names += k; o.a = 100; o[`new${k}`] = 1; } return names + s; };
assert.strictEqual(hot(() => sum({ a: 1, b: 2 })), 'ab3');
// accessors, hidden names, symbols, indexes, a prototype, and other kinds of things at the same place
const of = (o) => Object.entries(o).map(([k, v]) => `${k}=${String(v)}`).join();
hot(() => of({ a: 1, b: 2 }));
let calls = 0;
assert.strictEqual(hot(() => of({ a: 1, get b() { calls++; return 5; } }), 100), 'a=1,b=5');
assert.strictEqual(calls, 100);
assert.strictEqual(of({ get a() { delete this.b; this.c = 3; return 1; }, b: 2 }), 'a=1');
assert.strictEqual(of(Object.defineProperty({ a: 1, b: 2 }, 'a', { enumerable: false })), 'b=2');
assert.strictEqual(of({ a: 1, [Symbol('s')]: 2, 5: 3, 1: 4 }), '1=4,5=3,a=1');
assert.strictEqual(of(Object.create({ up: 1 }, { own: { value: 1, enumerable: true } })), 'own=1');
assert.strictEqual(of([7, , 8]), '0=7,2=8');
assert.strictEqual(of('ab'), '0=a,1=b');
assert.strictEqual(of(5), '');
assert.throws(() => of(null), TypeError);
assert.strictEqual(of(new Proxy({ a: 1, b: 2 }, { ownKeys: () => ['b', 'a'] })), 'b=2,a=1');
const o = { a: 1, b: 2 };
delete o.a;
assert.strictEqual(of(o), 'b=2');
// a program that replaces them
const was = Object.entries;
Object.entries = () => [['mine', 1]];
try { assert.strictEqual(of({ a: 1 }), 'mine=1'); } finally { Object.entries = was; }
assert.strictEqual(of({ a: 1, b: 2 }), 'a=1,b=2');
console.log('ok');
