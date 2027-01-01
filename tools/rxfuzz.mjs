#!/usr/bin/env node
// Random regular expressions on random inputs: bode's interpreter, its machine code and Node have to agree in every result.
//
//   node tools/rxfuzz.mjs [--count N] [--seed N] [--bin PATH] [--node PATH] [--jobs N] [--seconds N] [--show N] [--case SEED:NUMBER]
//
// --count  how many patterns (default 4000), in batches of 100, each with several inputs and methods
// --seconds  begins no batch after that time (default 50)
// --case   runs one pattern of a batch and shows what every engine says
//
// Machine code is tried twice: compiled at the first use, and in addition with a pause after every few failed paths and a small stack
// (BODE_JIT=count), so that leaving it and going on is tried as well. There each search first looks whether the text has what the pattern needs (src/regexp_needs.blood), a few units and tests
// at a time, which others do only after thousands of failed paths: a wrong "it has not" shows as a difference. Batches with a pattern that takes too long are left out and counted.
//
// One difference is a mistake of V8, and is counted apart. With the flag `u`, `$` at the end and a match of few characters, as in /[^a]$/u, it begins the search
// that many units before the end, although a character may be two of them: in 'b😀' it finds nothing. There is no such shortcut for the same thing written as `(?=$)`. So
// Node is asked again with that, and only where it then says in all results what bode says, it is this mistake.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { expectJit } from './jit_check.mjs';

const self = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(self), '..');
const BATCH = 100;
/** How many results `run` notes for each input. */
const METHODS = 12;

// ---------------------------------------------------------------- making them

function random(seed) {
  let s = (seed * 2654435761 + 12345) >>> 0;
  const next = () => { s = (s + 0x6D2B79F5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return (t ^ (t >>> 14)) >>> 0; };
  // (as small integers: with the same number kept as a double, in `lastIndex` or as a limit, V8 takes another way through `split`, which steps over
  // surrogate pairs where the usual one stops in between)
  const below = (n) => next() % n | 0;
  return { below, pick: (a) => a[below(a.length)], chance: (p) => below(1000) < p * 1000 };
}

const PLAIN = ['a', 'b', 'c', 'A', 'B', '1', '2', '-', '_', ' ', 'k', 's', 'x'];
const ODD = ['\\n', '\\r', '\\u2028', 'é', 'É', 'ß', 'ſ', '\\u212a', 'σ', 'ς', 'Σ', '\\x00', 'ÿ', 'Ā', '\\ud83d', '\\ude00', 'İ', 'ı'];
const CLASSES = ['\\w', '\\d', '\\s', '\\W', '\\D', '\\S', '.', '[ab]', '[^a]', '[a-c]', '[^\\n]', '[a-z0-9_]', '[A-Za-z]', '[^"\\\\]', '[\\s\\S]', '[^]', '[-1b]', '[é-ü]', '[^\\w]', '[\\d-x]', '[aeiou]', '[xk\\u017f-\\u0180]', '[\\0-\\x40]', '[bdfhjln]', '[^bdfhjln]'];
const WIDE = ['\\u{1f600}', '[\\u{1f600}-\\u{1f64f}]', '\\p{L}', '\\P{L}', '\\p{Lu}', '[^\\p{L}]', '\\p{Emoji}', '[\\u{10400}-\\u{1044f}a]', '\\u{10428}', '😀', '[^😀]', '\\p{Script=Greek}'];
const SETS = ['[\\w--[a-c]]', '[\\w&&\\d]', '[\\q{ab|abc|}x]', '[\\p{L}--\\p{Lu}]', '\\p{RGI_Emoji}', '[\\q{12|1}a-c]', '[^\\d--1]'];

function pattern(r) {
  const flags = r.pick(['', '', '', 'g', 'y', 'gy']) + (r.chance(0.3) ? 'i' : '') + (r.chance(0.2) ? 'm' : '') + (r.chance(0.15) ? 's' : '') + (r.chance(0.15) ? 'd' : '') + r.pick(['', '', '', 'u', 'v']);
  const u = /[uv]/.test(flags);
  let groups = 0, names = 0, budget = 3 + r.below(12);
  const atom = (depth) => {
    budget--;
    const k = r.below(100);
    if (depth > 0 && budget > 0) {
      if (k < 14) { groups++; return `(${any(depth - 1)})`; }
      if (k < 20) return `(?:${any(depth - 1)})`;
      if (k < 23) { groups++; return `(?<n${++names}>${any(depth - 1)})`; }
      if (k < 25) return `(?${r.pick(['i:', '-i:', 'm:', 's-i:', 'i-s:'])}${any(depth - 1)})`;
    }
    if (k < 60) return r.pick(PLAIN);
    if (k < 66) return r.pick(ODD);
    if (k < 88 || !u) return r.pick(CLASSES);
    return r.pick(flags.includes('v') && r.chance(0.4) ? SETS : WIDE);
  };
  const term = (depth) => {
    const k = r.below(100);
    if (k < 4) return r.pick(['^', '$', '\\b', '\\B']);
    if (k < 10 && depth > 0 && budget > 0) return `(?${r.pick(['=', '!', '<=', '<!'])}${any(depth - 1)})`;
    if (k < 14 && groups > 0) return `(?:\\${1 + r.below(groups)})${r.chance(0.2) ? '?' : ''}`;
    if (k < 15 && names > 0) return `\\k<n${1 + r.below(names)}>`;
    const a = atom(depth);
    if (!r.chance(0.42)) return a;
    const q = r.pick(['*', '+', '?', '*', '+', '?', '{2}', '{1,3}', '{0,2}', '{2,}', '{0}', '{5,7}', '{6,}', '{1,80}', '{3,3}']);
    return a + q + (r.chance(0.3) ? '?' : '');
  };
  const seq = (depth) => { let s = ''; const n = r.below(5) + (r.chance(0.9) ? 1 : 0); for (let i = 0; i < n; i++) s += term(depth); return s; };
  const any = (depth) => { let s = seq(depth); while (r.chance(depth === 3 ? 0.18 : 0.3) && budget > 0) s += '|' + seq(depth); return s; };
  let source = any(3);
  if (r.chance(0.12)) source = '^' + source;
  if (r.chance(0.12)) source += '$';
  if (r.chance(0.08)) source = r.pick(['foo', 'ab', 'aab', 'k-', 'abcab', 'xx']) + source;
  return { source, flags };
}

const PIECES = ['a', 'b', 'c', 'A', 'B', '1', '2', '-', '_', ' ', 'k', 's', 'x', 'ab', 'abc', 'aab', 'foo', '\n', '\r\n', '\u2028', 'é', 'É', 'ß', 'ſ', 'K', 'σ', 'ς', 'Σ', '\0', 'ÿ', 'Ā', '😀', '\ud83d', '\ude00', '𐐨', '𐐀', '"', '\\', 'aaaa', 'bbbb', '1212', 'İ', 'ı', 'aaaaaaaaaa', 'the cat', 'abcabcabc'];
function input(r) {
  const some = r.chance(0.5) ? PIECES : Array.from({ length: 1 + r.below(4) }, () => r.pick(PIECES));
  let s = '';
  for (let n = r.below(r.chance(0.1) ? 40 : 14); n > 0; n--) s += r.pick(some);
  return s;
}

function batch(seed) {
  const r = random(seed);
  const cases = [];
  for (let i = 0; i < BATCH; i++) cases.push({ ...pattern(r), inputs: Array.from({ length: 5 }, () => input(r)), at: r.below(8), limit: r.below(5) });
  return cases;
}

/** The source of a pattern with `$` spelled so that V8 has no shortcut for it; undefined where it takes none anyway. */
function respelt({ source, flags }) {
  return flags.includes('u') && source.includes('$') && !/\\\$|\[[^\]]*\$/.test(source) ? source.replaceAll('$', '(?=$)') : undefined;
}

// ---------------------------------------------------------------- running them, in each engine

function run(cases) {
  const plain = (m) => m && [[...m], m.index, m.groups && { ...m.groups }, m.indices && [[...m.indices], m.indices.groups && { ...m.indices.groups }]];
  for (const c of cases) {
    /^/.exec(''); // or `RegExp.$1` and its like still show the pattern before, and with it what differed there
    const out = [];
    const note = (f) => { try { out.push(f()); } catch (e) { out.push(e.name); } };
    let re;
    // the same as a literal, which machine code makes itself, and used as programs do: by one function for all inputs
    let literal;
    try { re = new RegExp(c.source, c.flags); literal = new Function('s', 'at', `const re = /${re.source}/${c.flags}; re.lastIndex = at; const was = re.lastIndex, a = re.exec(s), b = re.lastIndex, ok = re.test(s), m = s.match(re), end = re.lastIndex; re.lastIndex = at; const put = s.replace(re, '<ü>'), cut = s.split(re), found = s.search(re); return [was, a, b, ok, m, end, [put, cut, found, re.lastIndex]];`); } catch (e) { console.log(JSON.stringify([e.name])); continue; }
    for (const s of c.inputs) {
      note(() => plain(re.exec(s)));
      note(() => [RegExp.$1, RegExp.lastMatch, RegExp['$+'], RegExp.leftContext.length]);
      note(() => { re.lastIndex = c.at; const m = plain(re.exec(s)); return [m, re.lastIndex]; });
      note(() => { re.lastIndex = c.at; return [re.test(s), re.lastIndex, re.test(s), re.lastIndex]; });
      note(() => { re.lastIndex = 0; return s.replace(re, '<$&|$1|$2>'); });
      note(() => { re.lastIndex = 0; const seen = []; return [s.replace(re, (...a) => { seen.push(a); return a[0].length; }), seen.map((a) => a.map(String))]; });
      note(() => s.split(re));
      note(() => s.split(re, c.limit));
      note(() => { re.lastIndex = 0; return re.global ? s.match(re) : s.search(re); });
      note(() => (re.global ? [...s.matchAll(re)].map(plain) : re.lastIndex));
      for (const at of [0, c.at]) note(() => { const [was, a, b, ok, m, last, texts] = literal(s, at); return [was, plain(a), b, ok, m && [...m, m.index, m.input], last, texts, RegExp.$1, RegExp.lastMatch, RegExp['$+'], RegExp.rightContext]; });
    }
    console.log(JSON.stringify(out));
  }
}

if (process.argv[2] === '--run') {
  const [seed, only] = process.argv[3].split(':').map(Number);
  const cases = batch(seed);
  if (process.argv[3].endsWith(':respelt')) cases[only].source = respelt(cases[only]);
  run(only === undefined || Number.isNaN(only) ? cases : [cases[only]]);
  await new Promise((written) => process.stdout.write('', written)); // or Node loses the end of a long line
  process.exit(0);
}

// ---------------------------------------------------------------- comparing

const o = { count: 4000, seed: Date.now() % 1e6 | 0, bin: path.join(root, 'bode'), node: process.execPath, jobs: 2, seconds: 50, show: 10, one: null };
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i].slice(2);
  if (a === 'case') o.one = process.argv[++i];
  else if (a === 'bin' || a === 'node') o[a] = process.argv[++i];
  else if (a in o) o[a] = +process.argv[++i];
  else { console.error(`unknown option ${process.argv[i]}`); process.exit(2); }
}
expectJit(o.bin);
const engines = [['node', o.node, {}], ['interpreter', o.bin, { BODE_JIT: 'off' }], ['machine code', o.bin, { BODE_JIT: 'always' }], ['with pauses', o.bin, { BODE_JIT: 'always,count' }]];

function ask([, bin, env], what) {
  return new Promise((resolve) => {
    const p = spawn(bin, [self, '--run', what], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '', late = false;
    const timer = setTimeout(() => { late = true; p.kill('SIGKILL'); }, bin === o.node ? 2000 : 12000);
    p.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
    p.stderr.setEncoding('utf8').on('data', (d) => { err += d; });
    p.on('close', (code, signal) => { clearTimeout(timer); resolve({ lines: out.split('\n').slice(0, -1), end: late ? 'late' : code === 0 ? '' : `${code ?? signal} ${err.slice(0, 400)}` }); });
  });
}

if (o.one) {
  const [seed, n] = o.one.split(':').map(Number);
  const c = batch(seed)[n];
  console.log(`/${c.source}/${c.flags} at ${c.at}, limit ${c.limit}`);
  const all = [];
  for (const e of engines) all.push([e[0], await ask(e, o.one)]);
  const first = JSON.parse(all[0][1].lines[0] ?? '[]');
  for (const [name, r] of all) {
    if (r.end) { console.log(`${name}: ${r.end}`); continue; }
    const mine = JSON.parse(r.lines[0]);
    mine.forEach((v, i) => { if (JSON.stringify(v) !== JSON.stringify(first[i])) console.log(`${name}: input ${JSON.stringify(c.inputs[i / METHODS | 0])}, method ${i % METHODS}\n   ${JSON.stringify(v)}\n   node: ${JSON.stringify(first[i])}`); });
  }
  process.exit(0);
}

let done = 0, late = 0, known = 0;
const slow = [];
const end = Date.now() + o.seconds * 1000;
const bad = { bode: [], node: [] };
const seeds = Array.from({ length: Math.ceil(o.count / BATCH) }, (_, i) => o.seed + i);
async function worker() {
  for (let seed; Date.now() < end && (seed = seeds.shift()) !== undefined;) {
    const node = await ask(engines[0], `${seed}`);
    if (node.end) { late++; slow.push(`${seed}:${node.lines.length} Node`); continue; }
    const mine = [];
    for (const e of engines.slice(1)) { mine.push(await ask(e, `${seed}`)); if (mine.at(-1).end === 'late') break; }
    if (mine.at(-1).end === 'late') { late++; slow.push(`${seed}:${mine.at(-1).lines.length} ${engines[mine.length][0]}`); continue; }
    const cases = batch(seed);
    for (const [i, r] of mine.entries()) if (r.end) bad.bode.push(`${seed}:${r.lines.length} ${engines[i + 1][0]} ended with ${r.end} at /${cases[r.lines.length]?.source}/${cases[r.lines.length]?.flags}`);
    for (let i = 0; i < BATCH; i++) {
      const [plain, ...fast] = mine.map((r) => r.lines[i]);
      const what = `${seed}:${i} /${cases[i].source}/${cases[i].flags}`;
      if (fast.some((l) => l !== undefined && plain !== undefined && l !== plain)) bad.bode.push(what);
      else if (plain !== undefined && plain !== node.lines[i]) {
        if (respelt(cases[i]) !== undefined && (await ask(engines[0], `${seed}:${i}:respelt`)).lines[0] === plain) known++;
        else bad.node.push(what);
      }
    }
    done += BATCH;
  }
}
await Promise.all(Array.from({ length: o.jobs }, worker));
console.log(`${done} patterns from seed ${o.seed}: ${bad.bode.length} where machine code and interpreter differ, ${bad.node.length} where both differ from Node, ${known} more by V8's mistake with $; ${late} batches left out`);
if (slow.length) console.log(`  too slow: ${slow.slice(0, o.show).join(', ')}`);
for (const b of [...bad.bode, ...bad.node].slice(0, o.show)) console.log('  ' + b);
process.exitCode = bad.bode.length ? 1 : 0;
