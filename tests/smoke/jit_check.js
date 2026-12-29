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
