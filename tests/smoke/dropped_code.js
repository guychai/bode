'use strict';
// Machine code that was dropped while coroutines wait: the first code made afterwards is theirs, and its exits have the lowest numbers.
const assert = require('node:assert');
if (process.argv[2] !== 'child') {
  const { spawnSync } = require('node:child_process');
  for (const mode of ['always', undefined]) {
    const env = { ...process.env };
    if (mode) env.BODE_JIT = mode; else delete env.BODE_JIT;
    const r = spawnSync(process.execPath, ['--expose-gc', __filename, 'child'], { env, encoding: 'utf8' });
    assert.deepStrictEqual([r.status, r.signal, r.stderr], [0, null, ''], `${mode}`);
  }
  return;
}

let made;
const use = (n) => { let s = 0; for (let i = 0; i < n; i++) s = made(s); return s; };
globalThis.o = {};
async function job(n) {
  let a = '';
  for (let j = 0; j < n; j++) {
    // `use` has a function in it that is gone after this
    if (j === 1) { made = undefined; gc(); }
    a += await o;
  }
  return a.length;
}
(async () => {
  let done = 0;
  for (let round = 0; round < 6; round++) {
    made = (0, eval)('(x) => x + 1');
    assert.strictEqual(use(2000), 2000);
    assert.deepStrictEqual(await Promise.all([job(12), job(12), job(5)]), [180, 180, 75]);
    done++;
  }
  assert.strictEqual(done, 6);
})();
