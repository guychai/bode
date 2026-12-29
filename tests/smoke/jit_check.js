// Runs small programs with BODE_JIT=check, where machine code compares at run time all that it believes with what is so (src/jit_check.blood), and ends the
// process if something is not. Each of them had code that believed something wrong, whether that did harm or not.
'use strict';
const assert = require('assert');
const { spawnSync } = require('child_process');

const programs = {
  // to call a method that is known, code makes its prototype tell about changes, which gives that another shape: what was known of the shape before is over
  pinned() {
    class Base { constructor(v) { this.v = v; } get twice() { return this.v * 2; } add(n) { this.v += n; return this; } static of(v) { return new this(v); } }
    class Sub extends Base { constructor(v) { super(v); this.w = v; } add(n) { super.add(n); this.w -= n; return this; } get twice() { return super.twice + this.w; } }
    const kinds = [Base, Sub];
    let t = 0;
    for (let i = 0; i < 400; i++) { const o = kinds[i % 2].of(i); o.add(i & 7).add(1); t += o.twice; Sub.prototype.mark = i; t += o.mark ?? 1; }
    return t;
  },
  // a function that begins with a loop: later rounds come to its first instruction, too, where its variables were taken to be undefined
  begins() {
    let begun = 0;
    const f = (n) => { var x; for (;;) { if (x === undefined) { x = 0; begun++; } x++; if (x > n) return x; } };
    const g = (n) => { let last; do { if (!last) { begun++; last = { n: 0 }; } last.n++; } while (last.n < n); return last.n; };
    let t = f(9000) + g(9000);
    for (let i = 0; i < 300; i++) t += f(3) + g(3);
    return [t + f(9000) + g(9000), begun];
  },
  // a pattern that takes more than there is: its iterator is gone then
  pattern() {
    const of = (...all) => all;
    let t = 0;
    for (let i = 0; i < 300; i++) { const [a, b = i, c = b] = [i]; const [d, e = 1] = of(...[a, 2].slice(i & 1)).values(); t += a + b + c + d + e; }
    return t;
  },
  // `k ? o.a : o.b` used as a number at once: that number was taken for what o.a is, whichever it was
  either() {
    const f = (o, k) => ((k ? o.a : o.b) | 0) * 1000 + (o.a | 0);
    const g = (o, k) => (k ? o.p : o.q).c * 1000 + o.p.c + o.q.c;
    const h = (o, d) => ((o.a ?? d) | 0) * 1000 + (o.a | 0);
    let bad = 0;
    for (let i = 0; i < 6000; i++) {
      const v = i % 100, k = i < 1500 ? i % 2 : i < 3000 ? 1 : i < 4000 ? 0 : i % 3 === 0;
      if (f({ a: v, b: 200 }, k) !== (k ? v : 200) * 1000 + v) bad++;
      if (g({ p: { c: v }, q: { c: 300 } }, k) !== (k ? v : 300) * 1000 + v + 300) bad++;
      if (h({ a: k ? v : undefined }, 7) !== (k ? v * 1001 : 7000)) bad++;
    }
    return bad;
  },
  // an arrow function that is called before `super()`
  early() {
    class A { constructor() { this.a = 1; } }
    let told = 0;
    class B extends A { constructor(k) { const f = () => this, g = () => 1; if (k) { told += g(); try { f(); } catch { told++; } } super(); told += f().a; } }
    for (let i = 0; i < 400; i++) new B(i & 1);
    return told;
  },
  // a list that grows by a copy
  lists() {
    const f = (m, x) => { let l = m > 3 ? [x, 1, x] : []; for (let i = 0; i < m; i++) l = [...l, i]; return l.length; };
    let t = 0;
    for (let n = 0; n < 300; n++) t += f(n % 7, n);
    return t;
  },
};
for (const [name, f] of Object.entries(programs)) {
  for (const mode of ['check', 'always,check', 'always,check:2']) {
    const r = spawnSync(process.execPath, ['-e', `console.log(String((function ${f.toString()})()))`], { env: { ...process.env, BODE_JIT: mode }, encoding: 'utf8' });
    assert.strictEqual(r.stderr.replace(/\nblood crash[^]*/, ''), '', `${name}, ${mode}`);
    assert.strictEqual(r.stdout, `${f()}\n`, `${name}, ${mode}`);
  }
}
