// Arrays that are prototypes, near or far, and get elements in ways that no cache is told of, while hot code knows that they had none.
'use strict';
const { deepStrictEqual, strictEqual } = require('assert');
const N = 1500;
const above = Array.prototype;
const ways = {
  push: (q) => { above.push.call(q, 'zero', 'up'); },
  splice: (q) => { above.splice.call(q, 0, 0, 'zero', 'up'); },
  unshift: (q) => { above.unshift.call(q, 'zero', 'up'); },
  fill: (q) => { q.length = 2; above.fill.call(q, 'up'); },
  assign: (q) => { Object.assign(q, ['zero', 'up']); },
  reflect: (q) => { Reflect.set(q, 0, 'zero'); Reflect.set(q, 1, 'up'); },
  index: (q) => { q[0] = 'zero'; q[1] = 'up'; },
  define: (q) => { Object.defineProperty(q, 1, { value: 'up', configurable: true, writable: true }); },
};
// what has the array that changes above it, at some distance; the last is that of any class that extends Array
const chains = {
  near: () => { const q = []; return [q, q]; },
  far: () => { const q = []; return [{ __proto__: q }, q]; },
  farther: () => { const q = []; return [{ __proto__: { __proto__: q } }, q]; },
  two: () => { const q = []; return [{ __proto__: Object.setPrototypeOf([], q) }, q]; },
  own: () => { class Own extends Array {} return [Own.prototype, above]; },
};
const clean = (q) => { delete q[1]; delete q[0]; q.length = 0; };

for (const [chain, make] of Object.entries(chains)) for (const [way, change] of Object.entries(ways)) {
  const what = `${chain} ${way}`;
  const [p, q] = make(), list = Object.setPrototypeOf([1, , 3], p);
  // a function for each use, so that each gets machine code of its own
  const uses = {
    at: new Function('o', 'i', 'return o[i]'), one: new Function('o', 'return o[1]'), has: new Function('o', 'i', 'return i in o'),
  };
  const wanted = [[undefined, undefined, false], ['up', 'up', true]];
  const all = () => [uses.at(list, 1), uses.one(list), uses.has(list, 1)];
  for (let i = 0; i < N; i++) all();
  deepStrictEqual(all(), wanted[0], what);
  change(q);
  const met = all();
  clean(q);
  deepStrictEqual(met, wanted[1], what);
  deepStrictEqual(all(), wanted[0], what);
}

// an element that comes above and may not be written keeps those below from being added
for (const [chain, make] of Object.entries(chains)) {
  const [p, q] = make(), add = new Function('o', 'i', 'o[i] = 5; return o.length');
  const list = () => Object.setPrototypeOf([1], p);
  for (let i = 0; i < N; i++) strictEqual(add(list(), 1), 2, chain);
  const seen = [];
  Object.defineProperty(q, 1, { set(v) { seen.push(v); }, configurable: true });
  const length = add(list(), 1);
  clean(q);
  strictEqual(length, 1, chain);
  deepStrictEqual(seen, [5], chain);
}
