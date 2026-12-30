// A proxy that is its own prototype: looking for what is not there never ends, and says so soon. And proxies on proxies, as deep as Node allows.
'use strict';
const assert = require('node:assert');
const p = new Proxy({ here: 1 }, {});
Object.setPrototypeOf(p, p);
const o = Object.create(p), full = { name: 'RangeError', message: 'Maximum call stack size exceeded' };
for (let i = 0; i < 40; i++) {
  assert.throws(() => o.missing, full);
  assert.throws(() => { o.missing = 1; }, full);
  assert.throws(() => 'missing' in o, full);
  assert.strictEqual(o.here, 1);
}
let deep = { end: 'found' };
for (let i = 0; i < 900; i++) deep = new Proxy(deep, {});
assert.strictEqual(deep.end, 'found');
deep.more = 2;
assert.deepStrictEqual(Object.keys(deep), ['end', 'more']);
for (let i = 0; i < 3000; i++) deep = new Proxy(deep, {});
assert.strictEqual(deep.end, 'found');
assert.ok('more' in deep && !('other' in deep));
