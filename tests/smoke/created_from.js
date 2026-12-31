'use strict';
// Object.create of all kinds of prototypes, again and again.
const assert = require('assert');
const make = (p) => Object.create(p);
const base = { own: 1, hello() { return 'hello ' + this.name2; } };
class Named { constructor(n) { this.name = n; } get loud() { return this.name2.toUpperCase(); } }
const frozen = Object.freeze({ f: 1 });
const proxy = new Proxy({ far: 'away' }, {});
const kinds = [base, Named.prototype, Object.prototype, null, frozen, proxy, [1, 2], () => 3, Object.create(null)];

for (let i = 0; i < 3000; i++) {
  const p = kinds[i % kinds.length];
  const o = make(p);
  assert.strictEqual(Object.getPrototypeOf(o), p);
  assert.strictEqual(Object.keys(o).length, 0);
  assert(Object.isExtensible(o));
  if (p !== frozen) { o.name2 = 'n' + i; assert.strictEqual(o.name2, 'n' + i); }
  for (let k = 0; k < 12; k++) o['p' + k] = k;
  assert.strictEqual(o.p11, 11);
  if (p === base) assert.strictEqual(o.hello(), 'hello n' + i);
  if (p === Named.prototype) assert.strictEqual(o.loud, 'N' + i);
  if (p === proxy) assert.strictEqual(o.far, 'away');
  if (p === null) assert.strictEqual(o.toString, undefined);
  if (Array.isArray(p)) { assert(!Array.isArray(o)); assert.strictEqual(o.length, 2); }
}
// each time another one, as Koa does
const app = { context: { get url() { return this.req; } } };
for (let i = 0; i < 1000; i++) {
  const c = Object.create(Object.create(app.context));
  c.req = i;
  assert.strictEqual(c.url, i);
}
// prototypes that change after objects were made of them
for (let i = 0; i < 500; i++) {
  const p = { v: i };
  const a = Object.create(p), b = Object.create(p);
  assert.strictEqual(a.v + b.v, 2 * i);
  p.v = -1; p.w = i;
  assert.strictEqual(a.v + b.w, i - 1);
  Object.setPrototypeOf(p, { deep: 5 });
  assert.strictEqual(a.deep, 5);
}
// what is no prototype, and a second argument
for (const bad of [undefined, 1, 'a', true, Symbol.iterator, 5n]) assert.throws(() => make(bad), { name: 'TypeError', message: /^Object prototype may only be an Object or null: / });
for (let i = 0; i < 300; i++) {
  const o = Object.create(base, { x: { value: i, enumerable: true } });
  assert.deepStrictEqual(Object.entries(o), [['x', i]]);
  assert.strictEqual(Object.create(base, undefined).own, 1);
}
// kept while others come and go
const kept = [];
for (let i = 0; i < 20000; i++) { const o = make(i % 2 ? base : null); o.i = i; if (i % 100 === 0) kept.push(o); }
kept.forEach((o, i) => assert.strictEqual(o.i, i * 100));
// create of another realm
const vm = require('vm');
const there = vm.runInNewContext('Object.create');
for (let i = 0; i < 300; i++) assert.strictEqual(Object.getPrototypeOf(there(base)), base);
