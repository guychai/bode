'use strict';
// Lists that are longer than a call may have are a RangeError also where a proxy is called or constructed with them, however hot the code is.
const assert = require('node:assert');
const long = Array(130000).fill(1), short = [1, 2, 3], count = function (...a) { return a.length; };
class C { constructor(...a) { this.n = a.length; } }
const bare = new Proxy(count, {}), given = new Proxy(count, { apply: (t, self, a) => a.length }), passed = new Proxy(count, { apply: (t, self, a) => Reflect.apply(t, self, a) }), spread = new Proxy(count, { apply: (t, self, a) => t(...a) });
const made = new Proxy(C, {}), trapped = new Proxy(C, { construct: (t, a, n) => Reflect.construct(t, a, n) });
const ways = {
  apply: (l) => Reflect.apply(count, null, l), construct: (l) => Reflect.construct(C, l).n, target: (l) => Reflect.construct(C, l, made).n,
  bareApply: (l) => Reflect.apply(bare, null, l), bareCall: (l) => bare.apply(null, l), bareSpread: (l) => bare(...l),
  givenApply: (l) => Reflect.apply(given, null, l), givenSpread: (l) => given(...l), passedApply: (l) => Reflect.apply(passed, null, l), spreadSpread: (l) => spread(...l),
  madeConstruct: (l) => Reflect.construct(made, l).n, madeNew: (l) => new made(...l).n, trappedConstruct: (l) => Reflect.construct(trapped, l).n, trappedNew: (l) => new trapped(...l).n,
};
for (const [name, way] of Object.entries(ways)) for (let i = 0; i < 4000; i++) {
  if (i % 400 !== 399) assert.strictEqual(way(short), 3, name);
  else assert.throws(() => way(long), { name: 'RangeError', message: 'Maximum call stack size exceeded' }, name);
}
console.log('ok');
