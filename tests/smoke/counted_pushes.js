'use strict';
// Arrays that grow by push in loops: how many elements there are is only counted in a register, whatever comes between.
const out = [];
const attempt = (f) => { try { return f(); } catch (e) { return e.name; } };
const tell = (name, v) => out.push(name + ' ' + JSON.stringify(v));
class Rows extends Array {}

const plain = (n) => { const l = []; let last = 0; for (let i = 0; i < n; i++) last = l.push(i); return [l.length, last, l[n - 1]]; };
const same = (n) => { const l = [], m = n % 2 ? l : []; for (let i = 0; i < n; i++) { l.push(i); m.push(-i); if (m.length > 30) m.length = 3; } return [l.length, m.length, l.at(-1), m.at(-1)]; };
const mixed = (n) => { const l = [0]; for (let i = 0; i < n; i++) { l.push(i / 2); l[l.length] = 's' + i; if (i % 5 === 4) l.pop(); l.push(l.length); } return [l.length, l.slice(-4)]; };
const stack = (n) => { const l = []; let sum = 0; for (let i = 0; i < n; i++) { l.push(i); if (i % 3 === 2) sum += l.pop() + l.pop(); } return [l.length, sum]; };
const callback = (n) => { const l = []; const add = (x) => { l.push(x); return l.length; }; let sum = 0; for (let i = 0; i < n; i++) { l.push(i); sum += add(i); } return [l.length, sum]; };
const subclass = (n, j) => {
  const l = new Rows(), other = [];
  for (let i = 0; i < n; i++) {
    l[i] = other[l.length] = 's' + i;
    if (i === 2 && j === 145) Array.prototype[7] = 'far';
    if (i === 5) l.pop();
    l.push(i);
  }
  return [l.length, Object.keys(l).length, Object.values(l).slice(0, 12), other.length];
};
const setter = (n, j) => { const l = n % 2 ? new Rows() : []; let met = 0; for (let i = 0; i < n; i++) { if (i === 3 && j === 170) Object.defineProperty(Array.prototype, 5, { set() { met++; }, get() { return 'up'; }, configurable: true }); l.push(i); } return [l.length, Object.keys(l).length, met]; };
const closed = (n, j) => { const l = []; for (let i = 0; i < n; i++) { if (i === 4 && j % 50 === 49) Object.freeze(l); l.push(i); } return l.length; };
const fixed = (n, j) => { const l = []; for (let i = 0; i < n; i++) { if (i === 4 && j % 50 === 48) Object.defineProperty(l, 'length', { writable: false }); l.push(i); } return l.length; };
const downwards = (n) => { const l = []; for (let i = n * 5; i >= 0; i--) l[i] = i; l.push(1); return [l.length, l.includes(undefined), l[n]]; };
const holes = (n) => { const l = []; l[n * 9] = 1; l.push(2); return [l.length, Object.keys(l), 3 in l]; };
const onto = (n) => { const p = Array.prototype; for (let i = 0; i < n; i++) p.push(i); const l = [, 1], r = [l[0], l.length, p.length]; p.length = 0; return r; };

for (const f of [plain, same, mixed, stack, callback, subclass, setter, closed, fixed, downwards, holes, onto]) {
  const all = [];
  for (let j = 0; j < 200; j++) { const r = attempt(() => f(j % 14, j)); if (j < 14 || j % 9 === 0 || j > 140) all.push(r); }
  tell(f.name, all);
  delete Array.prototype[7]; delete Array.prototype[5];
}
console.log(out.join('\n'));
// a literal that has grown already when a hole ends the short way of `...v`
{ let n = 0; const grow = (v, m) => { for (let i = 0; i < m; i++) { v = [-i, ...v]; n += v[v.length - 1] === i ? 1 : 0; } return v; };
  for (let k = 0; k < 300; k++) { let v = [1, , 3]; for (const m of [1, 1, 1, 5]) v = grow(v, m); n += v.length + (1 in v ? 1 : 0); }
  console.log(n); }
