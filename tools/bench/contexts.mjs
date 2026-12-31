#!/usr/bin/env node
// How fast the functions of one script run in several contexts of node:vm, as test runners have them: one context after the other, and contexts that take turns.
//
//   node tools/bench/contexts.mjs [--bin PATH[,VARIABLE=VALUE...]]... [--seconds N] [--contexts 1,2,3,10] [--per N] [--rounds N]
//
// The first table has the milliseconds of 300,000 calls in the first and the later contexts. The second one has how often per second a script of 300 functions gets through in contexts
// that take turns, --per times in each: at the beginning (a fifth of the time) and at the end (the last two), and how much memory that takes. The binaries take turns.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const args = process.argv.slice(2), option = (name, value) => { const i = args.indexOf(name); return i < 0 ? value : args[i + 1]; };

function after(way) {
  const text = '(() => { function d(a, b) { let s = 0; for (let i = 0; i < 8; i++) s += a * i ^ b; return s; } return (n) => { let r = 0; for (let i = 0; i < n; i++) r += d(i, 3); return r; }; })()';
  const same = new vm.Script(text, { filename: 'a.js' }), took = [];
  for (let k = 0; k < 4; k++) {
    const f = (way === 'script' ? same : new vm.Script(text, { filename: 'a.js' })).runInContext(vm.createContext({}));
    f(1000);
    const at = performance.now();
    f(300000);
    took.push(performance.now() - at);
  }
  return took.map((t) => t.toFixed(0)).join(' ');
}
function turns(n, seconds, per) {
  let text = '(() => { const all = []; class P { constructor(x) { this.x = x; } get two() { return this.x * 2; } add(o) { return new P(this.x + o.x); } }\n';
  for (let i = 0; i < 300; i++) text += `function f${i}(a, k) { let s = ${i}; for (let j = 0; j < a.length; j++) { s = (s * 31 + a[j] ^ k) | 0; if (s % ${i % 7 + 2} === 0) s += new P(j).add(new P(k)).two; } const o = { s, k, name: 'f${i}' }; return o.s + o.name.length${i > 3 ? ` + (k > 0 ? f${i - 3}(a, k - 1) : 0)` : ''}; }\nall.push(f${i});\n`;
  text += 'return (rounds) => { let t = 0; const a = [1, 2, 3, 4, 5, 6, 7, 8]; for (let r = 0; r < rounds; r++) for (let i = 0; i < all.length; i++) t = (t + all[i](a, 3)) | 0; return t; }; })()';
  const script = new vm.Script(text, { filename: 'turns.js' }), run = Array.from({ length: n }, () => script.runInContext(vm.createContext({})));
  const begin = performance.now(), parts = [0, 0, 0, 0, 0], times = [0, 0, 0, 0, 0];
  for (let turn = 0; ; turn++) {
    const at = performance.now() - begin, k = Math.floor(at / 200 / seconds);
    if (k > 4) break;
    run[turn % n](per);
    parts[k] += per;
    times[k] += performance.now() - begin - at;
  }
  const rate = (from, to) => { let p = 0, t = 0; for (let i = from; i < to; i++) { p += parts[i]; t += times[i]; } return Math.round(p / t * 1000); };
  return `${String(rate(0, 1)).padStart(6)} ${String(rate(3, 5)).padStart(6)}  ${String(process.memoryUsage().rss >> 20).padStart(4)} MB`;
}
if (args[0] === 'child') {
  console.log(args[1] === 'after' ? after(args[2]) : turns(+args[2], +args[3], +args[4]));
} else {
  const bins = args.flatMap((a, i) => (args[i - 1] === '--bin' ? [a] : []));
  if (bins.length === 0) bins.push('./bode', 'node');
  const child = (bin, ...words) => {
    const [file, ...set] = bin.split(',');
    const r = spawnSync(file === 'node' ? process.execPath : path.resolve(file), [fileURLToPath(import.meta.url), 'child', ...words.map(String)], { encoding: 'utf8', env: { ...process.env, ...Object.fromEntries(set.map((s) => s.split('='))) } });
    return r.status === 0 ? r.stdout.trimEnd() : `failed: ${r.signal ?? r.status} ${r.stderr.slice(0, 200)}`;
  };
  for (const way of ['script', 'text']) for (const bin of bins) console.log(`${way === 'script' ? 'one script      ' : 'the same text   '} ${bin.padEnd(24)} ${child(bin, 'after', way)} ms`);
  for (const n of option('--contexts', '1,2,3,10').split(',')) for (let r = 0; r < +option('--rounds', 1); r++) for (const bin of bins) console.log(`${n.padStart(2)} taking turns ${bin.padEnd(24)} ${child(bin, 'turns', n, option('--seconds', 10), option('--per', 20))}`);
}
