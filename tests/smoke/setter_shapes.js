// Getters and setters under one name in objects and classes of many shapes, in code that is hot, alone and in pairs, and changed in between.
const mk = [() => { class A { get v() { return this.q; } set v(x) { this.q = x; } } return new A(); }, () => { class B { set v(x) { this.q = x + 1; } } return new B(); },
  () => ({ q: 0, get v() { return this.q * 2; }, set v(x) { this.q = x; } }), () => ({ q: 0, get v() { return 7; } }), () => ({ v: 1, q: 0 }),
  () => { class C { a = 1; get v() { return this.q; } set v(x) { this.q = -x; } } class D extends C { b = 2; } return new D(); }, () => Object.defineProperty({ q: 0 }, 'v', { set(x) { this.q = x; }, configurable: true })];
const run = (list, n) => { let s = 0; for (let i = 0; i < n; i++) { const o = list[i % list.length]; o.v = i; s += (o.v ?? 3) + (o.q | 0); } return s; };
const out = []; for (let r = 0; r < 30; r++) { const l = mk.map((f) => f()); for (let k = 0; k < 9; k++) l.push(mk[(k + r) % 7]()); out.push(run(l, 4000));
  for (const o of l) { const h = Object.hasOwn(o, 'v') ? o : Object.getPrototypeOf(o), d = Object.getOwnPropertyDescriptor(h, 'v'); if (d?.set && r % 3) Object.defineProperty(h, 'v', r % 3 === 1 ? { get() { return this.q + 100; }, configurable: true } : { set: undefined, configurable: true }); } out.push(run(l, 4000)); }
console.log(out.join(' '));
