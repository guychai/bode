'use strict';
// Properties under numbers that plain objects get one after the other, as in counts: in any order, with others among them, and where something stands in the way.
const assert = require('node:assert');
const count = (list) => { const o = {}; for (const x of list) o[x] = (o[x] || 0) + 1; return o; };
const put = (o, k, v) => { o[k] = v; return o; };
const strictPut = (o, k, v) => { 'use strict'; o[k] = v; };
for (let round = 0; round < 500; round++) {
  const o = count([3, 1, 3, 'b', 2, 'a', 1, 3, '2']);
  assert.strictEqual(JSON.stringify(o), '{"1":2,"2":2,"3":3,"b":1,"a":1}');
  assert.deepStrictEqual(Object.keys(o), ['1', '2', '3', 'b', 'a']);
  const names = []; for (const k in o) names.push(k);
  assert.strictEqual(names.join(), '1,2,3,b,a');
  assert.strictEqual(JSON.stringify({ ...o, 0: 'first' }), '{"0":"first","1":2,"2":2,"3":3,"b":1,"a":1}');
  delete o[2];
  assert.strictEqual(JSON.stringify(put(o, 2, 'new')), '{"1":2,"2":"new","3":3,"b":1,"a":1}');
  assert.strictEqual(put({}, round * 1000003, 1)[round * 1000003], 1); // each time another one
}
const big = {};
for (let i = 0; i < 400; i++) big[(i * 37) % 400] = i;
assert.strictEqual(Object.keys(big).join(), Array.from({ length: 400 }, (_, i) => i).join());
// what is refused, or goes elsewhere
for (const lock of [Object.freeze, Object.seal, Object.preventExtensions]) for (let i = 0; i < 100; i++) { const o = lock({ 1: 1 }); assert.throws(() => strictPut(o, 5, 1), TypeError); assert.strictEqual(o[5], undefined); }
const seen = [];
class Watched { set 7(v) { seen.push(v); } }
for (let i = 0; i < 100; i++) { const o = put(new Watched(), 7, i); assert.strictEqual(Object.hasOwn(o, 7), false); put(o, 8, i); assert.strictEqual(o[8], i); }
assert.strictEqual(seen.length, 100);
const fixed = Object.defineProperty({}, 9, { value: 'fixed' });
for (let i = 0; i < 100; i++) assert.throws(() => strictPut(Object.create(fixed), 9, i), TypeError);
const usual = Object.assign(Object.create(null), { 9: 'usual' });
for (let i = 0; i < 100; i++) { const o = Object.create(usual); strictPut(o, 9, i); assert.strictEqual(o[9], i); assert.strictEqual(usual[9], 'usual'); }
// now all plain objects have something under 4
const add = (o, v) => { o[4] = v; return o; };
for (let i = 0; i < 300; i++) assert.strictEqual(add({ x: 1 }, i)[4], i);
Object.defineProperty(Object.prototype, 4, { configurable: true, get() { return 'theirs'; }, set(v) { seen.push(`4:${v}`); } });
assert.strictEqual(add({ x: 1 }, 'v')[4], 'theirs');
assert.strictEqual(seen.at(-1), '4:v');
delete Object.prototype[4];
assert.strictEqual(add({ x: 1 }, 'w')[4], 'w');
const args = (function () { return arguments; })(1, 2);
for (let i = 2; i < 40; i++) args[i] = i;
assert.strictEqual(Object.keys(args).length, 40);
console.log('ok');
