// flatMap: lists, values and all else that a callback can give, and arrays, prototypes and species that change while it runs
'use strict';
const assert = require('node:assert');
const same = (a, b, why) => assert.deepStrictEqual(a, b, why);
const gives = {
  lists: [(x) => [x, x + 1], [1, 2, 2, 3, 3, 4]],
  some: [(x) => (x === 2 ? [] : [x]), [1, 3]],
  nothing: [() => [], []],
  values: [(x) => x * 2, [2, 4, 6]],
  texts: [(x) => `t${x}`, ['t1', 't2', 't3']],
  objects: [(x) => ({ x }), [{ x: 1 }, { x: 2 }, { x: 3 }]],
  mixed: [(x) => (x & 1 ? x : [x, [x]]), [1, 2, [2], 3]],
  holes: [(x) => [x, , x], [1, 1, 2, 2, 3, 3]],
  odd: [(x) => (x === 1 ? undefined : x === 2 ? null : [undefined]), [undefined, null, undefined]],
  views: [(x) => new Uint8Array(x), [new Uint8Array(1), new Uint8Array(2), new Uint8Array(3)]],
  spreadable: [(x) => ({ [Symbol.isConcatSpreadable]: true, length: 1, 0: x }), [1, 2, 3].map((x) => ({ [Symbol.isConcatSpreadable]: true, length: 1, 0: x }))],
  iterable: [(x) => new Set([x]), [new Set([1]), new Set([2]), new Set([3])]],
  proxies: [(x) => new Proxy([x, x], {}), [1, 1, 2, 2, 3, 3]],
};
for (const [name, [f, wanted]] of Object.entries(gives)) {
  const mapped = (list, g) => list.flatMap(g), list = [1, 2, 3];
  for (let i = 0; i < 600; i++) { const r = mapped(list, f); if (r.length !== wanted.length || i % 100 === 0) same(r, wanted, name); }
  // the same call with all the others
  for (const [other, [g, result]] of Object.entries(gives)) for (let i = 0; i < 3; i++) same(mapped(list, g), result, `${name}, then ${other}`);
}

// what the callback is given, and holes of the array itself
{
  const said = [], me = {}, list = [1, , 3];
  const f = function (x, i, all) { said.push([x, i, all === list, this === me]); return [i]; };
  for (let i = 0; i < 500; i++) { said.length = 0; same(list.flatMap(f, me), [0, 2]); }
  same(said, [[1, 0, true, true], [3, 2, true, true]]);
}
// the order in which a proxy is asked
{
  const said = [];
  const p = new Proxy([7, , 8], { get(t, k) { said.push(`get ${String(k)}`); return t[k]; }, has(t, k) { said.push(`has ${String(k)}`); return k in t; } });
  const run = (list, f) => list.flatMap(f);
  for (let i = 0; i < 500; i++) run([1], () => [1]);
  same(run([1], () => p), [7, 8]);
  same(said, ['get length', 'has 0', 'get 0', 'has 1', 'has 2', 'get 2']);
  const gone = Proxy.revocable([], {}); gone.revoke();
  for (let i = 0; i < 50; i++) assert.throws(() => run([1], () => gone.proxy), { name: 'TypeError', message: "Cannot perform 'IsArray' on a proxy that has been revoked" });
}
// an array that changes under way, errors, and their traces
{
  const run = (list, f) => list.flatMap(f);
  for (let i = 0; i < 300; i++) {
    const list = [1, 2, 3];
    same(run(list, (x) => { if (x === 1) list.push(9); if (x === 2) list.length = 2; return [x]; }), [1, 2]);
    assert.throws(() => run([1, 2], (x) => { if (x === 2) throw new RangeError('no'); return [x]; }), RangeError);
  }
  let trace;
  for (let i = 0; i < 300; i++) run([1], function inner() { trace = new Error('x').stack; return []; });
  assert.match(trace.split('\n')[2], /at Array\.flatMap \(<anonymous>\)/);
  assert.throws(() => run([1], 5), { message: 'number 5 is not a function' });
}
// getters and values behind the holes of the lists
{
  const run = (list, f) => list.flatMap(f), holed = () => [1, , 3];
  for (let i = 0; i < 500; i++) same(run([0], holed), [1, 3]);
  Array.prototype[1] = 'P';
  try { const r = run([0], holed); assert.strictEqual(r.length, 3); assert.strictEqual(r[1], 'P'); } finally { delete Array.prototype[1]; }
  same(run([0], holed), [1, 3]);
}
// species
{
  class L extends Array {}
  const run = (list, f) => list.flatMap(f), f = (x) => [x, x];
  for (let i = 0; i < 500; i++) run([1, 2], f);
  const r = run(L.from([1, 2]), f);
  assert.ok(r instanceof L); same([...r], [1, 1, 2, 2]);
  const own = [1, 2]; own.constructor = { [Symbol.species]: L };
  assert.ok(run(own, f) instanceof L);
  Array.prototype.constructor = L;
  try { assert.ok(run([1, 2], f) instanceof L); } finally { Array.prototype.constructor = Array; }
}
