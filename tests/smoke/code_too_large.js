'use strict';
// Functions that take in others, which take in others: far more machine code than there is room for, all of it in use. When all of it was made anew each time that the
// memory was full, in the same form, this did not end within minutes.
const assert = require('node:assert');
if (process.argv[2] !== 'child') {
  const { spawnSync } = require('node:child_process');
  const run = (BODE_JIT) => {
    const r = spawnSync(process.execPath, [__filename, 'child'], { env: { ...process.env, BODE_JIT }, encoding: 'utf8', timeout: 100_000 });
    assert.deepStrictEqual([r.status, r.signal, r.stderr], [0, null, ''], BODE_JIT);
    return r.stdout;
  };
  const sum = run('off');
  for (const mode of ['always,small', 'always,small,twinless', 'heat:20,grow:20,small,twinless']) assert.strictEqual(run(mode), sum, mode);
  return;
}
const four = [0, 1, 2, 3], twelve = Array.from({ length: 12 }, (_, i) => i);
const small = twelve.map((i) => new Function('o', 'x',
  `const a = o.k${i % 5}, b = typeof x === 'number' ? x % ${i + 3} : x.length; if (a > b) return a - b; if (a === b) return x; return [a, b].length + o.k${(i + 1) % 5};`));
const middle = twelve.map((i) => new Function('s', 'o', 'x',
  `let r = 0; ${four.map((j) => `r += Number(s[${(i + j) % 12}](o, x)) || 0; if (r > ${j * 9}) r -= s[${(i * j) % 12}](o, r);`).join(' ')} return r;`));
const large = Array.from({ length: 60 }, (_, i) => new Function('m', 's', 'o', 'x',
  `let r = 0; for (let k = 0; k < 3; k++) { ${[...four, 4].map((j) => `r += m[${(i + j) % 12}](s, o, x) % 1000;`).join(' ')} } return r;`));
const o = { k0: 1, k1: 5, k2: 9, k3: 2, k4: 7 };
let sum = 0;
for (let n = 0; n < 200; n++) for (const f of large) sum = (sum + f(middle, small, o, n % 9 === 0 ? 'text' : n)) % 1000003;
console.log(sum);
