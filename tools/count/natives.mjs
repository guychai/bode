// How often built-in functions are called, by number, and how many of them from machine code (`jit_through`).   node tools/count/natives.mjs tsc ...
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { program, DIR, ROOT } from './programs.mjs';
for (const what of process.argv.slice(2)) {
  const t = Date.now(), env = { ...process.env, NODE_DISABLE_COMPILE_CACHE: '1' }; delete env.BODE_JIT;
  const p = spawnSync(path.join(ROOT, 'bode'), program(what), { cwd: DIR, encoding: 'utf8', maxBuffer: 1 << 30, env }), ms = Date.now() - t;
  const r = spawnSync(path.join(ROOT, 'bode'), program(what), { cwd: DIR, encoding: 'utf8', maxBuffer: 1 << 30, env: { ...env, BODE_JIT: 'natives' } });
  const l = [...r.stderr.matchAll(/^nat (\d+) (\d+) (\d+)$/gm)].map((m) => m.slice(1).map(Number)), all = l.reduce((s, m) => s + m[1], 0), way = l.reduce((s, m) => s + m[2], 0);
  console.log(`\n${what} (${p.status} ${r.status}): ${ms} ms; ${all} calls of built-in functions, ${way} from machine code: 10 ns less for each of them are ${(way / 1e5).toFixed(1)} ms, ${(way / 1e5 / ms * 100).toFixed(2)} %`);
  console.log(`  ${l.sort((a, b) => b[2] - a[2]).slice(0, 24).map((m) => `${m[0]}: ${m[2]}`).join(', ')}`);
}
