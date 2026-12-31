#!/usr/bin/env node
// Compares how long binaries take to parse and compile large programs, without running them.
//
//   node tools/bench/compile.mjs [--bin PATH]... [--rounds N] [FILE...]
//
// Each round starts every binary once for each file and way, in turns; it compiles the text a few times and gives the processor time of the quickest. What is shown is that
// time in ms (the median of all rounds) and by how much a binary differs from the first: the median of the differences within the rounds, and between which the middle
// half of them lies. `all` compiles every function at once (BODE_DEFER=never), `first` only what a program needs at its start. Name a binary twice to see how much is chance.
// Without files: TypeScript's compiler, and webpack as Next.js bundles it, from what tools/packagetest.mjs installs.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { copies } from './copies.mjs';
import { DIR, install } from './list.mjs';

const bins = [];
let files = [], rounds = 25;
for (let a = process.argv.slice(2), i = 0; i < a.length; i++) {
  if (a[i] === '--bin') bins.push(a[++i]); else if (a[i] === '--rounds') rounds = Number(a[++i]); else files.push(path.resolve(a[i]));
}
if (bins.length === 0) bins.push(path.resolve(import.meta.dirname, '../../bode'));
if (files.length === 0) { install(); files = ['typescript/lib/typescript.js', 'next/dist/compiled/webpack/bundle5.js'].map((f) => path.join(DIR, 'node_modules', f)); }
fs.mkdirSync(DIR, { recursive: true });
const paths = copies(bins, DIR);
const WORK = `const fs = require('fs'), vm = require('vm'), text = '(function(){' + fs.readFileSync(process.argv[1], 'utf8') + '\\n})';
let least = Infinity;
for (let i = 0; i < 4; i++) {
  const from = process.cpuUsage();
  new vm.Script(text, { filename: 'x' + i + '.js' });
  const { user, system } = process.cpuUsage(from);
  least = Math.min(least, user + system);
}
console.log(least);`;
const middle = (list, share) => list.toSorted((a, b) => a - b)[Math.floor((list.length - 1) * share)];
const percent = (x) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)} %`;
for (const file of files) {
  for (const [way, env] of [['first', {}], ['all', { BODE_DEFER: 'never' }]]) {
    const times = paths.map(() => []);
    for (let r = 0; r < rounds; r++) {
      for (let k = 0; k < paths.length; k++) {
        const b = (k + r) % paths.length;
        const run = spawnSync(paths[b], ['-e', WORK, file], { encoding: 'utf8', env: { ...process.env, ...env } });
        if (run.status !== 0) { console.error(`${bins[b]}: ${run.stderr || run.signal}`); process.exit(1); }
        times[b].push(Number(run.stdout) / 1000);
      }
    }
    console.log(`${path.basename(file)}, ${(fs.statSync(file).size / 1e6).toFixed(1)} MB, ${way}`);
    bins.forEach((bin, b) => {
      const differs = times[b].map((t, r) => t / times[0][r] - 1);
      console.log(`  ${bin.padEnd(16)} ${middle(times[b], 0.5).toFixed(1).padStart(8)} ms${b === 0 ? '' : `  ${percent(middle(differs, 0.5))}  (${percent(middle(differs, 0.25))} to ${percent(middle(differs, 0.75))})`}`);
    });
  }
}
