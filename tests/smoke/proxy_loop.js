'use strict';
// A proxy that is its own prototype: whoever walks along the prototypes gets a RangeError at some point, instead of going on without end.
const assert = require('assert');
const p = new Proxy({ k: 1 }, {});
Object.setPrototypeOf(p, p);
const full = { name: 'RangeError', message: 'Maximum call stack size exceeded' };
const names = (o) => { const all = []; for (const k in o) all.push(k); return all.join(); };
for (const walk of [
  () => names(p), () => p instanceof Array, () => Array.prototype.isPrototypeOf(p), () => p.__lookupGetter__,
  () => Object.prototype.__lookupGetter__.call(p, 'none'), () => Iterator.from({ __proto__: p, next() {}, [Symbol.iterator]: undefined }),
  () => p.none, () => 'none' in p, () => { p.none = 1; },
]) assert.throws(walk, full, String(walk));
assert.strictEqual(p.k, 1);
assert.strictEqual(names(Object.create(p)), 'k');
