// run.mjs APP LENGTHS CACHES NAME=BIN[@JIT]... : what a request costs in a simulator (cachegrind). For each cache and binary one run for each length, up to 4 at once;
// what one request costs is the difference of two runs with a different number of requests. LENGTHS a,b[,c]; CACHES of l1 (32K/8 and 48K/12, second level 1 MB), l2 (the same, 2 MB), tlb (pages)
import fs from 'node:fs'; import path from 'node:path'; import { spawn, spawnSync } from 'node:child_process';
const HERE = import.meta.dirname, ROOT = path.resolve(HERE, '../../..'), DIR = path.join(ROOT, 'third_party/apps'), OUT = fs.mkdtempSync('/tmp/sim-');
const [app, lengths, caches, ...bins] = process.argv.slice(2), L = lengths.split(',').map(Number);
const CACHES = { w256: ['262144,16,64', '262144,16,64', '8388608,16,64'], w512: ['524288,16,64', '524288,16,64', '8388608,16,64'], w1m: ['1048576,16,64', '1048576,16,64', '8388608,16,64'], l1: ['32768,8,64', '49152,12,64', '1048576,16,64'], l2: ['32768,8,64', '49152,12,64', '2097152,16,64'], tlb: ['524288,8,4096', '262144,4,4096', '8388608,16,4096'] };
fs.mkdirSync(DIR, { recursive: true }); fs.cpSync(path.join(ROOT, 'tools/bench/apps'), DIR, { recursive: true }); for (const f of ['plain', 'until', 'client']) fs.copyFileSync(path.join(HERE, `${f}.js`), path.join(DIR, `${f}.js`));
if (app !== 'plain' && !fs.existsSync(path.join(DIR, 'node_modules'))) spawnSync('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: DIR, stdio: 'inherit' });
const which = (b) => fs.realpathSync(b.includes('/') ? b : spawnSync('which', [b], { encoding: 'utf8' }).stdout.trim());
const jobs = []; for (const b of bins) { const [n, bin, jit, ...vars] = b.split(/[=@]/); for (const c of caches.split(',')) for (const l of L) jobs.push({ n, bin: which(bin), jit, vars: Object.fromEntries(vars.map((v) => v.split(':'))), c, l }); }
async function one(j) {
  const at = path.join(OUT, `${j.n}-${j.c}-${j.l}`), out = fs.openSync(`${at}.err`, 'w'), [i1, d1, ll] = CACHES[j.c], from = Date.now();
  const p = spawn('valgrind', ['--tool=cachegrind', '--cache-sim=yes', ...(process.env.BRANCHES ? ['--branch-sim=yes'] : []), '--smc-check=all', `--I1=${i1}`, `--D1=${d1}`, `--LL=${ll}`, `--cachegrind-out-file=${at}.cg`, ...(process.env.VALGRIND ?? '').split(' ').filter(Boolean), j.bin, '--require', './until.js', `./${app}.js`],
    { cwd: DIR, stdio: ['ignore', 'pipe', out], env: { ...process.env, NODE_ENV: 'production', UNTIL: String(j.l), ...(j.jit && { BODE_JIT: j.jit }), ...j.vars } });
  let text = '', c; p.stdout.on('data', (d) => { text += d; const m = /^\d+$/m.exec(text); if (m && !c) c = spawn(process.execPath, ['client.js', m[0], app, 'all', '1000000000'], { cwd: DIR, stdio: 'ignore' }); });
  const [code, signal] = await new Promise((r) => p.on('exit', (...a) => r(a))); c?.kill();
  try { const f = fs.readFileSync(`${at}.cg`, 'utf8'), ev = /^events: (.*)$/m.exec(f)[1].split(' '), v = /^summary: (.*)$/m.exec(f)[1].split(' ').map(Number); j.v = Object.fromEntries(ev.map((e, i) => [e, v[i]])); } catch {}
  // by function, for whose the misses are: machine code has no name
  try { j.f = new Map(); let fn = '', fl = ''; for (const l of fs.readFileSync(`${at}.cg`, 'utf8').split('\n')) { if (l.startsWith('fl=')) fl = l.slice(3); else if (l.startsWith('fn=')) fn = l.slice(3); else if (/^\d/.test(l)) { const x = l.split(' ').slice(1).map(Number); let r = j.f.get(fn); if (!r) j.f.set(fn, r = Array(9).fill(0)); x.forEach((v, i) => { r[i] += v; }); } } } catch {}
  console.log(`${j.n} ${j.c} ${j.l}: ${((Date.now() - from) / 1000).toFixed(0)} s, ended with ${code ?? signal}, ${j.v ? `${(j.v.Ir / 1e9).toFixed(2)} G instructions` : fs.readFileSync(`${at}.err`, 'utf8').slice(-1500)}`);
}
const todo = [...jobs]; await Promise.all(Array.from({ length: 4 }, async () => { for (let j; (j = todo.shift());) await one(j); }));
const S = [...(process.env.BRANCHES ? [['branches', (v) => v.Bc], ['mispredicted', (v) => v.Bcm], ['indirect', (v) => v.Bi], ['mispredicted', (v) => v.Bim]] : []), ['instructions', (v) => v.Ir], ['reads+writes', (v) => v.Dr + v.Dw], ['I1 misses', (v) => v.I1mr], ['D1 misses', (v) => v.D1mr + v.D1mw], ['L2 I misses', (v) => v.ILmr], ['L2 D misses', (v) => v.DLmr + v.DLmw]];
console.log(`\n${app}, per request`.padEnd(41) + S.map(([n]) => n.padStart(14)).join(''));
for (const b of bins) { const n = b.split('=')[0]; for (const c of caches.split(',')) for (let i = 1; i < L.length; i++) { const at = (l) => jobs.find((j) => j.n === n && j.c === c && j.l === l).v, a = at(L[i - 1]), z = at(L[i]); if (a && z) console.log(`${n} ${c} ${L[i - 1]}-${L[i]}`.padEnd(40) + S.map(([, f]) => ((f(z) - f(a)) / (L[i] - L[i - 1])).toFixed(1).padStart(14)).join('')); } }
for (const b of bins) for (const c of caches.split(',')) {
  const n = b.split('=')[0], at = (l) => jobs.find((j) => j.n === n && j.c === c && j.l === l).f, a = at(L[0]), z = at(L.at(-1)), k = L.at(-1) - L[0], sum = Array(9).fill(0), had = [];
  for (const [f, v] of z) if (/gc_|heap_|mark|sweep|collect|pin_|free_obj|finish_group|stack_numbers|trim_|tidy|Scavenge|Mark|Sweep|Collector|Heap::/.test(f)) { const w = v.map((x, i) => (x - (a.get(f)?.[i] ?? 0)) / k); w.forEach((x, i) => { sum[i] += x; }); had.push([w[0], f]); }
  console.log(`${n} ${c}, of it functions of the collector: instructions ${sum[0].toFixed(0)}, D1 ${(sum[4] + sum[7]).toFixed(0)}, L2 I ${sum[2].toFixed(0)}, L2 D ${(sum[5] + sum[8]).toFixed(0)}; ${had.sort((x, y) => y[0] - x[0]).slice(0, 8).map(([v, f]) => `${f.replace(/blood\$(bode_bode\.)?/g, '').replace(/(_[0-9a-f]{16,})?\$[0-9a-f]{20,}/g, '').slice(0, 40)} ${v.toFixed(0)}`).join(', ')}`);
}
for (const b of process.env.FUNCTIONS ? bins : []) for (const c of caches.split(',')) {
  const n = b.split('=')[0], at = (l) => jobs.find((j) => j.n === n && j.c === c && j.l === l).f, a = at(L[0]), z = at(L.at(-1)), k = L.at(-1) - L[0];
  // events: Ir I1mr ILmr Dr D1mr DLmr Dw D1mw DLmw
  const rows = [...z].map(([f, v]) => [f.replace(/blood\$(bode_bode\.)?/g, '').replace(/(_[0-9a-f]{16,})?\$[0-9a-f]{20,}/g, ''), v.map((x, i) => (x - (a.get(f)?.[i] ?? 0)) / k)]).map(([f, v]) => [f, v[0], v[1], v[4] + v[7], v[2], v[5] + v[8]]);
  for (const [what, i] of [['L2 I misses', 4], ['L2 D misses', 5], ['I1 misses', 2], ['instructions', 1]]) { console.log(`\n${n} ${c}, functions by ${what}:  instructions  I1  D1  L2 I  L2 D`); for (const r of rows.toSorted((x, y) => y[i] - x[i]).slice(0, +process.env.FUNCTIONS)) console.log(r.slice(1).map((v) => v.toFixed(1).padStart(10)).join('') + '  ' + r[0].slice(0, 90)); }
}
process.exit();
