// What the time of the main thread goes to, for the programs of tools/bench/programs.mjs: samples each 250 µs by the clock, several runs, each program after the other.
//   node tools/count/shares.mjs PART/OF ROUNDS
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const ROOT = path.resolve(import.meta.dirname, '../..'), DIR = path.join(ROOT, 'third_party/packages'), HERE = import.meta.dirname, BIN = path.join(ROOT, 'bode');
const [part, of] = (process.argv[2] ?? '0/1').split('/').map(Number), rounds = Number(process.argv[3] ?? 5);
const text = fs.readFileSync(path.join(ROOT, 'tools/bench/programs.mjs'), 'utf8'), LARGE = path.join(ROOT, 'tools/profile/large.mjs');
const load = (n) => ['-e', `require(${JSON.stringify(n)})`];
const from = text.indexOf('const PROGRAMS = {'), PROGRAMS = new Function('load', `${text.slice(from, text.indexOf('};', from) + 2)} return PROGRAMS;`)(load);
for (const n of ['eslint', 'prettier', 'babel', 'tsc', 'serve']) PROGRAMS[`large ${n}`] = [LARGE, n];
const sh = (cmd, args, o = {}) => spawnSync(cmd, args, { cwd: DIR, encoding: 'utf8', maxBuffer: 1 << 28, ...o });
sh('gcc', ['-O2', '-shared', '-fPIC', '-o', '/tmp/samp.so', path.join(HERE, 'samp.c'), '-ldl', '-lrt'], { stdio: 'inherit' });
const env = { ...process.env, NODE_DISABLE_COMPILE_CACHE: '1' };
const timed = (args, more = {}) => { // [wall, user + system, system, minor faults]
  const r = sh('bash', ['-c', `/usr/bin/time -o /tmp/t -f '%e %U %S %R' "$@" > /dev/null 2>&1; tail -n 1 /tmp/t`, 'x', ...args], { env: { ...env, ...more } });
  const [e, u, s, f] = r.stdout.trim().split(' ').map(Number); return [e, u + s, s, f];
};
const least = (list, k) => Math.min(...list.map((x) => x[k]));
Object.keys(PROGRAMS).forEach((name, i) => {
  if (i % of !== part) return;
  const args = PROGRAMS[name], t = { node: [], single: [], bode: [], one: [] };
  for (let k = 0; k < (process.argv[4] ? 1 : rounds + 2); k++) {
    t.node.push(timed(['node', ...args])); t.bode.push(timed([BIN, ...args]));
    t.single.push(timed(['node', '--single-threaded', ...args])); t.one.push(timed(['taskset', '-c', '0', 'node', ...args]));
  }
  const times = {}; for (const k in t) times[k] = [least(t[k], 0), least(t[k], 1), least(t[k], 2), t[k][0][3]];
  // exact clocks: collections and machine code
  const g = sh(BIN, args, { env: { ...env, BODE_GC: 'log', BODE_JIT: 'time' } }).stderr, gc = { marks: 0, objects: 0, strings: 0, rest: 0, stops: 0, n: 0 }, jit = {};
  for (const m of g.matchAll(/^gc: \d+ us: marks (\d+), objects (\d+), strings (\d+), rest (\d+), pace (\d+); stops before (\d+)/gm)) { gc.marks += +m[1]; gc.objects += +m[2]; gc.strings += +m[3]; gc.rest += +m[4] + +m[5]; gc.stops += +m[6]; gc.n++; }
  for (const m of g.matchAll(/^made \d+ (\d+) (\d+) (\d+) (\d+)/gm)) { const j = jit[m[4]] ??= [0, 0, 0, 0]; j[0]++; j[1] += +m[1] / 1e3; j[2] += +m[2] / 1e3; j[3] += +m[3]; }
  const sum = {}, top = {}, libc = {}; let n = 0;
  for (let k = 0; k < rounds; k++) {
    for (const f of fs.readdirSync('/tmp')) if (f.startsWith('smp.')) fs.rmSync(`/tmp/${f}`);
    const r = sh(BIN, args, { env: { ...env, BODE_JIT: 'map', LD_PRELOAD: '/tmp/samp.so', SAMP_OUT: '/tmp/smp', SAMP_US: '250', SAMP_STACK: '1' } });
    fs.writeFileSync('/tmp/map', r.stderr);
    const files = fs.readdirSync('/tmp').filter((f) => f.startsWith('smp.') && sh('grep', ['-q', `${BIN}$`, `/tmp/${f}`]).status === 0).map((f) => `/tmp/${f}`).sort((a, b) => fs.statSync(b).size - fs.statSync(a).size);
    const p = sh('python3', ['-I', path.join(HERE, 'phase.py'), files[0], BIN, '/tmp/map']);
    if (p.status !== 0) { console.log(name, p.stderr.slice(-600)); break; }
    const o = JSON.parse(p.stdout); n += o.n; for (const x in o.libc) libc[x] = (libc[x] ?? 0) + o.libc[x];
    for (const c in o.cat) { sum[c] = (sum[c] ?? 0) + o.cat[c]; for (const x in o.top[c]) { (top[c] ??= {})[x] = (top[c][x] ?? 0) + o.top[c][x]; } }
  }
  console.log(JSON.stringify({ name, times, gc, jit, samples: n / rounds, share: sum, total: n, libc }));
  if (['jsdom', 'large tsc', 'webpack', 'css', 'large prettier'].includes(name)) for (const c in top) console.log(`   ${c}: ${Object.entries(top[c]).sort((a, b) => b[1] - a[1]).slice(0, 9).map(([k, v]) => `${k.replace(/^bode\.(Vm\.)?/, '').slice(0, 40)} ${(100 * v / n).toFixed(1)}`).join(', ')}`);
});
