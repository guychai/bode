// JSON.stringify keeps what comes before the values of objects of one shape from one call to the next: that must be forgotten when the shape changes its meaning
'use strict';
const assert = require('node:assert');
require('node:v8').setFlagsFromString('--expose-gc');
const gc = require('node:vm').runInNewContext('gc');

/** The text put together by hand, for objects of numbers and texts that need no escapes. */
const by = (o) => `{${Object.keys(o).map((k) => `"${k}":${typeof o[k] === 'string' ? `"${o[k]}"` : o[k]}`).join(',')}}`;

// the same shapes over and over, more of them than are kept
const shapes = Array.from({ length: 20 }, (_, k) => (i) => ({ ['only' + k]: i, a: i + 1, 'a longer name with spaces': 'x' + i }));
for (let i = 0; i < 4000; i++) { const o = shapes[i % (i % 50 === 0 ? 20 : 3)](i); assert.strictEqual(JSON.stringify(o), by(o)); }

// an object that is a dictionary: its keys change, and it stays the same to those who look at its number
const table = {};
for (let i = 0; i < 300; i++) table['key' + i] = i;
for (let i = 0; i < 300; i++) {
  delete table['key' + i];
  if (i % 3 === 0) table['late' + i] = 'x';
  assert.strictEqual(JSON.stringify(table), by(table));
  assert.strictEqual(JSON.stringify([table, { i }, table]), `[${by(table)},{"i":${i}},${by(table)}]`);
}

// attributes, values that are left out, symbols and accessors, with a shape that is known already
const make = () => ({ a: 1, b: 2, c: 3 });
for (let i = 0; i < 200; i++) assert.strictEqual(JSON.stringify(make()), '{"a":1,"b":2,"c":3}');
for (let i = 0; i < 20; i++) {
  const o = make(), p = make(), q = make(), r = make();
  Object.defineProperty(o, 'b', { enumerable: false });
  assert.strictEqual(JSON.stringify(o), '{"a":1,"c":3}');
  Object.defineProperty(p, 'b', { get() { return 'got' + i; } });
  assert.strictEqual(JSON.stringify(p), `{"a":1,"b":"got${i}","c":3}`);
  q.a = undefined; q.b = () => 1; q[Symbol('s')] = 4;
  assert.strictEqual(JSON.stringify(q), '{"c":3}');
  q.a = Symbol('v'); q.c = NaN;
  assert.strictEqual(JSON.stringify(q), '{"c":null}');
  r.toJSON = () => [i];
  assert.strictEqual(JSON.stringify(r), `[${i}]`);
  assert.strictEqual(JSON.stringify(make()), '{"a":1,"b":2,"c":3}');
}
Object.prototype.toJSON = function () { return Object.keys(this).length; };
assert.strictEqual(JSON.stringify(make()), '3');
delete Object.prototype.toJSON;
assert.strictEqual(JSON.stringify(make()), '{"a":1,"b":2,"c":3}');

// what fails in the middle, and calls within calls
const circle = make();
circle.b = { circle };
for (let i = 0; i < 5; i++) assert.throws(() => JSON.stringify(circle), TypeError);
assert.throws(() => JSON.stringify({ a: 1, b: 2n }), TypeError);
assert.strictEqual(JSON.stringify({ a: make(), b: { toJSON() { return JSON.stringify(make()) + JSON.stringify([make()]); } }, c: make() }),
  '{"a":{"a":1,"b":2,"c":3},"b":"{\\"a\\":1,\\"b\\":2,\\"c\\":3}[{\\"a\\":1,\\"b\\":2,\\"c\\":3}]","c":{"a":1,"b":2,"c":3}}');

// all ways to call it
const o = { a: [1, { b: 2 }], c: 'd' };
assert.strictEqual(JSON.stringify(o, null), '{"a":[1,{"b":2}],"c":"d"}');
assert.strictEqual(JSON.stringify(o, undefined, null), '{"a":[1,{"b":2}],"c":"d"}');
assert.strictEqual(JSON.stringify(o, null, 1), '{\n "a": [\n  1,\n  {\n   "b": 2\n  }\n ],\n "c": "d"\n}');
assert.strictEqual(JSON.stringify(o, ['c', 'a']), '{"c":"d","a":[1,{}]}');
assert.strictEqual(JSON.stringify(o, (k, v) => (k === 'c' ? undefined : v)), '{"a":[1,{"b":2}]}');
assert.deepStrictEqual([undefined, () => 1, Symbol('x')].map((v) => JSON.stringify(v)), [undefined, undefined, undefined]);
assert.deepStrictEqual([null, true, -0, 1.5, 'é"', [], {}].map((v) => JSON.stringify(v)), ['null', 'true', '0', '1.5', '"é\\""', '[]', '{}']);

// so many shapes that their numbers are used again for others after a collection
for (let round = 0; round < 6; round++) {
  let kept = [];
  for (let i = 0; i < 60000; i++) {
    const p = { ['r' + round + 'n' + i]: i, z: round };
    if (i % 1000 === 0) kept.push(p);
    if (i % 100 === 0) { JSON.stringify(p); assert.strictEqual(JSON.stringify(p), `{"r${round}n${i}":${i},"z":${round}}`); }
  }
  gc();
  for (const p of kept) assert.strictEqual(JSON.stringify(p), by(p));
  kept = undefined;
  gc();
}
