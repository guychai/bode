#!/usr/bin/env node
// Compares how long real programs take: those of tests/packages (which tools/packagetest.mjs installs) and the larger ones of tools/profile/large.mjs.
//
//   node tools/bench/programs.mjs [NAME...] [--bin PATH[,VARIABLE=VALUE...]]... [--rounds N]
//
// --bin   a binary to measure, with variables for its environment (`--bin ./bode,BODE_JIT=heat:2400`); `node` to see the target. The first is what the others are compared with
// Shown are CPU and wall-clock time in seconds, each the least of all rounds, and the most memory in MB, the median, if the system has /usr/bin/time; then by how much the
// medians of these differ from the first. The binaries take turns.
// Measure one of them twice to see how much is chance.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..'), DIR = path.join(ROOT, 'third_party/packages'), LARGE = path.join(ROOT, 'tools/profile/large.mjs');
const MEMORY = fs.existsSync('/usr/bin/time');
const names = [], bins = [];
let rounds = 5;
for (let a = process.argv.slice(2), i = 0; i < a.length; i++) {
  if (a[i] === '--bin') bins.push(a[++i]); else if (a[i] === '--rounds') rounds = Number(a[++i]); else names.push(a[i]);
}
if (bins.length === 0) bins.push(path.join(ROOT, 'bode'));
if (spawnSync('node', [path.join(ROOT, 'tools/packagetest.mjs'), '--list'], { stdio: ['ignore', 'ignore', 'inherit'] }).status !== 0) process.exit(1); // installs the packages

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'programs-'));
const load = (n) => ['-e', `require(${JSON.stringify(n)})`];
const PROGRAMS = {
  start: ['-e', '0'], 'load jsdom': load('jsdom'), 'load typescript': load('typescript'), 'load eslint': load('eslint'), 'load babel': load('@babel/preset-env'),
  jsdom: ['programs/jsdom.js'], webpack: ['programs/webpack.js'], css: ['programs/css.mjs'], misc: ['programs/misc.js'],
  // (one of its tests fails, on purpose)
  jest: ['node_modules/jest/bin/jest.js', '--rootDir', 'suites', '--testMatch', '**/jest.test.cjs', '-i', '--no-cache'],
  tsc: ['node_modules/typescript/bin/tsc', '--noEmit', '--strict', '--skipLibCheck', '--types', 'node', 'suites/enum.ts'],
};
for (const n of ['eslint', 'prettier', 'babel', 'tsc', 'serve']) PROGRAMS[`large ${n}`] = [LARGE, n];
const wanted = Object.keys(PROGRAMS).filter((n) => names.length === 0 || names.some((x) => n.startsWith(x)));

const all = new Map();
const one = (at, name, tries = 0) => {
  // (a folder for each: tsc and webpack use the compile cache in there, and builds that share one throw out each other's entries, which costs 20 %)
  const bin = bins[at], [exe, ...vars] = bin.split(','), env = { ...process.env, TMPDIR: path.join(temp, `${at}`) }, times = path.join(temp, 'times');
  fs.mkdirSync(env.TMPDIR, { recursive: true });
  for (const v of vars) { const eq = v.indexOf('='); env[v.slice(0, eq)] = v.slice(eq + 1); }
  const command = [exe.includes('/') ? path.resolve(exe) : exe, ...PROGRAMS[name]];
  const r = spawnSync('bash', ['-c', `TIMEFORMAT='%U %S %R'; { time ${MEMORY ? `/usr/bin/time -o ${times}.kb -f %M ` : ''}"$@" > /dev/null 2>&1; } 2> ${times}`, 'x', ...command], { cwd: DIR, env });
  const said = fs.readFileSync(times, 'utf8').trim().split('\n').at(-1), [u, s, wall] = said.split(' ').map(Number);
  // (it has happened that one was no number; that would spoil the median)
  if (Number.isNaN(u + s + wall)) {
    console.error(`${bin} ${name}: '${said}' instead of three times`);
    if (tries < 3) return one(at, name, tries + 1);
    process.exit(1);
  }
  const list = all.get(`${at} ${name}`) ?? [];
  all.set(`${at} ${name}`, list);
  // (in a line before it `time` tells of an exit code)
  list.push({ cpu: u + s, wall, mb: MEMORY ? Number(fs.readFileSync(`${times}.kb`, 'utf8').trim().split('\n').at(-1)) / 1024 : 0 });
  if (r.status !== (name === 'jest' ? 1 : 0)) console.error(`${bin} ${name}: exit ${r.status}`);
};
for (let k = 0; k < rounds; k++) for (const n of wanted) for (let b = 0; b < bins.length; b++) one((b + k) % bins.length, n);
fs.rmSync(temp, { recursive: true });

const median = (a) => a.sort((x, y) => x - y)[a.length >> 1], short = (b) => b.replace(/^.*\/(?=[^/,]*\/[^/,]*(,|$))/, '').slice(-22);
const KINDS = MEMORY ? ['cpu', 'wall', 'mb'] : ['cpu', 'wall'], WIDTH = MEMORY ? 46 : 32;
console.log(`${KINDS.join(' / ').padEnd(18)}${bins.map((b) => short(b).padStart(WIDTH)).join('')}`);
const change = (r) => `${r >= 1 ? '+' : ''}${((r - 1) * 100).toFixed(1)}%`.padStart(7), sums = bins.map(() => KINDS.map(() => 0));
for (const n of wanted) {
  let line = n.padEnd(18), base;
  bins.forEach((b, i) => {
    const l = all.get(`${i} ${n}`), least = (k) => Math.min(...l.map((x) => x[k])), m = KINDS.map((k) => median(l.map((x) => x[k])));
    base ??= m;
    m.forEach((x, k) => { sums[i][k] += Math.log(x / base[k]); });
    line += `${least('cpu').toFixed(2)} /${least('wall').toFixed(2).padStart(6)}${MEMORY ? ` /${m[2].toFixed(0).padStart(5)}` : ''} ${m.map((x, k) => change(x / base[k])).join('')}`.padStart(WIDTH);
  });
  console.log(line);
}
console.log(`${'all'.padEnd(18)}${sums.map((s) => s.map((x) => change(Math.exp(x / wanted.length))).join('').padStart(WIDTH)).join('')}`);
