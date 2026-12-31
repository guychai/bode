// Where the main threads of Node and bode spend their time in one large program, in ms by kinds: runs in turns, then both sampled each 250 µs by the clock.
//   node tools/count/against.mjs tsc [ROUNDS]
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const ROOT = path.resolve(import.meta.dirname, '../..'), DIR = path.join(ROOT, 'third_party/packages'), HERE = import.meta.dirname, BIN = path.join(ROOT, 'bode'), LARGE = path.join(ROOT, 'tools/profile/large.mjs');
const what = process.argv[2] ?? 'tsc', rounds = Number(process.argv[3] ?? 5), env = { ...process.env, NODE_DISABLE_COMPILE_CACHE: '1' };
const sh = (cmd, args, more = {}) => spawnSync(cmd, args, { cwd: DIR, encoding: 'utf8', maxBuffer: 1 << 28, env: { ...env, ...more } });
sh('gcc', ['-O2', '-shared', '-fPIC', '-o', '/tmp/samp.so', path.join(HERE, 'samp.c'), '-ldl', '-lrt']);
const NODE = fs.realpathSync(process.execPath), times = { node: [], bode: [] };
for (let k = 0; k < rounds + 2; k++) for (const [n, exe] of [['node', NODE], ['bode', BIN]]) {
  const r = sh('bash', ['-c', `/usr/bin/time -o /tmp/t -f '%e %U %S' "$@" > /dev/null 2>&1; tail -n 1 /tmp/t`, 'x', exe, LARGE, what]);
  times[n].push(r.stdout.trim().split(' ').map(Number));
}
const least = (l, k) => Math.min(...l.map((x) => x[k])), sums = { node: {}, bode: {} }, tops = { node: {}, bode: {} }, total = { node: 0, bode: 0 };
const mine = (exe) => fs.readdirSync('/tmp').filter((f) => f.startsWith('smp.') && sh('grep', ['-q', `${exe}$`, `/tmp/${f}`]).status === 0).map((f) => `/tmp/${f}`).sort((a, b) => fs.statSync(b).size - fs.statSync(a).size)[0];
for (let k = 0; k < rounds; k++) for (const n of ['node', 'bode']) {
  for (const f of fs.readdirSync('/tmp')) if (f.startsWith('smp.') || f.startsWith('perf-')) fs.rmSync(`/tmp/${f}`);
  const exe = n === 'node' ? NODE : BIN, r = sh(exe, [...(n === 'node' ? ['--perf-basic-prof-only-functions'] : []), LARGE, what], { ...(n === 'bode' ? { BODE_JIT: 'map' } : {}), LD_PRELOAD: '/tmp/samp.so', SAMP_OUT: '/tmp/smp', SAMP_US: '250', SAMP_STACK: '1' });
  let map = '/tmp/map'; const file = mine(exe);
  if (n === 'node') map = `/tmp/perf-${file.split('.').at(-1)}.map`; else fs.writeFileSync(map, r.stderr);
  const p = sh('python3', ['-I', path.join(HERE, n === 'node' ? 'node_phase.py' : 'phase.py'), file, exe, map]);
  if (p.status !== 0) { console.log(n, p.stderr.slice(-800)); continue; }
  const o = JSON.parse(p.stdout); let all = 0; for (const c in o.cat) all += o.cat[c];
  total[n]++; for (const c in o.cat) sums[n][c] = (sums[n][c] ?? 0) + o.cat[c] / all;
  for (const c in o.top) for (const x in o.top[c]) { const t = tops[n][c] ??= {}; t[x] = (t[x] ?? 0) + o.top[c][x] / all; }
}
for (const n of ['node', 'bode']) {
  const wall = least(times[n], 0) * 1000;
  console.log(`${n}: least of ${rounds + 2}: ${wall} ms by the clock, cpu ${least(times[n], 1)} + ${least(times[n], 2)}; ${total[n]} runs sampled`);
  for (const [c, s] of Object.entries(sums[n]).sort((a, b) => b[1] - a[1])) console.log(`  ${(s / total[n] * wall).toFixed(0).padStart(6)} ms ${c}: ${Object.entries(tops[n][c] ?? {}).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => `${k.replace(/^bode\.(Vm\.)?/, '').replace(/ (\/|file:)\S*\//, ' ').slice(0, 60)} ${(v / total[n] * wall).toFixed(0)}`).join(', ')}`);
}
