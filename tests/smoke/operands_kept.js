// What operators work with stays alive when a setter, getter or trap that they call lets go of it and collects.
'use strict';
require('v8').setFlagsFromString('--expose-gc');
const gc = require('vm').runInNewContext('gc');
function collect() { gc(); const a = []; for (let i = 0; i < 300; i++) a.push({ i, of: [i] }); gc(); return a; }
const same = (what, a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a)}`); };
const into = () => Object.defineProperty({}, 'x', { get() { return null; }, set(v) { v = null; collect(); } });
const key = 'x';
for (let round = 0; round < 3; round++) {
  same('set', (into().x = { a: [1, 2] }).a, [1, 2]);
  same('set by key', (into()[key] = { a: [1, 2] }).a, [1, 2]);
  same('logical', (into().x ??= { a: [1, 2] }).a, [1, 2]);
  same('logical by key', (into()[key] ||= [1, 2, 3]), [1, 2, 3]);
  same('strict', Reflect.set(into(), 'x', {}), true);
  // instanceof: the value, the function, and the prototype that a getter gives
  class Sub extends Array {}
  const asked = () => new Proxy(function () {}, { get(t, k) { collect(); return k === 'prototype' ? Array.prototype : undefined; } });
  same('instanceof', new Sub() instanceof asked(), true);
  const fresh = () => new Proxy({}, { getPrototypeOf() { collect(); return null; } });
  const made = () => new Proxy(function () {}, { get(t, k) { return k === 'prototype' ? { of: [collect().length] } : undefined; } });
  same('instanceof none', fresh() instanceof made(), false);
  const own = { [Symbol.hasInstance](v) { collect(); return v.a.length === 2; } };
  same('hasInstance', { a: [1, 2] } instanceof own, true);
}
console.log('ok');
