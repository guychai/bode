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
