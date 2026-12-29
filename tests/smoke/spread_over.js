// An object literal in which a later spread replaces a property that was just written: what it was is not what it is, neither numbers nor objects.
const { deepStrictEqual, strictEqual } = require('assert');
const { is } = Object;
function doubles(o, x) { const v = x * 1.5, r = { ...o, p: v, ...o }; return r.p; }
function integers(o, x) { const v = (x + 1) | 0, r = { ...o, p: v, ...o }; return r.p + 1; }
function first(o, x) { const r = { p: x * 0.5, ...o, s: x }; return r.p; }
function objects(o, x) { const r = { ...o, p: { a: x, b: x + 1, c: 7 }, ...o }; return r.p.b; }
function twice(o, u, x) { const r = { ...o, p: { a: x }, ...u, q: { a: x }, ...o }; return [r.p.a, r.q.a, r.p, r.q]; }
function stays(o, x) { const { q, ...rest } = o, r = { ...rest, q: x * 1.5 }; return r.q; }
const other = { z: 0, b: 'right', a: 'own' };
for (let i = 0; i < 6000; i++) {
  const o = { q: other, p: i % 1000 === 999 ? 'text' : 4, r: 0 }, u = { p: 1 };
  strictEqual(doubles(o, i), o.p);
  strictEqual(integers(o, i), o.p + 1);
  strictEqual(first(o, i), o.p);
  strictEqual(is(doubles({ p: 0, r: 1 }, -0), 0), true);
  strictEqual(is(doubles({ p: -0, r: 1 }, 0), -0), true);
  strictEqual(objects({ q: 1, p: other }, i), 'right');
  deepStrictEqual(twice({ p: other, q: { x: 1, y: 2, z: 3, a: i } }, u, i), ['own', i, other, { x: 1, y: 2, z: 3, a: i }]);
  strictEqual(stays(o, 2), 3);
}
