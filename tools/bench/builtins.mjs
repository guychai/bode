#!/usr/bin/env node
// What a call of each built-in function of the language costs, in the ways in which it is usually called (builtins_forms.cjs), and how much time programs lose by it.
//
//   node tools/bench/builtins.mjs [NAME...] [--bin PATH]... [--rounds N] [--ms N] [--shard I/N] [--top N] [--save FILE] [--with FILE]... [--calls DIR]
//
// NAME      the beginning of a function's name, as `String#sl`, `Object.keys`, `Map#`, or a whole form, as it is printed
// --bin     binaries to compare (default ./bode and node); what comes last is what the others are compared with
// --rounds  they take turns so many times (default 5); the median counts. A round takes about half a minute for all 635 forms with --ms 5, the time of each of four samples: take shards
// --save    writes the medians, --with reads such files instead of measuring (those of several shards)
// --calls   a folder in which programs have noted what they call. Then the list is in the order of what is lost: the calls times the difference. For such a folder:
//             node tools/bench/programs.mjs --rounds 1 --bin node,COUNT_CALLS=$DIR,NODE_OPTIONS=--require=$PWD/tools/bench/builtins_count.cjs        (or apps.mjs, for servers)
//           Of forms that cannot be told apart the first has all calls, and forms that are not in the list count as the one of that function that is most like them.
//
// Each form stands in a loop of its own with arguments that change, and its result is kept, so that neither engine can leave it out. Still Node does part of the work only once for short functions, and what
// is there 0.5 ns says only "nearly nothing": look at the difference in ns, not only at the factor.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..'), FORMS = path.join(ROOT, 'tools/bench/builtins_forms.cjs');
const names = [], bins = [], saved = [], o = { rounds: 5, ms: 5, shard: '0/1', top: 1000, save: '', calls: '' };
for (let a = process.argv.slice(2), i = 0; i < a.length; i++) {
  if (a[i] === '--bin') bins.push(a[++i]); else if (a[i] === '--with') saved.push(a[++i]); else if (a[i].startsWith('--') && a[i].slice(2) in o) o[a[i].slice(2)] = a[++i]; else names.push(a[i]);
}
if (bins.length === 0) bins.push(path.join(ROOT, 'bode'), 'node');

/** How far two keys of builtins_count.cjs are from each other: most by the number of arguments, then the receiver, then the types. */
const unlike = (a, b) => 1e4 * Math.abs(Math.floor(a / 720) - Math.floor(b / 720)) + 100 * Math.abs(a % 5 - b % 5) + (Math.floor(a / 60) === Math.floor(b / 60) ? 0 : 10) + (Math.floor(a / 5) % 12 === Math.floor(b / 5) % 12 ? 0 : 1);
const median = (l) => l.toSorted((a, b) => a - b)[l.length >> 1];
let times = {};
if (saved.length > 0) for (const f of saved) Object.assign(times, JSON.parse(fs.readFileSync(f, 'utf8')));
else {
  const [part, parts] = o.shard.split('/');
  for (let r = 0; r < Number(o.rounds); r++) for (let b = 0; b < bins.length; b++) {
    const at = (b + r) % bins.length, got = spawnSync(bins[at], [FORMS, String(part % parts), parts, String(o.ms), ...names], { encoding: 'utf8', maxBuffer: 1 << 26 });
    if (got.status !== 0) { console.error(`${bins[at]} failed (${got.status ?? got.signal}):\n${got.stderr}`); process.exit(1); }
    for (const [k, v] of Object.entries(JSON.parse(got.stdout))) {
      if (typeof v !== 'number') { console.error(`${bins[at]}: ${k}: ${v}`); process.exitCode = 1; continue; }
      ((times[k] ??= bins.map(() => []))[at]).push(v);
    }
  }
  times = Object.fromEntries(Object.entries(times).map(([k, l]) => [k, l.map(median)]));
  if (o.save) fs.writeFileSync(o.save, JSON.stringify(times));
}

const rows = Object.entries(times).filter(([, l]) => l.every((v) => v !== undefined)).map(([k, l]) => ({ name: k.slice(0, k.indexOf('|')), way: k.slice(k.indexOf('|') + 1), l, factor: l[0] / l.at(-1), calls: 0, lost: 0, most: 0, where: '' }));
if (o.calls) {
  const { keys } = createRequire(import.meta.url)('./builtins_count.cjs'), { forms, one } = createRequire(import.meta.url)(FORMS), place = new Map(forms.map(([name, way], k) => [`${name}|${way}`, k])), byKey = new Map(), byName = new Map(), missing = new Map();
  for (const row of rows.sort((a, b) => place.get(`${a.name}|${a.way}`) - place.get(`${b.name}|${b.way}`))) {
    const key = keys(() => one(row.way)(3)).find((k) => k.startsWith(`${row.name}|`));
    if (key === undefined) continue;
    if (!byKey.has(key)) byKey.set(key, row);
    byName.set(row.name, [...byName.get(row.name) ?? [], [Number(key.slice(key.indexOf('|') + 1)), row]]);
  }
  for (const f of fs.readdirSync(o.calls)) {
    const { what, asked, warm, sums } = JSON.parse(fs.readFileSync(path.join(o.calls, f), 'utf8'));
    for (const [key, n] of Object.entries(sums)) {
      const name = key.slice(0, key.indexOf('|')), at = Number(key.slice(key.indexOf('|') + 1)), calls = warm ? (n - (warm[key] ?? 0)) / Math.max(1, asked - 2000) : n;
      // as many arguments are more alike than the same types are
      const row = byKey.get(key) ?? byName.get(name)?.toSorted(([a], [b]) => unlike(a, at) - unlike(b, at))[0][1];
      if (row === undefined) { missing.set(name, (missing.get(name) ?? 0) + n); continue; }
      const lost = calls * (row.l[0] - row.l.at(-1)) / 1e3;
      row.calls += calls;
      row.lost += lost;
      if (lost > row.most) { row.most = lost; row.where = `${lost.toFixed(lost < 10 ? 2 : 0)} us ${warm ? 'of a request' : 'in'} ${what}`.slice(0, 50); }
    }
  }
  const rest = [...missing].sort((a, b) => b[1] - a[1]).slice(0, 12);
  if (rest.length > 0) console.log(`called, but not in the list: ${rest.map(([k, n]) => `${k} ${n}`).join(', ')}\n`);
}
rows.sort(o.calls ? (a, b) => b.lost - a.lost : (a, b) => b.factor - a.factor);
console.log(`${'ns of a call'.padEnd(92)}${(saved.length > 0 ? rows[0].l.map((_, i) => `(${i + 1})`) : bins.map((b) => path.basename(b))).map((b) => b.slice(-10).padStart(11)).join('')}  first/last${o.calls ? '     calls  lost, us  most of it' : ''}`);
for (const r of rows.slice(0, Number(o.top))) {
  console.log(`${`${r.name}  ${r.way}`.slice(0, 90).padEnd(92)}${r.l.map((v) => v.toFixed(1).padStart(11)).join('')}${r.factor.toFixed(1).padStart(12)}${o.calls ? `${r.calls.toFixed(r.calls < 100 ? 1 : 0).padStart(10)}${r.lost.toFixed(1).padStart(10)}  ${r.where}` : ''}`);
}
