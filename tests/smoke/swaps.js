// Array literals that a pattern takes apart at once: no array is made, and nobody can tell.
const log = [];
const show = (...a) => log.push(a.map(String).join(' '));
{ let a = 1, b = 2, c = 3; [a, b] = [b, a]; [a, b, c] = [c, a, b]; show(a, b, c); [a] = [b, show('evaluated')]; show(a); [a, b, c] = [7]; show(a, b, c); }
{ const o = { x: 1, y: 2, n: { z: 3 } }, l = [1, 2, 3, 4]; [o.x, o.y] = [o.y, o.x]; [l[0], l[o.n.z]] = [l[3], l[0]]; [o.n.z, l[1], l[1 + 1]] = [l[1], l[2], o.n.z]; show(JSON.stringify(o), l); }
{ const [p, q] = [1, 'two'], [r, s, t] = [p, q]; var [u, v] = [r + 1, s], w; show(p, q, r, s, t, u, v); [w] = [[1, 2]]; show(w.length); [w, w] = [1, 2]; show(w); }
{ let i = 0; const l = [10, 20, 30]; [i, l[i]] = [2, 99]; show(i, l); [l[i], i] = [5, 0]; show(i, l); }
// the value of the assignment is wanted
{ let a = 1, b = 2; const r = [a, b] = [b, a]; show(r, r.length); const f = () => [a, b] = [b, a]; show(f(), a, b); show(eval('let q, z; [q, z] = [1, 2]')); }
// order: values, then each target and its value
{
  const t = (n) => { show('target', n); return { set v(x) { show('set', n, x); } }; }, g = (n) => { show('value', n); return n; };
  const o = { get a() { return t('a'); }, get b() { return t('b'); } };
  [o.a.v, o.b.v] = [g(1), g(2), g(3)];
  let dead = null; try { [o.a.v, dead.v, o.b.v] = [g(1), g(2), g(3)]; } catch (e) { show(e.constructor.name); }
  try { const k = 1; [k] = [2]; } catch (e) { show(e.constructor.name); }
  try { [soon, soon] = [1, 2]; let soon; } catch (e) { show(e.constructor.name); }
  try { let [x, y] = [y, 1]; } catch (e) { show(e.constructor.name); }
  try { 'use strict'; const z = Object.freeze({ p: 1 }); (function () { 'use strict'; [z.p] = [2]; })(); } catch (e) { show(e.constructor.name); }
}
// a function with variables of others, a generator, an async function
function* gen() { let a = 1, b = 2; [a, b] = [yield a, yield b]; show(a, b); try { [a, b] = [yield 'c', b]; } finally { show('finally', a, b); } }
{ const it = gen(); it.next(); it.next('x'); it.next('y'); it.return(5); }
{ let a = 1, b = 2; const swap = () => { [a, b] = [b, a]; }; for (let i = 0; i < 5; i++) swap(); show(a, b); const { c = 9 } = {}; let [d, e] = [c, () => d]; show(d, e()); }
with ({ a: 1, b: 2 }) { [a, b] = [b, a]; show(a, b); }
globalThis.ga = 1; globalThis.gb = 2; (() => { [ga, gb] = [gb, ga]; show(ga, gb); })();
// hot
const hot = {
  fib(n) { let p = 0, q = 1; for (let i = 0; i < n; i++) [p, q] = [q, (p + q) | 0]; return p; },
  gcd(n) { let a = n * 12, b = 18; while (b) [a, b] = [b, a % b]; return a; },
  turn(n) { const l = [1, 2, 3, 4, 5]; for (let i = 0; i < n; i++) [l[i % 5], l[(i + 2) % 5]] = [l[(i + 2) % 5], l[i % 5]]; return l.join(''); },
  mixed(n) { let a = 0, b = 'x'; for (let i = 0; i < n; i++) { const [x, y] = [i, i * 0.5]; [a, b] = [b, x + y]; } return a + ',' + b; },
  props(n) { const o = { a: 1, b: { c: 2 } }; for (let i = 0; i < n; i++) [o.a, o.b] = [o.b, o.a]; return JSON.stringify(o); },
};
const run = (n) => Object.keys(hot).map((k) => hot[k](n)).join(' ');
for (let r = 0; r < 300; r++) run(40);
show(run(7), run(1000));
// a program that changes how arrays are gone through, in the middle and before
const proto = Object.getPrototypeOf([][Symbol.iterator]());
{
  let a, seen = 0;
  const o = { set v(x) { proto.return = function () { seen++; show('return', this.next().value); return {}; }; } };
  [o.v, a] = [1, 2, 3]; show(a, seen);
  delete proto.return; [o.v] = [1, 2, 3]; show(seen);
  delete proto.return; try { [o.v, null.x, a] = [1, 2, 3]; } catch (e) { show(e.constructor.name, seen); }
  show(run(7), seen > 5); delete proto.return; show(run(7));
}
{
  const values = Array.prototype[Symbol.iterator];
  Array.prototype[Symbol.iterator] = function* () { for (let i = 0; i < this.length; i++) yield this[i] + 100; };
  let a = 1, b = 2; [a, b] = [b, a]; const [c, d] = [1, 2]; const o = {}; [o.x, o.y] = [5, 6];
  const hotter = hot.fib(4);
  Array.prototype[Symbol.iterator] = values;
  show(a, b, c, d, o.x, o.y, hotter, run(7));
}
{ const next = proto.next; let n = 0; proto.next = function () { n++; return next.call(this); }; let a = 1, b = 2; [a, b] = [b, a]; proto.next = next; show(a, b, n); }
console.log(log.join('\n'));
