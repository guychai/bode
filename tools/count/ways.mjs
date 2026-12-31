// How often the ways and the pieces after repeated exits run, beside what making them took: BODE_JIT=time of a bode that counts.   node tools/count/ways.mjs tsc babel ...
import { spawnSync } from 'node:child_process';
import path from 'node:path';
const ROOT = path.resolve(import.meta.dirname, '../..');
for (const what of process.argv.slice(2)) {
  const r = spawnSync(path.join(ROOT, 'bode'), [path.join(ROOT, 'tools/profile/large.mjs'), what], { cwd: path.join(ROOT, 'third_party/packages'), encoding: 'utf8', maxBuffer: 1 << 30, env: { ...process.env, BODE_JIT: 'time', NODE_DISABLE_COMPILE_CACHE: '1' } });
  const rows = [...r.stderr.matchAll(/^made (\d+) (\d+) (\d+) (\d+) (\d+) (\d+) (\d+) (\S+)/gm)].map((m) => m.slice(1).map(Number));
  const all = rows.reduce((s, m) => s + m[1], 0) / 1e6;
  console.log(`${what}: ${rows.length} pieces, ${all.toFixed(0)} ms (with the clocks); by kind ${[0, 1, 2, 3, 4, 5, 6].map((k) => { const l = rows.filter((m) => m[4] === k); return `${k}: ${l.length} ${(l.reduce((s, m) => s + m[1], 0) / 1e6).toFixed(0)} ms`; }).join(', ')}`);
  for (const kind of [6, 2]) {
    const l = rows.filter((m) => m[4] === kind), sum = l.reduce((s, m) => s + m[1], 0);
    console.log(`  kind ${kind}, run at most   ${[1, 2, 3, 5, 10, 20, 50, 100, 300, 1000, Infinity].map((n) => { const x = l.filter((m) => m[7] <= n); return `${n}: ${(100 * x.length / l.length).toFixed(0)}% ${(100 * x.reduce((s, m) => s + m[1], 0) / sum).toFixed(0)}%t`; }).join('  ')}`);
    const nan = l.filter((m) => Number.isNaN(m[7])).length; if (nan) console.log(`  (${nan} did not count)`);
  }
}
