#!/usr/bin/env node
// The functions of Math and those of SQL, `**`, `%` and numbers as text: bode and Node have to give the same for random numbers, to the last bit.
//
//   node tools/mathfuzz.mjs [names...] [--count N] [--seed N] [--bin PATH] [--node PATH] [--jobs N] [--show N]
//
// names    functions to try, such as `sin` or `toString` (default: all)
// --count  how many numbers for each function (default 300000; a tenth of it for texts)
// --show   how many differences of a function are shown (default 3)
//
// A third of the numbers is any at all, by their bits. The others are next to multiples of pi/2, next to 1 and to where the functions go another way,
// subnormal or huge, integers and halves, and those that every function treats on its own. Some are also calculated by a callback, and as constants.
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const BLOCK = 1000;
const ONE = ['abs', 'acos', 'acosh', 'asin', 'asinh', 'atan', 'atanh', 'cbrt', 'ceil', 'clz32', 'cos', 'cosh', 'exp', 'expm1', 'f16round', 'floor', 'fround', 'log', 'log10', 'log1p', 'log2', 'round', 'sign', 'sin', 'sinh', 'sqrt', 'tan', 'tanh', 'trunc'];
const TWO = ['atan2', 'hypot', 'imul', 'max', 'min', 'pow'];
/** A whole number of any size up to 2 ** 63, from the bits of `x`. Also -0. */
const double = new Float64Array(1), halves = new Int32Array(double.buffer);
const whole = (x, k) => { double[0] = x === x ? x : 0; return Math.trunc((halves[1] * 4294967296 + (halves[0] >>> 0)) / 2 ** (k % 64)); };
const FUNCTIONS = {
  ...Object.fromEntries([...ONE, ...TWO].map((name) => [name, Math[name]])),
  hypot1: (x) => Math.hypot(x), hypot3: (x, y) => Math.hypot(x, y, x / 3), hypot5: (x, y) => Math.hypot(y, x, 0.3, y / 7, x),
  '**': (x, y) => x ** y, '**=': (x, y) => { x **= y; return x; }, '**2': (x) => x ** 2, '**0.5': (x) => x ** 0.5, '**-1': (x) => x ** -1, '10**': (x, y) => 10 ** (Math.trunc(y) % 330), '%': (x, y) => x % y, '%=': (x, y) => { x %= y; return x; },
  'whole%': (x, y, i) => whole(x, i) % whole(y, i * 7), 'whole%=': (x, y, i) => { let r = whole(x, i); r %= whole(y, i * 7); return r; },
  '%7': (x, y, i) => whole(x, i) % 7, '%-7': (x, y, i) => whole(x, i) % -7, '%8': (x, y, i) => whole(x, i) % 8, '%1': (x) => x % 1, '%2**32': (x, y, i) => whole(x, i) % 4294967296, '%2**53': (x, y, i) => whole(x, i) % 9007199254740992,
};
/** The digits of the point just between `x` and the next larger number, cut off after some, or with one more behind: what is hard to read. */
function between(x, i) {
  double[0] = Math.abs(x) < Infinity ? Math.abs(x) : 1;
  const e = (halves[1] >>> 20) || 1, m = (BigInt(halves[1] & 0xFFFFF) << 32n | BigInt(halves[0] >>> 0) | (halves[1] >>> 20 ? 1n << 52n : 0n)) * 2n + 1n, two = e - 1076;
  let digits = String(two >= 0 ? m << BigInt(two) : m * 5n ** BigInt(-two)), ten = two >= 0 ? 0 : two;
  const cut = [0, 0, 17, 18, 19, 20, 21, 30][i % 8];
  if (cut && digits.length > cut) { ten += digits.length - cut; digits = digits.slice(0, cut); }
  if (i % 3 === 1) { digits += '1'; ten--; }
  const at = i % (digits.length + 1);
  return `${digits.slice(0, at)}.${digits.slice(at)}e${ten + digits.length - at}`;
}
/** A number at a half of the last digit that `toFixed(digits)` gives, or next to one. */
function half(x, i, digits) {
  double[0] = (whole(x, 11 + i % 53) + 0.5) / 10 ** digits;
  halves[0] += i % 5 - 2;
  return double[0];
}
const TEXTS = {
  // (with constants: machine code then writes them)
  fixed: (x, y, i) => `${x.toFixed(2)} ${x.toFixed(9)} ${y.toFixed(15)} ${half(x, i, 1).toFixed(1)} ${half(x, i, 2).toFixed(2)} ${half(y, i, 3).toFixed(3)} ${half(x, i, 6).toFixed(6)} ${half(y, i, 10).toFixed(10)} ${half(x, i, 15).toFixed(15)}`,
  between: (x, y, i) => { const t = between(x, i); return `${Number(t)} ${JSON.parse(t[0] === '.' ? `0${t}` : t.endsWith('.') ? `${t}0` : t.replace(/^0+(?=\d)/, '').replace('.e', '.0e'))} ${parseFloat(`-${t}x`)}`; },
  bases: (x, y, i) => {
    const b = 2 + i % 35, t = whole(x, i).toString(b).replace('-', '') + whole(y, i * 7).toString(b).slice(i % 9).replace('-', ''), p = { 2: '0b', 8: '0o', 16: '0x' }[b];
    return `${parseInt(t, b)} ${parseInt(t)} ${p ? `${Number(p + t)} ${(0, eval)(p + t)}` : ''}`;
  },
  decimals: (x, y, i) => { const n = whole(x, 11 + i % 53) / 10 ** (i % 9), t = `${n} ${JSON.stringify([n, y])} ${n.toFixed(i % 7)} ${n.toPrecision(1 + i % 21)}`; return `${t} ${Number(String(n))} ${n + 'px'}`; },
  String: (x) => String(x), toString: (x, y, i) => x.toString(2 + i % 35), toFixed: (x, y, i) => x.toFixed(i % 101), toPrecision: (x, y, i) => x.toPrecision(1 + i % 100), toExponential: (x, y, i) => x.toExponential(i % 101),
  Number: (x, y, i) => String(Number(x.toExponential(i % 21))), Date: (x) => { const d = new Date(x % 1e13); return d.getTime() + ' ' + (x === x && Math.abs(x) < 1 / 0 ? d.toISOString() : ''); },
};
// SQL has functions of the same names, which are others: in Node those of the C library, so the machine's own are right.
let db;
for (const name of ['acos', 'acosh', 'asin', 'asinh', 'atan', 'atanh', 'atan2', 'cos', 'cosh', 'exp', 'ln', 'log10', 'log2', 'mod', 'pow', 'sin', 'sinh', 'sqrt', 'tan', 'tanh']) {
  const two = ['atan2', 'mod', 'pow'].includes(name);
  let q;
  TEXTS[`sql-${name}`] = (x, y) => { q ??= (db ??= new DatabaseSync(':memory:')).prepare(`select ${name}(?${two ? ', ?' : ''}) r`); return String((two ? q.get(x, y) : q.get(x)).r); };
}

// ---------------------------------------------------------------- the numbers

/** Where one or another function calculates in another way from there on. */
const EDGES = [Math.PI / 4, 0.67434, 0.3, 0.78125, 0.5, 0.975, 0.4375, 0.6875, 1.1875, 2.4375, 0.34657359, 1.03972077, 22, 709.782712893384, 710.4758600739439, 745.1332191019411, 709.7822265625, 56 * 0.6931471805599453, 38.816242111356935, 0.41421356, -0.29289322, -0.25, 1, 2,
  2 ** -28, 2 ** -27, 2 ** -54, 2 ** -57, 2 ** -29, 2 ** 28, 2 ** 53, 2 ** 66, 2 ** 20 * Math.PI / 2, 3 * Math.PI / 4, 1.4142135623730951, 0.7071067811865476, 2 ** -1022, 2 ** 31, 2 ** 32, 2 ** 16, 65504, 65520, 2 ** -24, 2 ** -25, 3.4028235677973366e38];
const SPECIAL = [0, -0, 1, -1, 2, -2, 0.5, -0.5, Infinity, -Infinity, NaN, 3, 4, 5, 10, 1 / 3, Number.MAX_VALUE, Number.MIN_VALUE, -Number.MIN_VALUE, Math.PI, Math.E, 1.5, 2.5, -1.5, 4294967295, 9007199254740991, 9007199254740992, 1e21, 1e-7, 100, 1000];

/** Fills `xs` and `ys` for block `at`. Only by operations that are exact, or rounded in one way everywhere. */
function numbers(seed, at, xs, ys, tame) {
  let s = (Math.imul(seed, 0x9E3779B1) ^ Math.imul(at + 1, 0x85EBCA6B)) | 0;
  const bits = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return (t ^ (t >>> 14)) >>> 0; };
  const below = (n) => bits() % n, part = () => (bits() * 2097152 + (bits() >>> 11)) / 9007199254740992;
  const f = new Float64Array(1), w = new Uint32Array(f.buffer);
  const beside = (x) => { f[0] = x; const d = below(4) ? below(9) - 4 : (below(65536) - 32768) * (1 << below(15)); w[0] = (w[0] + d) >>> 0; return f[0]; };
  const one = () => {
    let x;
    switch (below(12)) {
      case 0: case 1: case 2: case 3: w[0] = bits(); w[1] = bits(); return f[0];
      case 4: x = beside((below(4) ? below(100) : below(2 ** 30)) * (Math.PI / 2)); break;
      case 5: x = 1 + (part() - 0.5) * 2 ** -below(52); break;
      case 6: w[0] = bits(); w[1] = bits() & 0x800FFFFF; if (below(2)) w[1] = (w[1] & 0x80000000) | (0x7FF00000 - (1 + below(400)) * 0x100000 + (bits() & 0xFFFFF)); return f[0];
      case 7: x = below(2) ? below(200) / 2 : below(2 ** 31) / 2; break;
      case 8: x = beside(EDGES[below(EDGES.length)]); break;
      case 9: return SPECIAL[below(SPECIAL.length)];
      case 10: x = part() * 4; break;
      default: x = part() * 1500;
    }
    return below(2) ? x : -x;
  };
  // (most powers of any two numbers are 0 or infinite)
  const mild = () => { const k = below(8); return k < 2 ? below(41) - 20 : k < 3 ? (below(41) - 20) / 2 : k < 6 ? (part() - 0.5) * 2 ** below(9) : one(); };
  for (let i = 0; i < BLOCK; i++) { xs[i] = tame && below(4) ? (below(4) ? part() * 2 ** (below(24) - 8) : 1 + (part() - 0.5) * 2 ** -below(40)) : one(); ys[i] = tame && below(4) ? mild() : one(); }
}

/** One number for all the results of a block. */
const cells = new Float64Array(1), words = new Int32Array(cells.buffer);
const mixed = (h, x) => { cells[0] = x === x ? x : NaN; if (x !== x) { words[0] = 0; words[1] = 0x7FF80000; } return Math.imul(Math.imul(h ^ words[0], 0x01000193) ^ words[1], 0x01000193) ^ (h >>> 15); };
const mixedText = (h, t) => { for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 0x01000193); return h ^ (h >>> 15); };
const literal = (x) => (Object.is(x, -0) ? '-0' : x < 0 ? `(${x})` : String(x));

// ---------------------------------------------------------------- in each of the engines

/** Prints one line for each function, with a sum for each block; with `one`, all of that block. */
function child(names, seed, count, one) {
  const xs = new Float64Array(BLOCK), ys = new Float64Array(BLOCK);
  for (const name of names) {
    const text = Object.hasOwn(TEXTS, name), f = text ? TEXTS[name] : FUNCTIONS[name], sums = [], tame = name.includes('**') || name === 'pow';
    // a function of its own for each, as programs have them: machine code then knows what it calls
    const all = new Function('f', 'mixed', 'xs', 'ys', `let h = 1; for (let i = 0; i < xs.length; i++) h = mixed(h, ${Object.hasOwn(Math, name) ? `Math.${name}(xs[i]${TWO.includes(name) ? ', ys[i]' : ''})` : 'f(xs[i], ys[i], i)'}); return h;`);
    for (let at = one ?? 0; at < (one === undefined ? count / BLOCK : one + 1); at++) {
      numbers(seed, at, xs, ys, tame);
      if (one !== undefined) { for (let i = 0; i < BLOCK; i++) { const r = f(xs[i], ys[i], i); console.log(`${literal(xs[i])} ${literal(ys[i])} ${text ? r : Object.is(r, -0) ? '-0' : r}`); } continue; }
      if (!text && at % 50 === 7) {
        // by a callback, and as constants
        let h = 2;
        const twice = TWO.includes(name) || !Object.hasOwn(Math, name);
        for (const r of twice ? Array.from(xs, (x, i) => f(x, ys[i], i)) : Array.from(xs).map(Math[name])) h = mixed(h, r);
        if (Object.hasOwn(Math, name) || name === '**' || name === '%') for (let i = 0; i < 20; i++) h = mixed(h, new Function(name === '**' || name === '%' ? `return (${literal(xs[i])}) ${name} ${literal(ys[i])}` : `return Math.${name}(${literal(xs[i])}, ${literal(ys[i])})`)());
        sums.push(h >>> 0);
      }
      sums.push((text ? all(f, mixedText, xs, ys) : all(f, mixed, xs, ys)) >>> 0);
    }
    if (one === undefined) console.log(`${name} ${sums.join(' ')}`);
  }
}

const args = process.argv.slice(2);
if (args[0] === '--child') { child(args[1].split(','), +args[2], +args[3], args[4] && +args[4]); await new Promise((written) => process.stdout.write('', written)); process.exit(0); }

// ---------------------------------------------------------------- comparing

const o = { count: 300000, seed: 1, bin: './bode', node: process.execPath, jobs: 2, show: 3 }, wanted = [];
for (let i = 0; i < args.length; i++) {
  if (!args[i].startsWith('--')) { wanted.push(args[i]); continue; }
  const name = args[i].slice(2);
  if (!Object.hasOwn(o, name)) throw new Error(`unknown option ${args[i]}`);
  o[name] = typeof o[name] === 'number' ? +args[++i] : args[++i];
}
const known = [...Object.keys(FUNCTIONS), ...Object.keys(TEXTS)], names = wanted.length ? wanted : known;
for (const n of names) if (!known.includes(n)) throw new Error(`unknown function ${n}`);

const run = (bin, name, count, one) => new Promise((resolve) => {
  const p = spawn(path.resolve(bin), [fileURLToPath(import.meta.url), '--child', name, o.seed, count, ...(one === undefined ? [] : [one])], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; });
  p.on('close', (code, signal) => resolve(code === 0 ? out.trimEnd().split('\n') : [`failed (${signal ?? code}) ${err.trim().split('\n')[0]}`]));
});
let bad = 0, tried = 0;
const waiting = [...names];
await Promise.all(Array.from({ length: o.jobs }, async () => {
  for (let name; (name = waiting.shift()) !== undefined;) {
    const count = Math.ceil((Object.hasOwn(TEXTS, name) ? o.count / 10 : o.count) / BLOCK) * BLOCK;
    const [[ours], [theirs]] = [await run(o.bin, name, count), await run(o.node, name, count)];
    tried += count;
    if (ours === theirs) continue;
    bad++;
    const [a, b] = [ours.split(' '), theirs.split(' ')], where = [];
    if (a.length !== b.length) { console.log(`${name}: ${ours.slice(0, 300)}`); continue; }
    // (blocks 7, 57 and so on have two sums)
    for (let at = 0, k = 1; k < a.length; at++) { const two = !Object.hasOwn(TEXTS, name) && at % 50 === 7; if (a[k] !== b[k] || (two && a[k + 1] !== b[k + 1])) where.push(at); k += two ? 2 : 1; }
    const lines = [`${name}: ${where.length} of ${count / BLOCK} blocks differ (seed ${o.seed})`];
    let shown = 0;
    for (const at of where.slice(0, 5)) {
      const [x, y] = await Promise.all([run(o.bin, name, count, at), run(o.node, name, count, at)]);
      for (let i = 0; i < y.length && shown < o.show; i++) if (x[i] !== y[i]) { shown++; const [p, q, ...r] = y[i].split(' '); lines.push(`  ${p}, ${q}: ${x[i]?.split(' ').slice(2).join(' ')}, in Node ${r.join(' ')} (block ${at}, ${i})`); }
    }
    console.log(lines.join('\n'));
  }
}));
console.log(`${names.length} functions, ${tried} numbers, ${bad} functions with differences`);
process.exitCode = bad ? 1 : 0;
