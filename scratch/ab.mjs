// node scratch/ab.mjs ROUNDS SCRIPT [ARGS] -- NAME=BIN NAME=BIN...: runs SCRIPT, which prints {what: ns}, with each in turns (the order turns too); medians, and ratios to the first
import { spawnSync } from 'node:child_process';
import os from 'node:os';
const [rounds, ...rest] = process.argv.slice(2), at = rest.indexOf('--'), script = rest.slice(0, at), bins = rest.slice(at + 1).map((b) => b.split('='));
const all = bins.map(() => ({}));
for (let r = 0; r < +rounds; r++) for (let k = 0; k < bins.length; k++) {
  const i = (r + (r % 2 ? k : bins.length - 1 - k)) % bins.length, p = spawnSync(bins[i][1], script, { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (p.status !== 0) { console.error(bins[i], p.status, p.signal, p.stderr.slice(0, 2000)); process.exit(1); }
  for (const [what, ns] of Object.entries(JSON.parse(p.stdout)).flatMap(([w, v]) => (typeof v === 'object' ? Object.entries(v).map(([k, x]) => [`${w} ${k}`, x]) : [[w, v]]))) (all[i][what] ??= []).push(ns);
}
const med = (v) => { v = [...v].sort((a, b) => a - b); return (v[(v.length - 1) >> 1] + v[v.length >> 1]) / 2; };
console.log(os.cpus()[0].model, `${rounds} rounds; median ns, ratio of medians and of minima to ${bins[0][0]}`);
console.log(''.padEnd(30) + bins.map(([n]) => n.padStart(20)).join(''));
for (const what of Object.keys(all[0])) console.log(what.padEnd(30) + all.map((a) => `${med(a[what]).toFixed(1)} ${(med(a[what]) / med(all[0][what])).toFixed(2)} ${(Math.min(...a[what]) / Math.min(...all[0][what])).toFixed(2)}`.padStart(20)).join(''));
