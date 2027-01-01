// A program that waits after a lot of work keeps next to nothing of what that needed: small garbage counts, not only large blocks
'use strict';
const assert = require('node:assert'), fs = require('node:fs');
const mb = () => Number(/Pss_Anon:\s+(\d+)/.exec(fs.readFileSync('/proc/self/smaps_rollup', 'latin1'))[1]) / 1024;
const again = process.argv[2] !== 'again';
const kept = [], start = mb();
function work() {
  let n = 0;
  for (let i = 0; i < 150000; i++) { const o = { id: i, name: `name ${i}`, list: [i, i + 1], more: { a: i, b: `${i}` } }; n += o.list.length + o.more.b.length; if (i % 1000 === 0) kept.push(o); }
  return n;
}
setTimeout(() => {
  work();
  const busy = mb();
  setTimeout(() => {
    const left = mb();
    // (7 with machine code; 14 without, where fewer pages become empty as a whole)
    assert.ok(left - start < (again ? 14 : 17), `${start.toFixed(1)} MB at the start, ${busy.toFixed(1)} after the work, ${left.toFixed(1)} after a rest`);
    // what is kept is as it was, and new objects find their places
    assert.strictEqual(kept.length, 150);
    kept.forEach((o, k) => assert.deepStrictEqual(o, { id: k * 1000, name: `name ${k * 1000}`, list: [k * 1000, k * 1000 + 1], more: { a: k * 1000, b: `${k * 1000}` } }));
    assert.strictEqual(work(), work());
    // the same where nothing is machine code
    if (again) assert.strictEqual(require('node:child_process').execFileSync(process.execPath, [__filename, 'again'], { encoding: 'utf8', env: { ...process.env, BODE_JIT: 'off' } }), 'ok\n');
    console.log('ok');
  }, 2500);
}, 10);
