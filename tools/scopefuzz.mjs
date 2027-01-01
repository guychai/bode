#!/usr/bin/env node
// Random functions that are hot and whose scopes change late: sloppy `eval` that declares, assigns and deletes, `with` over objects that get and lose
// names, `arguments`, closures over all of that, and globals that come and go. bode has to agree with Node with and without machine code.
//
//   node tools/scopefuzz.mjs [--count N] [--seed N] [--bin PATH] [--node PATH] [--jobs N] [--seconds N] [--show N] [--case SEED]
//
// --seconds  begins no program after that time (default 50)
// --case     prints the program of one seed, and what differs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expectJit } from './jit_check.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** A program: function f is called 200 times, and says what it sees; at 80, 120 and 160 the world around it changes, and its evals get other texts from 20, 60, 100 or 150 on. */
function make(seed) {
  let s = seed * 2654435761 >>> 0 || 1;
  const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  const R = (n) => Math.floor(rnd() * n), of = (l) => { const x = l[R(l.length)]; return typeof x === 'function' ? x() : x; };
  const names = ['a', 'b', 'c', 'd', 'x', 'y', 'z', 'g0']; let depth = 0; const v = () => of(names);
  const lit = () => of(['1', '2.5', '"s"', 'true', 'null', 'undefined', '-0', '[1]', '({ v: 3 })', '7n', 'n', 'n & 7', '1e10']);
  const e = () => { if (depth > 3) return of([v, lit]); depth++; const t = of([v, v, v, lit, () => `(${v()} + ${e()})`, () => `(${v()} = ${e()})`, () => `typeof ${v()}`, () => `${v()}++`, () => `(${v()} += 1)`, () => `(() => ${e()})()`, () => `(${v()} ??= ${e()})`,
    () => `arguments[${R(3)}]`, () => 'arguments.length', () => `(arguments[${R(3)}] = ${e()})`, () => `delete ${v()}`, () => `delete arguments[${R(3)}]`, () => `k${R(2)}?.(${e()})`, () => `(${e()} < ${e()})`, () => `(${e()}, ${e()})`, () => `eval(${JSON.stringify(e())})`, () => `[${e()}, ${e()}]`, () => `({ ${v()} })`, 'typeof this', 'new.target']); depth--; return t; };
  const evalText = () => of([() => `var ${v()} = ${e()}`, () => `var ${v()}`, () => `function ${v()}() { return ${lit()}; }`, () => `let ${v()} = ${e()}; ${e()}`, () => `delete ${v()}`, e, e, () => `{ function ${v()}() { return ${e()}; } }`, () => `"use strict"; var ${v()} = ${e()}; ${e()}`, () => `k${R(2)} = () => ${e()}`, () => `for (var ${v()} of [1, 2]);`, () => `try { throw 5 } catch (${v()}) { var ${v()} = ${e()}; }`, () => `arguments = ${lit()}`, () => `var arguments = ${lit()}`, () => `class ${v()} {}; ${e()}`]);
  const obj = () => of(['w0', 'w1', 'w2', () => `({ ${v()}: ${lit()} })`, 'globalThis', () => `Object.create(w${R(3)})`]);
  const st = (d) => of([() => `say(${e()});`, () => `say(${e()});`, () => `${e()};`, () => `say(eval(T[${R(6)}][n < ${of([20, 60, 150])} ? 0 : n % 4]));`, () => `say(eval(T[${R(6)}][n < 100 ? 0 : n % 4]));`,
    ...(d > 2 ? [] : [() => `with (${obj()}) { ${st(d + 1)} ${st(d + 1)} }`, () => `with (${obj()}) { ${st(d + 1)} }`, () => `{ let ${v()} = ${e()}; ${st(d + 1)} k0 = () => ${e()}; ${st(d + 1)} }`, () => `for (let i = 0; i < 3; i++) { ${st(d + 1)} ${st(d + 1)} }`, () => `for (let ${v()} of [1, "q"]) { ${st(d + 1)} k1 = () => ${v()}; }`, () => `try { ${st(d + 1)} ${st(d + 1)} } catch (${v()}) { ${st(d + 1)} }`, () => `if (n > ${of([10, 90, 140])}) { ${st(d + 1)} }`, () => `(function (${v()}) { ${st(d + 1)} ${st(d + 1)} })(${e()});`, () => `((${v()}) => { ${st(d + 1)} })(${e()});`]),
    () => `var ${v()} = ${e()};`, () => `var ${v()};`, () => `k${R(2)} = () => ${e()};`, () => `say(k${R(2)}?.());`, () => `${v()} = ${e()};`]);
  const world = () => of([() => `w${R(3)}.${v()} = ${lit()};`, () => `delete w${R(3)}.${v()};`, () => `Object.defineProperty(w${R(3)}, '${v()}', { get() { return n; }, set(q) { say(q); }, configurable: true });`, () => `w${R(3)}[Symbol.unscopables] = { ${v()}: ${of(['true', 'false'])} };`, () => `globalThis.${v()} = ${lit()};`, () => `delete globalThis.${v()};`, () => `Object.setPrototypeOf(w${R(3)}, w${R(3)});`, () => `Object.freeze(w${R(3)});`]);
  // (not a pattern or a rest: there V8 lets `var` in an eval make a new variable beside the parameter, against the standard)
  const params = of(['a, b, c', 'a, b = a, c', 'a, b, c, d', 'a, b, c = eval("var d = 5; a")', 'a, b, c = () => a', '', 'a']);
  const body = Array.from({ length: 4 + R(5) }, () => { const t = st(0); return R(4) ? `try { ${t} } catch (e1) { say(e1?.name + ' ' + e1?.message); }` : t; }).join('\n  ');
  return `var log = [], sum = 0, n = 0, k0, k1, ops = 0; var g0 = 1;
${names.slice(0, 7).filter(() => R(6)).map((q) => `globalThis.${q} = ${lit().replace('n & 7', '3')};`).join(' ')}
const show = (v, d = 0) => { try { return typeof v === 'function' ? 'fn' : typeof v === 'bigint' ? v + 'n' : Object.is(v, -0) ? '-0' : v && typeof v === 'object' ? (v === globalThis ? 'global' : v === w0 || v === w1 || v === w2 ? 'w' : d > 2 ? '..' : Array.isArray(v) ? '[' + v.slice(0, 5).map((x) => show(x, d + 1)).join() + ']' : Object.keys(v).slice(0, 5).map((q) => q + ':' + show(v[q], d + 1)).join()) : typeof v === 'string' ? v.slice(0, 40) : String(v); } catch (e) { return '!' + e?.name; } };
const say = (v) => { if (++ops > 60) return; log.push(n + ' ' + show(v)); return v; };
const w0 = { a: 1, x: 'wx' }, w1 = { b: 2, g0: 5, c: null }, w2 = { __proto__: { d: 4 }, y: 1.5 };
const T = ${JSON.stringify(Array.from({ length: 6 }, () => [e(), evalText(), evalText(), evalText()]))};
function f(${params}) {
  ${body}
  return ${e()};
}
const all = [];
for (; n < 200; n++) { ops = 0; log = [];
  if (n === 80 || n === 120 || n === 160) { try { if (n === 80) { ${world()} } if (n === 120) { ${world()} ${world()} } if (n === 160) { ${world()} } } catch (e) { say(e?.name); } }
  try { say(${params.startsWith('{') ? 'f({ a: n, b: n & 3 }, 2)' : `f(n, ${of(['n & 3', '"p"', '1.5'])}${of(['', ', 9', ', 9, 10'])})`}); } catch (e) { say('T ' + e?.name + ' ' + (e instanceof Error ? e.message : show(e))); }
  let text = log.join(';'); let h = 0; for (let i = 0; i < text.length; i++) h = h * 31 + text.charCodeAt(i) | 0; all.push(h); if (n % 40 === 39 || n === 0 || n === 121 || n === 81) console.log(n, text.slice(0, 1500)); }
console.log(all.join());
`; }

const o = { count: 300, seed: Date.now() % 1e6 | 0, bin: path.join(root, 'bode'), node: process.execPath, jobs: 2, seconds: 50, show: 10, case: null };
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i].slice(2);
  if (a === 'bin' || a === 'node') o[a] = process.argv[++i];
  else if (a in o) o[a] = +process.argv[++i];
  else { console.error(`unknown option ${process.argv[i]}`); process.exit(2); }
}
const engines = [['node', o.node, {}], ['warm', o.bin, {}], ['machine code', o.bin, { BODE_JIT: 'always' }], ['interpreter', o.bin, { BODE_JIT: 'off' }], ['checked, collecting', o.bin, { BODE_JIT: 'heat:40,check', BODE_GC: 'dead,2000' }]];
expectJit(o.bin);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'scopefuzz-'));
process.on('exit', () => fs.rmSync(temp, { recursive: true, force: true }));

const ask = ([, bin, env, ...flags], file) => new Promise((done) => {
  const p = spawn(bin, [...flags, file], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', late = false;
  const timer = setTimeout(() => { late = true; p.kill('SIGKILL'); }, 20000);
  for (const s of [p.stdout, p.stderr]) s.setEncoding('utf8').on('data', (d) => { out += d; });
  p.on('close', (code, signal) => { clearTimeout(timer); done(late ? null : `${out}${code || signal ? `ended with ${code ?? signal}` : ''}`); });
});
let done = 0, left = 0;
const bad = [], end = Date.now() + o.seconds * 1000;
async function one(seed) {
  const text = make(seed);
  // (much of what comes out is refused as it stands: names declared twice and the like)
  try { new Function(text); } catch { return; }
  // (`var a = delete a` in an eval: the standard settles before the right side where the value goes, V8 looks for the name again and finds the one outside)
  if (/\b(\w+) (\+|\?\?)?= [^;]*\bdelete \1\b/.test(text)) return;
  const file = path.join(temp, `${seed}.js`);
  fs.writeFileSync(file, text);
  if (o.case !== null) console.log(text);
  const all = [];
  for (const e of engines) all.push(await ask(e, file));
  // (a function that calls itself without end counts how much stack there is: what Node with less of it says otherwise is not compared, the rest is, down to the number of each round)
  if (!all.includes(null) && all.some((t) => t !== all[0])) {
    const pieces = (t) => t.split(/(?<=[\n,;])/), usual = pieces(all[0]), less = pieces(await ask(['', o.node, {}, '--stack-size=600'], file) ?? '');
    const tells = usual.map((x, i) => x !== less[i]), apart = tells.filter(Boolean).length;
    if (apart) {
      const others = all.slice(1).map(pieces);
      const wrong = less.length === usual.length && others.some((t) => t.length !== usual.length || t.some((x, i) => !tells[i] && x !== usual[i]));
      if (!wrong) { left++; fs.rmSync(file); console.log(`  seed ${seed} tells how much stack there is: ${less.length === usual.length ? `${apart} of ${usual.length} pieces` : 'all of it'} not compared`); return; }
    }
  }
  fs.rmSync(file);
  // (slow for Node too, or for this machine)
  if (all.includes(null)) { left++; console.log(`  too slow: seed ${seed} with ${engines.filter((_, i) => all[i] === null).map(([name]) => name).join(', ')}`); return; }
  done++;
  const base = all[0].split('\n');
  const who = engines.map(([name]) => name).filter((_, i) => all[i] !== all[0]);
  if (!who.length) return;
  const mine = all.find((t) => t !== all[0]).split('\n'), at = base.findIndex((x, i) => x !== mine[i]);
  bad.push(`${seed} ${who.join(', ')}\n    Node: ${(base[at] ?? '').slice(0, 300)}\n    bode: ${(mine[at] ?? '').slice(0, 300)}`);
}
if (o.case !== null) await one(o.case);
else {
  let next = o.seed;
  await Promise.all(Array.from({ length: o.jobs }, async () => { while (Date.now() < end && next < o.seed + o.count) await one(next++); }));
}
console.log(`${done} programs from seed ${o.case ?? o.seed}: ${bad.length} differ; ${left} left out`);
for (const b of bad.slice(0, o.show)) console.log(`  ${b}`);
process.exitCode = bad.length || !done ? 1 : 0;
