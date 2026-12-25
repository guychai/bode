#!/usr/bin/env node
// Runs tools/bench/suite.js under one or more binaries and compares them.
//
//   node tools/bench/run.mjs [names...] [--bin PATH]... [--rounds N] [--save FILE] [--with FILE]
//
// names   are prefixes such as `call` or `string/slice`, `startup` for the start-up times
// --bin   a binary to measure (default ./bode); give `node` to see the target
// --save  writes the results as JSON; --with FILE shows saved results as further columns
//
// All figures are the minimum over several samples, in CPU time, because the machine may be busy.
// The binaries take turns, so a busy period does not count against one of them only.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const suite = path.join(root, 'tools/bench/suite.js');
const o = { names: [], bins: [], rounds: 2, save: null, with: [] };
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a === '--bin') o.bins.push(process.argv[++i]);
  else if (a === '--rounds') o.rounds = +process.argv[++i];
  else if (a === '--save') o.save = process.argv[++i];
  else if (a === '--with') o.with.push(process.argv[++i]);
  else o.names.push(a);
}
if (!o.bins.length) o.bins.push(path.join(root, 'bode'));

/** Nanoseconds of CPU time of one run of a command: the minimum of ten. */
function startup(bin, args) {
  const script = 'TIMEFORMAT="%3U %3S"; for i in 1 2 3 4 5 6 7 8 9 10; do time "$@" >/dev/null; done';
  const r = spawnSync('bash', ['-c', script, 'bash', bin, ...args], { encoding: 'utf8' });
  const times = r.stderr.trim().split('\n').map((l) => { const [u, s] = l.split(' '); return +u + +s; });
  return Math.min(...times.filter((t) => !Number.isNaN(t))) * 1e9;
}
const startups = {
  'startup/-e 0': ['-e', '0'],
  'startup/require fs,stream,http': ['-e', 'require("fs");require("stream");require("http")'],
  'startup/engine only': ['--engine', '/dev/null'],
};

const results = o.bins.map(() => ({}));
for (let round = 0; round < o.rounds; round++) {
  o.bins.forEach((bin, b) => {
    const put = (name, v) => { results[b][name] = Math.min(results[b][name] ?? Infinity, v); };
    const wanted = (name) => !o.names.length || o.names.some((p) => name.startsWith(p));
    for (const [name, args] of Object.entries(startups)) {
      if (wanted(name) && !(bin.endsWith('node') && name.includes('engine'))) put(name, startup(bin, args));
    }
    if (o.names.length && o.names.every((n) => n.startsWith('startup'))) return;
    const r = spawnSync(bin, [suite, ...o.names], { encoding: 'utf8', maxBuffer: 1 << 26 });
    if (r.status !== 0) { console.error(`${bin} failed (${r.status ?? r.signal}):\n${r.stderr}`); process.exit(1); }
    for (const [name, ns] of Object.entries(JSON.parse(r.stdout))) put(name, ns);
  });
}

const columns = [...o.with.map((f) => [path.basename(f, '.json'), JSON.parse(fs.readFileSync(f, 'utf8'))]),
  ...o.bins.map((b, i) => [path.basename(b), results[i]])];
if (o.save) fs.writeFileSync(o.save, JSON.stringify(results.at(-1), null, 1) + '\n');
const show = (v) => (v === undefined ? '-' : v >= 1e6 ? (v / 1e6).toFixed(1) + ' ms' : v >= 1000 ? (v / 1000).toFixed(2) + ' µs' : v.toFixed(1) + ' ns');
console.log(['benchmark'.padEnd(32), ...columns.map(([n]) => n.padStart(12)), columns.length > 1 ? '   first/last' : ''].join(''));
for (const name of new Set(columns.flatMap(([, r]) => Object.keys(r)))) {
  const vs = columns.map(([, r]) => r[name]);
  console.log(name.padEnd(32) + vs.map((v) => show(v).padStart(12)).join('')
    + (columns.length > 1 && vs[0] && vs.at(-1) ? `${(vs[0] / vs.at(-1)).toFixed(2)}x`.padStart(13) : ''));
}
