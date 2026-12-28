'use strict';
// what machine code remembers of properties: two names for one object, and everything that can change a property behind its back
const { deepStrictEqual } = require('node:assert');
class In { constructor(n) { this.a = n; this.b = 1; this.c = 2; this.far = n; this.last = null; } }
class Out { constructor(n) { this.p = 0; this.q = 0; this.r = 0; this.st = new In(n); this.other = new In(n + 1); this.w = n; } }
const state = (o) => o.st;
const swap = (o) => { const t = o.st; o.st = o.other; o.other = t; };
const bump = (s, k) => { s.far += k; return s.far; };

// the same object under two names, in the first properties and in later ones
function aliases(x, y, n) {
  let t = 0;
  for (let i = 0; i < n; i++) {
    const s = x.st, u = y.st;
    s.far = i; u.far += 2; t += s.far;
    s.a = i & 7; u.a |= 8; t += s.a;
    x.st = y.other; t += x.st.b + (x.st === y.other ? 1 : 0); x.st = s;
    t += state(x).far + state(y).c;
  }
  return t;
}
// the property gets another object: by the function itself, by one that is a part of it, by a setter, by a key that is not known, by delete
function changes(o, n, key) {
  let t = 0;
  for (let i = 0; i < n; i++) {
    t += o.st.far; swap(o); t = (t + o.st.far * 3) % 1000003;
    const had = o.st; o[key] = o.other; t += o.st === o.other ? 1 : 0; o.st = had;
    bump(state(o), 1); t += o.st.far + bump(o.st, i & 1);
    if (i % 50 === 0) { delete o.w; o.w = i; }
    t = (t + o.st.a + o.w) % 1000003;
  }
  return t;
}
// flags in one word, near and far, with values that are no small integers now and then
function flags(o, n, odd) {
  const A = 1, B = 1 << 6, C = 1 << 29, D = 1 << 31;
  let t = 0;
  for (let i = 0; i < n; i++) {
    o.far |= 1 << (i & 7); if ((o.far & B) !== 0) { o.far &= ~B; t++; }
    o.a = (o.a & ~(A | B)) | C; if ((o.a & (A | C)) === C) t++;
    if (i % 100 === 99) { o.far = odd[i / 100 & 7]; t = (t + (o.far | 0) + (~o.far >>> 28) + (o.far & D ? 5 : 0)) | 0; o.far |= 0; }
  }
  return [t, o.far, o.a];
}
// a path that knows more than the other one it meets, objects that hold themselves, and a loop that walks along a property
class Node_ { constructor(v, next) { this.k = 0; this.l = 0; this.m = 0; this.v = v; this.next = next; } }
function walk(n) {
  let head = null, t = 0;
  for (let i = 0; i < 20; i++) head = new Node_(i, head);
  for (let i = 0; i < n; i++) {
    for (let p = head; p !== null; p = p.next) t = (t + p.v) | 0;
    if (i & 1) t += head.next.v; else head.v++;
    t += head.next.v + head.v;
    const own = head.next; head.next = head; t += head.next.next.v; head.next = own;
    if (i % 7 === 0) head.next = i % 2 ? own.next : own;
    if (head.next.next === null) head = new Node_(i, head);
  }
  return t;
}
// elements and properties are stored apart, and calls may change anything
const box = { list: [], st: new In(3), p1: 1, p2: 2, p3: { v: 1 }, hit() { this.p3 = { v: this.p3.v + 1 }; } };
function lists(o, n) { let t = 0; for (let i = 0; i < n; i++) { t += o.p3.v; o.list.push(o.p3); if (o.list.length > 9) o.list.length = 0; o.hit(); t += o.p3.v; [1].forEach(() => { o.p3.v--; }); t += o.p3.v; } return t; }
const kSt = Symbol('st'), kNum = Symbol('num');
class Sym_ { constructor() { this.a = 1; this.b = 2; this.c = 3; this[kNum] = 0; this[kSt] = { v: 0 }; } }
function symbols(o, u, n) { let t = 0; for (let i = 0; i < n; i++) { o[kNum]++; u[kNum] += 2; t += o[kNum]; o[kSt].v = i; u[kSt] = { v: i + 1 }; t = (t + o[kSt].v) | 0; } return t; }

// paths that meet again and again, while the properties of a local change places
function meets(o, n) {
  let t = 0;
  for (let i = 0; i < n; i++) {
    const s = o.st;
    if (i & 1) t += s.far; else t -= s.a;
    if (i % 3 === 0) { o.other = o.st; o.st = new In(i); } else if (i % 3 === 1) { const x = o.other; o.other = o.st; o.st = x; }
    if (o.st === s) t += 1000;
    t += o.other.far * 2 + o.st.far;
    if (i % 5 === 0) o.other = { a: i, b: 1, c: 2, far: 7, last: null }; else if (i & 2) o.other = o.st;
    if (o.other.far === o.st.far) t += 3;
    t = (t + o.other.far + o.st.a + s.far) | 0;
  }
  return t;
}

const run = () => {
  const x = new Out(1), y = new Out(5), r = [];
  r.push(aliases(x, y, 400), aliases(x, x, 400));
  Object.defineProperty(y, 'late', { value: 1 });
  r.push(aliases(y, x, 100), changes(new Out(2), 400, 'st'), changes(new Out(3), 60, 'other'));
  r.push(flags(new In(0), 1700, [0.5, -0, 2 ** 31, NaN, 'x', -(2 ** 31), 2 ** 40, undefined]), walk(120));
  box.p3 = { v: 1 }; box.list = [];
  const s = new Sym_();
  r.push(lists(box, 200), meets(new Out(4), 300), symbols(s, s, 300), symbols(s, new Sym_(), 300));
  return r;
};
const first = run();
for (let k = 0; k < 60; k++) deepStrictEqual(run(), first);
deepStrictEqual(first, [162600, 167400, 10642, 436800, 9980, [2155, 0, 536870912], 32868, 800, 343405, 180600, 360000]);
