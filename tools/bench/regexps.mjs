// Plays back the regular expressions that rx_collect.sh recorded: what does each cost, weighed by how often programs use it?
//
//   node tools/bench/regexps.mjs FOLDER [--bin PATH]... [--shard I/N] [--rounds N] [--top N] [--out FILE]
//   node tools/bench/regexps.mjs --merge FILE,FILE... [--top N]      (what several shards wrote with --out)
//
// Each program counts the same, whatever it does: its patterns share 1 by the time that the first binary (Node, unless --bin says otherwise) needs for them. Binaries take turns.
// Shown are the kinds of use and the patterns with the largest share of time, and by how much each binary differs from the first.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const o = { bins: [], rounds: 3, top: 60, shard: '1/1', out: '', merge: '' };
let from = '', play = '';
for (let a = process.argv.slice(2), i = 0; i < a.length; i++) {
  if (a[i] === '--bin') o.bins.push(a[++i]); else if (a[i] === '--play') play = a[++i];
  else if (a[i].startsWith('--')) o[a[i].slice(2)] = a[++i]; else from = a[i];
}

// (the time of the processor would be fairer on a busy machine, but it goes on in steps of a millisecond or more; the least of many short samples is free of what others do)
const clock = () => performance.now();

/** One use of a pattern, over and over with its samples, for about `ms`: nanoseconds for each call. */
function time(e, ms) {
  const n = e.samples.length, { kind } = e, fn = e.more === 'function', wants = fn ? (m) => m : e.more ?? '', re = new RegExp(e.source, e.flags);
  const texts = e.samples.map((s) => s[0]), places = e.samples.map((s) => s[1]), keeps = re.global || re.sticky;
  let sum = 0;
  const once = {
    exec() { for (let i = 0; i < n; i++) { if (keeps) re.lastIndex = places[i]; const m = re.exec(texts[i]); if (m !== null) sum += m.index; } },
    test() { for (let i = 0; i < n; i++) { if (keeps) re.lastIndex = places[i]; if (re.test(texts[i])) sum++; } },
    replace() { for (let i = 0; i < n; i++) sum += texts[i].replace(re, wants).length; },
    split() { for (let i = 0; i < n; i++) sum += texts[i].split(re).length; },
    match() { for (let i = 0; i < n; i++) sum += texts[i].match(re)?.length ?? 0; },
    matchAll() { for (let i = 0; i < n; i++) for (const m of texts[i].matchAll(re)) sum += m.index; },
    search() { for (let i = 0; i < n; i++) sum += texts[i].search(re); },
  }[kind];
  let rounds = 1, best = Infinity;
  // (warm, and long enough for the clock; at least a few times, as somebody else may have had the processor)
  for (let good = 0, end = clock() + ms * 3; good < 12 || clock() < end;) {
    const start = clock();
    for (let k = 0; k < rounds; k++) once();
    const took = clock() - start;
    if (took < ms / 8) { rounds *= 2; good = 0; best = Infinity; } else { best = Math.min(best, took / rounds); good++; }
  }
  return [best * 1e6 / n, sum];
}

if (play) {
  const list = JSON.parse(fs.readFileSync(play, 'utf8')), out = [];
  for (const e of list) { try { out.push(time(e, 2)[0]); } catch (x) { out.push(-1); console.error(`${e.source}: ${x}`); } }
  fs.writeFileSync(`${play}.out`, JSON.stringify(out));
  process.exit();
}

if (o.merge) {
  const parts = o.merge.split(',').map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
  report(parts.flatMap((p) => p.rows), parts[0].bins, Number(o.top));
  process.exit();
}
if (o.bins.length === 0) o.bins = ['node', './bode'];
// the same use in several files of a program is one
const uses = new Map(), programs = fs.readdirSync(from).sort();
for (const p of programs) {
  for (const f of fs.readdirSync(path.join(from, p))) {
    for (const e of JSON.parse(fs.readFileSync(path.join(from, p, f), 'utf8'))) {
      const key = `${e.kind}/${e.source}/${e.flags}`;
      const u = uses.get(key) ?? { ...e, samples: [], by: {} };
      uses.set(key, u);
      for (const s of e.samples) if (u.samples.length < 24) u.samples.push(s);
      u.by[p] = (u.by[p] ?? 0) + e.calls;
    }
  }
}
// (by calls first, as what is called ten times in all has no weight; the rest is `rare`)
const [shard, shards] = o.shard.split('/').map(Number);
const all = [...uses.values()].filter((u) => Object.values(u.by).some((n) => n >= 20)).filter((_, i) => i % shards === shard - 1);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'regexps-')), file = path.join(temp, 'list.json');
fs.writeFileSync(file, JSON.stringify(all));
for (const u of all) u.ns = o.bins.map(() => []);
for (let k = 0; k < Number(o.rounds); k++) {
  for (let b = 0; b < o.bins.length; b++) {
    const at = (b + k) % o.bins.length, r = spawnSync(o.bins[at], [import.meta.filename, '--play', file], { stdio: ['ignore', 'inherit', 'inherit'] });
    if (r.status !== 0) { console.error(`${o.bins[at]}: exit ${r.status ?? r.signal}`); process.exit(1); }
    JSON.parse(fs.readFileSync(`${file}.out`, 'utf8')).forEach((n, i) => all[i].ns[at].push(n));
  }
}
fs.rmSync(temp, { recursive: true });
const median = (l) => l.toSorted((a, b) => a - b)[l.length >> 1];
const rows = all.map((u) => ({ kind: u.kind, source: u.source, flags: u.flags, by: u.by, units: u.units / u.calls, ns: u.ns.map(median) })).filter((u) => u.ns.every((n) => n > 0));
if (o.out) fs.writeFileSync(o.out, JSON.stringify({ bins: o.bins, rows }));
report(rows, o.bins, Number(o.top));

function report(rows, bins, top) {
  // the share of each use in its program, by the first binary
  const total = {};
  for (const u of rows) for (const [p, n] of Object.entries(u.by)) total[p] = (total[p] ?? 0) + n * u.ns[0];
  const names = Object.keys(total);
  for (const u of rows) u.share = Object.entries(u.by).reduce((s, [p, n]) => s + n * u.ns[0] / total[p], 0) / names.length;
  const line = (what, list) => {
    const sum = bins.map((_, b) => list.reduce((s, u) => s + u.share * u.ns[b] / u.ns[0], 0));
    console.log(`${(sum[0] * 100).toFixed(1).padStart(6)} %  ${sum.map((s) => (s / sum[0]).toFixed(2).padStart(6)).join(' ')}   ${what}`);
  };
  console.log(`   share  ${bins.map((b) => b.slice(-6).padStart(6)).join(' ')}`);
  line('all', rows);
  for (const k of [...new Set(rows.map((u) => u.kind))].sort()) line(k, rows.filter((u) => u.kind === k));
  for (const p of names) {
    const sum = bins.map((_, b) => rows.reduce((s, u) => s + (u.by[p] ?? 0) * u.ns[b], 0));
    console.log(`${(sum[0] / 1e6).toFixed(1).padStart(6)} ms ${sum.map((s) => (s / sum[0]).toFixed(2).padStart(6)).join(' ')}   ${p}`);
  }
  console.log(`\nwhere the last one loses most`);
  const last = bins.length - 1;
  for (const u of rows.toSorted((a, b) => b.share * (b.ns[last] / b.ns[0] - 1) - a.share * (a.ns[last] / a.ns[0] - 1)).slice(0, top)) {
    console.log(`${(u.share * 100).toFixed(2).padStart(6)} %  ${u.ns.map((n) => n.toFixed(0).padStart(7)).join(' ')} ns ${(u.ns[last] / u.ns[0]).toFixed(1).padStart(5)}x ${u.units.toFixed(0).padStart(6)} units ${u.kind} /${u.source.slice(0, 110)}/${u.flags}  ${Object.keys(u.by).slice(0, 3).join(' ')}`);
  }
}
