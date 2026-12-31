// What it would save to stop translating after K instructions of a piece, or at the N-th fork, and to go on where that is reached, as a way of its own. Simulated on what a bode that
// counts has translated, with a flag for each instruction whether it ever ran (BODE_JIT=ran).   node tools/count/short.mjs tsc babel ...
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { program, DIR, ROOT } from './programs.mjs';
// microseconds as fitted by pieces.mjs over ways and pieces after exits
const PIECE = 8, OP = 0.4, EXIT = 0.6, BYTES = 0.5 / 100;
const K = [24, 48, 64];
for (const what of process.argv.slice(2)) {
  const r = spawnSync(path.join(ROOT, 'bode'), program(what), { cwd: DIR, encoding: 'utf8', maxBuffer: 1 << 30, env: { ...process.env, BODE_JIT: 'ran', NODE_DISABLE_COMPILE_CACHE: '1' } });
  const cov = [...r.stderr.matchAll(/^cov (.*)$/gm)].map((m) => m[1].split(' ').map((x, i) => (i === 7 ? x : Number(x)))), l = [];
  let at = 0;
  for (const m of r.stderr.matchAll(/^made (.*)$/gm)) {
    const w = m[1].split(' '), c = w[15] === '-' ? [] : w[15].split(',').slice(0, 20).map(Number), n = c.length ? c[0] + c[4] + c[8] + c[12] + c[16] : 0;
    l.push({ took: +w[1] / 1000, bytes: +w[3], kind: +w[4], ops: +w[9], exits: +w[10], cov: cov.slice(at, at + n) }); at += n;
  }
  if (at !== cov.length) console.log(`  ${cov.length - at} instructions belong to no piece`);
  const sum = (x, f) => x.reduce((s, m) => s + f(m), 0);
  console.log(`\n${what}: ${l.length} pieces, ${(sum(l, (m) => m.took) / 1000).toFixed(0)} ms with counting, by kind ${[0, 1, 2, 3, 4, 5, 6].map((k) => `${k}: ${l.filter((m) => m.kind === k).length}/${(sum(l.filter((m) => m.kind === k), (m) => m.took) / 1000).toFixed(0)} ms`).join(', ')}`);
  const t = l.filter((m) => m.kind === 0 || m.kind === 2 || m.kind === 6);
  const bytesOf = (m) => sum(m.cov, (c) => c[5]), exitsPer = sum(t, (m) => m.exits) / sum(t, (m) => m.cov.length), per = OP + EXIT * exitsPer;
  const price = (n, b) => n * per + b * BYTES;
  const all = sum(t, (m) => PIECE + price(m.cov.length, bytesOf(m)));
  const dead = sum(t, (m) => sum(m.cov.filter((c) => !c[6]), (c) => per + c[5] * BYTES)), clean = t.filter((m) => m.cov.length && m.cov.every((c) => c[6])).length;
  console.log(`  model: ${(all / 1000).toFixed(0)} ms; ${sum(t, (m) => m.cov.length)} instructions, ${per.toFixed(2)} us each and 0.5 for 100 bytes; what never ran ${(dead / 1000).toFixed(0)} ms (nobody can save more); pieces of which all ran ${clean}`);
  // stops: indexes at which a piece is cut. A rest that ran (`strict`: whose first instruction ran) is a piece of its own, cut likewise.
  const simulate = (name, stops) => {
    const res = [];
    for (const strict of [false, true]) {
      let saved = 0, more = 0, cuts = 0;
      for (const m of t) {
        const c = m.cov, s = stops(c).filter((i) => i > 0 && i < c.length); s.push(c.length);
        for (let i = 0; i + 1 < s.length; i++) {
          cuts++;
          const rest = strict ? c.slice(s[i], s[i + 1]) : c.slice(s[i]);
          if (strict ? rest.length && rest[0][6] : rest.some((x) => x[6])) { more++; continue; }
          // nothing from here on
          saved += price(c.length - s[i], sum(c.slice(s[i]), (x) => x[5])); break;
        }
      }
      res.push(`${((saved - more * PIECE - cuts * EXIT) / 1000).toFixed(0)} ms = ${(100 * (saved - more * PIECE - cuts * EXIT) / all).toFixed(1)}% (saves ${(saved / 1000).toFixed(0)}, ${more} more pieces, ${cuts} more exits)`);
    }
    console.log(`  ${name.padEnd(26)} rest needed if any of it ran: ${res[0]}; if its first ran: ${res[1]}`);
  };
  for (const k of K) simulate(`every ${k}`, (c) => Array.from({ length: Math.floor(c.length / k) }, (_, i) => (i + 1) * k));
  for (const k of K) simulate(`once after ${k}`, () => [k]);
  // the best that a stop at one fixed place can do when it is known beforehand: the last instruction that ran
  let best = 0; for (const m of t) { let e = m.cov.length; while (e > 0 && !m.cov[e - 1][6]) e--; best += price(m.cov.length - e, sum(m.cov.slice(e), (x) => x[5])); }
  console.log(`  stop right after the last that ever ran, for nothing: ${(best / 1000).toFixed(0)} ms = ${(100 * best / all).toFixed(1)}%`);
  // after which instruction the rests that never run begin, how much they are, and how often a piece goes on after such an instruction
  const by = new Map(), e0 = () => ({ dead: 0, time: 0, n: 0, runs: 0, rest: 0 });
  for (const m of t) {
    const c = m.cov; let e = c.length; while (e > 0 && !c[e - 1][6]) e--;
    let rest = 0; const after = Array(c.length); for (let i = c.length - 1; i >= 0; i--) { after[i] = rest; rest += per + c[i][5] * BYTES; }
    for (let i = 0; i + 1 < c.length && i < e; i++) { const n = c[i][7]; let x = by.get(n); if (!x) by.set(n, x = e0()); x.n++; x.rest += after[i]; if (i + 1 === e) { x.dead++; x.time += after[i]; } }
    if (e === 0 && c.length) { let x = by.get('(nothing ran)'); if (!x) by.set('(nothing ran)', x = e0()); x.n++; x.dead++; x.time += rest; x.rest += rest; }
  }
  const names = [...by].sort((a, b) => b[1].time - a[1].time);
  for (const [n, x] of names.slice(0, 22)) console.log(`    after ${n.padEnd(20)} ${String(x.dead).padStart(6)} rests of ${String(x.n).padStart(6)} never ran (${(100 * x.dead / x.n).toFixed(0)}%), ${(x.time / 1000).toFixed(1)} ms, ${(x.time / x.dead).toFixed(1)} us each; all rests there ${(x.rest / x.n).toFixed(1)} us each`);
  // stopping at each instruction of some names, when something is behind it: a rest whose first instruction ran is a piece of its own
  const forks = new Set([...by.keys()].filter((n) => /Jump|Switch|Case|If|Loop/.test(n))); console.log(`    forks: ${[...forks].join(' ')}`);
  const stopsAt = (c, set, from, nth) => { const s = []; let k = 0; for (let i = 0; i < c.length; i++) if (set.has(c[i][7]) && i + 1 >= from && ++k >= nth) s.push(i + 1); return s; };
  for (const from of [0, 8, 16, 24, 32, 48]) simulate(`fork from ${from} on`, (c) => stopsAt(c, forks, from, 1));
  for (const n of [2, 3, 4, 6, 8]) simulate(`fork ${n} and later`, (c) => stopsAt(c, forks, 0, n));
  // the same with at least so many instructions between two stops
  for (const gap of [8, 16, 24, 32, 48]) simulate(`forks, ${gap} apart`, (c) => { const s = []; let last = 0; for (const i of stopsAt(c, forks, 0, 1)) if (i - last >= gap) { s.push(i); last = i; } return s; });
  // names where rests are seldom needed, chosen on this very program: more than a rule could know
  const good = new Set(names.filter(([, x]) => x.time / x.n > PIECE * (1 - x.dead / x.n) + EXIT).map(([n]) => n)); console.log(`    names where a stop pays: ${[...good].join(' ')}`);
  for (const from of [0, 16, 32]) simulate(`those from ${from} on`, (c) => stopsAt(c, good, from, 1));
  // where the rest of a piece that never runs begins: is it another function, or the same?
  let holes = 0, tails = 0; for (const m of t) { let e = m.cov.length; while (e > 0 && !m.cov[e - 1][6]) e--; tails += m.cov.length - e; for (let i = 0; i < e; i++) if (!m.cov[i][6]) holes++; }
  console.log(`  never ran: ${tails} at the end of pieces, ${holes} between others that did`);
}
