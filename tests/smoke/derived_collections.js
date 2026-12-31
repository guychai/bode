// Classes derived from Map, Set and Array, whose `super()` machine code does itself: with and without constructors, fields and arguments, by several levels, and changed on the way.
'use strict';
const assert = require('node:assert');
const hot = (f, n = 3000) => { let r; for (let i = 0; i < n; i++) r = f(i); return r; };

class Lru extends Map {
  constructor(most) { super(); this.most = most; this.hits = 0; }
  get(k) { const v = super.get(k); if (v !== undefined) { this.hits++; super.delete(k); super.set(k, v); } return v; }
  set(k, v) { super.set(k, v); if (this.size > this.most) super.delete(this.keys().next().value); return this; }
}
const lru = hot((i) => { const l = new Lru(2); l.set(1, i).set(2, i + 1); l.get(1); return l.set(3, i + 2); });
assert.deepStrictEqual([...lru], [[1, 2999], [3, 3001]]); assert.strictEqual(lru.hits, 1); assert(lru instanceof Lru && lru instanceof Map); assert.strictEqual(Object.getPrototypeOf(lru), Lru.prototype);
assert.deepStrictEqual(Object.keys(lru), ['most', 'hits']);

class Bare extends Map {} class Bag extends Set {} class Rows extends Array {} class Deep extends Bare {} class Fields extends Set { a = 1; #b = 2; b() { return this.#b; } }
class Tagged extends Rows { constructor() { super(); this.tag = 'x'; this.push(1, 2); } get last() { return this[this.length - 1]; } }
const made = [
  [() => new Bare(), Bare, Map], [() => new Bag(), Bag, Set], [() => new Rows(), Rows, Array], [() => new Deep(), Deep, Bare], [() => new Fields(), Fields, Set], [() => new Tagged(), Tagged, Rows],
  [(i) => new Bare([[i, 1]]), Bare, Map], [(i) => new Bag([i, i]), Bag, Set], [(i) => new Rows(i, 2), Rows, Array], [() => new Rows(4), Rows, Array], [(i) => new Deep([[i, 2]]), Deep, Bare],
];
for (let round = 0; round < 2; round++) for (const [f, own, up] of made) {
  const seen = new Set();
  hot((i) => { const o = f(i); if (!(o instanceof own) || !(o instanceof up) || Object.getPrototypeOf(o) !== own.prototype || o.constructor !== own) assert.fail(`${f}`); if (i % 500 === 0) seen.add(o); return o; });
  assert.strictEqual(seen.size, 6);
}
{
  const f = hot(() => new Fields()); assert.strictEqual(f.a + f.b(), 3); f.add(1); assert.strictEqual(f.size, 1); assert.strictEqual(new Fields().size, 0);
  const t = hot(() => new Tagged()); assert.strictEqual(t.length, 2); assert.strictEqual(t.last, 2); assert.strictEqual(t.tag, 'x'); assert.strictEqual(JSON.stringify(t), '[1,2]'); assert(Array.isArray(t));
  const m = t.map((x) => x * 2); assert(m instanceof Tagged); assert.deepStrictEqual([...m], [2, 4]);
  const r = hot(() => { const r = new Rows(); r[2] = 5; return r; }); assert.strictEqual(r.length, 3); assert.strictEqual(r.concat([1]).constructor, Rows); assert.strictEqual(new Rows(4).length, 4); assert.strictEqual(new Rows(4, 5).length, 2);
}
// one constructor for many classes, Reflect.construct, and new.target of its own
{
  const classes = Array.from({ length: 9 }, () => class extends Bare {}), make = (C) => new C();
  hot(() => make(Bare)); for (let i = 0; i < 4000; i++) { const C = classes[i % (1 + (i >> 9))]; if (Object.getPrototypeOf(make(C)) !== C.prototype) assert.fail('prototype'); }
  const other = function () {}; other.prototype = { mine: 1 };
  const by = (C, T) => Reflect.construct(C, [], T);
  hot(() => by(Bag, Bag)); const o = by(Bag, other); assert.strictEqual(o.mine, 1); assert.throws(() => o.add(1), TypeError); assert.strictEqual(Set.prototype.add.call(o, 1).mine, 1);
  other.prototype = 5; assert.strictEqual(Object.getPrototypeOf(by(Bag, other)), Set.prototype); assert.strictEqual(Object.getPrototypeOf(by(Rows, other)), Array.prototype);
}
// what is changed later: the parent, a method of the prototype, and a constructor that throws after `super`
{
  class A extends Map { constructor() { super(); this.n = 1; } } const make = () => new A();
  hot(make); assert(make() instanceof Map && !(make() instanceof Set));
  Object.setPrototypeOf(A, Set); const s = make(); assert.strictEqual(Object.getPrototypeOf(s), A.prototype); assert.throws(() => s.set(1, 2), TypeError); assert.strictEqual(Set.prototype.add.call(s, 1).n, 1);
  Object.setPrototypeOf(A, class { constructor() { this.up = 1; } }); assert.strictEqual(make().up, 1);
  Object.setPrototypeOf(A, function () { return { odd: 1 }; }); assert.deepStrictEqual(make(), { odd: 1, n: 1 });
  Object.setPrototypeOf(A, Map); assert.strictEqual(make().set(1, 2).size, 1);
  Object.setPrototypeOf(A, null); assert.throws(make, { name: 'TypeError', message: 'Super constructor null of A is not a constructor' });
}
{
  class Odd extends Set { constructor(x) { super(); if (x === 2500) throw new Error('now'); this.x = x; } }
  assert.throws(() => hot((x) => new Odd(x)), { message: 'now' }); assert.strictEqual(new Odd(1).x, 1);
  class Twice extends Map { constructor(x) { super(); if (x) super(); } } hot(() => new Twice(false)); assert.throws(() => new Twice(true), { name: 'ReferenceError', message: 'Super constructor may only be called once' });
  class Arrow extends Array { constructor() { const f = () => super(); f(); this.k = 1; } } assert.strictEqual(hot(() => new Arrow()).k, 1);
}
{
  require('node:v8').setFlagsFromString('--expose-gc'); const gc = require('node:vm').runInNewContext('gc'), kept = [];
  for (let i = 0; i < 3000; i++) { const l = new Lru(5); l.set(i, {}); if (i % 100 === 0) kept.push(l); if (i % 700 === 0) gc(); }
  for (const [i, l] of kept.entries()) { assert.strictEqual(l.size, 1); assert.deepStrictEqual(l.get(i * 100), {}); }
}
console.log('derived_collections: ok');
