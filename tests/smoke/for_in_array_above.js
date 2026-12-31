// `for…in` in hot code over objects with an array above them, near or far, that gets elements in ways that no cache is told of.
'use strict';
const { strictEqual } = require('assert');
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
  const what = `${chain} ${way}`, [p, q] = make();
  const names = new Function('o', 'const all = []; for (const k in o) all[all.length] = k; return all.join()');
  const o = Object.create(p);
  o.own = 1;
  for (let i = 0; i < N; i++) names(o);
  strictEqual(names(o), 'own', what);
  change(q);
  const shown = names(o);
  clean(q);
  strictEqual(shown, way === 'define' ? 'own' : 'own,0,1', what);
  strictEqual(names(o), 'own', what);
}
