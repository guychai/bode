// Machine code is for speed only: where there is no memory for it or for what is noted beside it, programs go on without.
'use strict';
const { spawnSync } = require('node:child_process'), fs = require('node:fs');
if (process.argv[2] === undefined) {
  // (Node ends with all of these limits)
  const run = (left) => { const r = spawnSync(process.execPath, [__filename, `${left}`], { encoding: 'utf8' }); return r.stdout || `${r.status ?? r.signal} ${r.stderr.slice(0, 300)}`; };
  const right = run(0);
  if (!/^-?\d+ -?\d+$/.test(right)) throw new Error(right);
  for (const left of [2, 4, 8, 12, 16, 24, 32]) { const got = run(left); if (got !== right) throw new Error(`with ${left} MB: ${got}, without a limit: ${right}`); }
} else {
  const left = Number(process.argv[2]), funs = [];
  // the memory for machine code is there from here on
  const same = (x) => x;
  for (let i = 0; i < 3e5; i++) same(i);
  for (let i = 0; i < 1500; i++) funs.push(new Function('o', 'a', 'i', `
    let n = ${i};
    if (i % 3 === 0) n += o.a * ${i}; else if (i % 3 === 1) n -= o.b.c; else n ^= a[i & 3];
    for (let k = 0; k < 3; k++) { n += a[k] > ${i % 7} ? o.b.c + k : a[k] * o.a; o.b.c = (n & 255) + k; }
    return n + (o.t === 'x${i % 5}' ? 1 : 0);`));
  const o = { a: 1, b: { c: 2 }, t: 'x1' }, a = [1, 5, 3, 7];
  // (each ran once before there is a limit, so that what the interpreter needs is there)
  const round = (most) => { let sum = 0; for (const f of funs) for (let i = 0; i < most; i++) sum = (sum + f(o, a, i)) | 0; return sum; };
  const once = round(1), size = Number(/^VmSize:\s*(\d+)/m.exec(fs.readFileSync('/proc/self/status', 'latin1'))[1]) * 1024;
  if (left > 0) {
    const r = spawnSync('prlimit', ['--pid', `${process.pid}`, `--as=${size + left * (1 << 20)}:unlimited`]);
    if (r.status !== 0) throw new Error(`prlimit: ${r.error ?? r.stderr}`);
  }
  const many = round(400);
  process.stdout.write(`${once} ${many}`);
  process.exit();
}
