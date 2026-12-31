// Object.assign to objects of classes and with other prototypes: what is above the target counts, also when it changes after many times.
'use strict';
const assert = require('node:assert'), log = [];
class Node_ { constructor(o) { Object.assign(this, o); this.spaces = this.spaces || {}; } get size() { return 1; } }
class Leaf extends Node_ { constructor(o) { super(o); this.type = 'leaf'; } }
const make = (C, o) => new C(o), opts = () => ({ value: 'a', at: 4 });
for (let i = 0; i < 3000; i++) { make(Node_, opts()); make(Leaf, opts()); }
assert.deepStrictEqual({ ...make(Leaf, opts()) }, { value: 'a', at: 4, spaces: {}, type: 'leaf' });
assert.throws(() => make(Leaf, { size: 3 }), TypeError);
// a setter above, put there late, in each of the places
Object.defineProperty(Node_.prototype, 'at', { configurable: true, set(v) { log.push(['Node', v, Object.keys(this).join()]); } });
assert.deepStrictEqual(Object.keys(make(Leaf, opts())), ['value', 'spaces', 'type']);
delete Node_.prototype.at;
for (let i = 0; i < 300; i++) make(Leaf, opts());
Object.defineProperty(Object.prototype, 'value', { configurable: true, set(v) { log.push(['Object', v, Object.keys(this).join()]); } });
assert.deepStrictEqual(Object.keys(make(Leaf, opts())), ['at', 'spaces', 'type']);
delete Object.prototype.value;
for (let i = 0; i < 300; i++) make(Leaf, opts());
Object.defineProperty(Leaf.prototype, 'at', { configurable: true, value: 1, writable: false });
assert.throws(() => make(Leaf, opts()), TypeError);
delete Leaf.prototype.at;
// another object in between, a proxy too
for (let i = 0; i < 300; i++) make(Leaf, opts());
Object.setPrototypeOf(Leaf.prototype, { __proto__: Node_.prototype, set value(v) { log.push(['between', v, Object.keys(this).join()]); } });
assert.deepStrictEqual(Object.keys(make(Leaf, opts())), ['at', 'spaces', 'type']);
Object.setPrototypeOf(Leaf.prototype, new Proxy(Node_.prototype, { set(t, k, v, r) { log.push(['proxy', k, v]); return Reflect.set(t, k, v, r); } }));
assert.deepStrictEqual(Object.keys(make(Leaf, opts())), ['value', 'at', 'spaces', 'type']);
// targets that have some already, or no prototype, or a long way up
const base = { m() { return this.value; } };
for (let i = 0; i < 600; i++) {
  const t = Object.assign(Object.create(base), { value: i }, { value: i + 1, more: 2 }, null, { at: 3 });
  assert.ok(t.m() === i + 1 && Object.keys(t).join() === 'value,more,at');
  const bare = Object.assign(Object.create(null), opts());
  assert.ok(Object.getPrototypeOf(bare) === null && Object.keys(bare).join() === 'value,at');
}
let deep = { set at(v) { log.push(['deep', v]); } };
for (let i = 0; i < 40; i++) deep = Object.create(deep);
for (let i = 0; i < 100; i++) assert.deepStrictEqual(Object.keys(Object.assign(Object.create(deep), opts())), ['value']);
assert.strictEqual(log.length, 107);
assert.deepStrictEqual(log.slice(0, 5), [['Node', 4, 'value'], ['Object', 'a', ''], ['between', 'a', ''], ['proxy', 'value', 'a'], ['proxy', 'at', 4]]);
