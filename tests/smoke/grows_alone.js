'use strict';
// A function is compiled anew, larger, after many calls of its own. In a program with hundreds of functions that each make some, nobody must grow because of all calls together.
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');

if (process.argv[2] === 'run') {
  // (too large to be a part of those who call it, at first)
  globalThis.large = new Function('a', `let s = a; ${Array.from({ length: 40 }, (_, i) => `s = (s * 3 + ${i}) & 0xffff;`).join(' ')} return s;`);
  const made = (name, i) => new Function(`return { ${name}(n) { let s = 0; for (let i = 0; i < n; i++) s += large(i + ${i}); return s; } }.${name};`)();
  const seldom = Array.from({ length: 300 }, (_, i) => made('seldom', i)), often = made('often', 1);
  let sum = 0;
  for (let k = 0; k < 20; k++) for (const f of seldom) sum += f(100);
  for (let k = 0; k < 300; k++) sum += often(100);
  console.log(sum);
} else {
  const run = (mode) => {
    const r = spawnSync(process.execPath, [__filename, 'run'], { encoding: 'utf8', maxBuffer: 1 << 28, env: { ...process.env, BODE_JIT: mode } });
    assert.deepStrictEqual([r.status, r.signal], [0, null]);
    return r;
  };
  const r = run('log,grow:3000');
  assert.strictEqual(r.stdout, run('off').stdout);
  const grown = [...r.stderr.matchAll(/^jit: (.*)#\d+ grows$/gm)].map((m) => m[1]);
  assert.strictEqual(grown.filter((n) => n === 'seldom').length, 0, `${grown}`);
  // (where there is no machine code nobody does)
  if (/^jit: often/m.test(r.stderr)) assert.ok(grown.includes('often'), `${grown}`);
}
