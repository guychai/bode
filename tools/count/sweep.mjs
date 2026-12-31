// The same binary with other limits, in turns: elapsed and CPU time.   node tools/count/sweep.mjs ROUNDS tsc,babel extras:0 meet:2 ...
// The first is what the others are compared with; `.` is ./bode as it is, `base` and `base+extras:0` run ./base/bode.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { program, DIR, ROOT } from './programs.mjs';
const [rounds, whats, ...all] = process.argv.slice(2);
for (const what of whats.split(',')) {
  const t = all.map(() => []);
  for (let k = 0; k < Number(rounds); k++) for (let j = 0; j < all.length; j++) {
    const i = (j + k) % all.length, env = { ...process.env, NODE_DISABLE_COMPILE_CACHE: '1' }; const m = all[i].replace(/^base\+?|^\.$/, ''); if (m) env.BODE_JIT = m;
    const at = performance.now(), r = spawnSync(path.join(ROOT, all[i].startsWith('base') ? 'base/bode' : 'bode'), program(what), { cwd: DIR, env, stdio: 'ignore' }), wall = performance.now() - at;
    if (r.status !== 0) { console.log(what, all[i], r.status, r.signal); continue; }
    t[i].push(wall);
  }
  const med = (l) => l.sort((a, b) => a - b)[l.length >> 1], base = t[0].slice();
  console.log(`${what}: ${all.map((m, i) => { const rel = med(t[i].map((x, k) => x / base[k])); return `${m} ${Math.min(...t[i]).toFixed(0)} ms (${(100 * (Math.min(...t[i]) / Math.min(...base) - 1)).toFixed(1)}% least, ${(100 * (rel - 1)).toFixed(1)}% median)`; }).join(' | ')}`);
}
