// What making machine code consists of: BODE_JIT=time and BODE_JIT=ran of a bode that counts.   node tools/count/pieces.mjs tsc babel eslint webpack small
// `small`: 20,000 functions with a branch that is taken once, late. `tail`: the same, with 40 more statements behind the branch.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const ROOT = path.resolve(import.meta.dirname, '../..'), DIR = path.join(ROOT, 'third_party/packages'), sum = (l, f) => l.reduce((s, m) => s + f(m), 0);
const F = ['at', 'took', 'install', 'bytes', 'kind', 'proto', 'pc', 'ran', 'faults', 'ops', 'exits', 'p0', 'p1', 'p2', 'p3'];
const synthetic = (tail) => `const N = 20000, fs = []; for (let i = 0; i < N; i++) fs.push(new Function('a', 'b', 'let c = a + b; if (a > ' + (1000 + i) + ') { c = c * 2 + a; } ${tail} return c;'));
let s = 0; for (const f of fs) { for (let k = 0; k < 400; k++) s += f(k, 1); } for (const f of fs) s += f(1e6, 1); console.log(s);`;
function program(what) {
  if (what === 'small' || what === 'tail') { const f = `/tmp/${what}.cjs`; fs.writeFileSync(f, synthetic(what === 'tail' ? 'c = c + a * 3; c = c - b; '.repeat(20) : '')); return [f]; }
  if (what === 'webpack') {
    fs.writeFileSync('/tmp/wp.cjs', `const r = require('module').createRequire(${JSON.stringify(path.join(DIR, 'node_modules/x.js'))}); const webpack = r('webpack');
      webpack({ mode: 'production', context: ${JSON.stringify(DIR)}, entry: { a: r.resolve('moment/moment.js'), b: r.resolve('lodash/lodash.js'), c: r.resolve('immutable/dist/immutable.js') }, output: { path: '/tmp/wpout' }, optimization: { minimize: false } }, (e, s) => { console.log(e ?? s.compilation.errors.length, s?.compilation.modules.size); });`);
    return ['/tmp/wp.cjs'];
  }
  return [path.join(ROOT, 'tools/profile/large.mjs'), what];
}
const run = (what, mode) => {
  const r = spawnSync(path.join(ROOT, 'bode'), program(what), { cwd: DIR, encoding: 'utf8', maxBuffer: 1 << 30, env: { ...process.env, BODE_JIT: mode, NODE_DISABLE_COMPILE_CACHE: '1' } });
  if (r.status !== 0) console.log(what, mode, r.status, r.signal, r.stderr.replace(/^made .*\n/gm, '').slice(-800));
  return [...r.stderr.matchAll(/^made (.*)$/gm)].map((m) => { const w = m[1].split(' '), o = {}; F.forEach((f, i) => { o[f] = Number(w[i]); }); o.cov = w[15] === '-' ? [] : w[15].split(',').slice(0, 20).map(Number); o.about = w[16]; o.name = w.slice(17).join(' '); return o; });
};
const us = (n) => (n / 1000).toFixed(1), pc = (a, b) => `${(100 * a / b).toFixed(0)}%`;
const table = (l, key, title, top = 14) => {
  const g = new Map(); for (const m of l) { const k = key(m); let e = g.get(k); if (!e) g.set(k, e = [0, 0, 0]); e[0]++; e[1] += m.took; e[2] += m.ops; }
  const all = sum(l, (m) => m.took);
  console.log(`  ${title}: ${[...g].sort((a, b) => b[1][1] - a[1][1]).slice(0, top).map(([k, e]) => `${k} ${e[0]} (${pc(e[1], all)})`).join(', ')}`);
};
for (const what of process.argv.slice(2)) {
  const l = run(what, 'time');
  if (l.length === 0) { console.log(what, 'nothing'); continue; }
  console.log(`\n${what}: ${l.length} pieces, ${(sum(l, (m) => m.took) / 1e6).toFixed(0)} ms with the clocks`);
  for (const kind of [0, 1, 2, 5, 6]) {
    const k = l.filter((m) => m.kind === kind), n = k.length; if (!n) continue;
    const a = (f) => sum(k, (m) => m[f]) / n, s = k.map((m) => m.took).sort((x, y) => x - y);
    console.log(`  kind ${kind}: ${n}, ${(a('took') * n / 1e6).toFixed(0)} ms; each ${us(a('took'))} us (median ${us(s[n >> 1])}, 90% ${us(s[Math.floor(n * 0.9)])}, 99% ${us(s[Math.floor(n * 0.99)])}); ops ${a('ops').toFixed(1)}, bytes ${a('bytes').toFixed(0)}, exits ${a('exits').toFixed(1)}, faults ${a('faults').toFixed(3)}; begin ${us(a('p0'))}, translate ${us(a('p1'))}, end ${us(a('p2'))} (of it install ${us(a('install'))}), redirect ${us(a('p3'))}`);
    if (kind === 2 || kind === 6) {
      const f = k.filter((m) => m.faults > 0), g = k.filter((m) => m.faults === 0);
      console.log(`    with a fault ${f.length} (${sum(f, (m) => m.faults)} faults): ${us(sum(f, (m) => m.took) / f.length)} us, ${(sum(f, (m) => m.ops) / f.length).toFixed(1)} ops; without: ${us(sum(g, (m) => m.took) / g.length)} us, ${(sum(g, (m) => m.ops) / g.length).toFixed(1)} ops`);
      for (const [from, to] of [[0, 0], [1, 1], [2, 4], [5, 8], [9, 16], [17, 32], [33, 64], [65, 128], [129, 1e9]]) {
        const b = k.filter((m) => m.ops >= from && m.ops <= to); if (!b.length) continue;
        console.log(`    ${from}-${to === 1e9 ? '' : to} ops: ${b.length}, ${(sum(b, (m) => m.took) / 1e6).toFixed(0)} ms, ${us(sum(b, (m) => m.took) / b.length)} us, begin ${us(sum(b, (m) => m.p0) / b.length)}, translate ${us(sum(b, (m) => m.p1) / b.length)}, end ${us(sum(b, (m) => m.p2) / b.length)}, bytes ${(sum(b, (m) => m.bytes) / b.length).toFixed(0)}, exits ${(sum(b, (m) => m.exits) / b.length).toFixed(1)}`);
      }
      table(k, (m) => m.about.split('/')[0], 'by why');
      table(k, (m) => m.about.split('/').slice(0, 2).join('/'), 'by why and instruction', 30);
      table(k, (m) => (kind === 2 ? (m.about.split('/')[4] > 0 ? 'in another' : 'own') : m.about.split('/')[4] === '1' ? 'in another' : 'own'), 'where');
    }
    if (kind === 2 || kind === 6) {
      for (const [title, key] of [['the same instruction in the same function around it', (m) => m.about.split('/').slice(1, 6).join('/')], ['the same instruction anywhere', (m) => { const w = m.about.split('/'); return `${w[2]}/${w[5]}`; }], ['the same instruction and why', (m) => { const w = m.about.split('/'); return `${w[0]}/${w[2]}/${w[5]}`; }]]) {
        const seen = new Map(), nth = []; let repeats = 0, time = 0;
        for (const m of k) { const x = key(m), n = (seen.get(x) ?? 0) + 1; seen.set(x, n); const i = Math.min(n, 8); nth[i] ??= [0, 0]; nth[i][0]++; nth[i][1] += m.took; if (n > 1) { repeats++; time += m.took; } }
        const all = sum(k, (m) => m.took);
        console.log(`    ${title}: ${seen.size} places; second and later ${repeats} (${pc(time, all)} of the time); by n-th ${nth.map((e, i) => `${i}: ${e[0]} (${pc(e[1], all)})`).filter(Boolean).join(', ')}`);
      }
    }
  }
  // what follows what at the same place: the reasons in turn
  const turns = new Map(); for (const m of l) if (m.kind === 2) { const w = m.about.split('/'), k = `${w[2]}/${w[5]}/${w[1]}`; turns.set(k, `${turns.get(k) ?? ''}${w[0]} `); }
  const by = new Map(); for (const [k, v] of turns) if (v.split(' ').length > 2) { const x = `${k.split('/')[2]}: ${v}`; by.set(x, (by.get(x) ?? 0) + 1); }
  console.log(`  reasons in turn at places with several: ${[...by].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, n]) => `${k}x${n}`).join(', ')}`);
  const r = run(what, 'ran');
  for (const kind of [0, 2, 6]) {
    const k = r.filter((m) => m.kind === kind); if (!k.length) continue;
    const t = Array(20).fill(0); for (const m of k) m.cov.forEach((x, i) => { t[i] += x; });
    const all = (o) => t[o] + t[4 + o] + t[8 + o] + t[12 + o] + t[16 + o];
    console.log(`  kind ${kind} ran: instructions ${all(0)}, ${pc(all(2), all(0))} of them ran; bytes ${all(1)}, ${pc(all(3), all(1))}; by place ${['1-8', '9-16', '17-32', '33-64', '65-'].map((n, i) => `${n}: ${t[i * 4]} ${pc(t[i * 4 + 2], t[i * 4])}`).join(', ')}`);
  }
}
