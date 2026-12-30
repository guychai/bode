'use strict';
// Getters of the library asked through Reflect.get for another object than the one they are found on: they speak of the receiver, however hot the code is.
const assert = require('node:assert');
const typed = new Uint8Array(4), longer = new Uint8Array(new ArrayBuffer(12), 2, 7), map = new Map([[1, 1]]), more = new Map([[1, 1], [2, 2], [3, 3]]);
const cases = [
  [typed, longer, { length: 7, byteLength: 7, byteOffset: 2, buffer: longer.buffer }],
  [new Float64Array(3), new Float64Array(5), { length: 5, byteLength: 40 }],
  [map, more, { size: 3 }],
  [new Set([1, 2]), new Set([5]), { size: 1 }],
  [new ArrayBuffer(8), new ArrayBuffer(3), { byteLength: 3 }],
  [new DataView(new ArrayBuffer(8)), new DataView(new ArrayBuffer(6), 1), { byteLength: 5, byteOffset: 1 }],
  [/a/g, /b/i, { source: 'b', flags: 'i', global: false, ignoreCase: true }],
  [Buffer.alloc(3), Buffer.alloc(9), { length: 9 }],
];
const outcome = (f) => { try { return f(); } catch (e) { return e.name; } };
for (const [own, other, wanted] of cases) {
  for (const name of Object.keys(wanted)) {
    // (each its own code, so that one kind does not spoil it for the next)
    const read = new Function('o', 'r', `return Reflect.get(o, '${name}', r);`), keyed = new Function('o', 'k', 'r', 'return Reflect.get(o, k, r);'), plain = new Function('o', `return o.${name};`);
    const trap = new Proxy(own, { get(t, k, r) { return Reflect.get(t, k, r); } }), bare = new Proxy(own, {}), through = new Function('p', `return p.${name};`);
    const self = own[name], proxied = own instanceof RegExp ? undefined : 'TypeError';
    for (let i = 0; i < 1500; i++) {
      assert.strictEqual(plain(own), self);
      // (this is what puts the getter where machine code finds it)
      assert.strictEqual(own[i & 1 ? name : 'none'], i & 1 ? self : undefined);
      assert.strictEqual(Reflect.get(own, name), self);
      assert.strictEqual(read(own, own), self);
      assert.strictEqual(read(own, other), wanted[name]);
      assert.strictEqual(keyed(own, name, i & 1 ? other : own), i & 1 ? wanted[name] : self);
      if (proxied !== undefined && i % 3 === 0) {
        assert.strictEqual(outcome(() => read(own, {})), own instanceof Uint8Array || own instanceof Float64Array ? outcome(() => own.__lookupGetter__(name).call({})) : proxied);
        assert.strictEqual(outcome(() => through(trap)), outcome(() => own.__lookupGetter__(name).call(trap)));
        assert.strictEqual(outcome(() => through(bare)), outcome(() => own.__lookupGetter__(name).call(bare)));
      }
    }
  }
}
{
  // the same with typed arrays only, where one place in the code meets three receivers
  const u = new Uint8Array(4), v = new Uint8Array(7), o = {}, seen = {};
  const get = (r) => Reflect.get(u, 'length', r), names = ['a', 'length'];
  for (let i = 0; i < 3000; i++) {
    u[names[i & 1]]; Reflect.get(u, 'length');
    let r;
    try { r = get(i & 1 ? v : i & 2 ? u : o); } catch (e) { r = e.name; }
    const k = (i & 1 ? 'v' : i & 2 ? 'u' : 'o') + r;
    seen[k] = (seen[k] || 0) + 1;
  }
  assert.deepStrictEqual(seen, { oTypeError: 750, v7: 1500, u4: 750 });
}
{
  // found on what is above the object, asked by `super`, and for objects that only have the prototype of the one that the code has met: the getters answer for `this` alone
  const make = (own, proto) => [own, Object.create(own), Object.create(proto), Object.setPrototypeOf(proto === Map.prototype ? new Set() : new Map(), proto)];
  for (const [own, , wanted] of cases) {
    if (own instanceof RegExp) continue;
    for (const name of Object.keys(wanted)) {
      const getter = own.__lookupGetter__(name), read = new Function('o', `return o.${name};`), keyed = new Function('o', 'k', 'return o[k];'), reflected = new Function('o', 'k', 'return Reflect.get(o, k);');
      const fused = new Function('o', `let n = 0; for (let i = 0; i < o.${name}; i++) n++; return n;`), above = { __proto__: own, get asked() { return super[name]; }, now: new Function(`return { m() { return super.${name}; } }`)().m };
      const lifted = Object.setPrototypeOf(new Function(`return { m() { return super.${name}; } }`)(), own), all = make(own, Object.getPrototypeOf(own));
      for (let i = 0; i < 1500; i++) {
        const o = all[i < 700 ? 0 : i % 4], want = outcome(() => getter.call(o));
        assert.strictEqual(outcome(() => read(o)), want);
        assert.strictEqual(outcome(() => keyed(o, i & 1 ? name : 'none')), i & 1 ? want : undefined);
        assert.strictEqual(outcome(() => reflected(o, name)), want);
        assert.strictEqual(outcome(() => fused(o)), typeof want === 'number' ? want : typeof want === 'string' ? want : 0);
        assert.strictEqual(outcome(() => above.asked), outcome(() => getter.call(above)));
        // (a method of an object above the array, called on the array and on what is none)
        assert.strictEqual(outcome(() => lifted.m.call(i & 1 ? own : lifted)), outcome(() => getter.call(i & 1 ? own : lifted)));
      }
    }
  }
}
console.log('ok');
