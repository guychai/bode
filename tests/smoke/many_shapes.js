'use strict';
// More shapes of objects than there are numbers for: objects made after that work as others do, and none has the number that stands for
// "no shape to note". The second run lets the collector check all shapes.
const assert = require('assert');
if (process.argv[2] !== 'child') {
  const { spawnSync } = require('child_process');
  for (const mode of ['off', 'always', 'check']) {
    const r = spawnSync(process.execPath, ['--expose-gc', __filename, 'child'], { env: { ...process.env, BODE_JIT: mode }, encoding: 'utf8' });
    assert.strictEqual(`${r.stdout}${r.stderr}`, '106282500 q q\n', mode);
    assert.strictEqual(r.status, 0, mode);
  }
  return;
}
const keep = [], made = [];
let sum = 0;
for (let i = 0; i < 420000; i++) { const o = Object.create({}); o.b = i; keep.push(o); }
for (let i = 0; i < 300; i++) {
  const C = class { constructor(v) { if (i & 1) this.z = v; } get w() { return i; } };
  made.push(new C(i), new C(i + 1), Reflect.construct(Object, [], C));
}
gc();
const read = (o) => (o.z ?? 7) + (o.w ?? 100) + (o.b ?? 1000) + (o.q ?? 0);
for (let r = 0; r < 50; r++) for (const o of made) sum += read(o);
for (const o of made) { o.q = 1; delete o.z; }
for (let r = 0; r < 50; r++) for (const o of made) sum += read(o);
gc();
console.log(sum, Object.keys(made[3]).join(), Object.keys(made[5]).join());
