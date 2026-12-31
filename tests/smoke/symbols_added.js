// Properties under symbols that one and the same place adds to objects of many shapes.
const assert = require('node:assert');
const kA = Symbol('a'), kB = Symbol('b'), kSet = Symbol('set'), kFixed = Symbol('fixed');
const many = Array.from({ length: 24 }, (_, i) => new Function(`return class C${i} { constructor() { ${Array.from({ length: i % 12 }, (_, k) => `this.f${k + (i > 11 ? 5 : 0)} = ${k};`).join(' ')} } }`)());
const give = (o, v) => { o[kA] = v; o[kB] = v + 1; o[kA] = v + 2; return o; };
const keyed = (o, k, v) => { o[k] = v; return o; };
for (let i = 0; i < 6000; i++) {
  const o = give(new many[i % 24](), i), n = (i % 24) % 12;
  assert.strictEqual(o[kA], i + 2); assert.strictEqual(o[kB], i + 1);
  if (i % 97 === 0) {
    assert.deepStrictEqual(Reflect.ownKeys(o).slice(n), [kA, kB]);
    assert.strictEqual(Object.keys(o).length, n);
    assert.deepStrictEqual(Object.getOwnPropertyDescriptor(o, kA), { value: i + 2, writable: true, enumerable: true, configurable: true });
    o.later = 1; assert.deepStrictEqual(Reflect.ownKeys(o).slice(-3), ['later', kA, kB]);
  }
}
// what does not let itself be given anything, and what decides for itself, among them
const seen = [];
class Decides { set [kSet](v) { seen.push(v); } }
const fixed = Object.create(Object.freeze({ [kFixed]: 'up' }));
const strict = (o, k, v) => { 'use strict'; try { o[k] = v; return 'done'; } catch (e) { return e.constructor.name; } };
for (let i = 0; i < 6000; i++) {
  const of = new many[i % 24]();
  assert.strictEqual(strict(of, i & 1 ? kSet : kFixed, i), 'done');
  switch (i % 50) {
    case 7: assert.strictEqual(strict(Object.freeze(of), kA, 1), 'TypeError'); assert.strictEqual(of[kA], undefined); break;
    case 11: assert.strictEqual(strict(Object.preventExtensions(new many[3]()), kB, 1), 'TypeError'); break;
    case 19: { const d = new Decides(); assert.strictEqual(strict(d, kSet, i), 'done'); assert.deepStrictEqual(Reflect.ownKeys(d), []); assert.strictEqual(seen.at(-1), i); break; }
    case 23: { const f = Object.create(fixed); assert.strictEqual(strict(f, kFixed, 1), 'TypeError'); assert.strictEqual(f[kFixed], 'up'); break; }
    case 29: { const l = keyed([1, 2], kA, i); assert.deepStrictEqual([l.length, l[kA], l[1]], [2, i, 2]); l.push(3); assert.strictEqual(l[2], 3); break; }
    case 31: { const f = keyed(() => 1, kA, i); assert.strictEqual(f[kA], i); break; }
    case 37: { const log = [], p = new Proxy({}, { set(t, k, v) { log.push(k); t[k] = v; return true; } }); keyed(p, kB, i); assert.deepStrictEqual(log, [kB]); break; }
    case 41: { const o = keyed(keyed(keyed({}, 'b', 1), kA, 2), 1, 3); assert.deepStrictEqual(Reflect.ownKeys(o), ['1', 'b', kA]); break; }
  }
}
// symbols that mean something, given in the same way
for (let i = 0; i < 3000; i++) {
  const o = keyed(new many[i % 24](), i % 3 ? Symbol.toPrimitive : Symbol.iterator, i % 3 ? () => i : function* () { yield i; });
  if (i % 3) assert.strictEqual(o + 1, i + 1); else assert.deepStrictEqual([...o], [i]);
}
// a prototype gets a setter in the end
const last = (o) => { o[kB] = 1; return o; };
for (let i = 0; i < 3000; i++) last(new many[i % 24]());
let calls = 0;
Object.defineProperty(many[5].prototype, kB, { set() { calls++; }, configurable: true });
for (let i = 0; i < 240; i++) assert.strictEqual(Object.hasOwn(last(new many[i % 24]()), kB), i % 24 !== 5);
assert.strictEqual(calls, 10);
console.log('ok');
