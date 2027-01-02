#!/usr/bin/env node
// Differential fuzzing of the JIT: random programs must print the same with machine code at once (BODE_JIT=always), after
// warming up, without it (BODE_JIT=off), and in Node.
//
//   node tools/jitfuzz.mjs [--seed N] [--count N] [--jobs N] [--limit SECONDS] [--memory MB] [--bin PATH] [--node PATH | --no-node] [--keep DIR] [--texts | --lists | --bigints | --views | --bound | --names | --spreads | --kinds 92,150 | --hashes | --pairs | --lasts | --entries] [--every] [--jit WORDS] [--show] [--only 8,9,10]
//
// --only: just these functions of each program: 0 to 5 calculate, 6 and 7 change objects, 8 to 10 are an async function, an async generator and a generator, 11 copies
// lists and objects, and 12 lets lists, texts, objects and maps grow by copies and calls functions whose arguments change once they are hot,
// 13 has undeclared variables, arguments that are passed on and setters, and 14 calculates with many values at a time, in scripts with a time limit too.
//
// One of the ways to run a program is BODE_JIT=always,check, in which machine code looks after what it believes (src/jit_check.blood); with --every it does so before
// each instruction. What it finds says more than a difference in what is printed, and mostly comes long before that.
//
// With --jit WORDS these are added to BODE_JIT each time, for example `twinless` or `twinless,small` (src/jit_run.blood).
//
// With --contexts new and older contexts of node:vm change their built-ins all the while, which is nothing to the program's own code (src/epochs.blood).
// With --texts most of the programs is about strings that are joined, with --lists about arrays made of others, with --bigints about BigInts of all sizes, with --views about numbers in the bytes of DataViews, with --bound about bound functions and `f.call(...)`, with --names about `for…in`, with --spreads about objects made of others, with --indexes about plain objects with many indexes, with --hashes about what hash functions do, with --products about sums of products that are cut to 32 bits, with --pairs about small objects that are taken apart at once, with --lasts about variables that are read for the last time while their values live on, with --entries about variables that change their type after the loop they are in got hot, with --scopes about functions that share variables, and with --kinds about the statements of these numbers (the `case`s below), for a pattern that is new. Every program is made from its seed alone. On a difference the seed and the first differing line are printed, and the smallest set of
// the program's functions that still shows it is written to the --keep directory (default: the system's one for temporary files).
//
// Each process may have --memory MB (default 800), so that a program which eats memory ends alone. With --every the default is 1600: about 400 MB are address space that
// is reserved at the start, which counts, and the machine code of the checks takes up to 350 MB besides what the program needs. Programs that Node cannot finish either, as they never end or need
// more than that, are left out. Those that bode did not get through although Node did are lost: nobody knows whether they would be right. Both are named by their
// seeds at the end, and with lost ones the run does not end as passed.
import { spawn } from 'node:child_process';
import { closeSync, openSync, readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expectJit } from './jit_check.mjs';
import { expectSource } from './lint_src.mjs';

const args = process.argv.slice(2);
for (const a of args) if (a.startsWith('-') && !['--seed', '--count', '--jobs', '--limit', '--memory', '--bin', '--node', '--no-node', '--keep', '--show', '--only', '--texts', '--lists', '--bigints', '--views', '--bound', '--names', '--spreads', '--kinds', '--hashes', '--products', '--indexes', '--pairs', '--lasts', '--entries', '--scopes', '--contexts', '--every', '--jit'].includes(a)) throw new Error(`unknown option ${a}`);
const option = (name, value) => { const i = args.indexOf(name); return i < 0 ? value : args[i + 1]; };
const first = Number(option('--seed', 1)), count = Number(option('--count', 100)), jobs = Number(option('--jobs', 2)), limit = Number(option('--limit', 20)) * 1000, memory = Number(option('--memory', args.includes('--every') ? 1600 : 800));
const bode = resolve(option('--bin', './bode')), node = args.includes('--no-node') ? null : option('--node', process.execPath);
const only = args.includes('--only') ? new Set(option('--only').split(',').map(Number)) : undefined;
const keep = option('--keep', join(tmpdir(), 'jitfuzz'));
expectSource();
expectJit(bode);
const KINDS = args.includes('--kinds') ? option('--kinds').split(',').map(Number) : undefined, TEXTS = args.includes('--texts'), LISTS = args.includes('--lists'), BIGINTS = args.includes('--bigints'), VIEWED = args.includes('--views'), BOUND = args.includes('--bound'), NAMES = args.includes('--names'), SPREADS = args.includes('--spreads'),
  HASHES = args.includes('--hashes'), PRODUCTS = args.includes('--products'), INDEXES = args.includes('--indexes'), PAIRS = args.includes('--pairs'), LASTS = args.includes('--lasts'), ENTRIES = args.includes('--entries'), SCOPES = args.includes('--scopes'), CONTEXTS = args.includes('--contexts'), EVERY = args.includes('--every') ? 'check:2' : 'check', JIT = option('--jit', '');

// ---------------------------------------------------------------- the generator

class Random {
  constructor(seed) { this.s = Math.imul(seed, 0x9E3779B1) ^ 0x5bd1e995; }
  next() {
    let t = (this.s = (this.s + 0x6D2B79F5) | 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  int(n) { return Math.floor(this.next() * n); }
  of(list) { return list[this.int(list.length)]; }
  chance(p) { return this.next() < p; }
}

const NUMBERS = ['0', '-0', '1', '-1', '2', '3', '7', '10', '31', '32', '33', '100', '255', '256', '1000', '65535', '65536', '0.5', '-0.5', '1.5', '-2.5', '0.1', '1e10', '-1e10',
  '2147483647', '2147483648', '-2147483648', '738197904', '-2147483649', '4294967295', '4294967296', '9007199254740991', '9007199254740992', '-9007199254740991', '1e300', '-1e300', '5e-324', '1e21',
  'NaN', 'Infinity', '-Infinity', '1073741824', '1073741823', '-1073741824', '46341', '9223372036854775807', '18446744073709551616'];
const SMALL = ['0', '1', '2', '3', '4', '5', '7', '8', '-1'];
const OTHERS = ['undefined', 'null', 'true', 'false', '""', '"a"', '"12"', '"x1y"', '[]', '[3]', '{}', '{ valueOf() { return 5; } }', '3n'];
const ARITH = ['+', '+', '+', '-', '-', '*', '*', '/', '%', '|', '&', '^', '<<', '>>', '>>>'];
const COMPARE = ['<', '>', '<=', '>=', '===', '!==', '==', '!='];
const TYPED = ['Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array', 'Float32Array', 'Float64Array'];
const MATH1 = ['floor', 'ceil', 'round', 'trunc', 'sqrt', 'abs', 'sign', 'fround', 'clz32'];
const MATH2 = ['min', 'max', 'imul'];

class Maker {
  constructor(seed, k) { this.r = new Random(seed * 1000 + k); this.k = k; this.loops = []; this.names = 0; this.depth = 0; this.inLoop = 0; this.captured = false; }
  /** A numeric expression over the locals. */
  num(d = 0) {
    const r = this.r;
    if (d > 3 || r.chance(0.28)) {
      const x = r.int(12);
      if (x < 5) return r.of(['a', 'b', 'c', 'x', 'y']);
      if (x < 7 && this.loops.length) return r.of(this.loops);
      if (x < 9) return r.of(SMALL);
      if (x < 10) return `(${r.of(NUMBERS)})`;
      if (x < 11) return r.of(['g', 'top', 'K', 'up']);
      return r.of(['o.p', 'o.q', 'o.r', 'arr.length', 'ta.length', 's.length', 'q.w', 'inst.v', 'inst.dbl']);
    }
    const e = () => this.num(d + 1);
    if (r.chance(0.02)) {
      const n = r.of([0, 1, 5, 8, 16, 25, 31, 32]), v = () => r.of(['a', 'b', 'c', 'x', 'y']), x = v(), y = r.chance(0.6) ? x : v(), [p, q] = r.of([['<<', '>>>'], ['>>>', '<<'], ['<<', '>>']]);
      return r.chance(0.4) ? `turned(${e()}, ${n})` : `((${x} ${p} ${n}) ${r.of(['|', '|', '^', '+'])} (${y} ${q} ${r.chance(0.9) ? 32 - n : r.int(33)}))`;
    }
    switch (r.int(21)) {
      case 0: case 1: case 2: case 3: case 4: case 5: return `(${e()} ${r.of(ARITH)} ${e()})`;
      case 6: return `(${e()} ${r.of(ARITH)} ${r.of(SMALL)})`;
      case 7: return `(-${this.wrapped(d)})`;
      case 8: return `(~${this.wrapped(d)})`;
      case 9: return `Math.${r.of(MATH1)}(${e()})`;
      case 10: return `Math.${r.of(MATH2)}(${e()}, ${e()})`;
      case 11: return `arr[${this.index(d)}]`;
      case 12: return `ta[${this.index(d)}]`;
      case 13: return `(${this.cond(d + 1)} ? ${e()} : ${e()})`;
      case 14: return `s.charCodeAt(${this.index(d)})`;
      case 15: return `(+${this.wrapped(d)})`;
      case 16: return `inst.${r.of(['add', 'mix', 'over'])}(${e()})`;
      case 17: return this.k > 0 && this.depth < 1 ? `f${r.int(this.k)}(${e()}, ${e()}, ${e()})` : `helper(${e()}, ${r.of(SMALL)})`;
      case 18: return `(${r.of(['x', 'y'])} = ${e()})`;
      case 19: return `(${e()} ${r.of(['&&', '||', '??'])} ${e()})`;
      default: return r.of([`(${this.wrapped(d)} | 0)`, `(${this.wrapped(d)} >>> 0)`, `(${r.of(['x', 'y'])}++)`, `(--${r.of(['x', 'y'])})`, `inc()`, `o[${r.of(['"p"', '"q"', 'key'])}]`]);
    }
  }
  wrapped(d) { return `(${this.num(d + 1)})`; }
  index(d) {
    const r = this.r;
    if (this.loops.length && r.chance(0.6)) return r.of([r.of(this.loops), `${r.of(this.loops)} + 1`, `${r.of(this.loops)} - 1`, `${r.of(this.loops)} % 5`]);
    return r.chance(0.6) ? r.of(SMALL) : this.num(d + 2);
  }
  cond(d = 0) {
    const r = this.r;
    switch (r.int(11)) {
      case 0: return `!${this.wrapped(d)}`;
      case 1: return `(${this.cond(d + 1)} ${r.of(['&&', '||'])} ${this.num(d + 1)} > 1)`;
      case 2: return `(typeof ${r.of(['a', 'b', 'x', 'y', 'z', 'arr', 'inc'])} ${r.of(['===', '!=='])} ${r.of(['"number"', '"string"', '"undefined"', '"object"', '"function"'])})`;
      case 3: return `(${r.of(['a', 'x', 'z', 'o', 'arr[1]', 'o.none'])} ${r.of(['===', '!==', '==', '!='])} ${r.of(['undefined', 'null'])})`;
      case 4: return `(z ${r.of(['===', '!==', '=='])} ${r.of(['"a"', '"12"', 'z', 'x', 'true', 's'])})`;
      case 5: return `(o ${r.of(['===', '!=='])} ${r.of(['q', 'o', 'arr'])})`;
      default: return `(${this.num(d + 1)} ${r.of(COMPARE)} ${this.num(d + 1)})`;
    }
  }
  /** Any value. */
  any() {
    const r = this.r;
    if (r.chance(0.3)) return `(${r.of(OTHERS)})`;
    if (r.chance(0.15)) return r.of(['o', 'arr', 's', 'z', 'q', 'inst', 'inc', `s + ${this.num(2)}`, `"" + ${this.num(3)}`, `[${this.num(3)}, x]`, `{ p: ${this.num(3)}, q: y }`]);
    return this.num(1);
  }
  /** A value that may be of any type, over the atoms given, from operators that pass on what they get. */
  value(atoms, d = 0) {
    const r = this.r, v = () => this.value(atoms, d + 1);
    if (d > 3 || r.chance(0.3)) return r.chance(0.12) ? `(${r.of(OTHERS)})` : r.of(atoms);
    switch (r.int(9)) {
      case 0: case 1: return `(${v()} && ${v()})`;
      case 2: case 3: return `(${v()} || ${v()})`;
      case 4: return `(${v()} ?? ${v()})`;
      case 5: return `(${v()} ${r.of(['===', '!==', '==', '!='])} ${r.of(['undefined', 'null', 'undefined', '"a"', 'true', '0', v()])})`;
      case 6: return `(${v()} ? ${v()} : ${v()})`;
      case 7: return `(!${v()})`;
      default: return `(typeof ${v()})`;
    }
  }
  block(d) {
    this.level = d;
    const n = 1 + this.r.int(d === 0 ? 5 : 3);
    let out = '';
    for (let i = 0; i < n; i++) out += this.statement(d);
    return out;
  }
  /** Loops over the names of objects of many shapes and kinds, which get and lose some meanwhile, as do their prototypes. */
  forNames(d, pad) {
    const r = this.r, over = () => r.of(['w', 'w', 'w', 'ALIKE[j % 24]', 'ALIKE[j % 24]', 'ALIKE[j & 3]', 'o', 'arr', 'MIXED[j % 11]', 'inst', '{ a: j, b: x, ["c" + (j & 7)]: 1 }', 'new ShapeMaker(j)', 'Object.create(w)']), key = () => r.of(['k', 'k', 'k', '"p1"', '"p2"', '"late"', '"n" + (j & 7)', 'j & 3']);
    const step = () => r.of([() => `n += k.length`, () => `t += k`, () => `t += typeof ${over()}?.[k]`, () => `if (HAS(w, k)) n++`, () => `if (Object.hasOwn(w, k)) n += 2`, () => `if (k in w) n += 3`, () => `n = (n * 3 + (v[k] | 0)) | 0`, () => `if (n++ % ${r.of(['5', '17'])} === 2) delete w[${key()}]`, () => `if (n++ % 7 === 2) w[${key()}] = ${r.of(['j', '"text"', 'undefined', '{}'])}`,
      () => `if (n++ % 9 === 1) break`, () => `if (n++ % 6 === 1) continue`, () => `for (const q in ${over()}) { t += q; ${r.of(['', 'if (q === k) break;', 'n++;'])} }`, () => `to[k] = v[k]`, () => `if (n++ === 40) ${r.of(['Object.defineProperty(w, k, { enumerable: false, configurable: true })', 'ShapeMaker.prototype.above = 1', 'delete ShapeMaker.prototype.above', 'Object.setPrototypeOf(w, { p1: 1, up: 2 })', 'Object.freeze(w)'])}`])();
    const all = Array.from({ length: 1 + r.int(3) }, step);
    return `${pad}{ let n = 0; for (let j = 0; j < ${r.of([12, 50, 200])}; j++) { try { const w = ${r.of(['SHAPE(j % 24)', 'SHAPE(j % 24)', 'SHAPE(j & 1)', 'new ShapeMaker(j)', '{ p1: 1, p2: 2, p3: 3 }', 'ALIKE[j % 24]'])}, v = ${over()}, to = {}; let t = ""; for (const k ${r.of(['in v', 'in v', 'in v', 'of (function* () { for (const g in v) yield g; })()', 'of (function* () { for (const g in v) { const u = v; for (const h in u) { if (h === g) yield h; } } })()'])}) { ${all.join('; ')}; } if (j % 10 === 0 || j < 5) log(t + Object.keys(to).join()); } catch (e) { log(e.name ?? e); } } log(n); delete ShapeMaker.prototype.above; }\n`;
  }
  /** Objects made of others: spreads before, between and after properties of the same names, `Object.assign` and the rest in a pattern, and what is in them right after. */
  spreads(d, pad) {
    const r = this.r, name = () => r.of(['p', 'p', 'q', 'u']), v = () => r.of(['j', 'j * 1.5', '-0', '(j + 1) | 0', 'x', 'undefined', 'null', '{ a: j, b: 1 }', '{ b: j, a: 2, z: 3 }', 'one', 'two', '"t"', 'j & 1 ? one : j']);
    const from = () => r.of(['one', 'one', 'two', 'two', 'j & 1 ? one : two', 'few[j % 4]', 'o', 'null', '{ p: j }', `{ ${name()}: ${v()}, ${name()}: ${v()} }`, 'a']);
    const part = () => r.of([() => `...${from()}`, () => `...${from()}`, () => `${name()}: ${v()}`, () => `${name()}: ${v()}`, () => `${name()}: ${v()}`, () => `[${r.of(['"p"', 'key', 'j & 1 ? "q" : "u"'])}]: ${v()}`, () => `get w() { return j; }`])();
    // (behind a spread or a computed name, V8 puts an accessor after the properties that follow it, and a name that comes twice where it is the second time, against the standard:
    // accessors come last there, and names once)
    const made = () => {
      const l = Array.from({ length: 2 + r.int(4) }, part), at = l.findIndex((t) => t[0] === '.' || t[0] === '['), names = l.map((t) => /^\w+:/.exec(t)?.[0]);
      if (at >= 0) { const late = l.filter((t, i) => i > at && (t[0] === 'g' || !names[i] || names.lastIndexOf(names[i]) === i)); l.splice(at + 1, l.length, ...late.sort((x, y) => (x[0] === 'g') - (y[0] === 'g'))); }
      return `{ ${l.join(', ')} }`;
    }, read = () => `a.${name()}`;
    const make = () => r.of([made, made, made, () => `Object.assign(${made()}, ${from()})`, () => `Object.assign(${made()}, ${from()}, ${made()})`, () => `(({ ${name()}, ...rest }) => rest)(${made()})`, () => `(({ p, q, ...rest }) => ({ p: ${v()}, ...rest, q, ...${from()} }))(${made()})`,
      () => `Object.defineProperty(${made()}, "p", { value: ${v()} })`, () => `new (class extends Made { p = ${v()}; ${r.of(['q', 'u', 'p'])} = ${v()}; constructor(...l) { super(...l); this.${name()} = ${v()}; } })(${v()})`])();
    const use = () => r.of([() => `n += Number(${read()}) || 1`, () => `n += ${read()}?.a | 0`, () => `n += ${read()}?.b | 0`, () => `t += typeof ${read()} + ${read()}`, () => `if (Object.is(${read()}, -0)) n += 7`, () => `a.${name()} = ${v()}`, () => `t += ${read()}?.z`, () => `Object.assign(a, ${from()})`, () => `delete a.${name()}`])();
    const all = Array.from({ length: 2 + r.int(5) }, use).map((u) => `${u};`).join(' ');
    return `${pad}{ class Made { p = 1; constructor(q) { this.q = q; } } const few = [{ p: 1 }, { q: 2, p: 0.5 }, {}, { u: { b: 5 }, p: { z: 1, a: 9 } }], one = { p: ${v().replaceAll('j', '3').replace(/one|two/, '4')}, q: { b: 8, a: 6 } }, two = { u: -0, p: { b: 7, a: 5 }, q: 2.5 }; let n = 0, key = "q";
      for (let j = 0; j < ${r.of([12, 50, 200])}; j++) { let t = ""; try { const a = ${make()}; ${all} if (j < 5 || j % 20 === 0) log(t, a); } catch (e) { log(e.name ?? e); } } log(n); }\n`;
  }
  /** Functions bound to others and to `call`, called with all sorts of values; some are another one in each round. */
  bound(d, pad) {
    const r = this.r, v = () => r.of(['o', 'o', 's', 'arr', 'j', 'x', 'null', 'undefined', '"p"', '"q"', '1', 'j & 1 ? "p" : "z"', 'MIXED[j % 11]', '[j, 2]', 'inst']), args = () => Array.from({ length: r.int(4) }, v).join(', ');
    const f = () => r.of(['b', 'b', 'b', 'BOUND[j % 14]', 'BOUND[j & 1]', `BOUND[${r.int(14)}]`]), use = () => r.of([() => `${f()}(${args()})`, () => `${f()}(${args()})`, () => `${f()}(${v()}, ${v()})`, () => `NATIVES[${r.of(['j % 7', String(r.int(7)), String(r.int(7))])}].call(${args()})`, () => `f(${args()})`])();
    const step = () => r.of([() => `log(${use()})`, () => `z = ${use()}`, () => `if (${use()}) c++`, () => `log(typeof ${use()}, ${use()})`, () => `b = BOUND[${r.of(['j % 14', String(r.int(14))])}]`, () => `const w = Function.prototype.call.bind(NATIVES[${r.int(7)}]); log(w(${args()}))`])();
    const all = Array.from({ length: 1 + r.int(3) }, () => `try { ${step()}; } catch (e) { log(e.name ?? e); }`);
    return `${pad}{ let b = BOUND[${r.int(14)}]; const f = ${r.of(['BOUND', 'NATIVES'])}[${r.int(7)}]; for (let j = 0; j < ${r.of([12, 50, 200])}; j++) { ${all.join(' ')} } }\n`;
  }
  /** What a search finds in lists that were filled from places where values of several types were, one after the other. */
  searched(d, pad) {
    const r = this.r, none = () => r.of(['null', 'null', 'undefined', 'undefined', 'true', 'false', 'k > 2', 'NaN', '-0', 'x']), thing = () => r.of(['{ k }', '"s" + k', 'k', 'k / 2', '[k]', 'o', 's', 'box.nothing', '3n']);
    const what = r.of([() => `k % ${r.of([2, 3])} ? ${thing()} : ${none()}`, () => `k % 3 ? ${none()} : ${thing()}`, () => `k & 1 ? ${thing()} : n & 1 ? ${none()} : ${none()}`, () => `(k + n) % 3 === 0 ? ${none()} : k & 1 ? ${thing()} : ${thing()}`, () => `[${none()}, ${thing()}, ${none()}][(k + n) % 3]`])();
    const fill = r.of([`l.push(${what})`, `l.push(${what})`, `l[k] = ${what}`, `l[k * 2] = ${what}`, `l.push(k, ${what})`, `{ const w = ${what}; l.push(w) }`, `l = [${what}, ...l]`, `l.unshift(${what})`]), find = () => `l.${r.of(['indexOf', 'indexOf', 'includes', 'includes', 'lastIndexOf'])}(${r.chance(0.3) ? `l[${r.int(3)}]` : none().replaceAll('k', 'j')}${r.of(['', '', '', ', 1', ', -2'])})`;
    return `${pad}{ const fill = function (n) { let l = []; for (let k = 0; k < n; k++) { ${fill}; } return l; }; let h = 0; for (let j = 0; j < ${r.of([12, 40, 200])}; j++) { const l = fill(j % ${r.of([4, 6])} + 1); h = (h * 7 + Number(${find()})) | 0; h = (h * 7 + Number(${find()})) | 0; if (j < 6) log(${find()}); } log(h); }\n`;
  }
  /** Arrays that a loop fills by index, from all sides, and what may come in between. */
  filled(d, pad) {
    const r = this.r, v = () => r.of(['i', 'i * 2', 'i / 2', '{ i }', '"s" + i', 'x', 'undefined', 'n', 'l.length', 'l[i - 1]']), at = () => r.of(['i', 'i', 'i', 'i', 'l.length', 'n - 1 - i', 'i + 1', 'i * 2', 'i - 1', 'i >> 1', '(j & 7) === 3 ? l.length : i', 'String(i)']);
    const made = r.of(['[]', '[]', '[]', '[0]', 'new Array(n)', 'new Array(n)', 'new Array(n).fill(0)', 'Array.from({ length: n })', '[, 1]', 'new Rows()', 'new Rows()', 'WORDS[0]', '{ length: 0 }', '[1.5, 2.5]', 'Object.preventExtensions([1, 2])', 'Object.defineProperty([], "length", { writable: false })']);
    const between = () => r.of(['', '', '', '', 'l.push(i);', 'if (i === 5) l.pop();', `if (i === ${r.int(9)}) l.length = ${r.int(12)};`, `if (i === 6 && j % 5 === 4 && !ArrayBuffer.isView(l)) Object.${r.of(['freeze', 'seal', 'preventExtensions'])}(l);`, 'if (i === 3 && j % 7 === 6) Object.defineProperty(l, i + 2, { get() { return 9; }, set(v) { x = 1; }, configurable: true });', 'if (i === 4 && j % 11 === 10) Object.setPrototypeOf(l, { __proto__: Array.prototype, 6: "up" });', 'if (i === 2 && j === 25) { Array.prototype[7] = "far"; }', 'if (i === 8) { delete Array.prototype[7]; }', 'k = pass(l);', 'if (l[i] !== undefined) k++;', 'k += l.length;', '{ const m = l; l = other; other = m; }', 'other[i] = l[i];']);
    const step = () => r.of([`l[${at()}] = ${v()};`, `l[${at()}] = ${v()};`, `l[i] = other[${at()}] = ${v()};`, `if (i % 3) l[${at()}] = ${v()};`, `l[l.length] = ${v()};`]);
    return `${pad}{ class Rows extends Array {} const pass = (l) => l.length; const fill = function (n, j) { ${r.of(['', '"use strict"; '])}let l = ${made}, other = [], k = 0; try { for (let i = 0; i < n; i++) { ${Array.from({ length: 2 + r.int(3) }, () => r.chance(0.6) ? step() : between()).join(' ')} } } catch (e) { k = e.name; } return [l, other, k]; }; let h = 0; for (let j = 0; j < ${r.of([20, 60, 200])}; j++) { const [l, other, k] = fill(j % ${r.of([6, 14, 40])}, j); h = (h * 7 + l.length + other.length) | 0; if (j % 9 === 0) log(k, l.length, Object.keys(l).length, String(Object.values(l).slice(0, 12).map((v) => typeof v === "object" ? "o" : v)), String(other.slice(-4).map((v) => typeof v === "object" ? "o" : v))); } delete Array.prototype[7]; log(h); }\n`;
  }
  /** Typed arrays, one kind or many at the same place, read and written before their begin and past their end. */
  beyond(d, pad) {
    const r = this.r, kinds = ['Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array', 'Float32Array', 'Float64Array', 'Uint8Array', 'Float16Array'];
    const at = () => r.of(['i', 'i', 'i', 'i - 1', 'i + 1', 'v.length', 'v.length - 1', '-1', 'i / 2', 'i * 2', '-i', '~i', 'i & 7', '"" + i', 'i + 0.5', 'NaN']), num = () => r.of(['i', 'i * 77', '-i', 'i / 3', 'x', '2 ** 31 + i', 't', 'v[i]', 'NaN']);
    const use = () => r.of([() => `t = (t * 3 + (v[${at()}] | 0)) | 0;`, () => `if (v[${at()}] === undefined) gone++;`, () => `u = v[${at()}]; if (u !== undefined) t = (t + u) | 0;`, () => `v[${at()}] = ${num()};`, () => `gone += +(${at()} in v);`, () => `t ^= (v[${at()}] ?? ${r.int(9)}) + (v[${at()}] ?? 1);`, () => `v[${at()}] = v[${at()}];`, () => `sum += v[${at()}];`, () => `if (v[${at()}] > v[${at()}]) gone--;`,
      () => `if (i === ${r.int(12)} && j % 13 === 12) { room.resize(${r.of([0, 9, 24, 40])}); }`, () => `if (i === 3 && j % 17 === 16) room.resize(24);`])();
    // (no two kinds see a NaN of each other: which bits it has is up to the engine)
    const buffer = (k) => (k.startsWith('Float') ? `(apart.${k} ??= new ArrayBuffer(24, { maxByteLength: 40 }))` : 'room');
    const views = r.chance(0.4) ? [r.of(kinds)] : Array.from({ length: 2 + r.int(4) }, () => r.of(kinds));
    return `${pad}{ const room = new ArrayBuffer(24, { maxByteLength: 40 }), apart = {}, views = [${views.map((k) => r.of([`new ${k}(${r.of([0, 5, 8, 16])}).fill(${r.int(300) - 90})`, `new ${k}(${buffer(k)}, 8, 1)`, `new ${k}(${buffer(k)})`, `${k}.from([1.5, -2, 300, 7e9])`])).join(', ')}${r.of(['', '', ', [1, , 3]', ', "text"', ', { 1: 5, "-1": 6 }'])}];\n`
      + `${pad}  const go = (v, j) => { let t = 0, u, gone = 0, sum = 0; try { for (let i = ${r.of(['0', '0', '-2'])}; i < ${r.of(['v.length + 2', 'v.length + 1', '12', 'v.length'])}; i++) { ${Array.from({ length: 1 + r.int(4) }, use).join(' ')} if (i > 40) break; } } catch (e) { gone = e.name; } return [t, String(u), gone, sum]; };\n`
      + `${pad}  for (let j = 0; j < ${r.of([40, 120, 400])}; j++) { const v = views[j % views.length], a = go(v, j); if (j % 19 < 2) log(a.join(), typeof v === "object" ? Object.values(v).join() : v); } }\n`;
  }
  /** Numbers of all sizes, most with a fraction, as texts and back. */
  decimals(d, pad) {
    const r = this.r, n = () => r.of(['v', 'v', 'v', '-v', 'v / 3', 'v * 100', 'v + 0.1', 'j / 8', 'j', 'x', 'v * 2 ** (j % 70 - 35)', 'v / 1e6', 'Math.sqrt(j)', 'MIXED[j % 11]', 'NaN']);
    const use = () => r.of([() => `t += \`${r.of(['', '<', 'a,'])}\${${n()}}${r.of(['', '>', ';'])}\`;`, () => `t = ${n()} + ${r.of(['"px"', 't', 's', '","'])};`, () => `t += ${n()};`, () => `t += String(${n()});`, () => `t = (${n()}).toString() + t;`, () => `bag[${n()}] = j;`, () => `h = hashed(h, ${n()});`, () => `h = hashed(h, [${n()}].join());`,
      () => `t += (${n()})?.toFixed?.(${r.of(["j % 9", 1, 2, 2, 6, 15])});`, () => `t += Number(t.slice(-${1 + r.int(12)}));`, () => `t += (${n()} + "|" + ${n()});`, () => `h = (h + Number(String(${n()})) * 64) | 0;`, () => `if (j === ${r.int(200)}) { gc(); t += ${n()}; }`])();
    const kind = r.of(['j / 8 + 0.125', 'j * 1.1', 'j / 7', '(j * 7919 % 1000) / 100', 'j % 5 ? j : j / 2', 'j % 9 === 8 ? 1e300 * j : j / 3', '2 ** (j % 90 - 30) / 3', 'j % 40 === 39 ? "7.5" : j / 4']);
    return `${pad}{ const go = (n) => { let t = "", h = 0; const bag = {}; for (let j = 0; j < n; j++) { const v = ${kind}; try { ${use()} ${use()} ${use()} } catch (e) { t += e.name; } if (t.length > 200) { h = hashed(h, t); t = t.slice(0, 20); } } return [t, h, Object.keys(bag).join("|")]; }; for (const n of [3, 40, ${r.of([90, 400])}, 60]) log(...go(n)); }\n`;
  }
  statement(d) {
    const r = this.r, pad = '  '.repeat(d + 1);
    if (!KINDS && TEXTS && d < 2 && r.chance(0.2)) return this.decimals(d, pad);
    if (!KINDS && r.chance(BIGINTS && d < 2 ? 0.6 : 0.02)) return this.bigints(d, pad);
    if (!KINDS && r.chance(VIEWED && d < 2 ? 0.25 : 0.01)) return this.madeViews(d, pad);
    if (!KINDS && r.chance(VIEWED && d < 2 ? 0.3 : 0.01)) return this.typedCallbacks(d, pad);
    if (!KINDS && r.chance(VIEWED && d < 2 ? 0.15 : 0.01)) return this.manyPlaces(d, pad);
    if (!KINDS && r.chance(VIEWED && d < 2 ? 0.6 : 0.02)) return this.dataViews(d, pad);
    if (!KINDS && r.chance(LISTS && d < 2 ? 0.25 : 0.02)) return this.searched(d, pad);
    if (!KINDS && r.chance(LISTS && d < 2 ? 0.35 : 0.02)) return this.filled(d, pad);
    if (!KINDS && r.chance(BOUND && d < 2 ? 0.6 : 0.02)) return this.bound(d, pad);
    if (!KINDS && r.chance(NAMES && d < 2 ? 0.6 : 0.02)) return this.forNames(d, pad);
    if (!KINDS && r.chance(SPREADS && d < 2 ? 0.6 : 0.02)) return this.spreads(d, pad);
    if (!KINDS && r.chance(HASHES && d < 2 ? 0.3 : 0.02)) return this.beyond(d, pad);
    if (!KINDS && r.chance(HASHES && d < 2 ? 0.6 : 0.02)) return this.hashing(d, pad);
    if (!KINDS && r.chance(PRODUCTS && d < 2 ? 0.7 : 0.01)) return this.products(d, pad);
    if (!KINDS && r.chance(PAIRS && d < 2 ? 0.6 : 0.02)) return this.pairs(d, pad);
    if (!KINDS && r.chance(LASTS && d < 2 ? 0.6 : 0.02)) return this.lastReads(d, pad);
    if (!KINDS && r.chance(SCOPES && d < 2 ? 0.6 : 0.02)) return this.scopes(d, pad);
    if (INDEXES && d < 2 && r.chance(0.7)) return this.indexed(d, pad);
    if (!KINDS && r.chance(ENTRIES && d < 1 ? 0.5 : d < 1 ? 0.02 : 0)) return this.entering(d, pad);
    const pick = KINDS && d < 2 && r.chance(0.6) ? r.of(KINDS) : TEXTS && d < 2 && r.chance(0.6) ? r.of([139, 140, 141, 142, 154, 154, 166, 166, 167, 167, 169, 169, 170, 170, 173, 173, 185, 185]) : BOUND && d < 2 && r.chance(0.5) ? r.of([164, 175, 175]) : LISTS && d < 2 && r.chance(0.6) ? r.of([143, 144, 145, 146, 150, 151, 152, 153, 162, 171, 171, 177, 177]) : r.int(d > 2 ? 15 : 186);
    switch (pick) {
      case 0: case 1: case 2: return `${pad}${r.of(['x', 'y', 'c'])} = ${this.num()};\n`;
      case 3: case 4: return `${pad}${r.of(['x', 'y', 'c', 'g', 'up', 'o.p', 'o.q', 'q.w', 'inst.v'])} ${r.of(ARITH)}= ${this.num(1)};\n`;
      case 5: return `${pad}arr[${this.index(1)}] = ${r.chance(0.8) ? this.num(1) : this.any()};\n`;
      case 6: return `${pad}ta[${this.index(1)}] = ${this.num(1)};\n`;
      case 7: return `${pad}o.${r.of(['p', 'q', 'r', 'fresh'])} = ${r.chance(0.8) ? this.num(1) : this.any()};\n`;
      case 8: return `${pad}${r.of(['x', 'y', 'c', 'top', 'g'])}${r.of(['++', '--'])};\n`;
      case 9: return `${pad}z = ${this.any()};\n`;
      case 10: return `${pad}arr.push(${this.num(1)});\n`;
      case 11: return this.inLoop && r.chance(0.5) ? `${pad}if (${this.cond(1)}) ${r.of(['break', 'continue'])};\n` : `${pad}log(${this.num(1)});\n`;
      case 12: return `${pad}s += ${r.of(['"z"', 'x', '"\\u1234"', 's.length'])};\n${pad}if (s.length > 300) s = "abc";\n`;
      case 13: return `${pad}x = ${this.num(1)} | 0;\n`;
      case 14: return `${pad}log(${r.of(['x', 'y', 'z', 'c', 'arr.length', 'typeof x', 'z == null'])});\n`;
      case 15: case 16: case 17: return `${pad}if (${this.cond()}) {\n${this.block(d + 1)}${pad}}${r.chance(0.5) ? ` else {\n${this.block(d + 1)}${pad}}` : ''}\n`;
      case 18: case 19: case 20: case 21: case 22: return this.loop(d, pad);
      case 23: return `${pad}try {\n${this.block(d + 1)}${r.chance(0.5) ? `${pad}  if (${this.cond(1)}) throw ${r.of(['x', 'new TypeError("t")', '"s"'])};\n` : ''}${pad}} catch (e) { log(e); ${r.of(['x', 'y', 'z'])} = ${this.num(1)}; }${r.chance(0.3) ? ` finally { log(${this.num(2)}); }` : ''}\n`;
      case 24: // a change of type or shape in the middle of things
        return `${pad}if (${this.loops.length ? `${r.of(this.loops)} === ${r.of(['2', '3', '7', '11'])}` : this.cond(1)}) ${r.of([`x = ${r.of(NUMBERS)}`, `x = ${this.any()}`, `delete o.q`, `o = { q: 1, p: ${this.num(2)} }`, `arr[2] = undefined`,
          `delete arr[1]`, `arr.length = 2`, `arr = [1.5, , "a"]`, `ta = new ${r.of(TYPED)}([1, 2, 300, -1])`, `drop(ta)`, `inst = new Sub(${this.num(2)})`, `y = "" + y`, `o = Object.create({ p: 1, q: 2 })`, `inc = () => ${this.num(2)}`,
          `Base.prototype.add = function (n) { return this.v * n; }`, `Object.defineProperty(o, "p", { get() { return x; }, configurable: true })`, `Object.freeze(arr)`, `arr = ta`, `q = arr`])};\n`;
      case 25: { const v = `v${this.names++}`; return `${pad}for (const ${v} of ${r.of(['arr.slice(0, 9)', '[1, 2.5, "q"]', 's.slice(0, 5)', 'gen(4)'])}) { ${r.of(['x', 'z'])} = ${v}; ${r.of([`log(${v})`, `c += ${v} | 0`, `if (${this.cond(2)}) break`])}; }\n`; }
      case 26: { const v = `v${this.names++}`; return `${pad}for (const ${v} in o) log(${v} + o[${v}]);\n`; }
      case 27: { const v = `v${this.names++}`; return `${pad}{ const [${v}, ${v}b = 4] = [${this.num(2)}, ${r.of(['undefined', 'x'])}]; y = ${v} + ${v}b; }\n`; }
      case 28: { const v = `v${this.names++}`; return `${pad}{ let ${v} = ${this.num(1)}; const k${v} = () => ${v}++; k${v}(); k${v}(); c = ${v}; }\n`; }
      case 29: { const v = `v${this.names++}`; return `${pad}{ const ${v} = { p: ${this.num(2)}, ${r.of(['q: x', 'q: { w: y }', '[key]: 1', 'p: 2', 'get q() { return 1; }', 'm() { return this.p; }', '...q'])}, w: ${this.any()} }; ${v}.${r.of(['p', 'extra', 'w'])} = ${this.num(2)}; ${r.of([`o = ${v}`, `arr.push(${v})`, `x = ${v}.p`, `log(${v})`, `keep = ${v}`])}; }\n`; }
      case 30: { const v = `v${this.names++}`; return `${pad}{ const ${v} = new ${r.of(['Point', 'Old', 'Odd', 'Fields', 'Base', 'Sub'])}(${this.num(2)}, ${this.any()}); ${r.of([`x = ${v}.a`, `y = ${v}.b`, `log(${v})`, `arr.push(${v})`, `keep = ${v}`, `z = ${v} instanceof Old`, `${v}.more = x; log(${v})`])}; }\n`; }
      case 31: { const v = `v${this.names++}`; return `${pad}{ const ${v} = []; for (let j = 0; j < ${r.of([3, 6])}; j++) { ${v}.push(() => j + ${r.of(['x', '1', 'c'])}); ${r.of(['', 'j += x > 3;', 'if (j === 2) continue;'])} } for (const h of ${v}) c = (c + h()) | 0; }\n`; }
      case 32: { const v = `v${this.names++}`; return `${pad}{ const ${v} = [${this.num(2)}, ${this.any()}, x]; ${r.of([`${v}.push(y)`, `${v}[3] = y`, `${v}.length = 1`, `${v}.name = 1`])}; ${r.of([`log(${v})`, `keep = ${v}`, `x = ${v}[0]`, `y = ${v}.push(1, 2)`])}; }\n`; }
      case 33: return `${pad}x = ((n) => ${r.of(['n + this_', '(() => n * 2)()', 'n > 2 ? n - 1 : y', '{ n += 1; return n; }'])})(${this.num(2)});\n`;
      case 34: return `${pad}log(${r.of(['keep', 'keep.p', 'keep?.a', 'arr[arr.length - 1]'])});\n`;
      case 35: { const v = `v${this.names++}`; return `${pad}{ const ${v} = new ${r.of(['Deep', 'Deep', 'Deeper', 'Rested', 'Sub', 'Own'])}(${this.num(2)}, ${this.any()}); ${r.of([`x = ${v}.half`, `y = ${v}.v`, `log(${v})`, `${v}.half = x; log(${v})`, `keep = ${v}`, `x = ${v}.bump?.(2)`, `z = Own.peek(${r.of([v, v, 'inst', 'x'])})`])}; }\n`; }
      case 36: return `${pad}${r.of(['x', 'y', 'z'])} = o[${r.of(['key', 'key', 'z', 's', '["p", "q", "none"][c & 3]', '"" + x', 's[1]'])}];\n`;
      case 37: return `${pad}${r.of(['z = s[#]', 'x = s.charCodeAt(#)', 'z = "abc"[#]', 'z = ("" + x)[#]']).replace('#', () => this.index(1))};\n`;
      case 38: return `${pad}log(rest(${Array.from({ length: r.int(7) }, () => this.any()).join(', ')}));\n`;
      case 39: return `${pad}${r.of(['x', 'y', 'z'])} = ${r.of(['arr', 'arr', '[1, 2, x]', '[]', 'q'])}.${r.of(['pop?.()', 'length'])};\n`;
      case 40: return `${pad}if (${r.of(['s', 'z', '("" + x)', '[s, "a"].join("")', 's.slice(0, 5)', '(s + "x")'])} ${r.of(['===', '!==', '=='])} ${r.of(['s', '("" + y)', '[s, "a"].join("")', '(s + "a")', '"abc"', 's.slice(0, 5)'])}) ${r.of(['x', 'c'])} = ${this.num(2)};\n`;
      case 41: return `${pad}log(typeof ${r.of(['inst', 'o', 'arr', 'keep', 'z', 'inc', 'Sub', 'Math.sin', 'null', 'q', 'arr[1]'])});\n`;
      case 42: return `${pad}if (${r.of(['inst', 'o', 'keep', 'z', 'x', 'arr', 'inc', 'bare', '[inst, o, x, null][c & 3]', 'new Deeper(1)'])} instanceof ${r.of(['Base', 'Sub', 'Array', 'Object', 'Function', 'Old', 'Tested', '[Base, Sub][c & 1]'])}) ${r.of(['x', 'c'])} = ${this.num(1)}; else y++;\n`;
      case 43: { const args = Array.from({ length: r.int(4) }, () => this.any()); return `${pad}log(${r.of(['rest', 'helper', 'who', 'inst.add', 'Math.max', '[who, rest, helper][c & 1]'])}.call(${[r.of(['inst', 'o', 'null', 'undefined', '5', 'this_']), ...args].join(', ')}));\n`; }
      case 44: { const list = r.chance(0.6) ? `[${Array.from({ length: r.int(5) }, () => this.any()).join(', ')}]` : r.of(['arr.slice(0, 3)', 'arr.slice(0, c & 3)', '[1, , 3]', 'null', 'arr.slice(0, 9)']), f = r.of(['rest', 'helper', 'who', 'who', 'inst.add', 'Math.max', '[who, rest][c & 1]']), t = r.of(['inst', 'o', 'null', '5']);
        return `${pad}log(${r.of([`${f}.apply(${t}, ${list})`, `Reflect.apply(${f}, ${t}, ${list} ?? [])`, `${f}(...${list} ?? [])`, `${f}(x, ...${list} ?? [])`])});\n`; }
      case 45: return `${pad}${r.of(['o', 'bare', 'many', 'inst'])}[${r.of(['key', '["p", "q"][c & 1]', '["p", "v", "k3", "z"][c & 3]', '"k" + (c & 7)', 's'])}] = ${this.any()};\n`;
      case 46: return `${pad}${r.of(['x = many.k7', 'y = many.p', 'many.k7 = x', 'z = many.half', 'x = many.count(y)', 'z = bare[["p", "q", "none"][c & 3]]', 'z = bare[key]', 'delete many.k3', 'x = getter', 'z = getter + y', 'getter = c'])};\n`;
      case 47: return `${pad}for (const k in ${r.of(['o', 'inst', 'arr', 'bare', 'q', 's', 'null', 'new Deep(1)'])}) { ${r.of(['log(k);', 'x += k.length;', 'if (k === "q") continue; c++;', 'if (k === "q") delete o.r; z = o[k];'])} }\n`;
      case 48: return `${pad}for (let j = 0; j < ${r.of([4, 10, 30])}; j++) log(h${this.k}(SHAPES[j % ${r.of([1, 2, 3, 8])}], SHAPES[(j * ${r.of([0, 1, 3])} + ${r.int(8)}) % 8]));\n`;
      case 49: return `${pad}z = ${this.value(['x', 'z', 'o.none', 'o.p', 'o[key]', 'q.w', 'arr[1]', 'keep.p', 'bare.none', 's', 'this_'])};\n${pad}log(z);\n`;
      case 50: return `${pad}${r.of(['x', 'y'])} = +(${this.value(['x', 'c', 'o.q', 'o.none', 'arr[0]', 'inst.v', 's.length', 'a'])} ${r.of(['> 1', '=== undefined', '| 0', '=== null'])});\n`;
      case 51: case 52: { // collections
        const m = r.of(['mp', 'mp', 'st', 'wm', 'ws']), weak = m[0] === 'w', set = m === 'st' || m === 'ws', k = () => weak ? r.of(['o', 'q', 'inst', 'keep', 'inc', 'arr']) : r.chance(0.5) ? r.of(['x', 'y', 's', '"k" + (c & 7)', '-0', 'i & 3', 'o', 'z', '"p"', 'key']).replace('i &', this.loops.length ? `${r.of(this.loops)} &` : 'c &') : this.any();
        return `${pad}${r.of([`log(${m}.has(${k()}))`, set ? `${m}.add(${k()})` : `${m}.set(${k()}, ${this.any()})`, set ? `if (${m}.has(${k()})) c++` : `${r.of(['x', 'z'])} = ${m}.get(${k()})`, set ? `log(${m}.add(${k()}) === ${m})` : `log(${m}.set(${k()}, x).get(${k()}))`,
          `log(${m}.delete(${k()}))`, weak ? 'c++' : `{ let n = 0; for (const e of ${m}) if (n++ < 5) log(e); log(${m}.size); }`, weak ? 'x = 1' : `if (${m}.size > 40) ${m}.clear()`])};\n`;
      }
      case 53: { // properties of many shapes
        const v = `MANY[(${this.loops.length ? r.of(this.loops) : 'c'} ${r.of(['&', '%', '* 3 &'])} ${r.of(['7', '3', '15', '1'])}) & 15]`, p = () => r.of(['p', 'q', 'r', 'k', 'none', 'own', 'length', 'said', 'twice', 'late' + r.int(20)]);
        return `${pad}try { ${r.of([`z = ${v}.${p()}`, `log(${v}.${p()})`, `${v}.${p()} = ${this.any()}`, `x = ${v}.add(${this.num(2)})`, `z = ${v}.${p()} ?? y`, `${v}.${p()} += 1`, `const m = ${v}; m.${p()} = x; m.${p()} = y; log(m)`, `delete ${v}.${p()}`, `MANY[c & 15] = { p: x, ${p()}: y }`,
          `Shared.${p()} = ${this.num(2)}`])}; } catch (e) { log(e); }\n`;
      }
      case 54: return `${pad}for (let j = 0; j < ${r.of([3, 12])}; j++) MANY[j & 15].late${r.int(20)} = MANY[(j * 5) & 15].${r.of(['p', 'none', 'late1', 'late7', 'own'])};\n`;
      case 55: { const e = () => r.chance(0.5) ? this.any() : r.of(['z', 'x', 's', 'o.none', 'arr[1]', 's.slice(0, 1)', '"" + c', 'MANY[c & 15].p', 'BigInt(c | 0)', '1n']); return `${pad}${r.of(['z = #', 'log(#)', 'if (#) c++', 'x = # ? x : y', 'log(!#)']).replace('#', () => `(${e()} ${r.of(['===', '!==', '==', '!='])} ${e()})`)};\n`; }
      case 56: return `${pad}${r.of(['x', 'z'])} = ${r.of(['s', '"a\\u{1f600}b"', '(s + "\\u{1f600}")', '("" + x)'])}.codePointAt(${this.index(1)});\n`;
      case 57: { const v = `v${this.names++}`; return `${pad}{ function ${v}(a, b) { ${r.of(['this.a = a; this.b = b;', 'if (new.target) this.t = 1; return a;', 'this.a = a; return { b };', '"use strict"; if (this) this.x = x;'])} } ${r.of(['', `${v}.prototype.a = 7;`, `${v}.prototype = Base.prototype;`, `${v}.p = 1;`])} log(${r.of([`new ${v}(${this.num(2)})`, `${v}.call(o, 1, 2)`, `new ${v}(x, y, c) instanceof ${v}`, `Object.getOwnPropertyNames(${v}).length`, `${v}.prototype.constructor === ${v}`, `Object.keys(${v})`, `${v}.length + ${v}.name`])}); }\n`; }
      case 58: { const a = Array.from({ length: r.int(6) }, () => this.any()).join(', '); return `${pad}log(${r.of(['who', 'few', 'more', 'inst.over', 'MANY[c & 15].add', '((a, b, ...c) => [a, b, c.length])', '(() => 1)'])}(${a}));\n`; }
      case 63: case 64: case 65: case 66: { // parts, sums, templates and order of strings
        const i = this.loops.length ? r.of(this.loops) : 'c', t = () => r.of(['s', 's', '("" + x)', `(s + ${i})`, '"\\u4e00bc"', '"0123456789".repeat(c & 31)', 's.slice(-3)', '""', '"k"']), w = () => r.of([i, `${i} - 2`, '1', '-1', '0', '-3', '2.5', '1e9', 'x', 'undefined', 's.length']);
        const e = r.of([() => `${t()}.slice(${w()}, ${w()})`, () => `${t()}.substring(${w()}, ${w()})`, () => `${t()}.slice(${w()})`, () => `${t()}.substring(${w()})`, () => `${t()} + ${t()}`, () => `${t()} + ${r.of([i, `-${i}`, 'x', `${i} * 1e9`, 'null'])}`, () => `${r.of([i, 'x', `${i} * 7 - 40`])} + ${t()}`, () => `\`\${${r.of([i, 'x', 's', 'y'])}}:\${${t()}}\``]);
        return `${pad}${r.of([() => `z = ${e()}`, () => `log(${e()})`, () => `c += (${e()}).length`, () => `if (${e()} ${r.of(['<', '>', '<=', '>='])} ${e()}) c++`, () => `log(${t()} ${r.of(['<', '>', '<=', '>='])} ${t()})`, () => `KEPT.push(${e()}); if (KEPT.length > 60) { log(KEPT.join()); KEPT.length = 0; }`])()};\n`;
      }
      case 59: return r.chance(0.5) ? `${pad}if ((c & 7) === ${r.int(8)}) gc();\n`
        : `${pad}if (hoards < 6 && ${r.of(['true', `(c & 3) === ${r.int(4)}`])}) { hoards++; const all = hoard(${r.of([0, 9, 900, 5000, 17000, 40000])}, ${r.of(['x', 's', 'inst', 'MANY', 'null'])}), held = () => all; gc(); log(tally(held())); }\n`;
      case 60: case 61: case 62: { // keys that are worked out, on objects of all kinds
        const v = `DICTS[(${this.loops.length ? r.of(this.loops) : 'c'} * ${r.of(['1', '3', '0'])} + ${r.int(10)} & 15) % 10]`, i = this.loops.length ? r.of(this.loops) : 'c';
        const k = () => r.of(['"a"', '"length"', '"4"', '"" + (# & 7)', '"k" + (# & 15)', '# & 7', '#', '-0', '1.5', 'key', 'KEYS[# & 7]', 'KEYS[(# * 3) & 7]', 'z', '"constructor"', '"up"', 'x']).replace('#', i);
        return `${pad}try { ${r.of([`z = ${v}[${k()}]`, `log(${v}[${k()}])`, `log((${k()}) in ${v})`, `if ((${k()}) in ${v}) c++`, `${v}[${k()}] = ${this.num(2)}`, `${v}[${k()}] = ${this.any()}`, `${v}[${k()}] |= 1`, `delete ${v}[${k()}]`,
          `{ const d = ${v}, k = ${k()}; if (!(k in d)) d[k] = x; log(d[k]); }`, `DICTS[${r.int(10)}] = ${r.of(['Object.create(null)', '{}', '[1, 2, , 4]', 'Object.create(DICTS[1])', 'Object.freeze([1, 2])', '{ 4: x, a: y }'])}`])}; } catch (e) { log(e); }\n`;
      }
      case 67: case 68: case 69: { // built-ins that call back
        const v = `v${this.names++}`, from = r.of(['arr', 'arr', 'arr.slice(0, 9)', '[1, , 3, "x"]', '[x, y, 2.5]', 'ta', '[]', 'NUMS']);
        const act = () => r.of(['', '', '', `c += v | 0;`, `if (i === ${r.of(SMALL)}) ${from === 'NUMS' ? 'x++' : `${from.startsWith('arr') ? 'arr' : 'a'}${r.of(['.length = 2', '.push?.(1)', '.pop?.()', '[1] = "n"'])}`};`, `if (v === ${r.of(SMALL)}) throw new RangeError("cb");`, `x = v;`, `log(i);`]);
        const say = () => r.of(['v', 'v * 2', 'v > 2', 'i', 'a.length', 'v === x', this.num(2), 'small(v, i)', 'typeof v', '[v]', 'undefined', 'this === undefined']);
        const back = () => r.of([() => `(v) => ${say().replace(/\bi\b/, 'x').replace('a.length', 'y')}`, () => `(v, i, a) => { ${act()} return ${say()}; }`, () => `function (v, i, a) { ${act()} return ${say()}; }`, () => r.of(['who', 'few', 'small', 'Boolean', 'String', 'inc', 'helper', 'inst.add', 'Number', 'z'])])();
        const fold = () => r.of(['(t, v) => t + v', '(t, v, i) => i & 1 ? t : v', `(t, v) => { ${act().replace(/\bi\b/g, 'c')} return small(t, v); }`, 'Math.max', '(t, v, i, a) => a.length + i']);
        const order = () => r.of(['(l, r) => l - r', '(l, r) => r - l', '(l, r) => small(l, r)', '() => 0', `(l, r) => { if (l === ${r.of(SMALL)}) throw l; return l < r ? -1 : 1; }`, '(l, r) => l > r', '(l, r) => String(l).length - String(r).length', '', 'undefined']);
        const e = r.of([() => `log(${from}.${r.of(['forEach', 'map', 'filter', 'some', 'every', 'find', 'findIndex', 'findLast', 'findLastIndex', 'map', 'forEach'])}(${back()}${r.chance(0.2) ? `, ${r.of(['o', '5', 'null'])}` : ''}))`,
          () => `log(${from}.${r.of(['reduce', 'reduce', 'reduceRight'])}(${fold()}${r.chance(0.6) ? `, ${r.of(['0', '""', 'x', 'undefined'])}` : ''}))`, () => `log(${from}.slice(0, 12).sort(${order()}))`, () => `log(NUMS.map((v) => v * ${r.of(['2', 'x', 'y'])}).filter((v) => v > ${r.of(['3', 'y'])}).length)`,
          () => `log(Array.from(${r.of(['arr', '{ length: 3 }', 'st', 's'])}, ${back()}))`, () => `log(${r.of(['s', '"a1b22"'])}.replace(${r.of(['/[a-z]/g', '"a"', '/(\\d)/'])}, ${r.of(['(m) => m + x', '(m, p, i) => i', 'who', '() => "$1"'])}))`, () => `NUMS.forEach((${v}) => { ${r.of([`if (${v} === 3) return;`, ''])} arr.slice(0, 3).forEach((w) => { c = (c + ${v} * w) | 0; }); })`]);
        return `${pad}try { ${e()}; } catch (e) { log(e); }\n`;
      }
      case 70: case 71: case 72: { // for...of over what changes, and is left in every way
        const v = `v${this.names++}`, from = r.of(['arr', 'arr', 'NUMS', 'st', 'mp', 's', '"a\\u{1f600}b"', 'ta', 'mp.keys()', 'st.values()', 'arr.entries()', 'mp.values()', 'gen(5)', 'closes()', 'null', 'x', '[[1, 2], [3], "ab"]', 'mp.entries()']);
        const body = () => r.of([`if (n > ${r.int(5)}) break;`, `if (n === ${r.int(4)}) continue;`, `if (n === ${r.int(6)}) throw new RangeError("of");`, `if (n === 2) return [x, n];`, `if (n < 3 && arr.length < 50) arr.push?.(n);`, `if (n === 1) arr.length = 1;`, `if (n < 4) st.add(n + 100);`, `if (n === 1) mp.delete("p");`, `if (n === 2) st.clear();`, `log(${v});`, `z = ${v};`, `c = (c + (${v} | 0)) | 0;`, `keep = () => ${v};`, `try { if (n === 2) continue; if (n === 4) break; } finally { c++; }`, `x = ${v};`]);
        const head = r.of([`const ${v}`, `const ${v}`, `let ${v}`, `var ${v}`, 'z', 'o.p']), pattern = r.chance(0.2) ? `const [${v}, w = ${r.of(SMALL)}]` : head;
        return `${pad}try { let n = 0; for (${pattern} of ${from}) { ${pattern === 'z' || pattern === 'o.p' ? `const ${v} = z; ` : ''}${body()} ${body()} if (++n > 30) break; } log(n); } catch (e) { log(e); }\n`;
      }
      case 73: case 74: { // patterns
        const v = `v${this.names++}`, list = () => r.of(['arr', 'arr', '[x, y]', 's', 'st', 'mp', 'gen(3)', 'closes()', 'null', '[, 1]', '[[1, 2], 3]', 'NUMS', '{}']), a = r.of([`[${v}]`, `[${v}, u]`, `[${v}, u = x]`, `[, ${v}]`, `[${v}, ...u]`, `[[${v}] = [7], u]`, `[${v} = small(x, y), , u]`]), b = r.of([`{ p: ${v} }`, `{ p: ${v} = 3, q: u }`, `{ ${v} = x, ...u }`, `{ [key]: ${v}, p, ...u }`, `{ length: ${v} }`, `{ q: { w: ${v} } = q }`]);
        return `${pad}try { ${r.of([() => `const ${a} = ${list()}; log([${v}${a.includes('u') ? ', u' : ''}])`, () => `const ${b} = ${r.of(['o', 'arr', 'inst', 'keep', 'many', 's', 'null', 'q', 'MANY[c & 15]'])}; log([${v}${/\bu\b/.test(b) ? ', u === undefined ? 0 : typeof u === "object" ? Object.keys(u).length : u' : ''}])`, () => `[x, y] = [y, x]`, () => `[x, y = 2] = ${list()}`, () => `[o.p, arr[1]] = [arr[1], o.p]`,
          () => `log(((${a}) => ${v})(${list()}))`, () => `log(((${b}, w = 1) => [${v}, w])(${r.of(['o', 'q', 'inst', 'undefined'])}))`, () => `({ p: x, q: y = 1 } = o)`, () => `for (const [k, e] of ${r.of(['mp', 'Object.entries(o)', 'arr.entries()'])}) { log(k); if (e === x) break; }`])()}; } catch (e) { log(e); }\n`;
      }
      case 75: case 76: { // small functions called where the caller's code can hold them
        const e = () => r.of(['x', 'y', 'c', this.num(2), 'z', 'arr[1]', '1.5', '"t"', ...this.loops]);
        return `${pad}try { ${r.of([() => `x = small(${e()}, ${e()})`, () => `y = small(${e()})`, () => `z = small(${e()}, ${e()}, ${e()}, 4)`, () => `z = chain(${e()}, ${r.of(['1', 'x', '"n"'])})`, () => `c = (box.n + small(c, 1)) | 0`, () => `box.n = ${e()}`, () => `log(trail(${r.int(4)}))`, () => `log(box.trail)`, () => `x = pickOne(${e()}, small, chain)(${e()}, 1)`,
          () => `c = (c + cell.bump(${r.of(SMALL)}) + cell.n) | 0`, () => `cell.n = ${e()}`, () => `x = Cell.sum(cell, ${e()})`, () => `log(NUMS.map((v) => v === 3 ? trail(1) : 0)[2])`, () => `z = ((...a) => a.length + small(...a))(${e()}, ${e()})`, () => `z = few.apply(null, [${e()}, ${e()}])`, () => `z = bound(${e()})`, () => `log(thrower(${r.of(['x', '1', '0', 'z'])}))`])()}; } catch (e) { log(e instanceof Error ? names(e) : e); }\n`;
      }
      case 77: { // methods and iterators that machine code relies on are replaced, and put back
        const [at, make] = r.of([['Array.prototype[Symbol.iterator]', 'function* () { yield 7; yield this.length; }'], ['ArrayStep.next', 'function () { return { done: ++fakes % 3 === 0, value: fakes }; }'], ['Set.prototype[Symbol.iterator]', 'function* () { yield "set"; }'], ['Array.prototype.map', 'function (f) { return [f(1, 2, 3)]; }'], ['Array.prototype.forEach', 'function (f) { f(9); }'],
          ['Base.prototype.over', 'function (n) { return n * 3; }'], ['Shared.add', '(n) => n'], ['Cell.prototype.bump', 'function (k) { return k; }'], ['String.prototype[Symbol.iterator]', 'function* () { yield "s"; }'], ['Map.prototype[Symbol.iterator]', 'function* () { yield ["m", 1]; }'], ['ArrayStep.return', 'function () { fakes++; return {}; }']]);
        return `${pad}{ const own = Object.getOwnPropertyDescriptor(${at.replace(/\.(\w+)$|\[(Symbol\.\w+)\]$/, (m, a, b) => `, ${b ?? `"${a}"`}`)}); try { ${at} = ${make}; ${this.statement(3).trim()} ${r.of(['for (const v of arr) { c++; if (c > 1e6) break; }', 'log([...NUMS].length)', 'NUMS.forEach((v) => { c += v; })', 'const [u, w] = NUMS; log([u, w])', 'x = inst.over(2)', 'z = cell.bump(2)', 'log(NUMS.map((v) => v + 1))', 'for (const v of st) z = v', 'for (const v of mp) z = v'])}; } catch (e) { log(e); } finally { ${at.replace(/\.(\w+)$/, '["$1"]').replace(/^(.*)\[([^\[]*)\]$/, 'own ? Object.defineProperty($1, $2, own) : delete $1[$2]')}; } }\n`;
      }
      case 78: case 79: { // spread
        const l = () => r.of(['arr', '[x, y]', 'st', 's', 'NUMS', 'gen(3)', '[]', 'mp.keys()', '[1, , 2]', 'closes()', 'ta', 'null']), p = () => r.of(['o', 'q', 'inst', 'arr', 's', 'null', 'MANY[c & 15]', '{ p: 9 }', 'bare', 'x', 'Object.freeze({ z: 1 })']);
        return `${pad}try { ${r.of([() => `log([...${l()}, x, ...${l()}])`, () => `log({ ...${p()}, p: x, ...${p()} })`, () => `o = { ...${p()}, p: 1 }`, () => `log(more(...${l()}))`, () => `log(new Point(...${l()}))`, () => `log(Math.max(...NUMS, x))`, () => `z = { ...o, r: y }; log(z)`, () => `log(rest(x, ...${l()}, y))`, () => `keep = { ...o, m: { ...q } }`])()}; } catch (e) { log(e); }\n`;
      }
      case 80: case 81: { // the names in an object
        const p = () => r.of(['o', 'q', 'inst', 'arr', 's', 'MANY[c & 15]', 'bare', 'keep', 'ta', '{ b: 1, 2: 2, a: 3 }', 'DICTS[c % 10]', 'cell', 'null']);
        return `${pad}try { ${r.of([() => `log(Object.${r.of(['keys', 'values', 'entries'])}(${p()}))`, () => `for (const k of Object.keys(${p()})) c += k.length`, () => `for (const [k, e] of Object.entries(o)) z = k + (e | 0)`, () => `log(Object.assign({ p: 0 }, ${p()}))`, () => `for (const k in ${p()}) { if (k === "q") { delete o.r; o.later = 1; } z = k; c++; }`, () => `log(Object.fromEntries([["a", x], ["b", y]]))`, () => `x = Object.keys(o).length`, () => `log(Object.getOwnPropertyNames(${p()}).length)`])()}; } catch (e) { log(e); }\n`;
      }
      case 82: { // a queue, and an array used from both ends
        const n = r.of([3, 20, 90]); return `${pad}{ const line = [${r.of(['', 'x', '1, , 2', '"a", 2.5'])}]; for (let j = 0; j < ${n}; j++) { line.push(${r.of(['j', 'x', '{ j }', 'j * 0.5'])}); ${r.of(['if (j & 1)', 'if (j > 5)', ''])} z = line.${r.of(['shift()', 'shift()', 'pop()', 'splice(0, 1)[0]', 'length'])}; ${r.of(['', 'if (j === 9) line.unshift(z);', 'if (j === 7) line.length = 2;', 'c += line.indexOf(j);', 'if (j === 4) line[12] = 1;'])} } log(line); log(z); }\n`;
      }
      case 83: { // closures made in some rounds only
        const v = `v${this.names++}`; return `${pad}{ const ${v} = []; for (let j = 0, m = x; j < ${r.of([4, 9, 30])}; j${r.of(['++', ' += 2'])}) { ${r.of(['let w = j * 2;', 'const w = { j };', 'let w; if (j & 1) w = y;'])} ${r.of(['if (j === 2)', 'if (j % 3 === 0)', '', 'if (x > 1e5)'])} ${v}.push(() => [j, w${r.of(['', ', m++', ', j++'])}]); ${r.of(['', 'if (j === 3) continue;', 'if (j === 6) break;', 'm += j;', 'w = 0;'].filter((t) => t !== 'w = 0;'))} } for (const h of ${v}) log(h()); log(${v}.length ? ${v}[0]() : 0); }\n`;
      }
      case 84: case 85: { // generators
        const e = r.of(['gen(5)', 'steps(c & 7)', 'steps(4)', 'both(3)', 'closes()']); return `${pad}try { ${r.of([() => `for (const v of ${e}) { log(v); if (v === ${r.of(SMALL)}) break; }`, () => `const it = ${e}; log(it.next().value); log(it.next(x).value); log(it.return?.(5)?.value); log(it.next().done)`, () => `log([...${e}])`, () => `const [a1, b1] = ${e}; log([a1, b1])`, () => `const it = ${e}; it.next(); log(it.throw(${r.of(['1', 'new TypeError("g")'])}))`, () => `let n = 0; for (const v of both(${r.of([2, 30])})) n += v | 0; log(n)`])()}; } catch (e) { log(e); }\n`;
      }
      case 86: case 87: { // ways out of nested loops through finally
        const v = `L${this.names++}`, way = () => r.of([`break ${v};`, `continue ${v};`, 'break;', 'continue;', 'throw j;', 'return [x, j, k];', 'x++;', 'x++;', 'x++;']), when = () => r.of(['j === 2', 'k === 1', 'j + k === 3', 'j * k === 4', `x === ${r.of(SMALL)}`]);
        return `${pad}try { ${v}: for (let j = 0; j < ${r.of([4, 11])}; j++) for (${r.of(['let k = 0; k < 3; k++', 'const k of [0, 1, 2]', 'const k of st'])}) { try { if (${when()}) ${way()} c = (c + j) | 0; ${r.of(['', `try { if (${when()}) ${way()} } catch (e) { y++; if (e === 2) ${way()} }`])} } ${r.of([`finally { c++; }`, `finally { if (${when()}) ${way()} }`, `catch (e) { z = e; }`, `catch { ${way()} } finally { y++; }`])} } log(c); } catch (e) { log(e); }\n`;
      }
      case 88: { // characters that are not ASCII in the middle of a loop, with everything around it in use
        const t = r.of(["'a\\u200e-b'", "'\\u200e-0'", "'--\\u00e9-'", "'0%\\ud83d\\ude00-'", "'\\ud83d-0'"]);
        return `${pad}for (let j = 0; j < ${r.of([3, 40])}; j++) for (const ch of (j ${r.of(['< 30', '& 7'])} ? '0-%' : ${t})) { if (ch === '-') { ${this.num(1).length > 60 ? 'x++;' : `x = ${this.num(1)};`} log(...${r.of(['who(ch, y)', '[c, ch]', 'more(arr, inst, ch)'])}); } else c = (c + ch.length + x) | 0; }\n`;
      }
      case 89: case 90: { // literals with calls in the middle
        const v = () => r.of(['small(x, y)', 'helper(x, 2)', 'inc()', 'twice(x, y)', '[x, helper(y, 1)]', '{ q: inc(), r: { x } }', 'JSON.stringify(q)', 'c++', this.num(2)]);
        return `${pad}{ let t; for (let j = 0; j < ${r.of([2, 9])}; j++) t = { ${r.of(['', 'z, ', '...o, '])}l: ${v()}, r: ${v()}, ${r.of(['', 'p: 1, ', "['k' + (j & 1)]: x, ", '...q, ', 'm() { return super.toString === undefined; }, '])}n: ${v()} }; log(t); z = t.r; }\n`;
      }
      case 91: { // what programs ask arrays and objects
        const w = r.of(['arr', '[x, y, 3]', "['a', s, 'b']", '[1, , 3]', '[NaN, 0, -0]', '[]', 'keep', 'twice(x, o)']), k = r.of(['x', 'y', "'a'", 's', 'NaN', '-0', 'o', 'undefined', '3', 'arr[1]']);
        return `${pad}{ const w = ${w}; log(Array.isArray(${r.of(['w', 'o', 's', 'ta', 'x', 'null'])}), w.${r.of(['indexOf', 'includes', 'lastIndexOf'])}(${k}${r.of(['', '', ', 1', ', -1'])}), w.slice(${r.of(['', '', '1', '0, 2', '-1', '1, -1', 'x', '0, 100'])}), ${r.of(['o', 'q', 'inst', 'arr', 's', 'w'])}.hasOwnProperty(${r.of(["'p'", "'q'", 'key', "'length'", '1', 'x'])}), Object.hasOwn(${r.of(['o', 'q', 'inst', 'w'])}, ${r.of(["'p'", 'key', '0'])})); }\n`;
      }
      case 92: { // functions bound to something
        if (r.chance(0.6)) {
          // again and again, where what is bound does not stay the same
          const f = r.of(['who', 'rest', 'inst.add', '(j & 1 ? who : rest)', 'function n1(a, b) { return [this === undefined, a, b, j]; }', '((a) => [a, j])', '({ m(...a) { return a; } }).m', 'Math.max', 'class { static q(a) { return [a, this?.p]; } }.q', 'who.bind(1)']), v = () => r.of(['j', 'x', 'y', 's', 'o', 'null', 'undefined', 'j / 2', '{ j }', '[j]', 'false']);
          const odd = r.chance(0.5) ? `if (j === ${r.of([5, 17, 33])}) ${r.of(['Object.defineProperty(f, "name", { value: s })', 'Object.defineProperty(f, "name", { value: j })', 'Object.defineProperty(f, "length", { value: 4.5 })', 'Object.defineProperty(f, "length", { get: () => j })', 'delete f.length', 'delete f.name', 'f.more = j', 'Object.freeze(f)', 'Object.setPrototypeOf(f, { bind: f.bind, up: j })', 'f = new Proxy(f, {})', 'f = null'])}; ` : '';
          const use = r.of(['log(b.name, b.length, b.up)', 'z = [b(j), b.name]', 'b.k1 = j; b.k2 = 1; b.k3 = x; z = [b.k1, b.k2, b.k3, b.length, Object.keys(b)]', 'kept.push(b)', 'z = b(...[j, y])', 'z = [Object.getOwnPropertyNames(b), Object.freeze(b) === b, b.call(5, 6)]', 'z = b.bind(3, 4)(j)', 'if (j % 16 === 9) gc(); kept[j & 3] = b']);
          return `${pad}{ const kept = []; let z = 0; for (let j = 0; j < ${r.of([20, 40, 60])}; j++) { try { let f = ${f}; ${odd}const b = f.bind(${r.of(['', v(), v(), `${v()}, ${v()}`, `${v()}, ${v()}, ${v()}`, `${v()}, j, ${v()}, ${v()}, ${v()}`, `${v()}, 1, 2, 3, 4, 5`, '...[j, x]'])}); ${use}; } catch (e) { log(e); } } log(z, kept.map((b) => [b.name, b.length, b(1)])); }\n`;
        }
        return `${pad}{ const b = ${r.of(['who', 'rest', 'helper', 'inst.add', 'twice', 'Math.max'])}.bind(${r.of(['inst', 'null', 'o', '5'])}${r.of(['', ', x', ', x, 2'])}); for (let j = 0; j < 3; j++) log(b(${r.of(['', 'j', 'j, y', 'j, y, s, o'])})); log(b.name, b.length); }\n`;
      }
      case 93: { // methods that give iterators
        const it = r.of(['arr.entries()', 'arr.keys()', 'arr.values()', '[1, , s].entries()', 'new Map([[1, x], ["a", y]]).keys()', 'new Map([[1, x], ["a", y]]).values()', 'new Map([[x, 1]]).entries()', 'new Set([x, y, s]).values()', 'new Set([x, 1]).entries()', 'ta.entries()', 'ta.values()', 'ta']);
        return `${pad}try { for (const ${r.of(['v', '[v]', '[v, w = c]'])} of ${it}) { log(v); if (c++ % 5 === 4) ${r.of(['break', 'continue', 'throw c'])}; } } catch (e) { log(e.name || e); }\n`;
      }
      case 94: { // questions about own properties, with keys and objects of every kind
        const w = r.of(['o', 'q', 'inst', 'arr', 'ta', 's', 'many', 'z', 'x', 'st']), k = r.of(["'p'", "'q'", 'key', "'length'", '1', 'j', 'x', "'k' + j", "'over'", "'v'"]);
        return `${pad}try { for (let j = 0; j < ${r.of([3, 20])}; j++) if (${r.of([`${w}.hasOwnProperty(${k})`, `Object.hasOwn(${w}, ${k})`, `Object.prototype.hasOwnProperty.call(${w}, ${k})`])}) c++; else y = Array.isArray(${w}) ? j : ${this.num(2)}; log(c, y); } catch (e) { log(e.name); }\n`;
      }
      case 95: { // Array.from with a function, and going through sets and maps with one
        const f = r.of(['(v, i) => v', '(v, i) => i * 2 + x', 'function (v, i) { x++; return [this === undefined, v, arguments.length]; }', '(v) => { if (v === 2) throw new RangeError("from"); return v; }', 'helper', '(v, k, w) => { c++; y = w === undefined ? v : k; }']);
        return `${pad}try { ${r.of([`log(Array.from(${r.of(['arr', '[1, 2, 3]', '[1, , x]', '{ length: 4 }', '{ length: 2, 1: x }', 's', 'st', 'mp', 'ta', 'new Set([x, y])'])}, ${f}))`, `new Map([[1, x], ["a", y], [2, s]]).forEach(${f})`, `new Set([x, y, 2]).forEach(${f})`, `mp.forEach(${f})`, `st.forEach(${f}, o)`])}; log(x, y, c); } catch (e) { log(e.name, x); }\n`;
      }
      case 96: { // classes with fields
        const v = () => r.of(['x', 'y', 'this.a', '[this.a, y]', '{ x, a: this.a }', '() => this.a', 'x > 2 ? 1 : "no"', 'this.b?.c ?? 5', 'inc()', '`t${x}`', this.num(2)]);
        const body = () => `${r.of(['', `a = ${v()}; `, 'a; '])}${r.of(['', `b = ${v()}; `, `#p = ${v()}; peek() { return this.#p; } `])}${r.of(['', `[key] = ${v()}; `, `s = ${v()}; `, '#m() { return this.a; } get m() { return this.#m(); } '])}`;
        return `${pad}try { class V ${r.of(['', '', 'extends Base ', 'extends Rested ', 'extends Array '])}{ ${body()}} class W extends V { ${body()}${r.of(['', 'constructor(q) { super(q, 1); this.late = q; } '])}} for (let j = 0; j < ${r.of([2, 30])}; j++) { const t = new ${r.of(['V', 'W'])}(j); z = t.a; if (j % 7 === 1) log(t, t.peek?.(), t.m); } } catch (e) { log(e.name, e.message); }\n`;
      }
      case 97: { // what is left of an object when names are taken out
        const w = r.of(['o', 'q', 'inst', 'arr', 'many', 's', 'x', '{ p: x, q: y, z }', "{ 0: x, a: y, get g() { x++; return s; } }", '{ ...o, j }', 'Object.create(o)', 'null']);
        const names = ['p', 'q', 'a', '0: n0', "'k1': n1", 'p: { length }', 'q = x', 'a: inst.over', "[key]: n2", 'z: z'].filter(() => r.chance(0.3)).join(', ');
        const target = r.of(['rest', 'rest', 'o.left', 'arr[0]']);
        return `${pad}try { for (let j = 0; j < ${r.of([2, 30])}; j++) { let p, q, a, n0, n1, n2, length, rest; ({ ${names}${names && ', '}...${target} } = ${w}); if (j % 9 === 1) log(${target}, p, q, a, n0, Object.keys(${target})); } delete o.left; } catch (e) { log(e.name, x); }\n`;
      }
      case 98: { // classes without a constructor of their own hand on the arguments; many objects, so that one of them needs a collection
        const own = r.of(['', '', 'tag = 7;', '#n = 1; n() { return this.#n; }']), args = r.of(['j', 'j, null', '...[j, y]', 'j, { a: j }, s', '']);
        return `${pad}try { class M { ${own} constructor(k, d) { this.k = k; this.d = d; ${r.of(['', 'this.z = helper(1, 2);', 'if (k === 7) return { k };'])} } } class N extends M { get twice() { return this.k * 2; } } class O extends ${r.of(['N', 'N', 'Base'])} {} let odd = 0, kept = []; for (let j = 0; j < ${r.of([20, 200, 500])}; j++) { const o = new O(${args}); if (!(o instanceof O)) odd++; kept[j % 5] = () => [o, j]; } log(odd, kept.map((f) => f().length), kept[1]()[0]); } catch (e) { log(e.name, x); }\n`;
      }
      case 99: { // questions about a value that is a small number at first and anything later
        const ask = ['Array.isArray(v)', "typeof v === 'number'", 'Number.isInteger(v)', 'Number.isNaN(v)', 'Object.is(v, -0)', "typeof v === 'bigint'", 'v instanceof Base', 'v == null', 'v === 7', 'isNaN(v)', 'v?.p'];
        const chain = Array.from({ length: 1 + r.int(4) }, () => `${r.chance(0.3) ? '!' : ''}${r.of(ask).replace(/^(?=.* )/, '(').replace(/^\(.*$/, '$&)')} ? ${r.of(['1', "'no'", 'v', '[v]'])} : `).join('');
        const list = [r.of(SMALL), ...Array.from({ length: 2 + r.int(5) }, () => (r.chance(0.6) ? r.of(NUMBERS) : r.of(['x', 'y', 'o', 'arr', 's', 'null', 'undefined', 'true', '9n', 'inst', '"t"'])))];
        return `${pad}try { const ask = (v) => ${chain}${r.of(['v', 'v', 'String(v)', '[v]', 'v + 1'])}, seen = []; for (let j = 0; j < ${r.of([1, 30])}; j++) for (const e of [${list.join(', ')}].map((v) => ({ v }))) seen.push(${r.of(['ask(e.v)', 'ask(e.v)', '[ask(e.v), e.v]'])}); log(seen.slice(0, 7), seen.slice(-7)); } catch (e) { log(e.name, x); }\n`;
      }
      case 100: case 101: { // literals and constructors with many properties, a prototype, and methods that need their home or not
        const n = r.of([3, 9, 17, 25, 40, 49, 63, 65, 70]), v = `v${this.names++}`, extra = () => r.of(['', '__proto__: null, ', '__proto__: null, ', '__proto__: Shared, ', '__proto__: x, ', "'__proto__': { up: 7 }, ", '__proto__() { return 3; }, ']);
        const method = () => r.of(['m0() { return 1; }, ', 'm1(a) { return (this.k1 | 0) + a; }, ', 'm2() { return super.add; }, ', 'm3() { return (() => super.said)(); }, ', "m4() { return eval('typeof super.add'); }, ", 'async m5() { return 1; }, ', '*m6() { yield 1; }, ', "'m 7'() { return 7; }, ", '8() { return 8; }, ', '[key]() { return 9; }, ']);
        const many = Array.from({ length: n }, (_, i) => `k${i}: ${i % 7 === 3 ? r.of(['x', 's', 'j']) : i}`), at = r.int(n), use = () => r.of([`log(${v}.k${at})`, `x = ${v}.k${r.int(n)}`, `${v}.k${at} = x`, `${v}.late = y; ${v}.k1 = ${v}.late`, `log(Object.keys(${v}).length)`, `log(${v}['k' + j])`, `log(typeof ${v}.none + typeof ${v}.toString)`, `log(${v}.m1?.(2) + (${v}.m0 ? ${v}.m0.name.length : 0))`,
          `log(typeof ${v}.m2?.() + ${v}.m3?.() + ${v}.m4?.())`, `log(Object.getPrototypeOf(${v}) === null)`, `log(Reflect.getPrototypeOf(${v}) === Object.prototype)`, `for (const k in ${v}) c += k.length`, `delete ${v}.k${r.of([at, n - 1])}`, `log({ ...${v} }.k${n - 1})`]);
        const body = r.chance(0.75) ? `const ${v} = { ${extra()}${method()}${many.join(', ')}, ${method()}${method()}};` : `const ${v} = new (class { constructor(j) { ${many.map((p) => `this.${p.replace(':', ' =')};`).join(' ')} ${r.of(['', 'if (j > 3) this.more = 1;', 'delete this.k0;'])} } })(j);`;
        return `${pad}try { for (let j = 0; j < ${r.of([2, 30])}; j++) { ${body} ${use()}; ${use()}; ${use()}; } } catch (e) { log(e); }\n`;
      }
      case 102: { // names that come and go
        const w = r.of(['o', 'bare', 'on', 'on', 'inst']), k = () => r.of(['.late', '.late', '.gone', "['l' + (j & 1)]", "['n' + j]", '[key]']);
        return `${pad}{ const on = { ${r.of(['', '__proto__: null, ', 'p: 1, '])}q: 2 }; for (let j = 0; j < ${r.of([5, 40, 300])}; j++) { ${w}${k()} = j; ${r.of(['', `${w}${k()} = x;`, `c += ${w}.late === undefined ? 1 : 2;`])} ${r.of(['delete', 'delete', 'c |= delete'])} ${w}${k()}; ${r.of(['', `if (${w}.late === undefined) c++;`, `delete ${w}${k()};`])} } log(Object.keys(${w}).join()); log(${w}.late); }\n`;
      }
      case 103: case 104: { // what natives in machine code are asked
        const v = () => r.of(['x', 'y', 'z', 's', 'o', 'arr', 'ta', 'j', 'j / 2', '"" + j', 'null', 'undefined', '-0', 'NaN', '1e21', '2 ** 53', '9007199254740991', 'inst', '3n', '""', 'new DataView(ta.buffer)', 'Infinity', 'true', '[]']);
        const t = () => r.of(['s', '"Hello World"', '"already lower"', '"ALL UP 09[]{}"', '"" + z', '"\\u00c9t\\u00c9"', '"a\\u0130B"', '"\\u00df"', '"x".repeat(j * 9)', '("K" + j)', '"\\ud83d\\ude00A"', '""']);
        const e = () => r.of([() => `Boolean(${v()})`, () => `Number.is${r.of(['Finite', 'Integer', 'NaN', 'SafeInteger'])}(${v()})`, () => `ArrayBuffer.isView(${v()})`, () => `${t()}.to${r.of(['Lower', 'Upper'])}Case()`, () => `${t()}.to${r.of(['Lower', 'Upper'])}Case() === ${t()}`, () => `Object.getPrototypeOf(${v()} ?? 1) === ${r.of(['null', 'Object.prototype', 'Base.prototype', 'Array.prototype'])}`,
          () => `Object.prototype.toString.call(${v()})`, () => `ta.byteLength + ta[Symbol.toStringTag]`, () => `("i" + ${r.of(['j', 'j * 1000', '-j', 'x', 'j / 4', 'c'])}).length`, () => `\`\${${v()}}-\${j}\`.length`])();
        return `${pad}for (let j = 0; j < ${r.of([3, 30])}; j++) { try { log(${e()}); if (${e()}) c++; z = ${e()}; } catch (e) { log(e); } }\n`;
      }
      case 110: case 111: case 112: { // symbols as keys, on objects of one shape and of many
        const w = `HELD[${r.of(['c & 7', 'j & 7', 'j % 3', '0', '1', '6'])}]`, k = () => r.of(['KS[0]', 'KS[1]', 'KS[j & 3]', 'KS[2]', 'KS[3]', 'KS[4]', 'Symbol.iterator']), e = () => r.of([() => `z = ${w}[${k()}]`, () => `log(${w}[${k()}])`, () => `${w}[${k()}] = ${r.of(['j', 'x', 's', 'null'])}`, () => `if (${k()} in ${w}) c++`, () => `${w}[${k()}]++`, () => `log(Object.hasOwn(${w}, ${k()}))`, () => `log(typeof ${w}[KS[4]]?.(j))`,
          () => `if (j === 3) delete ${w}[${k()}]`, () => `if (j === 5) HELD[${r.int(8)}] = held(${r.int(8)}, x)`, () => `if (j === 7) Object.defineProperty(HELD[1].constructor.prototype, KS[3], { get() { return ${r.of(['this[KS[0]]', 'x', '"new"'])}; }, configurable: true })`])();
        return `${pad}for (let j = 0; j < ${r.of([3, 9, 40])}; j++) { try { ${e()}; ${e()}; ${e()}; } catch (e) { log(e); } }\n`;
      }
      case 113: case 114: { // calls with lists of any length, of functions that take turns
        const f = () => r.of(['small', 'tail', 'count', '[small, tail, count, bound, Math.max, String][j % 6]', 'box.nothing', '(j & 1 ? tail : small)']), l = () => r.of(['LISTS[j % 9]', 'LISTS[j % 5]', 'LISTS[7]', 'NUMS', '[j, x]', 'null', 'gen(j & 3)', '"ab"']), t = r.of(['null', 'j', 'box', 'undefined', '"t"']);
        const e = () => r.of([() => `${f()}.apply(${t}, ${l()})`, () => `${f()}(...${l()})`, () => `Reflect.apply(${f()}, ${t}, ${l()})`, () => `${f()}(j, ...${l()}, ...${l()})`, () => `box.last(...${l()})`, () => `new Tail(...${l()}).n`])();
        return `${pad}for (let j = 0; j < ${r.of([6, 40])}; j++) { try { ${r.of(['log', 'z ='])}(${e()}); ${r.chance(0.3) ? `LISTS[${r.int(9)}][${r.int(4)}] = ${r.of(['j', 'x', 's'])};` : ''} log(${e()}); } catch (e) { log(e.name ?? e); } }\n`;
      }
      case 115: case 116: { // entries that go while others come, and are gone over
        const m = r.of(['new Map([[1, 2], ["a", 3]])', 'new Set([1, "a", null])']), isMap = m[4] === 'M', key = () => r.of(['j', 'j % 5', '"k" + (j & 7)', 'o', 'null', 'KS[j & 3]', '-0', 'NaN', '1', 'j - 9', '(j & 7) * 0.5', '10n']), put = () => (isMap ? `m.set(${key()}, j)` : `m.add(${key()})`);
        const e = () => r.of([() => `log(m.delete(${key()}))`, () => `if (m.delete(${key()})) c++`, () => put(), () => `${put()}; m.delete(${key()})`, () => `log(m.has(${key()}))`, () => `if (j === 20) m.clear()`, () => `log(m.size)`, () => `if (j % 9 === 4) { let left = j; for (const v of m.keys()) { m.delete(v); ${put()}; if (left-- < 1) break; } }`])();
        return `${pad}{ const m = ${m}; for (let j = 0; j < ${r.of([12, 70])}; j++) { ${e()}; ${e()}; ${e()}; } log([...m.keys()]); }\n`;
      }
      case 117: case 118: { // getters of objects of many shapes
        const w = () => r.of(['SEEN[j % 9]', 'SEEN[j % 9]', 'SEEN[j & 3]', 'SEEN[c % 9]']), p = () => r.of(['got', 'got', 'own', 'none', 'length']), e = () => r.of([() => `log(${w()}.${p()})`, () => `if (${w()}.${p()}) c++`, () => `z = small(${w()}.${p()}, ${w()}.${p()})`, () => `log(${w()}.got?.(j))`, () => `${w()}.got = j`, () => `const { got, own } = ${w()}; log(got)`, () => `${w()}.own += 1`, () => `log({ a: ${w()}.got, b: ${w()}.own })`,
          () => `if (j === 11) Object.defineProperty(Object.getPrototypeOf(SEEN[${r.int(4)}]), 'got', { get: ${r.of(['() => j', 'undefined', 'function () { return this.own; }', 'small', 'bound'])}, configurable: true })`, () => `if (j === 13) SEEN[${r.int(9)}] = seen(${r.int(9)})`])();
        return `${pad}for (let j = 0; j < ${r.of([20, 60])}; j++) { try { ${e()}; } catch (e) { log(e); } try { ${e()}; } catch (e) { log(e); } }\n`;
      }
      case 119: case 120: { // `arguments` that go elsewhere
        // (a.length: where a parameter got nothing, Object.getOwnPropertyNames in Node does not tell of an element that was defined there)
        const e = () => r.of([() => 'keep.push(a)', () => 'log(a)', () => 'log(a.length)', () => `log(a[${r.of(['0', '1', '5', '-1', 'k & 3', '"0"', '"length"', '"callee"'])}])`, () => 'for (let i = 0; i < a.length; i++) t += String(a[i])', () => 'for (const v of a) t += String(v)', () => 'a[1] = "set"', () => 'a.length = 1', () => 'log(Object.getOwnPropertyNames(a))', () => 'log([...a].length)', () => 'log(typeof a.callee)', () => 'a.extra = k', () => 'log(Array.prototype.slice.call(a, 1))', () => `log(Array.prototype.slice.call(a${r.of(['', ', 0', ', 1', ', 2', ', k & 3', ', -1', ', 0, 2'])}))`, () => 'log(Array.from(a))', () => 'log([...a, k])', () => 'keep.push(Array.from(a), Array.prototype.slice.call(a))', () => 'a.length = 5', () => 'if (a.length) Object.defineProperty(a, 0, { get() { return k; }, configurable: true })', () => 'a[Symbol.iterator] = function* () { yield k; }', () => 'log(small.apply(null, a))', () => 'delete a[0]', () => 'if (k === 3) return a'])();
        return `${pad}{ const keep = []; const f = function (${r.of([') {', ') { "use strict";', 'p) {', 'p) { "use strict";', 'p, q = 2) {', '...p) {'])} const a = arguments; let t = ''; ${e()}; ${e()}; ${e()}; return t; }; for (let k = 0; k < ${r.of([8, 40])}; k++) { try { log(k % 7 === 6 ? f() : k % 5 === 4 ? f(k, x, s, 4, 5) : f(k, x)); } catch (e) { log(e.name ?? e); } } log(keep.length + String(keep.at(-1)?.[0])); }\n`;
      }
      case 121: case 122: { // arrays that grow by assignments, or were made with holes
        // (V8 leaves the length of an empty array writable that is frozen after `preventExtensions`, against the specification)
        const at = () => r.of(['j', 'j', 'm.length', 'j + 1', 'j * 3 % 8', 'm.length - 1', '40 - j', 'j & 3']), e = () => r.of([() => `m[${at()}] = ${r.of(['j', 'x', 's', 'j * 0.5', '[j]', 'undefined'])}`, () => `log(m[${at()}])`, () => `log(m.length)`, () => `z = m[${at()}]`, () => `m[${at()}]++`, () => `m.push(j)`, () => `if (j === 9) m.length = 4`, () => `m.length = ${r.of(['0', '2', 'j % 5', 'm.length', 'm.length - 1', 'z', '1.5'])}`, () => `z = m.length = ${r.int(4)}`, () => `if (j === 12 && Object.isExtensible(m)) Object.${r.of(['freeze', 'preventExtensions'])}(m)`, () => `if (j === 15) Object.defineProperty(m, "length", { writable: false })`, () => `m.${r.of(['tag', 'more'])} = j`, () => `delete m.tag`, () => `if (j === 11) Object.defineProperty(m, ${r.int(9)}, { get() { return "got"; }, configurable: true })`])();
        return `${pad}{ let m = ${r.of(['new Array(8)', 'new Array(j0)', '[]', 'new Array()', 'new Array(3.5 - 0.5)', '[1, , 3]', 'new Array(100)', 'Object.create([])'])};${r.chance(0.4) ? ` m.names = [x]; m.tag = 1;${r.chance(0.2) ? ' for (let j = 0; j < 40; j++) m["n" + j] = j;' : ''}` : ''} for (let j = 0; j < ${r.of([10, 40])}; j++) { try { ${e()}; ${e()}; ${e()}; } catch (e) { log(e.name ?? e); }${r.chance(0.4) ? ` if (j % 8 === 7) { log(m); m = new Array(j & ${r.of([3, 15])}); }` : ''} } log(m); log(Object.keys(m)); }\n`.replace('j0', String(r.int(20)));
      }
      case 123: case 124: { // names that are put together
        const k = () => r.of(['"k" + (j & 7)', 's.slice(0, 3)', '`${j & 3}`', '"K1".toLowerCase()', '"x-" + "abc".slice(j & 1)', '["a", "b"].join("-")', '"got"', '"__pro" + "to__"', '"len" + "gth"', '"kä" + j % 3', '"a".repeat(70)']), w = () => r.of(['bag', 'bag', 'bare', 'SEEN[j % 9]', 'NUMS', 'box']), e = () => r.of([() => `${w()}[${k()}] = j`, () => `log(${w()}[${k()}])`, () => `z = ${w()}[${k()}]`, () => `if (${k()} in ${w()}) c++`, () => `delete bag[${k()}]`, () => `bare[${k()}] ??= x`, () => `if (j % 11 === 10) gc()`, () => `bag[${k()}] = (bag[${k()}] || 0) + 1`])();
        return `${pad}{ const bag = {}, bare = { __proto__: null }; for (let j = 0; j < ${r.of([12, 50])}; j++) { try { ${e()}; ${e()}; ${e()}; } catch (e) { log(e.name ?? e); } } log(Object.keys(bag)); log(Object.entries(bare)); }\n`;
      }
      case 125: case 126: { // super, from methods, getters, statics, arrows and literals
        const w = () => r.of(['UPS[j % 5]', 'UPS[j % 5]', 'UPS[j & 1]', 'UPS[0]', 'Up2']), p = () => r.of(['name1', 'got', 'none', 'viaArrow()', 'both(j)', 'sets(j)', 'here()', 'keyed("got")', 'stat?.(j)']);
        const e = () => r.of([() => `log(${w()}.${p()})`, () => `z = ${w()}.${p()}`, () => `if (${w()}.${p()}) c++`, () => `if (j === ${r.int(30)}) Object.setPrototypeOf(${r.of(['Up2.prototype', 'UPS[4]'])}, ${r.of(['Up0.prototype', 'Up1.prototype', '{ name1: "swapped", both(v) { return v; } }', 'null'])})`, () => `if (j === ${r.int(30)}) Up1.prototype.name1 = j`, () => `if (j === ${r.int(30)}) delete Up1.prototype.both`])();
        return `${pad}for (let j = 0; j < ${r.of([12, 40])}; j++) { try { ${e()}; ${e()}; } catch (e) { log(e.name ?? e); } }\n`;
      }
      case 127: case 128: { // values of types that change, in every operator
        const v = () => r.of(['MIXED[j % 11]', 'MIXED[j % 11]', 'MIXED[j % 3]', 'MIXED[(j * 7) % 11]', 'MIXED[10 - j % 11]', 'j', 's']), op = () => r.of([...ARITH, ...COMPARE]);
        const e = () => r.of([() => `z = ${v()} ${op()} ${v()}`, () => `z = +${v()}`, () => `z = -${v()}`, () => `z = ~${v()}`, () => `{ let m = ${v()}; m++; z = m; }`, () => `{ let m = ${v()}; z = m-- - 1; }`, () => 'z = `<${' + v() + '}|${' + v() + '}>`', () => `{ const { length } = ${v()}; z = length; }`, () => `z = ${v()} instanceof ${r.of(['Object', 'Array', 'Up1', 'String'])}`, () => `z = typeof ${v()}`, () => `{ let t = ""; t += ${v()}; t += ${v()}; z = t; }`])();
        return `${pad}for (let j = 0; j < ${r.of([12, 50])}; j++) { try { ${e()}; log(typeof z === "bigint" ? String(z) : z); ${e()}; log(z); } catch (e) { log(e.name ?? e); } }\n`;
      }
      case 129: case 130: { // o[k] op= v, with keys and objects of any kind
        const w = () => r.of(['bag', 'list', 'bag', 'MIXED[j % 11]', 'NUMS', 'held', '(log("o"), bag)']), k = () => r.of(['j & 3', '"k" + (j & 1)', 'KEYED[j % 6]', 'KEYED[j % 6]', '"n"', 'j * 0.5', '(log("k"), "n")', '{ toString() { return "obj"; } }']);
        const e = () => r.of([() => `z = ${w()}[${k()}]++`, () => `--${w()}[${k()}]`, () => `${w()}[${k()}] ${r.of(['+', '-', '*', '|', '??', '||', '&&'])}= ${r.of(['j', '"s"', '1', 'MIXED[j % 11]'])}`, () => `log(${w()}[${k()}])`])();
        return `${pad}{ const bag = { n: 1, k0: 0 }, list = [1, 2, , 4], held = { __proto__: { n: 5, get k1() { return 7; }, set k1(v) { log(v); } } }; for (let j = 0; j < ${r.of([12, 40])}; j++) { try { ${e()}; ${e()}; } catch (e) { log(e.name ?? e); } } log(bag); log(list); log(Object.entries(held)); }\n`;
      }
      case 131: case 132: { // looking for text in text
        const h = () => r.of(['TEXTS[j % 12]', 'TEXTS[j % 12]', 'TEXTS[j & 3]', 's', 's + j', 'TEXTS[j % 12].slice(1)', 'KEYED[j % 6]']), n = () => r.of(['"b"', '"ab"', '""', 'TEXTS[(j * 5) % 12]', 's', '"\\u00e9"', 'j', '" "', 'TEXTS[j % 12]', 'undefined', '/b/']);
        const e = () => r.of([() => `log(${h()}.${r.of(['indexOf', 'includes', 'startsWith', 'endsWith', 'lastIndexOf'])}(${n()}${r.chance(0.15) ? ', j & 3' : ''}))`, () => `log(${h()}.${r.of(['trim', 'trimStart', 'trimEnd'])}())`, () => `log(String(${r.of([h(), n(), 'MIXED[j % 11]'])}))`, () => `if (${h()}.indexOf(${n()}) ${r.of(['!== -1', '>= 0', '=== 0'])}) c++`, () => `z = ${h()}.trim().toLowerCase() === ${h()}`])();
        return `${pad}for (let j = 0; j < ${r.of([12, 40])}; j++) { try { ${e()}; ${e()}; ${e()}; } catch (e) { log(e.name ?? e); } }\n`;
      }
      case 135: { // where the bytes of typed arrays are
        const h = () => r.of(['VIEWS[j % 8]', 'VIEWS[j % 8]', 'VIEWS[1]', 'VIEWS[j & 1]', 'VIEWS[10 - (j % 11)]']), p = () => r.of(['byteLength', 'byteOffset', 'length', 'buffer.byteLength', 'buffer === VIEWS[j % 8].buffer']);
        return `${pad}for (let j = 0; j < ${r.of([12, 40])}; j++) { try { log(${h()}.${p()}, ${h()}.${p()}); const v = ${h()}; z = new Uint8Array(v.buffer, v.byteOffset, v.byteLength); log(z.length, z.byteOffset, z.byteLength + ${r.of(['j', 'v.byteOffset', 'v.length'])}); } catch (e) { log(e.name ?? e); } }\n`;
      }
      case 136: case 137: case 138: { // operands that come from properties, for instructions that are given up now and then, among many values that are in use
        const m = () => r.of(['WORKS[at]', 'w', 'w', 'w']), few = r.of([2, 3, 4]), some = ['k', 'p', 't', 'g'].slice(0, 1 + r.int(4));
        const e = () => r.of([() => `z = Reflect.apply(${m()}.run, w, ${m()}.args)`, () => `z = ${m()}.run.apply(w, ${m()}.args)`, () => `z = ${m()}.run(...w.args)`, () => `z = (0, w.run).call(w, ...${m()}.args)`,
          () => `z = new Array(${m()}.size).length`, () => `z = ${m()}.text.${r.of(['trim', 'trimStart', 'trimEnd', 'toLowerCase'])}()`, () => `z = ${m()}.size * ${r.of(['0', '-3', '7'])}`, () => `z = ${m()}.text.indexOf(${m()}.find)`,
          () => `z = String(${m()}.text)`, () => `z = ${m()}.list[${m()}.size & 3]`, () => `${m()}.list[${m()}.size & 7] = j`, () => `z = ${m()}.text[${m()}.size]`])();
        return `${pad}if (works++ < 300) { let k = 1, p = 2.5, t = "t", g = w0; for (let j = 0; j < ${r.of([30, 80])}; j++) { const at = j < ${r.of([10, 25, 60])} ? j % ${few} : j % 9, w = WORKS[at]; try { ${e()}; log(z); ${e()}; log(z); } catch (e) { log(e.name ?? e); } ${some.map((v) => ({ k: 'k = (k + 3) & 15;', p: 'p += 0.5;', t: 't = w.text;', g: 'g = w;' })[v]).join(' ')} if (j % 9 === 8) log(${some.map((v) => (v === 'g' ? 'g.k' : v)).join(' + "," + ')}); } }\n`;
      }
      case 143: case 144: { // lists that grow by copies in a loop, from beginnings and to lengths that change
        const list = (n) => `[${Array.from({ length: n }, () => r.of(['m', 'i', 'x', 's', '1.5', 'null', 'own[0]'])).join(', ')}]`, i = this.names++;
        const from = () => r.of([() => list(r.int(5)).replaceAll('i', 'm'), () => list(r.int(4)).replaceAll('i', 'm'), () => 'own', () => '[...own]']);
        const more = () => r.of([() => '[...l, i]', () => '[...l, own[i]]', () => '[...l, arguments[i]]', () => '[i, ...l]', () => `[...l, ${list(1 + r.int(3)).slice(1, -1)}]`, () => '[...l, ...own]', () => '[...l]'])();
        const start = r.chance(0.5) ? from()() : `m ${r.of(['> 3', '& 1', '% 3 === 0'])} ? ${from()()} : ${from()()}`, step = r.chance(0.7) ? `l = ${more()};` : `if (i ${r.of(['& 1', '> 2', '=== n - 1'])}) l = ${more()}; else l = ${more()};`;
        return `${pad}{ const grow${i} = function (n, m, ...own) { let l = ${start}; for (let i = ${r.int(4)}; i < n; i++) { ${step} if (l.length > 40) break; } return l; }, all = []; for (let j = 0; j < ${r.of([30, 90])}; j++) { const l = grow${i}(j < ${r.of([10, 40])} ? ${r.int(6)} : j % ${2 + r.int(6)}, j ${r.of(['', '& 3', '>> 4'])}, ${r.of(['x', 'x, j', 'j, s, null', '1, 2, 3, j', '...LISTS[1]'])}); all.push(l.map((v) => typeof v === "object" ? 0 : String(v)).join()); } log(all.join(" ")); }\n`;
      }
      case 133: case 134: { // constants of scopes that nothing is around
        const o = () => r.of(['OWNS[j % 5]', 'OWNS[j % 5]', 'OWNS[1]', 'OWNS[j & 1]', 'OWN(j)']), m = () => r.of(['get', 'text', 'call', 'late', 'turn', 'loop', 'inner', 'count', 'make', 'name', 'tick']);
        const e = () => r.chance(0.2) ? `log(adders[${r.of(['j % 9', '1', 'j & 3'])}](${r.of(['j', 'x', 's'])}))` : `log(${o()}.${m()}(${r.of(['j', 'j', 'x', '7'])}))`;
        return `${pad}for (let j = 0; j < ${r.of([12, 40])}; j++) { try { ${e()}; ${e()}; ${e()}; } catch (e) { log(e.name ?? e); } }\n`;
      }
      case 105: case 106: case 107: { // async functions: what they say comes at the end of the program
        const w = () => r.of(['x', 'j', 'null', 'Promise.resolve(j)', 'Promise.reject(new RangeError("no"))', '(async () => j * 2)()', '(async () => { await 0; return s; })()', '(async () => { throw j; })()', '{ then(f) { f(j); } }', '{ then(f, g) { g(j); } }', '{ get then() { throw 5; } }', 'Promise.all([j, Promise.resolve(2)])', 'new Promise((f) => f(j))', 'timed("t")', 'gate', 'o']);
        const step = () => r.of([() => `note(await ${w()});`, () => `a += await ${w()};`, () => `if (j === ${r.int(4)}) ${r.of(['break', 'continue', 'throw j', 'return a', 'await null'])};`, () => `for await (const v of ${r.of(['[1, Promise.resolve(2)]', 'ticks(3)', 'gen(3)'])}) { note(v); ${r.of(['', 'if (v === 1) break;', 'await v;'])} }`, () => `try { await ${w()}; } finally { note(j); }`, () => `if (j === 1) gc();`, () => `a = small(a, await ${w()});`])();
        const run = r.of([() => `job(x).then(note, note)`, () => `job(1); job("a").catch(note)`, () => `Promise.${r.of(['all', 'allSettled', 'race', 'any'])}([job(1), job(2), x]).then(note, note)`, () => `job(0).finally(() => note("last")).catch(note).then((v) => note(v)).then(null, note)`])();
        return `${pad}if (jobs++ < 25) { const job = ${r.of(['async (n) =>', 'async function (n)'])} { let a = n; try { for (let j = 0; j < ${r.of([2, 3, 12])}; j++) { ${step()} ${step()} } } ${r.of(['catch (e) { note(e); a = 3; }', 'finally { note(a); }', 'catch (e) { note(await e); throw 1; }'])} return ${r.of(['a', '[a, n]', 'Promise.resolve(a)', 'await a'])}; }; ${run}.catch(note); }\n`;
      }
      case 108: case 109: { // functions that are made, used and dropped, with collections in between
        const body = r.of(['let t = 0; for (let i = 0; i < 40; i++) t += a * i + N; return t;', 'const o = { a, b: N }; for (let i = 0; i < 30; i++) o.a += i; return o;', 'return [a, N].map((v) => v + 1);', 'return a > 0 ? small(a, N) : N;']);
        const slow = r.of(['let t = 0; for (let i = 0; i < 20; i++) { t += i; if (i % 6 === N % 6) t += await a; } note(t);', 'for (let i = 0; i < 4; i++) { try { note(await a); await null; } catch (e) { note(e); } }', 'for await (const v of ticks(4)) note(v + N);']);
        return r.chance(0.5) ? `${pad}for (let j = 0; j < ${r.of([3, 12])}; j++) { const f = new Function('small', 'a', ${JSON.stringify(body)}.replaceAll('N', j)); for (let k = 0; k < 12; k++) z = f(small, k); log(z); if (j % 3 === 2) gc(); }\n`
          : `${pad}if (jobs++ < 25) { for (let j = 0; j < 3; j++) { const f = (0, eval)('(async (a) => { ' + ${JSON.stringify(slow)}.replaceAll('N', j) + ' })'); f(${r.of(['j', 'Promise.resolve(x)', 'timed(5)', 'gate'])}).catch(note); } ${r.of(['gc();', 'setTimeout(gc);', 'queueMicrotask(gc);'])} }\n`;
      }
      case 139: case 140: case 141: case 142: { // long strings that are joined in all orders, and read now and then
        const a = () => `t[${r.of(['j & 3', '(j + 1) & 3', 'j % 5', 'j % 6', '0', '1', '2', 'j & 1'])}]`, k = () => r.of(['j', 'j * 7', 'j * 41 % 900', '511', '-1', '0', '1024 - j']);
        const bit = () => r.of(['"x"', 'j', '"\\ud83d"', '"\\ude00"', '"<p>"', '", "', '"\\u00e9"', 'piece(127, j)', 'piece(128, 1)', 'piece(40, 2)', 'piece(600, j)', 's', 'x', 'null']);
        // (names of the program, texts that are made, and what is none)
        const word = () => r.of(['(j & 1 ? "x" : "ab")', '["x", "ab", "", "<p>", "9"][j % 5]', 'String(j % 10)', '"xab".slice(j & 1, 1 + j % 3)', '"ab!".slice(0, -1)', '["<p", "x", "a"][j % 3] + (j % 3 === 0 ? ">" : j % 3 === 1 ? "" : "b")', '["x", "a b", "9 "][j % 3].split(" ").join("")', 'a', 'x', 'null', '"" + x']).replace(/^a$/, a);
        const join = () => r.of([() => `${a()} = ${a()} + ${a()}`, () => `${a()} += ${a()}`, () => `${a()} += ${bit()}`, () => `${a()} += ${bit()}`, () => `${a()} = ${bit()} + ${a()}`, () => `${a()} = ${bit()} + ${a()} + ${bit()}`, () => `${a()} = "<b>" + ${a()} + ${a()} + "</b>"`,
          () => `${a()} = \`\${${bit()}}\${${a()}}-\${${a()}}\``, () => `{ const u = ${a()}; ${a()} = u + u; }`, () => `held.v = (held.v ?? "") + ${bit()}`, () => `held.v += ${a()}`, () => `${a()} = held.v + ${bit()}`, () => `for (let n = 0; n < ${r.of([3, 9, 20])}; n++) ${a()} += ${bit()}`,
          () => `for (let n = 0; n < 12; n++) ${a()} = ${bit()} + ${a()}`, () => `{ const u = ${a()}, v = u + "1", w = u + "2"; log(v); log(w + v); }`, () => `${a()} = ${a()}.concat(${a()}, ${bit()})`, () => `${a()} = [${a()}, ${bit()}].join(${a()}.slice(0, 2))`])();
        const read = () => r.of([() => `log(${a()}.charCodeAt(${k()}))`, () => `log(${a()}[${k()}])`, () => `log(${a()}.length)`, () => `log(${a()} === ${a()})`, () => `log(${a()} < ${a()})`, () => `log(${a()} == held.v)`, () => `bag[${a()}] = j`, () => `log(bag[${a()}])`, () => `log(${a()} in bag)`, () => `m.set(${a()}, j)`,
          () => `log(m.get(${a()}))`, () => `log(m.has(${a()} + ${a()}))`, () => `log(JSON.parse(JSON.stringify([${a()}, held]))[0])`, () => `log(${a()}.replace(${r.of(['/a+b/g', '/[^a-z]/', '"x"', '/(.)\\1/g', '/$/'])}, ${r.of(['"-"', '"$&$&"', '(q) => q + q'])}))`, () => `log(${a()}.split(${r.of(['"x"', '"b"', '/b/', '", "'])}).length)`,
          () => `log(/b(c+)d/.exec(${a()})?.index)`, () => `log(${a()}.indexOf(${bit()}))`, () => `log(${a()}.endsWith(${a()}))`, () => `log(${a()}.${r.of(['toUpperCase', 'trim', 'toLowerCase', 'trimEnd', 'toWellFormed'])}())`, () => `log(JSON.stringify(${a()}))`, () => `log(JSON.stringify(${a()} + ${bit()}))`, () => `log([...${a()}].length)`, () => `log(${a()}.codePointAt(${k()}))`, () => `log(${a()}.slice(${k()}, ${k()}))`,
          () => `${a()} = ${a()}.slice(${r.of(['1', '-600', '0, 700', 'j'])})`, () => `log(Number(${a()}))`, () => `log(parseInt(${a()}))`, () => `log(new Error(${a()}).message)`, () => `log(Symbol(${a()}).description)`, () => `log(structuredClone({ v: ${a()} }).v)`, () => `log(Buffer.from(${a()}).length)`, () => `log(${a()} ? 1 : 0)`,
          () => `log(encodeURIComponent(${a()}.toWellFormed()).length)`, () => `if (j % 9 === 8) gc()`, () => `log(isNaN(${a()}))`, () => `log([${a()}, ${a()}, ${a()}].sort()[1])`, () => `switch (${a()}) { case ${a()}: log("same"); break; case held.v: log("held"); }`,
          () => `{ let u = ${word()}; log(u === "ab" ? 1 : u === "x" ? 2 : u ${r.of(['===', '!==', '=='])} "<p>" ? 3 : 4); ${r.of(['', `u = ${word()}; `, `if (u === "x") u = ${word()}; `])}switch (u) { case "x": log(5); break; case "ab": case "9": log(6); ${r.of(['', 'break; '])}case ${word()}: log(7); break; case "": case null: log(8); } }`])();
        const some = () => (r.chance(0.6) ? join() : read());
        return `${pad}{ const t = [${[0, 1, 2, 3, 4, 5].map(() => r.of(['""', '"ab"', 'piece(500, 1)', 'piece(511, 2)', 'piece(512, 3)', 'piece(1024, 4)', 'piece(1025, 5)', 'piece(4096, 6)', 'piece(4097, 7)', 'piece(300, 0) + piece(300, 1)', '"a".repeat(700)'])).join(', ')}], held = {}, bag = {}, m = new Map(); for (let j = 0; j < ${r.of([8, 8, 12, 20, 60])}; j++) { try { ${some()}; ${some()}; ${some()}; ${some()}; } catch (e) { log(e); } for (let n = 0; n < 6; n++) if (t[n].length > 5000) t[n] = t[n].slice(n, 600); if (held.v?.length > 5000) held.v = ""; } log(t); log(held); log(Object.keys(bag)); }\n`;
      }
      case 145: case 146: { // lists made of others, of all lengths; what is done to the new one must not show in the old ones
        const n = () => r.of([0, 1, 2, 3, 4, 5, 7, 8, 9, 12, 20, 60, 126, 127, 128, 129, 300]), at = () => r.of(['0', '1', '-1', '-3', 'j', '-j', '3', '2.5', 'undefined', 'x', '1e9', 'A.length - 1']);
        const l = () => r.of(['A', 'A', 'A', 'B', 'B', 't', 't', 'arr', '[]', '[1]', '[x, , 2]', '[y, "b", null]']);
        const any = () => r.of([l, l, l, () => 'st', () => 'mp', () => 'S', () => 'S', () => 'P', () => 'S.values()', () => 'S.entries()', () => 'P.keys()', () => 'P.values()', () => 'P', () => 'A.entries()', () => 'A.keys()', () => 's', () => 'ta', () => 'gen(3)', () => 'new L([1, j, 3])'])();
        const make = () => r.of([() => `[...${any()}]`, () => `[...${any()}]`, () => `[...${any()}, ...${any()}]`, () => `[x, ...${any()}]`, () => `[...${any()}, j, "e"]`, () => `[x, j, ...${any()}, ...${any()}, 1]`, () => `${l()}.slice()`, () => `${l()}.slice(${at()})`, () => `${l()}.slice(${at()}, ${at()})`,
          () => `${l()}.concat(${l()})`, () => `[].concat(${l()})`, () => `${l()}.concat(${this.any()})`, () => `${l()}.concat(${l()}, ${r.of([l(), 'j', 'st'])})`, () => `Array.from(${any()})`, () => `Array.of(...${l()})`, () => `((a, ...r) => r)(...${any()})`, () => `(([, ...r]) => r)(${any()})`, () => `(([a, b, ...r]) => { r.push(a); return r; })(${l()})`,
          ...[1, 2].map(() => () => `(() => { const u = ${l()}.slice(${r.int(3)}), w = ${l()}; ${r.of(['', '', '', 'if (j === 40) Object.freeze(u); ', 'if (j % 11 === 5) Object.freeze(w); ', 'if (j === 60) w.length += 2; '])}try { ${r.of(['u.push.apply(u, w)', 'Array.prototype.push.apply(u, w)', 'Reflect.apply(u.push, u, w)', 's += u.length + u.push.apply(u, w)', 'u.push.apply(u, u)'])}; } catch (e) { u = null; } return u; })()`.replace('const u', 'let u').replace(', w =', '; const w =')), () => `${l()}.map((v, i) => ${r.of(['i', 'v', '[v]', '({ v })', 'i & 1 ? v : i / 2'])})`, () => `${l()}.filter((v, i) => i % 3 ${r.of(['===', '!=='])} 1)`, () => `[${l()}, j, ${l()}].flat()`, () => `${l()}.flatMap((v, i) => ${r.of(['[v, j]', '[v]', '[]', 'v', 'i', '{ i }', 'B', '[v, , j]', '[[v], j]', 'i & 1 ? [v] : []', 'i % 3 ? v : [i, v]', 'i === 2 ? new Proxy([v, 1], {}) : [i]', 'i === 3 ? new Uint8Array(2) : "t"'])})`, () => `(() => { const u = ${l()}.slice(), w = u.splice(${at()}${r.of(['', ', 1', ', 1', ', 2', ', j'])}); ${r.of(['u.push(...w)', 'u.push.apply(u, w)', 'Array.prototype.push.apply(u, w)', 'Reflect.apply(u.push, u, w)'])}; return ${r.of(['u', 'w'])}; })()`, () => `(() => { const u = ${l()}.slice(); u.splice(${at()}${r.of(['', ', 1', ', 1', ', 2', ', j'])}); return u; })()`, () => `${l()}.toReversed()`, () => `${l()}.toSpliced(${at()}, 1, "in", j)`, () => `A.with(0, j)`,
          () => `[...${l()}].reverse()`, () => `[...${l()}].sort()`, () => `${l()}.filter((v) => typeof v === "number").sort((a, b) => b - a)`, () => `(() => { const u = ${l()}.slice(); u.splice(${at()}, 2, ${r.of(['', '7', '7, 8, 9'])}); return u; })()`, () => `(() => { const u = [...${l()}]; u.unshift(j, "u"); return u; })()`,
          () => `Object.entries(Object.assign({}, o, ${r.of(['q', '{ p: j, n1: 1 }', 'null', 'inst', '{ a: 1, b: 2, c: j, d: 4 }'])}))`, () => `Object.values(Object.assign({ p: 0, z: j }, ${r.of(['o', 'q', '{ z: 1, p: 2 }'])}, { z: x }))`, () => `[...new Set(${any()})]`, () => `[...new Map(${l()}.map((v, i) => [i % 7, v]))]`, () => `[...new Map(P)].flat()`,
          () => `${r.of(['"a,b,,c"', 's', '"h\\u00e9\\u4e00llo"', 'A.join()'])}.split(${r.of(['","', '""', '"l"', '", "', '"\\u4e00"'])})`])();
        const odd = r.chance(0.2) ? r.of(['A.name = 1', 'A.length = 2', 'delete A[1]', 'A.constructor = { [Symbol.species]: function () { return { length: 0 }; } }', 'A[Symbol.isConcatSpreadable] = false', 'B[Symbol.iterator] = function* () { yield 1; yield 2; }', 'A = new L(1, 2, 3, 4)', 'A = Object.freeze([1, 2, 3, 4, 5])', 'S.delete(0)', 'P.clear()']) : '';
        const use = r.of(['t.push(j)', 't[0] = "w"', 't.length = 1', 't.push(1, 2, 3)', 't.pop()', 't.splice(1, 1)', 't.splice(j % 4, 1)', 't.name = j', 'B = t', 'keep = t', '']);
        return `${pad}if (TURN) { class L extends Array {} let A = Array.from({ length: ${n()} }, (_, i) => ${r.of(['i', 'i % 5 ? i : x', 'i & 1 ? "k" + i : { i }', 'i / 4'])}), B = Array.from({ length: ${n()} }, (_, i) => i * 2), t = [1, 2]; const S = new Set(A), P = new Map(B.map((v) => [v, "v" + v])); for (let j = 0; j < ${r.of([6, 12, 12, 40, 150])}; j++) { ${odd ? `if (j === ${r.of([3, 9, 30])}) { ${odd}; } ` : ''}try { t = ${make()}; ${use}; if (t.length > 400) t = []; ${r.chance(0.3) ? `t = ${make()}; ` : ''}if (j % 7 === 5) log([t.length, t.at(-1), t[0], t.slice(1, 6), A.length, A[0], B.length, B.at(-1)]); } catch (e) { log(e); } } log(t.slice(0, 40)); }\n`;
      }
      case 147: case 148: case 149: { // small built-in functions with what they mostly get and what is odd, now and then after one of them became another
        const n = () => r.of(['0', '1', '-1', '2', '-2', 'j', '-j', '9', '-9', '1.5', 'x', 'y', 'undefined', '"1"', 'NaN', '2 ** 32', '-0', 'null']);
        const v = () => r.of(['x', 'y', 'z', 's', 'o', 'arr', 'ta', 'j', 'j / 2', '"k" + j', 'null', 'undefined', 'true', '3n', 'inst', 'inc', 'KS[j & 3]', 'j & 1 ? j : "t"', 'j % 3 ? o : j']);
        const w = () => r.of(['w', 'w', 'w', 'arr', '[1, , 3]', '[]', '[x, "b", 2.5, y]', 'Object.freeze([1, 2])', 'ta', 'new Array(5)']);
        const t = () => r.of(['s', '"hello world"', '"ab/cd/ef/"', '"a\\ud83d\\ude00b"', '("K" + j)', '("x".repeat(j * 7) + "end")', '("-" + "abcdefghij".repeat(9)).slice(1, 80)', '""']), f = () => r.of(['"o"', '"/"', '"ab"', '""', '"end"', '"zz"', '"\\ude00"', 's', 'x', '"k"']);
        const x = () => r.of(['/o/', '/[a-f]+/g', '/(\\w)(x)?/g', '/^h(?<rest>.*)$/', '/\\//y', '/x*/g', '/(?:)/gu', 'kx']), of = r.of(['Map', 'Map', 'WeakMap']), key = () => r.of(['"a"', '"k" + j', 'j', 'x', 'o', '-0', 'NaN', 'KS[1]', 'undefined']);
        const e = () => r.of([() => `${w()}.at(${n()})`, () => `${w()}.at(${n()})`, () => `${t()}.at(${n()})`, () => `${t()}.${r.of(['indexOf', 'lastIndexOf', 'includes', 'startsWith', 'endsWith'])}(${f()}${r.of(['', `, ${n()}`, `, ${n()}`])})`, () => `${t()}.${r.of(['charCodeAt', 'codePointAt', 'charAt'])}(${n()})`,
          () => `typeof ${v()}`, () => `Math.${r.of(['max', 'min'])}(${r.of([v, n])()}, ${n()}${r.of(['', ', j', `, ${n()}`, ', j, 3'])})`, () => `Math.${r.of(['sign', 'clz32', 'cbrt', 'trunc'])}(${r.of([v, n])()})`, () => `(() => { const u = [...${w()}], k = u.unshift(${v()}); return [k, u.length, u[0], u[1]]; })()`, () => `(w.length > 60 ? w.splice(9) : w).unshift(${v()})`,
          () => `(() => { const m = new ${of}(); m.set(${key()}, j); return [m.get(${key()}), m.has(${key()}), m.size]; })()`, () => `(() => { const m = new Set(); m.add(${key()}).add(${key()}); return [m.size, m.has(${key()}), m.delete(${key()}), ...m]; })()`,
          () => `(globalThis.shared${r.int(3)} = ${v()})`, () => `(globalThis.shared${r.int(3)}++, globalThis.shared${r.int(3)})`, () => `(w2[${key()}] = ${v()}, w2[${key()}])`, () => `(${t()}.${r.of(['none', 'length', 'p'])} ?? ${r.of(['(5)', 'true', 's'])}.none)`, () => `parseFloat(${r.of(['"12.5px"', '" -.5e3"', '"1e"', '"Infinityx"', '"" + x / 4', '"0x1f"', '"123456789012345678.5"', t()])})`, () => `Number(${r.of(['"12.25"', '"-0"', '"."', '"5."', '"1_0"', '" 7 "', '"0.000001"', '"" + j / 8'])})`,
          () => `${x()}.test(${t()})`, () => `${x()}.exec(${t()})`, () => `${t()}.match(${x()})`, () => `[...${t()}.matchAll(${x()})].map((m) => [m.index, ...m])`, () => `${t()}.replace(${x()}, ${r.of(['"<$&$1>"', '(m, a) => a + m.length', 'j'])})`, () => `${t()}.split(${x()})`, () => `${t()}.search(${x()})`,
          () => `${r.of(['Object', 'Map'])}.groupBy(${w()}, ${r.of(['(v, i) => i & 1', '(v) => typeof v', '(v) => v', '(v, i) => { if (i === 2) throw x; return "g"; }'])})`, () => `${w()}.${r.of(['toSorted', 'slice().sort'])}(${r.of(['(a, b) => a - b', '(a, b) => a > b', '(a, b) => { if (b === 3) throw y; return b - a; }', '', '(a, b) => (a & 1) - (b & 1)'])})`, () => `[${v()}, ${w()}, [${w()}, x / 4]].join(${r.of(['', '"-"', '""', 'j'])})`.replace(/KS\[[^\]]*\]/g, '1')])();
        const other = r.chance(0.25) ? r.of(['Array.prototype.at', 'Array.prototype.unshift', 'String.prototype.indexOf', 'Math.max', 'Map.prototype.get', 'Set.prototype.add', 'RegExp.prototype.exec', 'Array.prototype.toSorted']) : '';
        const [head, tail] = other ? [`const was = ${other}; `, ` finally { ${other} = was; }`] : ['', ''];
        const change = other ? `if (j === ${r.of([5, 12, 40])}) ${other} = ${r.of(['function (...all) { c++; return was.apply(this, all); }', '() => null'])}; ` : '';
        return `${pad}{ const w = [1, 2, "c", x], w2 = {}, kx = /${r.of(['o', 'a(b)?', '[^a-z]'])}/${r.of(['', 'g', 'y'])}; ${head}try { for (let j = 0; j < ${r.of([3, 12, 60])}; j++) { ${change}try { log(${e()}); z = ${e()}; if (${e()}) c++; log(z); } catch (e) { log(e); } } }${tail || ' finally { log(w, w2); }'} }\n`;
      }
      case 150: case 151: { // classes made anew, which share their code but neither prototype nor shape, and what changes them on the way
        const v = () => r.of(['j', 'x', 'y', 'null', '{ j }', 's', '[j]']), args = () => r.of(['j', 'j, x', '...[j, y]', '...l', '...[j, , 3]', '...l, 1', '', 'j, 1, 2, 3']);
        const own = r.of(['', '', 'e = 1; ', '#p = 2; get p() { return this.#p; } ', 'e = 1; f = 2; g = 3; h = 4; ', 'static s = 1; ', '#q = 0; bump() { return ++this.#q; } ', '#own() { return this.k; } bump() { return this.#own(); } ', 'e = 1; get #own() { return this.k; } #far(n) { return n; } bump() { return this.#far(this.#own); } ']), more = r.of(['', '', 'if (k === 5) return { k }; ', 'this.z = helper(1, 2); ', 'this.a1 = k; this.a2 = 1; this.a3 = 2; ', 'Object.seal(this); ', 'this.b = [k]; Object.freeze(this); ', 'if (d) Object.preventExtensions(this); ']);
        const first = r.of([`class M { ${own}constructor(k, d) { this.k = k; this.d = d; ${more}} m() { return this.k; } }`, `function M(k, d) { this.k = k; this.d = d; ${more}} M.prototype.m = function () { return this.d; };`, `const M = ((B) => class extends B { ${own}m() { return this.size; } })(${r.of(['Map', 'Object', 'Base', 'Array'])});`]);
        const second = r.of(['const N = M;', 'class N extends M {}', `class N extends M { ${own}get twice() { return this.k * 2; } }`, `class N extends M { constructor(...a) { super(${r.of(['...a', '...a, 7', 'a[0], a[1]', '1'])}); this.late = new.target === N; } m() { return super.m?.(); } }`, 'class N extends M { constructor(k) { const f = () => super(k, 2); f(); } }']);
        const odd = r.chance(0.35) ? `if (j === ${r.of([3, 11, 25])}${r.of(['', ' && i > 5'])}) { ${r.of(['M.prototype.k2 = j', 'Object.defineProperty(M.prototype, "d", { set(v) { c++; }, get: () => "d", configurable: true })', 'Object.defineProperty(N.prototype, "k", { value: 1, writable: false })', 'Object.setPrototypeOf(N, Base)', 'Object.setPrototypeOf(N.prototype, { m: () => "other" })', 'M.prototype = { m: () => "new" }', 'M.prototype = 5', 'Object.freeze(M.prototype)', 'Object.setPrototypeOf(N, null)', 'gc()'])}; } ` : '';
        const make = r.of([`new N(${args()})`, `new N(${args()})`, `new N(${args()})`, `new (j & 1 ? N : M)(${args()})`, `new (KINDS[(i + j) % KINDS.length] ?? N)(${args()})`, `Reflect.construct(M, [${v()}], N)`, `new (N.bind(null, ${v()}))(j)`,
          `new MANY[(i * 5 + j) % MANY.length](${args()})`, `MANY[j % MANY.length].prototype.copy.call(new N(${args()}))`, `new MANY[(i + j) % MANY.length](${v()}).copy()`]);
        return `${pad}if (TURN) { const l = [x, 2], KINDS = [${r.of(['', 'Base, Object, , Array', 'Map, , Rested, Date'])}]; ${make.includes('MANY') ? `const MANY = Array.from({ length: ${r.of([3, 9, 20])} }, (_, q) => { const B = q % 3 === 2 ? Base : Object; const C = new Function('B', q % 3 ? \`return class Q\${q} extends B { constructor(p, w) { super(p); this.q\${q} = p; this.w = w; } }\` : \`return function Q\${q}(p, w) { this.k = p?.k; this.q\${q} = w; ${r.of(['', 'Object.seal(this); ', 'this.u = 1; this.v = 2; this.t = 3; '])}}\`)(B); C.prototype.CTOR = C; C.prototype.copy = function (deep) { if (deep) return this.copy(); return new this.CTOR(this, deep); }; return C; });` : ''} let kept = [], odd = 0; for (let i = 0; i < ${r.of([4, 12, 30])}; i++) { ${first} ${second} for (let j = 0; j < ${r.of([3, 12, 40])}; j++) try { ${odd}const o = ${make}; if (!(o instanceof N)) odd++; kept[j % 5] = ${r.of(['o', '() => [o, j]', '[o.m?.(), o.k, o.z, Object.keys(o)]', '[o.bump?.(), Object.isFrozen(o), { ...o }, o.bump?.()]'])}; } catch (e) { kept[4] = e.name; } } log(odd, kept.map((f) => typeof f === "function" ? f() : f)); }\n`;
      }
      case 155: { // private methods and accessors: of classes made anew or not, on objects of all kinds, twice, and on those that have none
        const NAMES = ['#a', '#b', '#c', '#d', '#e'].slice(0, r.of([1, 2, 5])), name = () => r.of(NAMES), v = () => r.of(['j', 'x', 'this.v', 'k', 's', 'null', '[j]', 'j * 0.5']);
        // (one after itself, or it would go on for as long as the stack lasts, which is not the same everywhere)
        const body = (m) => { const after = NAMES.slice(NAMES.indexOf(m) + 1), name = () => r.of(after); return after.length === 0 ? `return ${v()};` : r.of([() => `return ${v()};`, () => `return this.${name()};`, () => `if (k > 3 && (j & 7) === 1) return this; return ${v()};`, () => `c++; return typeof this.${name()};`, () => `this.t = ${v()}; return this.t;`, () => `return k > 2 ? k : this.${name()}?.(k + 1);`])(); };
        const one = (m, still) => r.of([() => `${still}${m}(k) { ${body(m)} } `, () => `${still}${m}(k) { ${body(m)} } `, () => `${still}get ${m}() { const k = 5; ${body(m)} } `, () => `${still}set ${m}(k) { this.u = k; } `, () => `${still}get ${m}() { const k = 1; ${body(m)} } ${still}set ${m}(k) { this.u = k; } `, () => `${still}${m} = ${v().replace('k', '1')}; `])();
        const still = r.chance(0.15) ? 'static ' : '', members = NAMES.map((m) => one(m, still)).join(''), fields = r.of(['', '', 'p = j; ', '#z = 1; q = 2; ', 'p = 1; q = [j]; r = x; o = 4; ', `p = this.${name()}; `]);
        // (no `o.#a++`: V8 does not call the getter of one that has no setter then, against the standard)
        const use = () => r.of([() => `o.${name()}(${v().replace('this', 'o').replace('k', '0')})`, () => `o.${name()}`, () => `${name()} in o`, () => `(o.${name()} = j)`, () => `(o.${name()} += 1)`, () => `(o.${name()} === last.${name()})`, () => `[o.${name()}, o.${name()}].length`])();
        const uses = (n) => Array.from({ length: n }, (_, i) => `static u${i}(o) { return ${use()}; } `).join('');
        const from = r.of(['', '', 'extends Base ', 'extends Given ', 'extends Given ', 'extends Given ']), kinds = ['{}', '[1, 2]', '() => 1', 'new Map()', 'Object.freeze({ w: 1 })', 'Object.preventExtensions([])', 'new Proxy({}, {})', '{ a: 1, b: 2, c: 3, d: 4 }', 'Object.create(null)', '5', 'last', 'Object.create(last)', 'gone'];
        const give = () => from.includes('Given') ? r.of([`kind[j % kind.length]`, 'kind[0]', '{}', '{ j }', 'j & 7 ? {} : last']) : r.of(['j', '']), cls = `class P ${from}{ ${fields}${members}${uses(3)}}`, heir = r.of(['const Q = P;', 'class Q extends P {}', `class Q extends P { ${NAMES.map((m) => one(m, '')).join('')}static own(o) { return ${use()}; } }`]);
        const loop = `for (let j = 0; j < ${r.of([12, 40, 90])}; j++) { const kind = [${Array.from({ length: r.of([1, 2, 4]) }, () => r.of(kinds)).join(', ')}]; try { const o = new ${r.of(['P', 'Q', '(j & 1 ? P : Q)', 'Q'])}(${give()}); ${r.chance(0.2) ? `if (j % 5 === 4) ${r.of(['Object.freeze(o)', 'o.z1 = j', 'delete o.p', 'gc()', 'Object.setPrototypeOf(o, null)'])};` : ''} for (const f of [P.u0, P.u1, P.u2, Q.own]) try { const g = f?.(${r.of(['o', 'o', 'o', 'j % 9 === 8 ? last : o', 'j % 11 === 3 ? kind[0] : o', 'j > 30 ? new P(o) : o'])}); said.push(typeof g === "function" ? g.name : g === o ? "itself" : typeof g === "object" ? 0 : g); } catch (e) { said.push(e.message); } said.push(Object.keys(o).length); if (o) last = o; } catch (e) { said.push(e.message); } }`;
        // (a class made after another one is gone may get the numbers that this had)
        const collects = r.chance(0.5) ? 'last = null; gc(); ' : '';
        const outer = r.of(['', '', 'for (let i = 0; i < 4; i++) ', 'for (let i = 0; i < 12; i++) ']);
        return `${pad}if (TURN) { ${r.chance(0.4) ? 'gc(); ' : ''}class Given { constructor(o) { return o; } } const said = []; let last = {}, gone; ${r.chance(0.5) || !outer ? `const j = 1, k = 2; ${cls} ${heir} ${outer}{ ${loop} }` : `${outer}{ const j = i, k = 2; ${cls} ${heir} ${loop} ${collects}}`} log(said.length, said.join()); }\n`;
      }
      case 156: { // generators of a few values, that loops walk to the end or leave, kept or not, and what changes their prototypes on the way
        const v = () => r.of(['k', 'n', 'j', 'x', '[k]', '{ k }', '"g" + k', 'this?.a', 'null', 'k * 0.5']), count = r.of(['n', 'n', '3', 'n & 3', '1']);
        const step = () => r.of([() => `yield ${v()}; `, () => `yield ${v()}; `, () => `const got${told.push(1)} = yield ${v()}; `, () => 'if (k & 1) return k; ', () => `for (const e of ${r.of(['[k, 9]', 'gen(2)', 'new Set([k])', '"ab"'])}) { yield e; } `, () => 'try { yield k; } finally { c++; } ', () => 'try { yield k; if (k === 2) throw x; } catch { c++; } ', () => 'yield* [k, 5]; ', () => 'said.push(k); ', () => 'if (k > 5) throw y; '])();
        const told = [], body = () => r.of([() => `for (let k = 0; k < ${count}; k++) { ${step()}} `, () => `for (let k = 0; k < ${count}; k++) { ${step()}${step()}} `, () => `let k = n; ${step()}${step()}`, () => `let k = n; while (k-- > 0) { ${step()}} return k; `, () => ''])();
        const make = r.of([() => `function* G(n, ...o) { ${body()}} `, () => `function* G(n, o = n + 1, { p } = { p: 3 }) { ${body()}} `, () => `const G = { *g(n) { ${body()}} }.g; `, () => `class H { a = 1; static *g(n) { ${body()}} } const G = H.g; `])(), use = () => r.of([() => 'G(j)', () => 'G(j & 3)', () => 'G(5, j)', () => 'G.call(l, 2)', () => 'kept[j % (kept.length + 1)] ?? G(2)', () => `[G, G2][j & 1](${r.of(['3', 'j'])})`])();
        const walk = () => r.of([(g) => `for (const e of ${g}) { t += +e || 1; } `, (g) => `for (const e of ${g}) { t++; ${r.of(['break; ', 'if (e) break; ', 'if (t % 5 === 4) break; ', 'if (t % 7 === 3) throw e; ', 'if (e) continue; t++; ', 'said.push(typeof e); '])}} `, (g) => `said.push(first(${g})); `, (g) => `{ const [e, f = 2] = ${g}; said.push(e, f); } `, (g) => `{ const g = ${g}; said.push(g.next(j).value, ${r.of(['g.return(j).value', 'first(g)', 'g.next().done', '[...g].length'])}, g.next().done); } `, (g) => `said.push([...${g}].length); `, (g) => `kept.push(${g}); if (kept.length > ${r.of([3, 20])}) kept.shift(); `, (g) => `{ const g = ${g}; for (const e of g) { ${r.of(['t++; ', 'for (const f of G(2)) { t++; break; } '])}break; } for (const e of g) t += 100; } `])(use());
        const change = r.chance(0.35) ? `if (j === ${r.of([7, 20, 33])}) { ${r.of(['G.prototype = { __proto__: GP, own: 1 }', 'G.prototype = 7', 'GP.return = function (v) { c++; return was.call(this, v); }', 'delete GP.return', 'GP.next = function (v) { c++; return step.call(this, v); }', 'Object.getPrototypeOf(G(1)).return = () => ({})', 'Object.getPrototypeOf(G(1))[Symbol.iterator] = () => [1, 2].values()', 'gc()', 'kept.length = 0; gc()'])}; } ` : '';
        return `${pad}if (TURN) { const said = [], kept = [], GP = Object.getPrototypeOf(Object.getPrototypeOf((function* () {})())), was = GP.return, step = GP.next; let t = 0; ${r.of(['', 'for (let i = 0; i < 5; i++) '])}{ ${make}function* G2(n) { yield n; yield* G(1); } const first = (g) => { for (const e of g) return typeof e; }; try { for (let j = 0; j < ${r.of([12, 50, 120])}; j++) try { ${change}${walk()}${walk()}} catch (e) { said.push(typeof e); } } finally { for (const [k, f] of [['return', was], ['next', step]]) Object.defineProperty(GP, k, { value: f, writable: true, enumerable: false, configurable: true }); } } log(t, said.length, said.join()); }\n`;
      }
      case 157: { // accessors, assigned to and read, of objects of several shapes at one place, that change on the way
        const v = () => r.of(['j', 'x', 'j * 0.5', '[j]', 's', 'o']), set = () => r.of(['set p(v) { this.f = v; }', 'set p(v) { if (v) this.f = v; else this.f = 1; }', 'set p(v) { c++; return 5; }', 'set p(v) { this["w" + (j & 7)] = v; }', 'set p(v) { if (j % 9 === 4) throw v; this.f = 2; }', 'set p(v) { this.q = v; } set q(v) { this.f = v; }', 'get p() { return this.f; }', 'p = 3;', 'get p() { return 1; } set p(v) { this.f = [v]; }', 'set p(v) { helper(1, 2); this.f = typeof v; }', '']);
        const fields = () => r.of(['', 'f = 0;', 'a = 1; b = 2;', 'e = 1; g = 2; h = 3; i = 4; k = 5; l = 6;']);
        const one = () => r.of([() => `new (class extends B { ${fields()} })()`, () => `new (class extends B { ${fields()} ${set()} })()`, () => `({ f: 1, ${r.of(['set p(v) { this.f = v; }', 'get p() { return 2; }, set p(v) { this.f = v; }', 'get p() { return 2; }', 'p: 1', '__proto__: B.prototype'])} })`, () => 'Object.freeze(new B())', () => 'Object.create(new B())', () => 'Object.assign(new B(), { z: 1, y: 2 })', () => '(() => { const o = new B(); for (let q = 0; q < 30; q++) o["t" + q] = q; delete o.t3; return o; })()', () => 'Object.setPrototypeOf([], B.prototype)', () => 'new Proxy(new B(), {})'])();
        const change = r.chance(0.4) ? `if (j === ${r.of([9, 30, 61])}) { ${r.of(['Object.defineProperty(B.prototype, "p", { set(v) { this.f = -1; }, configurable: true })', 'Object.defineProperty(B.prototype, "p", { get() { return "g"; }, set: undefined, configurable: true })', 'delete B.prototype.p', 'Object.defineProperty(many[0], "p", { value: 1, writable: true, configurable: true })', 'Object.setPrototypeOf(many.at(-1), { set p(v) { c += 2; } })', 'B.prototype.p2 = 1', 'gc()'])}; } ` : '';
        const how = () => r.of([() => `o.p = ${v()}; `, () => `o.p = ${v()}; `, () => `o.p = ${v()}; `, () => `put(o, ${v()}); `, () => `said.push(typeof (o.p = ${v()})); `, () => 'o.p += 1; ', () => 'said.push(typeof o.p); ', () => `o[KEY] = ${v()}; `, () => `o?.p; o.p = o.p = ${v()}; `])();
        return `${pad}if (TURN) { "use strict"; const said = [], KEY = 'p'; for (let i = 0; i < ${r.of([1, 1, 4])}; i++) { let j = 0; class B { ${fields()} ${set()} } const many = [${Array.from({ length: r.of([1, 2, 3, 6]) }, one).join(', ')}], put = (o, v) => { o.p = v; }; for (; j < ${r.of([30, 90, 200])}; j++) { const o = many[j % many.length]; try { ${change}${how()}${how()}said.push(typeof o.f); } catch (e) { said.push(typeof e); } } } log(said.length, said.join()); }\n`;
      }
      case 158: { // natives that machine code does itself, on operands of one kind or many, some of them never seen when the code is made
        const key = () => r.of(['j', 'j & 3', 'x', '0', '-0', 'NaN', '"k" + (j & 7)', '"" + j', 's', 'keys[j % keys.length]', 'null', 'undefined', '1.5', '3n', 'keys[0]', '"é"']), item = () => r.of(['1', '0', '-0', 'NaN', '2.5', '"k1"', '"k" + 3', '"7"', 'keys[0]', 'keys[1]', 'null', 'undefined', '3n', 'true', '""', '"é"']);
        const list = () => r.of([() => `[${Array.from({ length: r.int(6) }, item).join(', ')}]`, () => `Array.from({ length: ${r.of([3, 20, 60])} }, (_, i) => ${r.of(['i', '"k" + i', 'i * 0.5', 'i & 1 ? i : "k" + i', '({ i })'])})`, () => r.of(['[]', '[, 1]', '[1, , "k1"]', 'Array(3)', 'Object.freeze([1, "k1"])', 'Object.assign([1], { length: 5 })', 'new Uint8Array([1, 2, 3])', '"k1k2"', 'new (class extends Array {})(3)', '{ length: 1, 0: 1 }', 'new Proxy([1, 2], {})'])])();
        const act = () => r.of([() => `said.push(${r.of(['text', 'text', `String(${key()})`, '"" + j'])}.${r.of(['padStart', 'padEnd'])}(${r.of(['2', '3', '4', '5', '8', '20', '64', '65', '0', '-1', 'j % 9'])}${r.of(['', ', "0"', ', "ab"', ', "xyz12"', ', ""', ', text', ', undefined'])})); `, () => `said.push('${r.of(['  ', '-', 'abc', '\\u00e9', '123456789', ''])}'.repeat(${r.of(['j % 7', 'j % 80', '2', 'j / 9', 'j - 2'])})); `, () => `{ const a = ${r.of(['', '', 'new '])}Array(${r.of(['3', 'j % 12', 'j % 300', '0', 'j - 1', '"3"', 'any'])}); ${r.of(['a.fill(j); ', 'a.fill("k").push(1); ', 'a[1] = j; ', ''])}said.push(a.length, 0 in a, [...a.keys()].length); } `, () => `said.push.apply(said, ${r.of(['Array(4)', 'l', 'l', '[]', '[1, , 3]', 'said.slice(0, 2)', '"abc".split("")', '{ length: 2, 1: j }', 'j % 40 === 9 ? null : l'])});`, () => `said.push(...${r.of(['Array(4)', 'l', '"abc".split("")', 'new Uint8Array(2)'])}.${r.of(['keys', 'keys', 'entries'])}()); `, () => `for (const m of ("a" + j + "b22").matchAll(/${r.of(['\\d', '\\d+', '(?<n>[a-z])', 'x*'])}/g)) said.push(m[0], m.index); `, () => `said.push([...text.matchAll(/${r.of(['k', '\\w', '.'])}/g)].length, text.replaceAll(/${r.of(['k', '\\d'])}/g, "$&-")); `, () => `{ const o = j < 30 ? undefined : { b: 1 }, q = { type: \`${'${'}text}\`, b: !!o?.b, c: !!o?.c, d: j, e: null }; said.push(q.type, q.b, q.c, q.d, Object.keys(q).length); } `, () => `said.push(l.includes(${key()})); `, () => `said.push(l.indexOf(${key()})); `, () => `said.push(typeof l.pop()); `, () => `said.push(typeof l.shift()); `, () => `l.push(${key()}); `, () => `if (Array.isArray(${r.of(['l', 'any', '[j]', 'j & 1 ? l : any'])})) t++; `, () => `t += String(${key()}).repeat(${r.of(['1', '2', 'j & 3', 'j % 40', '0', '1.5'])}).length; `, () => `said.push(text.repeat(${r.of(['1', '3', 'j % 5'])}).slice(-5)); `, () => `t = Math.${r.of(['max', 'min'])}(t, ${r.of(['j', 'any', 'l.length', 'x'])}); `, () => `if (l.indexOf(${key()}) !== -1) t++; `, () => 'if (l.length > 9) l.length = 2; '])();
        const seldom = r.of(['', '', '(j) => { if (j < 0) return; ', 'late']), change = r.chance(0.3) ? `if (j === ${r.of([15, 40, 81])}) { ${r.of(['Array.prototype[1] = 9', 'Array.prototype.includes = () => "own"', 'Array.prototype.pop = function () { return 1; }', 'Object.setPrototypeOf(many[0], null)', 'Object.freeze(many[0])', 'gc()'])}; } ` : '';
        return `${pad}if (TURN) { const said = [], keys = [{}, [], 'k1', 'k' + 2, 1, NaN], was = { includes: Array.prototype.includes, pop: Array.prototype.pop }; let t = 0; const f = (l, any, j, text) => { ${seldom === 'late' ? `if (j < ${r.of([20, 50])}) return; ` : ''}${act()}${act()}${act()}}; const many = [${Array.from({ length: r.of([1, 1, 2, 4]) }, list).join(', ')}]; try { for (let j = 0; j < ${r.of([40, 120, 250])}; j++) try { ${change}f(many[j % many.length], ${r.of(['j', 'many[0]', 'keys[j % 6]', 'undefined'])}, j, ${r.of(['"ab"', '"k" + j', '"é"', '""'])}); } catch (e) { said.push(typeof e); } } finally { delete Array.prototype[1]; for (const k in was) Object.defineProperty(Array.prototype, k, { value: was[k], writable: true, enumerable: false, configurable: true }); } log(t, said.length, said.map((v) => typeof v === 'object' ? 'o' : String(v)).join()); }\n`;
      }
      case 159: { // generators that are spread, that give values from within handlers, and that go through each other
        const v = () => r.of(['k', 'n', 'x', '[k]', '{ k }', 'null', 'k * 0.5', '() => k++']), from = () => r.of(['[k, 9]', 'up(2)', 'up(k)', 'new Set([k])', '"ab"', '[]', 'own(k)', 'through([1, k])']);
        const give = (d = 0) => r.of([() => `yield ${v()}; `, () => `yield ${v()}; `, () => d > 2 ? '' : `for (const e of ${from()}) { ${give(d + 1)}yield e; } `, () => d > 2 ? '' : `try { ${give(d + 1)}${r.chance(0.3) ? 'if (k === 2) throw k; ' : ''}} finally { c++; ${r.chance(0.2) ? 'yield "f"; ' : ''}} `, () => d > 2 ? '' : `try { ${give(d + 1)}if (k & 1) throw k; } catch (e) { ${give(d + 1)}t += +e || 1; } `, () => `yield* ${from()}; `, () => `yield [...${from()}].length; `, () => `{ const got = yield ${v()}; if (got === 3) return got; } `, () => d > 1 ? 'return k; ' : 'if (k === 3) return; '])();
        const g = () => r.of([() => 'G(j & 3)', () => 'G(j % 7)', () => 'through(G(2))', () => 'up(j % 5)', () => 'through(kinds[j % kinds.length]())', () => 'kinds[j % kinds.length]()', () => 'G(2)', () => 'up(60)'])();
        const use = () => r.of([() => `said.push([...${g()}].length); `, () => `{ const l = [${r.of(['', 'j, ', '...[1], '])}...${g()}${r.of(['', ', 7', `, ...${g()}`])}]; said.push(l.length, typeof l.at(-1)); if (typeof l[1] === 'function') t += l[1]() + l[1](); } `, () => `said.push(Math.max(...${g()})); `, () => `for (const e of ${g()}) { t += +e || 1; ${r.of(['', '', 'break; ', 'if (t % 5 === 4) break; ', 'if (t % 7 === 3) throw e; '])}} `, () => `{ const g = ${g()}, i = g[Symbol.iterator](); said.push(typeof i.next(j).value); said.push([...i].length, ${r.of(['i.next(3).done', 'i.return?.(j).value', '0'])}); } `, () => `{ const g = G(3); try { g.next(); said.push(typeof g.throw(j).value); } catch (e) { said.push(typeof e); } said.push([...g].length); } `, () => `said.push(new (class { l = [...${g()}]; })().l.length); `])();
        const change = r.chance(0.3) ? `if (j === ${r.of([15, 33, 70])}) { ${r.of(['GP.next = function (v) { c++; return step.call(this, v); }', 'GP.return = function (v) { c++; return was.call(this, v); }', 'up.prototype[Symbol.iterator] = () => [1, 2].values()', 'up.prototype.next = () => ({ done: true })', 'gc()', 'kinds.reverse()'])}; } ` : '';
        return `${pad}if (TURN) { const said = [], GP = Object.getPrototypeOf(Object.getPrototypeOf((function* () {})())), was = GP.return, step = GP.next; let t = 0; function* up(n) { for (let i = 0; i < n; i++) yield i; } function* through(l) { for (const x of l) yield x; } const own = (n) => ({ [Symbol.iterator]() { let i = 0; return { next: () => ({ value: i, done: i++ >= (n & 3) }), return() { c++; return {}; } }; } }); function* G(n) { for (let k = 0; k < n; k++) { ${give()}${give()}} } const kinds = [${Array.from({ length: r.of([1, 2, 5]) }, () => r.of(['() => up(3)', '() => [1, 2]', '() => through([1, 2])', '() => new Set([1])', '() => own(2)', '() => G(1)', '() => "ab"', '() => [4].values()', '() => ({})'])).join(', ')}]; const f = (j) => { ${use()}${use()}}; try { for (let j = 0; j < ${r.of([40, 120, 250])}; j++) try { ${change}f(j); } catch (e) { said.push(typeof e); } } finally { for (const [k, f] of [['return', was], ['next', step]]) Object.defineProperty(GP, k, { value: f, writable: true, enumerable: false, configurable: true }); } log(t, said.length, said.join()); }\n`;
      }
      case 160: { // iterators that programs write themselves: how they give, end, fail and are left, by all that walks through them, and what changes them on the way
        const v = () => r.of(['k', 'k', 'k * 0.5', '[k, k + 1]', '{ k }', '"i" + k', 'null', 'undefined', 'this?.n', '() => k']), n = r.of(['this.n', '3', '1', '0', '(this.n & 3)']);
        const result = () => r.of([() => `{ value: ${v()}, done: k >= ${n} }`, () => `{ value: ${v()}, done: k >= ${n} }`, () => `{ done: k >= ${n}, value: ${v()} }`, () => `(k < ${n} ? { value: ${v()}, done: false } : { value: ${v()}, done: true })`, () => `(k < ${n} ? { value: ${v()} } : { done: 1 })`, () => `{ get done() { said.push("d"); return k >= ${n}; }, get value() { said.push("v"); return ${v()}; } }`, () => `new Step(k, k >= ${n})`, () => `Object.assign(this.last ??= {}, { value: ${v()}, done: k >= ${n} })`])();
        const next = (at) => `${r.of(['', '', '', 'c++; ', 'said.push(typeof g); ', `if (k === 2) throw ${r.of(['k', 'new TypeError("n")'])}; `, `if (k === 2) return ${r.of(['5', 'undefined', 'null', '"done"', '[]', '() => 1'])}; `, 'if (k === 1) for (const e of [1, 2]) c += e; ', 'if (k > 40) return { done: true }; ', 'try { if (k & 1) throw k; } catch { c++; } ']).replace(/\bg\b/g, at)}return ${result()}; `;
        const ends = (at) => r.of([() => '', () => '', () => `${at}return() { c++; return {}; }`, () => `${at}return(...a) { said.push("r" + a.length); return { value: 7, done: true }; }`, () => `${at}return() { said.push("r"); ${r.of(['return 5;', 'throw "left";', '', 'return this;', 'for (const e of [3]) return { e };'])} }`, () => at === '' ? r.of(['return = null;', 'return = 5;', 'return = undefined;', 'get return() { said.push("got"); return () => ({}); }']) : 'static own = 1;'])();
        const make = (name) => r.of([() => `class ${name} ${r.of(['', '', 'extends Iterator '])}{ constructor(n) { ${r.of(['', 'this.z = 1; '])}this.k = 0; this.n = n; } next(g) { const k = this.k++; ${next('g')}} ${ends('')} [Symbol.iterator]() { ${r.of(['', 'c++; '])}return this; } }`, () => `class ${name} { constructor(n) { this.n = n; } [Symbol.iterator]() { let i = 0; const n = this.n; return { n, next: ${r.of(['(g) => { const k = i++; ', 'function (g) { const k = i++; '])}${next('g')}}, ${ends('').replace(/^return = (.*);$/, 'return: $1')} }; } }`, () => `class ${name} { constructor(n) { this.n = n; } *[Symbol.iterator]() { for (let k = 0; k < ${n}; k++) yield ${v()}; } }`,
          () => `class ${name} { constructor(n) { this.n = n; } [Symbol.iterator]() { return ${r.of(['[1, this.n].values()', 'new Set([this.n])[Symbol.iterator]()', '5', 'up(this.n)', 'new Proxy(up(2), {})', '{ next: Math.max }', '{ next() { return up.step ??= { done: true }; } }', '{}', '"ab"[Symbol.iterator]()'])}; } }`])();
        const one = () => { const s = make('O'); return s.includes('extends Iterator') ? s.replace('constructor(n) { ', 'constructor(n) { super(); ') : s; };
        const g = () => r.of(['new A(j % 5)', 'new A(3)', 'new A(1)', 'any', 'any', 'new (kinds[j % kinds.length])(j & 3)', 'one', '{ __proto__: new A(2), extra: j }']);
        const leave = () => r.of(['', '', '', 'break; ', 'if (t % 5 === 4) break; ', 'if (t % 7 === 3) throw e; ', 'if (e) continue; t++; ', 'if (t % 9 === 8) return "out"; ', 'if (t % 6 === 5) continue all; ', 'try { if (e) continue; } finally { t++; } ']);
        const use = (d = 0) => r.of([() => `for (const e of ${g()}) { t += +e || 1; ${leave()}} `, () => `for (const e of ${g()}) { t += +e || 1; ${leave()}} `, () => `for (${r.of(['let [e, f = 1]', 'o.at', 'let { k: e }', 'const e'])} of ${g()}) { t++; ${d < 1 ? use(1) : ''}${r.of(['', 'break; '])}} `, () => `{ const [${r.of(['a1', 'a1, a2', 'a1, , a2', 'a1 = c++, a2 = j', 'a1, ...a2', '...a1', '', '[a1], a2', 'a1, a2, a3, a4, a5'])}] = ${g()}; ${r.of(['said.push(typeof a1); ', ''])}} `, () => `[o.p, o[j & 1]${r.of(['', ' = 5', ', ...o.rest'])}] = ${g()}; said.push(typeof o.p); `, () => `said.push([...${g()}].length); `, () => `{ const l = [j, ...${g()}, ...${g()}]; said.push(l.length, typeof l.at(-1)); } `, () => `said.push(count(${r.of(['', 'j, '])}...${g()})); `, () => `said.push(new Count(...${g()}).n); `, () => `said.push(${r.of(['Array.from', 'new Set', 'String'])}(${g()}).length); `,
          () => `{ const [${r.of([', e', 'e, , f', ', , ...e', ',', ', e = j'])}] = ${g()}; t += typeof ${r.of(['t', 'any'])} === 'number' ? 1 : 2; } `, () => `for (const e of on(${g()})) { t += +e || 1; ${leave()}} `, () => `{ const i = on(${g()}); said.push(typeof i.next(1).value, typeof i.next(2).value); try { said.push(typeof i.${r.of(['next', 'return', 'throw'])}(3)?.value, i.next().done); } catch (e) { said.push(e?.message ?? e); } } `, () => `{ const h = ${g()}, i = h[Symbol.iterator]?.(); if (i) for (let q = 0; q < 3; q++) { const s = i.next(q); said.push(s?.done, typeof s?.value); } } `])();
        const change = r.chance(0.35) ? `if (j === ${r.of([9, 33, 70])}) { ${r.of(['A.prototype.next = function () { c++; return { done: true }; }', 'A.prototype.next = null', 'A.prototype.return = () => { c++; return {}; }', 'A.prototype.return = 7', 'delete A.prototype.return', 'A.prototype[Symbol.iterator] = () => [1, 2].values()', 'delete A.prototype[Symbol.iterator]', 'Object.defineProperty(A.prototype, "next", { get() { said.push("n"); return () => ({ done: true }); }, configurable: true })', 'Object.setPrototypeOf(A.prototype, { return() { c += 5; return {}; } })', 'one = new A(4)', 'one.next = () => ({ done: true, value: 9 })', 'one.return = function () { said.push("own"); return {}; }', 'gc()', 'kinds.reverse()'])}; } ` : '';
        return `${pad}if (TURN) { const said = [], o = {}, up = function* (n) { for (let i = 0; i < n; i++) yield i; }; let t = 0; class Step { constructor(value, done) { this.value = value; this.done = done; } } class Count { constructor(...l) { this.n = l.length; } } const count = ${r.of(['(...l) => l.length', 'function () { return arguments.length; }', '(a, b) => typeof b'])}; function* on(l) { ${r.of(['', 'yield 1; '])}${r.of(['const got = yield* l; said.push(typeof got); return got;', 'try { return yield* l; } finally { c++; }', 'yield* l; yield* l;'])} } ${one().replace(/\bO\b/, 'A')} const kinds = [A, ${Array.from({ length: r.of([1, 1, 3]) }, one).map((s) => `(${s})`).join(', ')}]; let one = new A(2); const f = (j, any) => { all: for (let turn = 0; turn < ${r.of([1, 2])}; turn++) { ${use()}${use()}} }; for (let j = 0; j < ${r.of([40, 120, 250])}; j++) try { ${change}said.push(f(j, ${r.of(['new A(j & 3)', 'j % 9 === 8 ? [1, 2] : new A(2)', 'one', 'new kinds[j % kinds.length](2)', '[new A(3), up(2), [5, 6], new Set([1]), "ab"][j % 5]'])}) ?? ""); } catch (e) { said.push(e instanceof Error ? e.name : typeof e); } log(c, t, said.length, said.join()); }\n`;
      }
      case 161: { // literals with keys that are worked out, and what a pattern leaves over behind such keys, of objects with symbols and without
        const key = () => r.of(['K[j & 3]', 'K[j >> 4 & 3]', '"a"', '"p"', 'S', 'S', 'j & 1 ? S : Z', 'j & 7', '"k" + (j & 3)', '"__proto__"', 'K[0]', 'k', 'k', '`${K[1]}`', 'o', '{ toString() { c++; return K[j & 1]; } }', 'null', '-0', '1.5', 'j % 40']);
        const v = () => r.of(['j', 'j * 0.5', '[j]', 's', 'j % 50 === 49 ? {} : j', 'x', '{ q: j }', 'undefined', 'made?.a', '() => j']), from = () => r.of(['base', 'base', 'given[j % given.length]', 'made', '{ a: j, [S]: 2 }', '[1, 2]', 'null', '"ab"', '{ get a() { c++; return 1; }, b: 2 }', 'new Own()']);
        const part = () => r.of([() => `[${key()}]: ${v()}`, () => `[${key()}]: ${v()}`, () => `[${key()}]: ${v()}`, () => `${r.of(['a', 'b', 'p', 'z'])}: ${v()}`, () => `...${from()}`, () => `get ${r.of(['a', 'b'])}() { return 1; }`, () => `[${key()}]() { return this; }`, () => '__proto__: null'])();
        const literal = () => `{ ${[...new Set(Array.from({ length: 1 + r.int(4) }, part))].filter((p, i, l) => p !== '__proto__: null' || l.indexOf(p) === i).sort((a, b) => a.startsWith('get ') - b.startsWith('get ')).join(', ')} }`; // (accessors last, as in spreads())
        const pattern = () => `{ ${r.of(['', 'b, ', 'a: e0, '])}[${key()}]: e1${r.of(['', ' = 3'])}, ${r.of(['', '[S]: e2, ', '[K[2]]: { q: e2 } = {}, '])}...rest }`;
        const use = () => r.of([() => `made = ${literal()}; said.push(shown(made)); `, () => `made = ${literal()}; said.push(shown(made)); `, () => `{ const ${pattern()} = ${from()} ?? {}; said.push(typeof e1, shown(rest)); } `, () => `{ const ${pattern()} = ${from()} ?? {}; made = rest; t += Object.keys(rest).length; } `, () => `said.push(shown(omit(${from()} ?? {}, ${key()}))); `, () => `t += shown({ ...base, [${key()}]: j }).length; `])();
        const change = r.chance(0.3) ? `if (j === ${r.of([9, 40, 90])}) { ${r.of(['Object.defineProperty(Object.prototype, "a", { set() { c += 9; }, configurable: true })', 'Object.defineProperty(Object.prototype, S, { value: 1, configurable: true })', 'base[Z] = 1', 'delete base.a', 'Object.freeze(base)', 'base.a = "t"', 'gc()'])}; } ` : '';
        return `${pad}if (TURN) { const said = [], S = Symbol('S'), Z = Symbol('Z'), K = ['a', 'b', 'p', 'zz'], base = ${r.of(['{ a: 1, b: 2, [S]: 3 }', '{ [S]: 1, b: 2, a: 3, p: 4, u: 5 }', '{ a: 1 }', '{ a: 1, b: 2, 7: 3 }'])}; let t = 0, made = {}; class Own { #x = 1; a = 1; [S] = 2; } const given = [base, { b: 1 }, { [Z]: 1, a: 2 }], shown = (o) => Reflect.ownKeys(o).map((k) => { const d = Object.getOwnPropertyDescriptor(o, k); return String(k) + typeof d.value + (d.writable ? 1 : 0) + (d.enumerable ? 1 : 0); }).join() + (Object.getPrototypeOf(o) === Object.prototype), omit = (o, k) => { const { [k]: _, ...rest } = o; return rest; }; try { for (let j = 0; j < ${r.of([20, 60, 150])}; j++) try { const k = K[j % ${r.of([1, 3])}]; ${change}${use()}${use()}} catch (e) { said.push(e instanceof Error ? e.name : typeof e); } } finally { delete Object.prototype.a; delete Object.prototype[S]; } log(c, t, said.length, said.slice(0, 40).join(), said.slice(-20).join()); }\n`;
      }
      case 162: { // long arrays with few elements: what they have is found, moved and gone through, while it changes
        const v = () => r.of(['j', '"t"', 'undefined', '7', '[1, , 2]', 'null', 'NaN']), at = () => r.of(['0', '3', 'j', '-5', '900', 'l.length - 2', 'l.length >> 1', '-1']), back = () => r.of(['v === 7', 'v', 'i > 500', '(l[i + 100] = 1, false)', '(delete l[i + 7], true)', '(l.length = 600, 1)', 'said.push(i)', '[v, i]', '(i === 3 && gc(), v)']);
        const use = () => r.of([() => `said.push(l.${r.of(['indexOf', 'lastIndexOf', 'includes'])}(${v()}${r.of(['', '', `, ${at()}`])})); `, () => `said.push(brief(l.${r.of(['map', 'filter', 'some', 'every', 'forEach', 'flatMap'])}((v, i) => ${back()}))); `, () => `said.push(brief(l.${r.of(['reduce', 'reduceRight'])}((a, v, i) => (t += i, ${r.of(['v', 'a', 'i', 'delete l[i + 1]'])})${r.of(['', ', 0'])}))); `, () => `said.push(brief(l.${r.of(['slice', 'splice', 'copyWithin', 'fill'])}(${at()}, ${at()}${r.of(['', `, ${at()}`])}))); `, () => `said.push(brief(l.${r.of(['reverse()', 'shift()', 'pop()', 'unshift(j, 2)', 'unshift(1)', 'flat()', 'sort()', 'join("").length', 'join("-").length', 'concat(l, [1, , 2])', 'push(1)', 'toReversed()'])})); `, () => `l[${at()}] = ${v()}; `, () => `delete l[${at()}]; `, () => `l.length = ${r.of(['1200', '40', '3000', 'l.length + 9'])}; `])();
        const change = r.chance(0.3) ? `if (j === ${r.of([4, 9])}) ${r.of(['Array.prototype[20] = "P"', 'Object.defineProperty(l, 30, { get() { c++; return 7; }, configurable: true, enumerable: true })', 'Object.setPrototypeOf(l, { __proto__: Array.prototype, 25: 7 })', 'Object.freeze(l)', 'l.name = 1', 'for (let q = 0; q < 200; q += 3) l[q * 5] = q', 'Object.defineProperty(l, 11, { value: 1 })'])}; ` : '';
        return `${pad}if (TURN) { const said = [], brief = (o) => Array.isArray(o) ? o.length + ':' + Object.entries(o).slice(0, 12).join(';') : typeof o === 'object' ? 'o' : String(o); let t = 0; const l = ${r.of(['[1, 2, 7]', '[, , 1]', '[]', 'new Array(50)'])}; l.length = ${r.of([90, 1500, 5000])}; l[${r.of([60, 1400, 4990, 8])}] = 7; ${r.of(['', 'for (let q = 0; q < 40; q++) l[q * 31] = q; '])}try { for (let j = 0; j < ${r.of([8, 20])}; j++) try { ${change}${use()}${use()}${use()}} catch (e) { said.push(e instanceof Error ? e.name : typeof e); } } finally { delete Array.prototype[20]; } log(c, t, said.length, brief(l), said.join().slice(-600)); }\n`;
      }
      case 163: { // objects made and used at once: iterators of arrays, maps and sets stepped by hand, generators that begin with nothing or whose prototype is new each time, methods found by a symbol
        const v = () => r.of(['j', 'j * 0.5', '"t"', 'undefined', 'null', '[j]', '{ j }', 'NaN']), src = () => r.of(['l', 'l', 'm', 'm', 'q', 'q', '[1, 2]', '[]', 'new Map([[j, 1]])', 'new Set([j, "a"])', 'new Uint8Array([3, 4])', '"ab"', '[, 5]']);
        const how = (x) => r.of([`${x}[Symbol.iterator]()`, `${x}[Symbol.iterator]()`, `(${x}.keys ?? ${x}.at).call(${x})`, `(${x}.values ?? ${x}.at).call(${x})`, `(${x}.entries ?? ${x}.at).call(${x})`, 'g()', 'g()', 'inner()', 'new G().walk()', 'held']);
        const tell = 'typeof e === "object" ? JSON.stringify(e) : String(e)';
        const use = () => r.of([() => `{ const i = ${how(src())}; for (let u = i.next(), n = 0; !u.done && n < 5; u = i.next(), n++) { const e = u.value; said.push(${tell}); ${r.of(['', '', edit(), 'if (n === 1) break; '])}} } `, () => `{ const e = ${how(src())}.next().value; said.push(${tell}); } `, () => `{ const e = ${how(src())}.next(); said.push(Object.keys(e).join(), ${tell}); } `,
          () => `for (const e of ${how(src())}) { said.push(${tell}); ${r.of(['', '', edit(), 'break; ', 'if (t++ % 5 === 4) continue all; '])}} `, () => `for (const [a1, a2] of ${r.of(['l', 'm', 'q', '[7, 8]', '[]'])}.entries()) { t += a1 + a2 === a1 ? 1 : 2; said.push(typeof a1 + typeof a2); } `, () => `for (const e of new On(${src()})) { t++; ${r.of(['', 'said.push(typeof e); ', 'break; '])}} `,
          () => `said.push(count(${r.of(['', '0, '])}...${r.of([how(src()), `new On(${src()})`, 'g()', 'inner()'])}${r.of(['', '', ', 1', ', ...g()'])})); `, () => `said.push(new Own(${v()})[S](j), new Own(j)[Symbol.toPrimitive]?.(1)); `, () => `{ const i = ${how(src())}, w = ${r.of(['i.next', 'held.next', 'new Set().values().next', '[].values().next'])}; try { const e = w.call(i); said.push(${tell}); } catch (e) { said.push(e.name); } } `,
          () => 'made.push(g(), l.values()); if (made.length > 6) { for (const i of made) said.push(typeof i.next().value); made.length = 0; } '])();
        const edit = () => r.of(['l.push(j); ', 'l.length = 2; ', 'm.delete(1); ', `m.set(j, ${v()}); `, 'q.delete("x"); ', `q.add(${v()}); `, 'q.clear(); ', 'm.clear(); m.set(1, 1); ', 'delete l[1]; ', 'gc(); ']);
        const change = r.chance(0.35) ? `if (j === ${r.of([9, 40, 70])}) { ${r.of(['Own.prototype[S] = function (x) { return [x, this.v]; }', 'Own.prototype[Symbol.toPrimitive] = (x) => x', 'Object.defineProperty(Own.prototype, S, { get() { c++; return () => 5; }, configurable: true })', 'delete Own.prototype[S]', 'g.prototype.next = () => ({ done: true, value: 3 })', 'g.prototype = null', 'g.prototype = { [Symbol.iterator]: () => [6].values() }', 'held.next = () => ({ value: 1, done: c++ % 3 === 2 })', 'held[Symbol.iterator] = () => [9].values()', 'gc()'])}; } ` : '';
        return `${pad}if (TURN) { const said = [], S = Symbol('S'), l = ${r.of(['[1, 2, 3]', '[1.5, "a", null]', '[{}, 7n, true, undefined].slice(0, 1)', '[, 1, , 2]'])}, m = new Map([[1, 'a'], ['b', 2]]), q = new Set([1, 'x', 3]), made = [], count = (...a) => a.length + ':' + typeof a[0]; let t = 0, held = l.values(); class On { constructor(x) { this.x = x; } [Symbol.iterator]() { return this.x[Symbol.iterator](); } } class Own { constructor(v) { this.v = v; } [S](x) { return typeof this.v + x; } } class G { *walk() { yield 1; yield this; } } function* g() { ${r.of(['yield 1; yield 2; ', 'yield* [1, 2]; ', '', 'c++; yield c; return 4; ', 'try { yield 1; yield 2; } finally { c++; } '])}} all: for (let j = 0; j < ${r.of([60, 120])}; j++) { ${change}function* inner() { yield 5; yield 6; } try { ${use()}${use()}${r.chance(0.5) ? use() : ''}} catch (e) { said.push(e.name ?? typeof e); } if (j % 20 === 19) held = ${how('l')}; } log(t, c, said.length, said.join().slice(0, 900), said.join().slice(-300)); }\n`;
      }
      case 164: { // natives reached by `call`, `apply`, Reflect.apply and spreads: with lists that change their length, hold holes or are none, and in turn with other functions
        const f = () => r.of(['[].slice', '[].push', '[].concat', '[].indexOf', '"".charCodeAt', '"".slice', 'Object.prototype.hasOwnProperty', 'Object.prototype.toString', 'String.fromCharCode', 'Math.max', 'Math.hypot', 'Number', 'Array', 'Array.of', 'size', 'tag', 'Object.keys', '[].map', '[].sort', '[].flatMap', 'far', 'bound', 'own', 'parseInt', 'Symbol.prototype.toString', 'new Map().get', 'Function.prototype.call', 'Reflect.apply']);
        const list = () => r.of(['l', 'l', 'l', '[]', '[j]', '[j, 2]', '["a", j]', '[own]', '[(v) => v]', '[1, , 3]', 'none', 'null', 'undefined', '{ length: 2, 0: 1 }', 'args(1, j)', 'new Uint8Array(2)', 'Array(3)', 'long', 'l.slice(j & 1)', '5']), self = () => r.of(['l', 'l', '[3, 1, 2]', '"text"', 'text', 'bytes', 'bytes', 'j', 'null', 'undefined', 'own', '{ length: 1, 0: 4 }', 'new Map([[1, 2]])', 'Object(Symbol.iterator)', '[, 1]']);
        const g = f(), other = f(), at = r.of(['g', 'g', 'g', '(j < 30 ? g : h)', '(j & 1 ? g : h)', 'any']);
        const how = () => r.of([() => `${at}.apply(${self()}, ${list()})`, () => `${at}.apply(${self()}, ${list()})`, () => `Reflect.apply(${at}, ${self()}, ${list()})`, () => `Reflect.apply(${at}, ${self()}, ${list()})`, () => `${at}.apply(${self()})`, () => `${at}.call(${self()}, ...${list()})`, () => `${at}.call(${self()}, j & 3, 2)`, () => `${at}.call(${self()})`, () => `${at}(...${list()})`, () => `new ${at}(...${list()})`, () => `apply(${at}, ${self()}, ${list()})`])();
        const change = r.of(['', '', 'if (j % 11 === 3) l.push(j); ', 'if (j % 13 === 5) l.length = j & 3; ', 'if (j === 40) l[6] = 1; ', 'if (j === 50) Object.freeze(l); ', 'if (j === 45) l.constructor = { [Symbol.species]: function (n) { this.n = n; } }; ', 'if (j === 45) l = [1.5, "x"]; ', 'if (j === 60) gc(); ', 'if (j === 35) g.apply = () => "own"; ', 'if (j === 35) l = { __proto__: Array.prototype, length: 2, 0: 7 }; ']);
        return `${pad}if (TURN) { const said = [], own = { a: 1 }, none = [], long = Array.from({ length: ${r.of([9, 33, 70])} }, (_, i) => i), bytes = new Uint8Array([5, 6, 7]), P = Object.getPrototypeOf(Uint8Array.prototype), size = Object.getOwnPropertyDescriptor(P, 'byteLength').get, tag = Object.getOwnPropertyDescriptor(P, Symbol.toStringTag).get, { apply } = Reflect, bound = [].join.bind([1, 2]), far = function (...a) { return typeof this + a.length; }, args = function () { return arguments; }; const tell = (v) => { try { return typeof v === 'object' && v !== null ? Object.prototype.toString.call(v) + Object.keys(v).length + String(v.length) : typeof v === 'function' ? 'f' : String(v); } catch (e) { return e.name; } }; const g = ${g}, h = ${other}; let l = ${r.of(['[1, 2, 3]', '["a"]', '[]', '[0.5, null]', '[own, "a"]'])}; const f = (j, text, any) => { ${r.of(['', '', 'if (j < 0) return; '])}try { said.push(tell(${how()})); } catch (e) { said.push(e.name); } try { said.push(tell(${how()})); } catch (e) { said.push(e.name); } }; try { for (let j = 0; j < ${r.of([40, 120, 250])}; j++) { ${change}f(j, ${r.of(['"abc"', '"k" + j', '"é€"'])}, ${r.of(['g', 'h', '[g, h, far][j % 3]', 'j === 70 ? null : g'])}); } } finally { delete g.apply; } log(said.length, tell(l), said.join().slice(-1500)); }\n`;
      }
      case 166: { // texts that grow in a variable of one function, by parts of others too, while other places keep what was there before
        const v = () => r.of(['r', 'r', 'q', 'v']), n = () => r.of(['i', 'i + 3', 'i + 9', 'i + 1', '-3', '0', '4', '1e9', 'i * 0.5', 'NaN', 'i - 5', 'i + 200']), of = () => r.of(['src', 'src', 'src', 'long', 'part', 'TEXTS[i % 12]', '(src + long)', 'odd']);
        const piece = () => r.of([() => `${of()}.${r.of(['slice', 'substring', 'substr'])}(${n()}, ${n()})`, () => `${of()}.${r.of(['slice', 'substring'])}(${n()}, ${n()})`, () => `${of()}.${r.of(['slice', 'substring', 'substr'])}(${n()})`, () => `${of()}.charAt(${n()})`, () => 'src[i]', () => '"&amp;"', () => '"x"', () => 'i', () => 'part', () => '""', () => 'i * 0.5', () => 'null', () => 'long', () => 'o', () => 'g(src, i % 7)', () => '`<${' + `src.slice(${n()}, ${n()})` + '}|${i}>`', () => '(i % 7 === 6 ? bad : "k")'])();
        const plus = (d = 0) => { const a = v(), b = a === 'r' ? 'q' : 'r'; return r.of([() => `${a} += ${piece()}; `, () => `${a} += ${piece()}; `, () => `${a} += ${piece()} + ${piece()}; `, () => `${a} = ${a} + ${piece()}; `, () => `${a} = ${a} + ${piece()} + ${piece()} + ${piece()}; `, () => `${a} += \`\${${piece()}}, \${${piece()}}\`; `, () => `${a} += ${b}.slice(-9); `, () => `i % 3 && (${a} += ${piece()}); `, () => `i & 1 ? ${a} += ${piece()} : ${b} += ${piece()}; `, () => `v = ${a} + ${piece()}; kept.push(v); ${a} = ${r.of(["''", 'v', `${b}.slice(1)`])}; `, () => `{ const w = ${a} + ${piece()} + ${piece()}; ${a} = ${r.of(['w', '"n"'])}; kept.push(w); } `, () => `${a} += ${b}; `, () => `${a} += ${a}.slice(0, 2); `, () => d > 1 ? '' : `try { ${plus(d + 1)}} catch { ${plus(d + 1)}} `, () => d > 1 ? '' : `if (i % ${2 + r.int(6)} === 1) { ${plus(d + 1)}} `])(); };
        const other = () => { const a = v(), b = v(); return r.of([() => `kept.push(${a}); `, () => `if (i % 5 === 2) kept.push(${a}); `, () => `v = ${a}; `, () => `if (${a}.length > ${r.of([20, 60, 300, 700])}) ${a} = ${r.of(["''", 'v', `${a}.slice(-30)`, "'begin'", 'src'])}; `, () => `if (${a}) n++; `, () => `if (${a} !== 'T') n += ${a}.length; `, () => `bag[${a}] = i; `, () => `[${a}, ${b}] = [${b}, ${a}]; `, () => `n += keep(${a}); `, () => `kept.push({ ${a} }.${a}); `, () => `v = ${a} + 'z'; kept.push(v); `, () => `if (i === 9) gc(); `, () => `n += ${a}.charCodeAt(${a}.length - 1) | 0; `, () => `n += typeof ${a} === 'string'; `, () => `v = (${a} += 'w'); `, () => `kept.push(${a}.slice(1, 3)); `, () => `if (n > 1e9) return ${a}; `])(); };
        const body = Array.from({ length: 2 + r.int(4) }, () => r.chance(0.6) ? plus() : other()).join(''), change = r.chance(0.2) ? `if (j === ${r.of([20, 45])}) String.prototype.${r.of(['slice', 'substring', 'charAt'])} = function () { return "own"; }; ` : '';
        return `${pad}if (TURN) { const S = String.prototype, was = { slice: S.slice, substring: S.substring, charAt: S.charAt }, kept = [], bag = {}, src = 'The <b>quick</b> & "brown" fox \\u{1F600} jumps, and ', long = src.repeat(${r.of([3, 12, 20])}), odd = new String('object'), bad = { toString() { throw new RangeError('no'); } }, o = { toString() { return g(src, 3); } }; const keep = (x) => { kept.push(x); return x.length; }; const g = (t, n) => { let r = ''; for (let i = 0; i < n; i++) { r += t.slice(i, i + 3); r += '.'; } return r; }; const f = (${r.of(['part, m', 'part, m, r = part'])}) => { ${r.of(['let', 'var'])} ${r.of(['q = "", v = "", n = 0', 'q = part, v = "v", n = 0', 'q = "b", v = part, n = 0'])}; for (let i = 0; i < m; i++) { ${body}} return ${r.of(['r + "|" + q + v.length + n', 'r', '[r, q, v, n].join("|")', '(q += r, q + v)', 'r + src.slice(2, 9)', 'm & 1 ? r + src.substring(1, 6) + q : q + "end"', 'r + src.slice(3) + "|" + src.slice(4, 5)'])}; }; try { for (let j = 0; j < ${r.of([30, 60, 120])}; j++) { ${change}try { const x = f(${r.of(['"p"', 'src', '"" + j', '"part".repeat(j % 40)', '""'])}, ${r.of(['j % 30', '20', 'j & 1 ? 3 : 60'])}); if (j % 9 === 0) { log(x.length, x.slice(-60)); kept.push(x); } } catch (e) { log(e.name ?? e); } if (kept.length > 200) kept.length = 100; } } finally { Object.assign(S, was); } let h = 0; for (const k of kept) for (let i = 0; i < k.length; i += 7) h = (h * 31 + k.charCodeAt(i)) | 0; log(kept.length, h, Object.keys(bag).length, Object.keys(bag).join('').length); }\n`.replace(/\((part, m)\) => \{ (let|var) /, (_, a, k) => `(${a}) => { ${k} r = '', `);
      }
      case 167: { // texts that grow in variables that several functions share, while any of these reads them
        const v = () => r.of(['a', 'a', 'a', 'b', 'c']), leaf = () => r.of(['s', 's', 's', 'i', '"<"', '"&amp;"', '1.5', 'n', 'c', 'b', '""']), x = () => r.of([leaf, leaf, () => `(${leaf()} + ${leaf()})`, () => `${leaf()} + ${leaf()}`, () => 's.slice(1, 4)', () => 'o', () => 'get()', () => `\`\${${leaf()}}-\``])();
        const step = (d = 0) => { const w = v(), u = v(); return r.of([() => `${w} += ${x()}; `, () => `${w} += ${x()}; `, () => `${w} += ${leaf()}; `, () => `${w} += ${leaf()}; `, () => `${w} = ${w} + ${leaf()}; `, () => `${w} = ${w} + (${leaf()} + ${leaf()}); `, () => `kept.push(${w}); `, () => `was = ${w}; `, () => `kept.push(was); `, () => `${w} = ${u}; `, () => `if (${w}) ${w} += ','; `, () => `if (${w}.length > ${r.of([20, 70, 400])}) ${w} = ${r.of(["''", 's', 'was', `${w}.slice(-9)`])}; `, () => `n += ${w}.length; `, () => `n += ${w} === ${u} ? 1 : 2; `, () => `[${w}, ${u}] = [${u}, ${w}]; `, () => `bag[${w}] = i; `, () => `kept.push(${w}, (${w} += 'q'), ${w}); `, () => `put(${leaf()}); `, () => `put(${leaf()}); `, () => `kept.push(get()); `, () => `take(${w}, put(${leaf()}), ${w}); `, () => `if (i === 9) gc(); `, () => d > 1 ? '' : `if (i % ${2 + r.int(6)} === 1) { ${step(d + 1)}} `, () => d > 1 ? '' : `for (let c = s, k = 0; k < 3; k++, c += k) { kept.push(() => c); ${step(d + 1)}c += 'u'; } `, () => d > 1 ? '' : `try { ${step(d + 1)}} catch { ${step(d + 1)}} `, () => d > 1 ? '' : `(() => { ${r.of(['', "let b = 'in'; ", 'let c = s; '])}${step(d + 1)}${step(d + 1)}})(); `])(); };
        const some = (n) => Array.from({ length: 1 + r.int(n) }, () => step()).join('');
        return `${pad}if (TURN) { const kept = [], bag = {}; const take = (p, q, z) => { kept.push(p, z); }; const make = (first) => { ${r.of(['let', 'var'])} a = ${r.of(["''", 'first', "'x'"])}, b = ${r.of(["'b'", 'first', "''", '0'])}, c = 'c', n = 0, was = ''; const o = { toString() { ${r.of(["a += '!'; ", 'kept.push(a); ', '', "if (n > 1e4) throw new RangeError('no'); "])}return 'o'; } }; const put = (s, i = n) => { ${r.of([() => 'a += s; ', () => 'a += s; ', () => 'a += s; b += s; ', () => `${v()} = ${v()} + s; `])()}${r.of(['', '', 'return a; ', 'n++; '])}}; const get = () => ${v()}; const run = (s, i) => { if (a.length > 2000 || b.length > 2000 || c.length > 2000) { a = 'a'; b = ''; c = 'c'; } if (was.length > 2000) was = ''; ${some(5)}}; const cold = Function('get', 'put', 's', 'put(s); const w = get(); put("k"); return w;'); return { run, put, get, cold: (s) => cold(get, put, s), end: () => [a, b, c, n, was].join('|') }; }; for (let j = 0; j < ${r.of([20, 40])}; j++) { const m = make(${r.of(['"p"', '"" + j', '"part".repeat(j % 40)', '""'])}), l = make('l'); try { for (let i = 0; i < ${r.of([12, 40, 70])}; i++) { m.run(${r.of(['"s" + i', '"abc"', '"longer ".repeat(i % 9)', 'l.get()'])}, i); ${r.of(['', 'l.put("z");', 'm.put(i);', 'if (i % 7 === 3) kept.push(m.get());', 'if (i % 9 === 3) kept.push(m.cold("k" + i));', 'l.run("t", i);'])} if (m.get().length > 5000) break; } } catch (e) { log(e.name ?? e); } if (j % 7 === 0) log(m.end().slice(-80), l.end().length); kept.push(m.end()); if (kept.length > 400) kept.length = 200; } let h = 0; for (const e of kept) { const k = typeof e === 'function' ? e() : String(e); for (let i = 0; i < k.length; i += 7) h = (h * 31 + k.charCodeAt(i)) | 0; } log(kept.length, h, Object.keys(bag).length, Object.keys(bag).join('').length); }\n`;
      }
      case 168: { // names in `with`, of objects that change, and in functions within
        const N = ['a', 'b', 'c', 'd', 'f'], n = () => r.of(N), x = () => r.of([n, n, n, () => 'k', () => `typeof ${n()}`, () => `f(${n()})`, () => `(${n()} + 1)`, () => `[${n()}, ${n()}].join()`, () => `{ ${n()} }.${n()}`, () => 'u'])();
        const step = (d = 0) => r.of([() => `r += ${x()}; `, () => `r += ${x()} + ${x()}; `, () => `r += ${x()}; `, () => `${n()} = ${x()}; `, () => `var v = ${x()}; r += v; `, () => `${n()}++; `, () => `if (${n()}) { ${step(d + 1)}} `, () => `r += typeof ${n()} === 'function' ? 'F' : 'x'; `, () => `if (k % 9 === ${r.int(9)}) delete o.${n()}; `, () => `if (k % 7 === ${r.int(7)}) o.${n()} = ${r.of(['k', "'new'", 'undefined', '(z) => `${z}!`'])}; `, () => `r += '${n()}' in o; `, () => 'if (k === 9) gc(); ',
          () => d > 1 ? '' : `for (var i = 0; i < 3; i++) { ${step(d + 1)}${step(d + 1)}} `, () => d > 1 ? '' : `for (let e of [1, 'e']) { ${step(d + 1)}keep(() => e + ${x()}); } `, () => d > 1 ? '' : `[1, 2].forEach(function (e) { r += e; ${step(d + 1)}}); `, () => d > 1 ? '' : `with (${r.of(['p', '{ a: 1 }', '{ b: r.length, c: 2 }', 'Object.create(o)'])}) { ${step(d + 1)}${step(d + 1)}} `, () => d > 1 ? '' : `try { ${step(d + 1)}${step(d + 1)}} catch (e) { r += e.name; } `])();
        const own = () => r.of(['{ a: j, b: 2 }', '{ a: 1, f: (z) => z + 1 }', '{ c: "c", d: j / 2, a: "a" }', '{}', 'Object.create(up)', 'Object.create(up, { b: { get() { return "got" + typeof this.a; }, set(z) { this.a = z; }, configurable: true } })', 'new (class { constructor() { this.a = j; } get c() { return this.a + 1; } f(z) { return z + this.a; } })()', '{ a: 5, b: 6, [Symbol.unscopables]: { a: true, b: false } }', '[1, 2]', '{ __proto__: null, d: 1 }']);
        const body = `var r = '', u; ${r.of(['', 'var a = "own a"; ', 'let d = "own d"; ', 'function f(z) { return "<" + z + ">"; } '])}try { with (o) { ${Array.from({ length: 2 + r.int(5) }, () => step()).join('')}} } catch (e) { r += e.name; } return r;`;
        const changes = r.of(['', '', `if (j === 30) up.${n()} = "up"; if (j === 50) delete up.a; `, `if (j === 25) Object.prototype.${r.of(['a', 'b', 'c'])} = "all"; `, 'if (j === 40) up[Symbol.unscopables] = { a: 1, c: 1 }; ']);
        return `${pad}if (TURN) { const up = { a: 'up a', c: 'up c', d: 3 }, held = [], keep = (g) => { if (held.length < 20) held.push(g); }; const F = Function('o', 'p', 'k', 'gc', 'keep', 'a', 'b', 'c', 'd', 'f', ${JSON.stringify(body.replace(/(var|let) (a|d) = /g, '$2 = ').replace('function f(z)', 'f = function (z)'))}); try { for (let j = 0; j < ${r.of([20, 60, 120])}; j++) { ${changes}const o = ${r.chance(0.5) ? own() : `j % ${2 + r.int(5)} ? ${own()} : ${own()}`}, r = String(F(o, ${own()}, j, gc, keep, 'A', 7, undefined, j, (z) => z)); if (j % 7 === 0) log(r.slice(0, 200), Object.keys(o).join()); } log(held.map((g) => { try { return String(g()); } catch (e) { return e.name; } }).join()); } finally { delete Object.prototype.a; delete Object.prototype.b; delete Object.prototype.c; } }\n`;
      }
      case 169: { // several names for one text, in variables of one function, shared ones, properties and elements: sums with empty texts give it as it is, and then each name grows
        const P = ['x', 'y', 'z', 'a', 'b', 'c', 'o.p', 'o.q', 'l[0]', 'l[1]'], few = r.of([['a', 'b'], ['a', 'b', 'c'], ['a', 'b', 'c'], ['x', 'y'], ['x', 'y', 'z'], ['o.p', 'o.q', 'x'], ['l[0]', 'l[1]', 'y'], ['x', 'a', 'o.p'], P]), n = () => r.of(few), e = () => r.of(["''", "''", 'none', 'none', 'nil()', '(i & 1 ? "" : none)']);
        const same = () => { const u = n(); return r.of([u, `${u} + ''`, `'' + ${u}`, `${u} + ${e()}`, `${e()} + ${u}`, `\`\${${u}}\``, `\`\${${e()}}\${${u}}\``, `${u} + ${e()} + ${e()}`, `${e()} + ${e()} + ${u}`, `${u}.concat(${e()})`, `${u}.slice(0)`, `String(${u})`, `give(${u})`, `more(${u})`]); };
        const step = (d = 0) => { const w = n(), begin = () => { const u = n(); return `${r.of(['', `${u} += 's'; `])}${w} = ${r.of(["''", 'none', e()])}; ${r.of([`${w} += ${u}`, `${w} = ${w} + ${u}`])}; ${r.of([`${u} += 'u'`, `${u} = ${u} + s`, `${w} += 'r'`])}; `; }; return r.of([() => `${w} = ${same()}; `, () => `${w} = ${same()}; `, begin, begin, () => `${w} += ${r.of(["'w'", "'w'", 's', 'i'])}; `, () => `${w} += ${r.of(["'v'", 's'])}; `, () => `${w} = ${w} + ${r.of(["'t'", 's', e()])}; `, () => `${w} += ${e()}; `, () => `${w} += ${n()}; `, () => `kept.push(${same()}); `, () => 'put(s); ', () => 'take(); ', () => `${w} = get(); `, () => d > 1 ? '' : `for (let k = 0; k < ${r.of([2, 12])}; k++) ${w} += ${r.of(["'k'", 's', 'k'])}; `, () => d > 1 ? '' : `if (i % ${2 + r.int(4)} === 1) { ${step(d + 1)}${step(d + 1)}} `, () => d > 1 ? '' : `(() => { ${step(d + 1)}${step(d + 1)}})(); `])(); };
        const all = P.join(', '), body = Array.from({ length: 3 + r.int(6) }, () => step()).join(''), shared = () => r.of(['a', 'b', 'c']);
        return `${pad}if (TURN) { const kept = [], none = 'x'.slice(1), nil = () => none, give = (t) => t + '', more = (t) => { let v = ''; v += t; return v + none; }; let a = 'a', b = '', c = 'c'; const put = (s) => { ${shared()} += s; }, take = () => { ${shared()} += ${shared()}; }, get = () => ${r.of(["a", "b + ''", "'' + c"])}; const f = (s, i) => { let x = s, y = '', z = 'z'; const o = { p: 'p', q: '' }, l = ['l', '']; if (i % 5 === 0 || a.length + b.length + c.length > 900) { a = 'a'; b = ''; c = 'c'; } ${body}return [${all}].map((t) => t.length > 90 ? t.length + t.slice(0, 30) + t.slice(-50) : t).join('|'); }; let h = 0; for (let i = 0; i < ${r.of([100, 400])}; i++) { const t = f(${r.of(["'s' + i", "'abc'", "'longer '.repeat(i % 9)", "''"])}, i); for (let k = 0; k < t.length; k++) h = (h * 31 + t.charCodeAt(k)) | 0; if (i % 50 === 9) log(t); if (kept.length > 300) kept.length = 200; } for (const t of kept) for (let k = 0; k < t.length; k += 3) h = (h * 31 + t.charCodeAt(k)) | 0; log(kept.length, h); }\n`;
      }
      case 165: { // names, values and entries of objects: of several shapes, some made just before, with accessors, indexes, symbols and hidden names, which change meanwhile
        const v = () => r.of(['j', 'j * 0.5', '"t" + j', 'null', 'undefined', '[j]', '{ j }', '3n', 'S', 'text']), key = () => r.of(['a', 'b', 'c', 'd', 'e', 'x1', '"long name"', 'é', '1', '0', '[S]', '["k" + (j & 1)]']);
        const made = () => r.of([() => `{ ${Array.from({ length: r.of([0, 1, 2, 3, 4, 5, 8, 9, 12]) }, () => `${key()}: ${v()}`).join(', ')} }`, () => `{ ...o, ${key()}: ${v()} }`, () => `make(j)`, () => `new Two(j)`, () => `{ a: 1, get b() { t++; ${r.of(['', 'delete this.c; ', 'this.z = 1; '])}return j; }, c: 2 }`, () => r.of(['[j, , 2]', '"ab"', 'null', 'j', 'Object.create({ up: 1 }, { hid: { value: 1 }, seen: { value: j, enumerable: true } })', 'new Map([[1, 2]])', 'function () {}', 'new Proxy({ p: 1 }, {})', 'Object.freeze({ a: j })'])])();
        const of = () => r.of(['o', 'o', 'many[j % many.length]', 'many[j % many.length]', made()]), f = () => r.of(['entries', 'entries', 'entries', 'keys', 'values']);
        const use = () => r.of([() => `for (const [k, x] of Object.entries(${of()})) said.push(k, typeof x); `, () => `for (const e of Object.${f()}(${of()})) { said.push(String(e).length); ${r.of(['', 'if (t++ % 7 === 3) break; ', 'o.a = t; '])}} `, () => `{ const l = Object.${f()}(${of()}); l.push(j); said.push(l.length, typeof l[0]); keep = l; } `, () => `{ const l = Object.entries(${of()}); if (l.length > 0) { l[0][1] = "own"; l[0].push(3); said.push(l[0].join(), l.at(-1).length); } keep = l; } `, () => `said.push(Object.${f()}(${of()}).map((e) => typeof e).join("")); `, () => `Object.${f()}(${of()}).forEach((e, i) => { said.push(i, Array.isArray(e) ? String(e[0]) : typeof e); }); `, () => `said.push(Object.keys(Object.fromEntries(Object.entries(${of()}))).join()); `, () => `said.push(JSON.stringify(keep, (k, x) => typeof x === "bigint" || typeof x === "function" || typeof x === "symbol" ? typeof x : x)?.slice(0, 90)); `])();
        const change = r.of(['', '', 'if (j === 40) o.more = 1; ', 'if (j === 40) delete o.a; ', 'if (j % 9 === 4) gc(); ', 'if (j === 50) Object.defineProperty(o, "a", { enumerable: false }); ', 'if (j === 50) Object.defineProperty(o, "b", { get() { return ++t; }, enumerable: true, configurable: true }); ', 'if (j === 45) o = [1, 2]; ', 'if (j === 60) Object.entries = (x) => [["mine", typeof x]]; ', 'if (j === 30) for (let i = 0; i < 90; i++) o["m" + i] = i; ']);
        return `${pad}if (TURN) { const said = [], S = Symbol('S'), text = 'x', was = Object.entries; let t = 0, keep = null, j = 0; const make = (j) => ({ a: j, b: [j], c: 'c' }); class Two { #p = 1; constructor(j) { this.x = j; this.y = -j; } } let o = ${made()}; o ??= { a: 1, b: 2 }; const many = [${Array.from({ length: r.of([1, 2, 5]) }, made).join(', ')}]; const f = () => { ${use()}${use()}}; try { for (; j < ${r.of([40, 120, 250])}; j++) try { ${change}f(); } catch (e) { said.push(e.name); } } finally { Object.entries = was; } log(t, said.length, said.join().slice(-1500)); }\n`;
      }
      case 179: { // lists searched for values of all kinds, in both directions and from an index on, and elements and characters before the first and behind the last one, while lists and prototypes change
        const l = () => r.of(['l', 'l', 'ls[j % ls.length]', 'ls[j % ls.length]', 'ls[0]', '[j, 1, "a"]', 'e', '[]', 'l.slice(j % 4)', 't']), x = () => r.of(['vs[j % vs.length]', 'vs[j % vs.length]', 'vs[j & 3]', 'j % 5', '0', '-0', 'j % 3 ? 1 : 1.5', '"a"', 't[j % 3]', 'vs[0]', 'sy', 'l[2]', 'NaN', 'undefined']);
        const i = () => r.of(['j % 5', 'j % 5', '0', '1', '(j % 5) - 1', '-1', 'j % 40', 'j < 70 ? 1 : 1.5', 'j < 60 ? 2 : undefined', 'l.length - 1', '99']), amid = (e) => r.of([e, e, e, `(j === 40 ? (l.push(${x()}), ${e}) : ${e})`, `(j === 60 ? (l.length = 1, ${e}) : ${e})`, `(j === 70 ? (Array.prototype[-1] = 'up', ${e}) : ${e})`]);
        const use = () => r.of([() => `${l()}.${r.of(['indexOf', 'lastIndexOf', 'includes'])}(${amid(x())})`, () => `${l()}.${r.of(['indexOf', 'lastIndexOf', 'includes'])}(${x()}, ${amid(i())})`, () => `(z = ${l()})[z.length - 1]`, () => `e[e.length - 1]`, () => `t[(j % 4) - 1]`, () => `${l()}[${amid(i())}]`, () => `q[(j % 3) - 1]`, () => `at(${l()}, ${i()})`, () => `(z = ${l()})[z.length - ${1 + r.int(9)}]`]);
        const change = () => r.of(['', '', '', '', `if (j === ${20 + r.int(70)}) l = ls[${r.int(6)}]`, `if (j === ${30 + r.int(60)}) ${r.of(['Array', 'String', 'Object'])}.prototype['-1'] = ${r.of(['"up"', '5'])}`, `if (j === ${50 + r.int(40)}) for (const p of [Array, String, Object]) delete p.prototype[-1]`, `l[j % 4] = ${x()}`, `if (j === 45) delete l[1]`, `if (j % 20 === 7) l.pop()`, `if (j === 55) Object.freeze(l)`]);
        const body = Array.from({ length: 2 + r.int(5) }, () => `try { ${change()}; z = ${use()()}; log(typeof z === 'object' && z ? 'o' : typeof z === 'symbol' ? 'sy' : z); } catch (e) { log(e.name); } `).join('');
        return `${pad}if (TURN) { const sy = Symbol('sy'), e = [], q = { '-1': 'q', 0: 'n' }, at = (l, i) => l[i], vs = [1, 0, 'a', 'b' + String('c'), sy, e, 1.5, null, true, 7n, -0, undefined, NaN]; let z, t = 'abca';
${pad}  const ls = [[1, 0, 'a', 'bc', sy, e, 1, 0, 'a'], [], [1.5, 2, , 3], ['a', 'bc', 'a'], [-0, NaN, null, undefined, true], Array.from({ length: 30 }, (_, i) => i % 7), Object.freeze([1, 0, 1]), Object.assign([1], { '-1': 'own' })]; let l = ls[${r.int(6)}];
${pad}  try { for (let j = 0; j < ${r.of([90, 130])}; j++) { ${body}} } finally { for (const p of [Array, String, Object]) delete p.prototype[-1]; } }\n`;
      }
      case 180: { // short lists joined, with elements and separators of all kinds, while lists, elements, prototypes and `join` itself change, also within the toString of an element
        const x = () => r.of(['vs[j % vs.length]', 'vs[j % 5]', 'vs[j % 5]', 'j', 'j & 7', '-j', 'j / 4', '"k" + (j & 3)', 'long', 'rope', 's', 'undefined', 'null', '""', '"é"', 'j < 60 ? j : o', 'j * 1e20', '[j, 2]', 'l', 'String.fromCharCode(j, 65)', 'String.fromCharCode(j + 60, j < 60 ? 66 : 66.5, j)', 'String.fromCharCode(j, j * 900, 0, j < 80 ? 67 : "70")']);
        const sep = () => r.of(['', '', '"."', '"."', '", "', '""', 's2', 'j < 50 ? "-" : 5', 'undefined', 'j % 30 ? "/" : { toString: () => (l.push(j), "+") }', 'rope', 'long']);
        const list = () => r.of([() => `[${x()}, ${x()}, ${x()}]`, () => `[${x()}, ${x()}]`, () => `[${x()}]`, () => 'l', () => 'l', () => 'ls[j % ls.length]', () => `ls[${r.int(4)}]`, () => 'l.slice(j & 1)', () => `[${x()}, , ${x()}]`, () => '[]'])();
        const amid = (e) => !e ? e : r.of([e, e, e, e, `(j === ${30 + r.int(60)} ? (${r.of(['l.length = 1', 'l[1] = o', 'l.push("p")', 'delete l[0]', 'Object.freeze(l)', 'Array.prototype[1] = "up"', 'Array.prototype.join = mine'])}, ${e}) : ${e})`]);
        const use = () => r.of([() => `z = ${list()}.join(${amid(sep())})`, () => `z = ${list()}.join(${amid(sep())})`, () => `z = ${list()}.join(${sep()})`, () => `s = ${list()}.join(${sep()}).slice(0, 50); z = s`, () => `z = m[[j & 1, "a"].join("_")]`, () => `z = [s, j].join(${sep()}).length`, () => `z = \`\${${list()}}\``, () => `z = ${list()}.join(${sep()}) === ${list()}.join(${sep()})`, () => `z = [].join.call(${list()}, ${sep()})`]);
        const change = () => r.of(['', '', '', '', `if (j === ${20 + r.int(70)}) l = ls[${r.int(5)}]`, `l[j % 5] = ${x()}`, `if (j % 25 === 24) l = ['n', j]`, `if (j === 70) { Array.prototype.join = join; delete Array.prototype[1]; }`]);
        const body = Array.from({ length: 2 + r.int(4) }, () => `try { ${change()}; ${use()()}; log(typeof z === 'string' && z.length > 60 ? z.length + z.slice(0, 20) + z.slice(-20) : z); } catch (e) { log(e.name); } `).join('');
        return `${pad}if (TURN) { const join = Array.prototype.join, mine = function (s) { return 'mine' + this.length + s; }, m = { '0_a': 'first', '1_a': 'second' }; let deep = 0, z, s = 'st', s2 = '; ', rope = 'r'.repeat(70) + deep; const long = 'lo'.repeat(300);
${pad}  let l = ['a', 1, 'b']; const o = { toString() { if (deep > 2) return 'o'; deep++; try { return 'o' + l.join('|') + [1, 'x'].join('*'); } finally { deep--; } } };
${pad}  const vs = ['a', 'bc', 1, 25, '', 0.5, null, undefined, true, -0, 1e21, NaN, o, 7n, Symbol('q'), [1, [2]]], ls = [['one', 'two'], [1, 2, 3], ['x', 1.5, null], [], Array.from({ length: ${r.of([31, 32, 33, 60])} }, (_, i) => i), Object.freeze(['f', 0]), [o, 'k'], [, 'h']];
${pad}  try { for (let j = 0; j < ${r.of([90, 130])}; j++) { ${body}} } finally { Array.prototype.join = join; delete Array.prototype[1]; } }\n`;
      }
      case 181: { // tags of objects that their prototypes have, while tags, getters and prototypes change
        const what = () => r.of(['u', 'u', 'b', 'mp', 'vs[j % vs.length]', 'vs[j % 4]', 'vs[j & 1]', 'k', 'k2', '{}', 'new Map()', 'new K()', 'new Uint16Array(j & 3)', '5n', 'j', '"s"', 'px', '[j]', 'Object.create(k)']);
        const ask = (e) => r.of([`Object.prototype.toString.call(${e})`, `ts.call(${e})`, `tag(${e})`, `tag(${e}).slice(8, -1)`, `(tag(${e}) === ${r.of(['"[object Uint8Array]"', '"[object Map]"', '"[object Kk]"', '"[object ArrayBuffer]"'])})`, `(${e})[T]`]);
        const turn = () => 20 + r.int(70);
        const change = () => r.of(['', '', '', '', '', `if (j === ${turn()}) K.prototype[T] = ${r.of(['"Other"', '5', 'undefined', '"x".repeat(80)', '"Kk"'])}`, `if (j === ${turn()}) def(${r.of(['K.prototype', 'k', 'u', 'mp', 'b', 'Uint8Array.prototype', 'Object.getPrototypeOf(k2)'])}, ${r.of(['{ value: "New", configurable: true }', '{ get() { return "G" + (this === k); }, configurable: true }', '{ value: j, configurable: true }'])})`, `if (j === ${turn()}) delete ${r.of(['K.prototype', 'k', 'u', 'mp'])}[T]`, `if (j === ${turn()}) Object.setPrototypeOf(${r.of(['k', 'mp', 'u', 'b'])}, ${r.of(['null', 'K.prototype', 'Map.prototype', 'Int8Array.prototype', 'Object.prototype'])})`, `if (j === ${turn()}) ${r.of(['u = new Float32Array(1)', 'u = mp', 'b = u', 'mp = new Set()', 'k = new (class extends K {})()', 'Object.freeze(K.prototype)'])}`, `if (j === ${turn()}) def(Map.prototype, { value: "Mm", configurable: true })`, `if (j === ${turn()}) def(TA, { ${r.of(['value: "Ty"', 'get() { return "ty"; }', 'get: was.get'])}, configurable: true })`]);
        const body = Array.from({ length: 2 + r.int(4) }, () => `try { ${change()}; log(${ask(what())}); } catch (e) { log(e.name); } `).join('');
        return `${pad}if (TURN) { const T = Symbol.toStringTag, ts = Object.prototype.toString, tag = (v) => ts.call(v), def = (o, d) => { Object.defineProperty(o, T, d); }, TA = Object.getPrototypeOf(Uint8Array.prototype), was = Object.getOwnPropertyDescriptor(TA, T), wasMap = Object.getOwnPropertyDescriptor(Map.prototype, T);
${pad}  class K {} K.prototype[T] = 'Kk'; let u = new Uint8Array(3), b = u.buffer, mp = new Map(), k = new K(), k2 = new (class extends K { constructor() { super(); this.q = 1; } })(); const px = new Proxy(u, {}), vs = [u, b, mp, k, {}, [1], null, new DataView(b), new Int32Array(1), Promise, new Date(0), Symbol('y')];
${pad}  try { for (let j = 0; j < ${r.of([90, 130])}; j++) { ${body}} } finally { Object.defineProperty(TA, T, was); Object.defineProperty(Map.prototype, T, wasMap); delete Uint8Array.prototype[T]; } }
`;
      }
      case 182: { // constructors that many classes share: fields, super(...args), lists of all lengths, while classes, prototypes and what is returned change
        const val = () => r.of(['j', '"t"', 'undefined', '[]', '{}', 'null', 'j / 2', 'this.a', '() => this', 'function () {}', 'n++']);
        const name = () => r.of(['a', 'b', 'c', 'd', '#p', '#p', '#q', '[sy]', '["e" + (j & 1)]', '3', 'constructor2']);
        const fields = () => [...new Set(Array.from({ length: r.int(5) }, name))].map((f) => `${f}${r.int(6) ? ` = ${val()}` : ''};`).join(' ');
        const args = () => r.of(['...x', '...x', '...x', '...x, 1', 'x[0]', '', '...x.slice(1)']);
        const cls = (base) => `class ${r.of(['', 'Nm'])} extends ${base} { ${fields()} ${r.of(['', `constructor(...x) { super(${args()}); ${r.of(['', 'this.m = x.length;', 'this.a = 5;', 'this.z = new.target === undefined;'])} }`, `constructor(...x) { super(${args()}); }`])} }`;
        const turn = () => 20 + r.int(70);
        const change = () => r.of(['', '', '', '', `if (j === ${turn()}) Object.setPrototypeOf(M1, ${r.of(['A', 'B', 'F', 'Array', 'Map', 'R'])})`, `if (j === ${turn()}) Object.defineProperty(${r.of(['A', 'M1', 'M2'])}.prototype, '${r.of(['a', 'b', 'm'])}', { set(v) { log('set'); }, get() { return 'got'; }, configurable: true })`, `if (j === ${turn()}) back = ${r.of(['() => ({ a: 1, b: 2 })', '() => Object.freeze({ a: 1 })', '() => [1]', '() => same', '() => new Proxy({}, {})', '() => Object.preventExtensions({ a: 0 })', '() => { const o = { q: 1, a: 2, w: 3 }; delete o.q; return o; }'])}`, `if (j === ${turn()}) l.push(j)`, `ks[j % ks.length] = ${cls(r.of(['M1', 'M2', 'A']))}`]);
        const make = () => r.of(['new ks[j % ks.length](...l)', 'new ks[j % ks.length](...ls[j % 7])', 'new ks[j % ks.length]()', 'new ks[j % ks.length](j, 2)', 'new ks[j & 1](...ls[j & 3])', 'new M2(...ls[j % 7])', 'new M1(...l)', 'new fs[j % 6](...ls[j % 7])']);
        const body = Array.from({ length: 1 + r.int(3) }, () => `try { ${change()}; tell(${make()}); } catch (e) { log(e.name + e.message.slice(0, 40)); } `).join('');
        return `${pad}if (TURN) { const sy = Symbol('sy'), same = {}; let n = 0, j = 0, back = () => undefined; const l = [1, 'k'], ls = [[], [1], [1, 2], ['a', 'b', 'c'], [1, 2, 3, 4, 5, 6, 7, 8, 9], Array.from({ length: 35 }, (_, i) => i), [, 1]];
${pad}  class A { ${fields().replace(/this\.a/g, '1')} constructor(a = 'no', ...m) { this.a = a; this.n = m.length; } } class B { constructor() { this.count = arguments.length; } } class R { constructor() { return back(); } } function F(x) { this.f = x; }
${pad}  const Mix = (Base) => ${cls('Base')}; class M1 extends Mix(A) { ${fields()} } class M2 extends Mix(${r.of(['B', 'R', 'F', 'Mix(A)'])}) {} const fs = [A, B, F, M1, M2, Array];
${pad}  const tell = (o) => log(Reflect.ownKeys(o).slice(0, 12).map((k) => { const d = Object.getOwnPropertyDescriptor(o, k), v = d.value; return String(k) + (typeof v === 'function' ? 'f' + v.name : typeof v === 'object' && v ? 'o' : String(v)) + (d.writable ? 'w' : '') + (d.enumerable ? 'e' : '') + (d.configurable ? 'c' : ''); }).join() + (o instanceof M1));
${pad}  const ks = Array.from({ length: ${r.of([2, 5, 9, 14])} }, (_, i) => i & 1 ? ${cls('M1')} : ${cls('M2')});
${pad}  for (j = 0; j < ${r.of([90, 130])}; j++) { ${body}} }
`;
      }
      case 183: { // constructors, and functions that fill a literal, that call something between two fields, which now and then changes the object
        const f = () => r.of(['a', 'b', 'c', 'd', 'e', 'f', 'g']), val = (o) => r.of(['j', '"t" + (j & 3)', 'j / 2', 'undefined', '[j]', `${o}.a`, `${o}.${f()}`, `call(${o})`, `sub(${o})`, 'new Q(j)', '() => j']);
        const step = (o) => r.of([() => `${o}.${f()} = ${val(o)};`, () => `${o}.${f()} = ${val(o)};`, () => `${o}.${f()} = ${val(o)};`, () => `call(${o});`, () => `call(${o});`, () => `sub(${o});`, () => `log(${o}.${f()});`, () => `if (j ${r.of(['& 1', '% 9 === 4', '< 70'])}) ${o}.${f()} = ${val(o)};`, () => `for (let i = 0; i < ${r.int(4)}; i++) { ${o}.${f()} = i; call(${o}); }`, () => `try { ${o}.${f()} = call(${o}); } finally { ${o}.${f()} = 1; }`])();
        const steps = (o) => Array.from({ length: 3 + r.int(6) }, () => step(o)).join(' ');
        const turn = () => 20 + r.int(70);
        const way = () => r.of(['() => 1', '() => 1', '(o) => { o.x = 1; }', '(o) => { o.c = 2; o.y = j; }', '(o) => { delete o.a; }', '(o) => { Object.freeze(o); }', '(o) => { Object.preventExtensions(o); }', '(o) => { Object.defineProperty(o, "d", { get() { return j; }, set(v) { log("set"); }, configurable: true, enumerable: true }); }', '(o) => { Object.setPrototypeOf(o, up); }', '(o) => { last = Object.create(o); }', '(o) => { for (let i = 0; i < 12; i++) o["k" + i] = i; }', '() => { throw 5; }']);
        const body = Array.from({ length: 1 + r.int(3) }, () => `try { ${r.of(['', '', `if (j === ${turn()}) way = ${way()};`, `if (j % 11 === 5) way = ${way()}; else way = same;`])} tell(${r.of(['new A(j)', 'new B(j)', 'new C(j)', 'lit(j)', 'new ks[j % 3](j)'])}); } catch (e) { log(e.name ?? e); } `).join('');
        return `${pad}if (TURN) { let j = 0, last; const same = ${way()}, up = { set b(v) { log('up'); }, get g() { return 'g'; } }; let way = same; const call = (o) => { try { way(o); } finally { j | 0; } return j; }, sub = (o) => o.a; class Q { constructor(v) { this.v = v; } }
${pad}  class A { constructor(v) { this.a = v; ${steps('this')} } } class B extends A { constructor(v) { super(v); ${steps('this')} } } class C { ${f()} = call(this); ${f()} = 5; constructor(v) { ${steps('this')} this.fill(v); ${steps('this')} } fill(v) { ${steps('this')} } } const ks = [A, B, C];
${pad}  const lit = (v) => { const o = ${r.of(['{}', '{ a: v }', '{ a: v, b: 1 }', '[v]'])}; ${steps('o')} return o; };
${pad}  const tell = (o) => log(Reflect.ownKeys(o).map((k) => { const d = Object.getOwnPropertyDescriptor(o, k), v = d.value; return String(k) + (typeof v === 'function' ? 'f' : typeof v === 'object' && v ? 'o' : String(v)) + (d.writable ? 'w' : '') + (d.configurable ? 'c' : ''); }).join() + Object.isFrozen(o));
${pad}  for (j = 0; j < ${r.of([90, 130])}; j++) { ${body}} }
`;
      }
      case 178: { // collections of all four kinds, made and filled one by one, with keys of all kinds, some of them kept, while the collector works and their methods change
        const k = () => r.of(['ks[j % ks.length]', 'ks[j % ks.length]', '{ j }', 'ks[0]', 'last', 'j', '"t" + (j & 3)', 'j % 9 ? ks[1] : 5']), v = () => r.of(['j', '{ j }', 'c', '"v" + j', 'last', 'undefined']);
        const kind = () => r.of(['WeakMap', 'WeakMap', 'WeakSet', 'Map', 'Set', 'WM', 'WS', 'j < 60 ? WeakMap : Map', 'j % 5 ? WeakSet : Set']), puts = (o) => `(${o}.set ? ${o}.set(${k()}, ${v()}) : ${o}.add(${k()}))`;
        const use = () => r.of([() => puts('c'), () => puts('c'), () => puts('c'), () => `z = c.has(${k()})`, () => `z = c.get && c.get(${k()})`, () => `z = c.delete(${k()})`, () => `z = c.delete(${k()})`, () => `z = c.size`, () => `kept.push(c)`, () => `c = kept[j % kept.length]`,
          () => `if (j % 25 === 9) gc()`, () => `z = ${puts('c')} === c`, () => `if (j === ${40 + r.int(40)}) WeakMap.prototype.${r.of(['set', 'get', 'has', 'delete'])} = function (x) { return this; }`, () => `z = String(c)`, () => `if (j === ${30 + r.int(50)}) Reflect.setPrototypeOf(c, ${r.of(['Map.prototype', 'WeakSet.prototype', 'null'])})`]);
        const body = Array.from({ length: 3 + r.int(6) }, () => `try { ${use()()}; } catch (e) { z = e.name; } log(z === c ? 'c' : typeof z === 'object' && z ? Object.keys(z).join() + (z.j | 0) : z); `).join('');
        return `${pad}if (TURN) { const { set, get, has, delete: gone } = WeakMap.prototype, ks = [{ a: 1 }, [1], () => 1, Symbol('k'), { b: 2 }], kept = [new WeakMap()]; let z, last = ks[1]; class WM extends WeakMap { constructor() { super(); this.own = 1; } } class WS extends WeakSet {}
${pad}  try { for (let j = 0; j < ${r.of([90, 130])}; j++) { let c = new (${kind()})(${r.of(['', '', '', 'null', '[]'])}); ${body}last = { j }; if (kept.length > 9) kept.length = 3; } } finally { Object.assign(WeakMap.prototype, { set, get, has, delete: gone }); } }\n`;
      }
      case 185: { // texts of all lengths and origins as keys of maps and sets, and as names, before they grow and after, and read elsewhere
        const n = () => r.of(['j % 9', 'j % 9', 'j % 34', 'j % 70', '3', '8', '63', '64', '65', 'j']), k = () => r.of(['k', 'k', 'k', 'k', 'ks[j % ks.length]', 'ks[j % ks.length]', `long.slice(${n()})`, `long.slice(${r.int(4)}, ${n()})`, '"ab"', 'TEXTS[j % 12]', 'k + "x"', 'k + k', '"n" + (j & 7)', 'k.slice(1)', '`${k}-${j & 3}`', 'String(j % 5)', 'j % 5', 's']);
        const use = () => r.of([() => `m.set(${k()}, j)`, () => `m.set(${k()}, j)`, () => `t.add(${k()})`, () => `log(m.get(${k()}))`, () => `log(m.get(${k()}))`, () => `log(m.has(${k()}), t.has(${k()}))`, () => `log(m.delete(${k()}))`, () => `log(bag[${k()}])`, () => `bag[${k()}] = j`, () => `k = ${k()}`, () => `k += ${r.of(['"y"', 'j & 7', 'long.slice(0, 9)', 'k'])}`, () => `k = Object.keys({ [${k()}]: 1 })[0]`, () => `k = [...${k()}].join("")`,
          () => `if (!m.has(${k()})) m.set(${k()}, c++)`, () => `ks.push(k)`, () => `log(new Map([[${k()}, 1], [${k()}, 2]]).get(${k()}))`, () => `if (j % 30 === 17) gc()`, () => `if (j === 40) m.clear()`, () => `log(k === ${k()}, k.length)`]);
        const body = Array.from({ length: 3 + r.int(6) }, () => `${use()()}; `).join('');
        return `${pad}if (TURN) { const m = new Map([['ab', 1], ['n3', 2]]), t = new Set(), bag = { ab: 1, n2: 2 }, long = ${r.of(['piece(700, 1)', 'piece(90, 2)', 'TEXTS[8]', '"\\u20ac".repeat(40) + piece(50, 3)'])}, ks = ['ab', 'n1', long.slice(0, 5)]; let k = ks[2]; for (let j = 0; j < ${r.of([40, 120, 120])}; j++) { try { ${body}} catch (e) { log(e.name); } if (k.length > 900 || typeof k !== 'string') k = long.slice(0, j % 20); if (ks.length > 20) ks.length = 4; } log([...m].slice(-30)); log(t.size, [...t].slice(-20)); log(Object.keys(bag).slice(-20)); }\n`;
      }
      case 184: { // generator functions made anew each time and run by hand, as compilers write async functions, with prototypes and methods that change
        const y = () => r.of(['yield a', 'yield j', 'yield* [a, j]', 'yield (yield a)', 'yield { a }', 'yield* up(2)', 'yield']), part = () => r.of([() => `${y()}; `, () => `t += +(${y()}) || 1; `, () => `try { ${y()}; } catch (e) { said.push(e); yield 'c'; } finally { t++; } `, () => `if (j & 1) return ${r.of(['j', '{ j }', 'this'])}; `, () => 'if (j % 7 === 6) throw "own"; ', () => `for (let i = 0; i < ${r.int(4)}; i++) ${y()}; `])();
        const body = () => `${part()}${part()}${r.of(['', 'return a; ', 'return yield 1; '])}`, make = () => r.of([() => `function* (a) { ${body()}}`, () => `function* (a = j, ...o) { ${body()}}`, () => `{ *m(a) { ${body()}} }.m`, () => `class { static *m(a) { ${body()}} }.m`, () => `function* again(a) { ${body()}if (!a) yield* again(1); }`])().replace(/^([{c].*)$/s, '($1)').replace(/\((.*)\.m\)$/s, '($1).m');
        const odd = () => r.of(['[1, j].values()', 'new Map([[1, j]]).entries()', '{ next(v) { return { value: v, done: false }; } }', 'up(3)', 'null', 'new Set([j])[Symbol.iterator]()', 'Object.create(up(1))']), when = () => r.of(['j === 40', 'j === 70', 'j % 9 === 8', 'j > 60']);
        const touch = () => r.of(['', '', '', '', `if (${when()}) g.prototype = ${r.of(['{}', 'null', '5', 'up.prototype', 'GP', '{ next: () => ({ value: "q", done: true }), __proto__: GP }'])}; `, `if (${when()}) g.prototype.${r.of(['next', 'return', 'k'])} = function (v) { return { value: 'own', done: true }; }; `, `if (${when()}) Object.setPrototypeOf(g.prototype, ${r.of(['null', '{}', 'GP', 'AP'])}); `]);
        const then = () => r.of(['', '', '', `if (${when()}) i.${r.of(['next', 'k', 'return'])} = () => ({ done: true }); `, `if (${when()}) Object.setPrototypeOf(i, ${r.of(['null', 'up(1)', 'GP'])}); `, `if (${when()}) i = ${odd()}; `, `if (${when()}) Object.freeze(i); `, 'if (j % 50 === 49) gc(); ']);
        const above = r.of(['', '', '', `if (j === ${r.of([30, 75])}) GP.next = function (v) { c++; return step.call(this, v); }; `, `if (j === ${r.of([30, 75])}) delete GP.next; if (j === 80) GP.next = step; `, `if (j === 50) GP.return = () => ({ value: "r" }); `]);
        const run = () => r.of([() => 'for (let n = 0; n < 4; n++) { const s = i.next(n); said.push(s.value, s.done); if (s.done) break; } ', () => 'go(i, i.next()); ', () => 'said.push(...i); ', () => `{ const s = i.next(); said.push(typeof s.value, i.${r.of(['return', 'throw'])}(j).done); } `, () => 'for (const v of i) { said.push(typeof v); if (t % 5 === 4) break; } ', () => 'said.push(i.next().value, Object.getPrototypeOf(i) === g.prototype, Object.keys(i).length); '])();
        return `${pad}if (TURN) { const said = [], GP = Object.getPrototypeOf(Object.getPrototypeOf((function* () {})())), AP = Object.getPrototypeOf(Object.getPrototypeOf((async function* () {})())), step = GP.next, was = GP.return; let t = 0; const up = function* (n) { for (let i = 0; i < n; i++) yield i; }, go = (i, s) => { for (let n = 0; n < 9 && !s.done; n++) { said.push(s.value); s = i.next(s.value); } return s.value; }; const f = function (j) { let g = ${make()}; ${touch()}let i = ${r.of(['g(j)', 'g.apply(this, [j])', 'g.call({ j }, j)', 'g.apply(this, arguments)', 'g()'])}; ${then()}${run()}${r.of(['', 'return i; '])}}; try { for (let j = 0; j < ${r.of([60, 130])}; j++) try { ${above}f(j); } catch (e) { said.push(e?.message ?? e); } } finally { GP.next = step; GP.return = was; } log(t, said.length, said.slice(-60).map((v) => typeof v === 'object' ? typeof v : String(v)).join()); }\n`;
      }
      case 177: { // `new Array(n)` for lengths known only when it runs, filled in all orders, while its length, its nature and the prototypes change
        const n = () => r.of(['n', 'n', 'l.length', 'j % 7', 'j', 'Math.max(0, l.length - j % 5)', 'j % 140', '128', '129', String(r.int(40)), 'j < 60 ? 3 : 30', 'j === 70 ? "5" : 6', 'j === 60 ? -1 : 9', 'j === 50 ? 2.5 : 4', 'j === 80 ? 3e5 : 20']), v = () => r.of(['i', 'i', 'l[i]', 'i / 2', '"t" + i', '{ i }', 'undefined', 'a[i - 1]', 'a.length']);
        const act = () => r.of(['(Object.keys(a).length || Object.isExtensible(a)) && Object.freeze(a)', 'Object.seal(a)', 'Object.preventExtensions(a)', `a.length = ${r.int(9)}`, 'a.length = 0', 'a.length += 3', 'a.push(i)', 'a.pop()', 'a.shift()', 'a.x = 1', `Object.defineProperty(a, 'length', { writable: false })`, `Object.defineProperty(a, ${r.int(6)}, { get() { return 'g'; }, configurable: true })`, `delete a[${r.int(8)}]`, 'gc()', 'a.fill(0)', 'a = a.slice()', 'b = a', `Array.prototype[${2 + r.int(5)}] = 'above'`, 'Object.setPrototypeOf(a, Q)', 'a.reverse()']);
        const amid = () => r.of(['', '', '', `if (i === ${r.int(6)}) ${act()}; `, `if (j === ${30 + r.int(60)} && i === ${r.int(12)}) ${act()}; `, `if (j % 13 === 5 && i === 2) ${act()}; `]);
        const loop = () => r.of([() => `for (let i = 0; i < m; i++) { ${amid()}a[i] = ${v()}; } `, () => `for (let i = 0; i < m; i++) { ${amid()}a[i] = ${v()}; } `, () => `let i = m; while (i-- > 0) { ${amid()}a[i] = ${v()}; } `, () => `for (let i = m - 1; i >= 0; i -= ${1 + r.int(4)}) { ${amid()}a[i] = ${v()}; } `, () => `for (let i = 0; i < m; i += ${2 + r.int(3)}) { a[i] = ${v()}; ${amid()}} `, () => `for (let i = 0; i < m; i++) { ${amid()}const k = i * 7 % (m + 1); a[k] = ${v()}; } `, () => `const i = m >> 1; a[i] = ${v()}; ${amid()}a[m - 1] = ${v()}; a[0] = i; `])();
        const body = Array.from({ length: 1 + r.int(3) }, () => `try { const m = ${n()}; let a = ${r.of(['new Array(m)', 'new Array(m)', 'Array(m)', 'of(m)', 'of(m)'])}; { ${loop()}} show(a); ${r.of(['', '', `{ ${loop()}} show(a); `])}} catch (e) { log(e.name); } finally { for (const k in Array.prototype) delete Array.prototype[k]; } `).join('');
        return `${pad}if (TURN) { let b; const n = ${r.int(50)}, l = [1, 2.5, 'x', , 5, 6, 7, 8, null, 10], Q = { __proto__: Array.prototype, set 3(v) { log('set'); } }, of = (n) => new Array(n), show = (a) => { let t = ''; for (let i = 0; i < a.length && i < 200; i++) t += i in a ? typeof a[i] === 'object' ? 'o' : String(a[i]) : '_'; log(a.length + t); };
${pad}  for (let j = 0; j < ${r.of([90, 130])}; j++) { ${body}} }\n`;
      }
      case 176: { // names in brackets and behind points of values of all kinds, `Object(x)` and `valueOf` of what is that already, and getters of objects with many properties, while all of these change
        const v = () => r.of(['l[j % l.length]', 'l[j % l.length]', 'l[j < 60 ? 0 : j % l.length]', 'j', 'j / 2', '"t" + (j & 3)', 'j % 3 === 0', 'l[0]', 'w', 'm', 'late']), k = () => r.of(['own', 'length', 'x', 'valueOf', 'g3', '__proto__', '1', 'none']), n = () => r.of(['g3', 'g4', 'g150', 'g299', 'x7', 'gone']);
        const change = () => r.of(['', '', '', `if (j === ${20 + r.int(70)}) ${r.of(['Number', 'String', 'Boolean', 'Object'])}.prototype.own = ${r.of(['j', '"o"', '() => 1'])}`, `if (j % 23 === 9) delete Number.prototype.own`, `if (j === ${20 + r.int(70)}) Object.defineProperty(${r.of(['Number', 'String', 'Boolean'])}.prototype, 'own', { configurable: true, get() { 'use strict'; return typeof this; } })`, `if (j === ${30 + r.int(60)}) ${r.of(['Number', 'String'])}.prototype.valueOf = ${r.of(['function () { return "v"; }', 'String.prototype.toString', 'undefined'])}`,
          `if (j === ${20 + r.int(70)}) Object.defineProperty(m, '${n()}', { configurable: true, ${r.of(['get() { return j; }', 'get: undefined', 'value: 5', 'get() { throw new TypeError("in"); }', 'get: String', 'get: many.bind(null, 7)'])} })`, `if (j === ${20 + r.int(70)}) delete m.${n()}`, `if (j === ${20 + r.int(70)}) Object.freeze(m)`, `if (j === ${20 + r.int(70)}) late = ${v()}`, `if (j === ${20 + r.int(70)}) w = Object.create(m)`, `if (j === ${20 + r.int(70)}) base = "b" + j`, `if (j === ${20 + r.int(70)}) String.prototype[5] = 'five'`, `if (j === ${20 + r.int(70)}) Object.prototype[sy] = 'symbol'`, `if (j % 19 === 3) delete String.prototype[5]`]);
        const amid = (x) => r.of([x, x, x, `(j === 40 ? (Number.prototype.own = 'amid', ${x}) : ${x})`, `(j === 50 ? (delete m.g3, ${x}) : ${x})`, `(j === 70 ? (gc(), ${x}) : ${x})`]);
        const use = () => r.of([() => `${amid(v())}['${k()}']`, () => `(${amid(v())}).own`, () => `own(${v()})`, () => `Object(${amid(v())})`, () => `obj(${v()}) === ${v()}`, () => `(${amid(v())}).valueOf()`, () => `(${amid(v())}).valueOf(${v()}, j)`, () => `${r.of(['"text"', '("t" + j)', '(j > 50)'])}.toString(${v()})`, () => `prim(${v()})`, () => `(${amid(v())}).toString()`, () => `m.${n()}`, () => `${r.of(['m', 'w'])}['${n()}']`, () => `m.${n()}?.(${v()})`, () => `m.g3 + ${amid('m.g4')}`, () => `at(${r.of(['m', 'w', 'm', 'q'])})`, () => `(q['x'] += 1, q['y'] ??= j, q['x']++, q['x'])`, () => `${v()}?.['own']`, () => `(${amid(v())})[nk]`, () => `(${amid(v())})[sy]`, () => `pick(${v()}, ${r.of(['nk', 'sy', 'Symbol.iterator', '"length"', 'j', '-1', 'j % 9'])})`, () => `${r.of(['"text"', '("t" + j)', 'l[2]'])}[${r.of(['j % 9', 'j', '-(j & 1)', '99', 'j / 2'])}]`, () => `${amid(v())} ${r.of(['==', '!='])} ${r.of(['"own"', '"b"', '"1"', '""', '"text"'])}`, () => `same(${v()})`]);
        const body = Array.from({ length: 2 + r.int(5) }, () => `try { ${change()}; z = ${use()()}; log(z === m || z === w ? 'm' : typeof z === 'object' || typeof z === 'function' ? typeof z : String(z)); } catch (e) { log(e.name); } `).join('');
        return `${pad}if (TURN) { let z, late, base = 'b'; const q = { x: 1 }, many = (i) => base + i, m = {}, vals = [Number, String, Boolean, Object].map((c) => [c.prototype, c.prototype.valueOf]); for (let i = 0; i < 300; i++) Object.defineProperty(m, 'g' + i, { configurable: true, enumerable: true, get() { return many(i); } }); m.x7 = 7;
${pad}  let w = m; const l = [1, 2.5, 'text', true, { own: 3 }, [1, 2], Symbol.iterator, 7n, null, undefined, () => 1, new Date(0), Object('b')], nk = 'own', sy = Symbol('sy'), pick = (v, k) => v[k], same = (v) => v == 'text', own = (v) => v['own'], obj = (v) => Object(v), prim = (v) => v.valueOf(), at = (v) => v.g4;
${pad}  try { for (let j = 0; j < ${r.of([90, 130])}; j++) { ${body}} } finally { for (const [p, f] of vals) { p.valueOf = f; delete p.own; delete p[sy]; delete p[5]; } } }\n`;
      }
      case 175: { // functions of all kinds, most of them bound, called in all ways, as callbacks too, at places that know them, at others that do not, and changed in the middle
        const f = () => r.of(['f', 'f', 'f', 'g', 'fs[j % fs.length]', 'fs[j & 1]', `fs[${r.int(14)}]`, `make(${r.of(['j', '0', 'q'])})`, 'q.add', 'on.b']), v = () => r.of(['j', 'j / 2', '"t" + j', 'undefined', 'null', 'l', 'q', 'Symbol.iterator', '7n', 'true']), few = (n) => Array.from({ length: n }, v), l = () => r.of(['l', 'l', '[1, 2, 3]', '["1", "2", "x"]', '[j, , 2.5]', '[]', '[[1], "s"]', 'Object.freeze([1, 2])']);
        const change = () => r.of(['', '', '', `if (j === ${20 + r.int(60)}) f = fs[${r.int(14)}]`, `if (j % 9 === 5) g = make(j)`, `if (j === 50) q.k = 'n'`, `if (j === 40) l = [3, 1, "2"]`, `if (j === 60) f.call = () => 'own'`, `if (j === 55) f.apply = (a, b) => b`, `if (j === 45) f.bind = () => (() => 'b')`, `if (j === ${50 + r.int(30)}) Array.prototype.map = function (h) { return [h(7), 'own']; }`, `if (j === 65) Function.prototype.call = function () { return 'none'; }`]);
        const amid = (x) => r.of([x, x, x, `(j === 40 ? (f = fs[${r.int(14)}], ${x}) : ${x})`, `(j === 70 ? (gc(), ${x}) : ${x})`]);
        const use = () => r.of([() => `${f()}(${few(r.int(4)).map(amid).join()})`, () => `${f()}(${few(r.int(3)).join()})`, () => `${f()}.call(${few(1 + r.int(3)).join()})`, () => `${f()}.apply(${v()}, [${few(r.int(4)).join()}])`, () => `${f()}(...[${few(r.int(3)).join()}])`, () => `Reflect.apply(${f()}, ${v()}, [${few(r.int(3)).join()}])`, () => `${f()}.bind(${few(r.int(4)).join()})(${amid(v())})`,
          () => `${l()}.${r.of(['map', 'map', 'filter', 'some', 'every', 'find', 'findIndex', 'findLast', 'flatMap', 'forEach', 'reduce'])}(${f()})`, () => `${l()}.map(${f()}, ${v()})`, () => `Array.from(${l()}, ${f()})`, () => `[3, 1, 2].sort(${f()})`, () => `Array.prototype.map.call(${l()}, ${f()})`, () => `Array.prototype.${r.of(['map', 'map', 'forEach', 'filter', 'some', 'find', 'reduce', 'sort', 'flatMap'])}.call(${amid(l())}, ${amid(f())})`, () => `Array.prototype.${r.of(['map', 'map', 'forEach', 'filter', 'some', 'find', 'reduce', 'sort', 'flatMap'])}.apply(${amid(l())}, [${amid(f())}])`, () => `[].map.call(${l()}, ${f()}, ${v()})`, () => `'a1-b2'.replace(${r.of(['/[a-z]/g', '/\\d/', '"-"'])}, ${f()})`, () => `new Map([[1, j], ['a', 2]]).forEach(${f()})`, () => `on.v`, () => `(on.v = j)`, () => `new (${f()})(${v()}) instanceof P`, () => `on + ''`, () => `call(${f()}, ${v()})`, () => `call(${f()}, ${v()})`, () => `each(${l()}, ${f()})`])();
        const body = Array.from({ length: 2 + r.int(5) }, () => `try { ${change()}; z = ${use()}; if (typeof z === 'function') z = 'function'; ${r.of(['log(z)', 'log(z)', 'log(typeof z)', 's = s * 3 + (z === undefined ? 1 : 2) | 0'])}; } catch (e) { log(e.name); } `).join('');
        return `${pad}if (TURN) { const { call: call0 } = Function.prototype, { map: map0 } = Array.prototype; let s = 0, z, l = [1, 2, 3]; class P { constructor(a) { this.a = a; this.go = this.go.bind(this); } go(b) { return this.a; } } const q = { k: 3, add: function (a, b) { return this.k + String(a) + typeof b; } }; q.add = q.add.bind(q);
${pad}  const base = [function (a, b) { return typeof this + '|' + String(a) + '|' + arguments.length; }, (() => { 'use strict'; return function (a, ...r) { return typeof this + r.length; }; })(), (a, b = 1) => [typeof a, b], function (a) { return this?.k + (typeof a === 'number' ? a : 1); }];
${pad}  const make = (j) => base[typeof j === 'number' ? j & 3 : 1].bind(...[q, null, 5, 'p'].slice(0, 1 + (j & 1)), ...[j, 'x'].slice(0, j % 3));
${pad}  const fs = [make(0), make(1), make(2), base[0], make(7), String, Number, Math.max.bind(null, 2), base[1], make(3).bind(null, 1), parseInt, P.bind(null, 4), base[2], P, Array.isArray, new P(2).go], call = (h, a) => h(a, 1), each = (l, h) => { let t = ''; for (const x of l) t += String(h(x)); return t; };
${pad}  let f = fs[${r.int(8)}], g = make(1); const on = Object.defineProperty({ k: 1, b: make(2), toString: base[0].bind('w', 1) }, 'v', { get: base[0].bind(q, 2), set: base[3].bind(q) });
${pad}  try { for (let j = 0; j < ${r.of([90, 130])}; j++) { ${body}} } finally { Function.prototype.call = call0; Array.prototype.map = map0; } log(s); }\n`;
      }
      case 174: { // `arguments` passed on by apply, after some of them have been written, have gone, or have come
        const v = () => r.of(['j', '"t" + j', 'j / 2', 'undefined', '{ j }', 'null']), i = () => r.of(['0', '1', 'arguments.length - 1', 'arguments.length', 'j % 3', '2']);
        const change = () => r.of(['', '', '', `arguments[${i()}] = ${v()}; `, `arguments[arguments.length - 1] = ${v()}; `, `if (arguments.length) arguments[0] = f1(arguments[0]); `, `if (j === ${20 + r.int(60)}) arguments.length = ${r.int(5)}; `, `if (j % 17 === 9) delete arguments[${r.int(3)}]; `, `if (j % 19 === 9) Object.defineProperty(arguments, ${r.int(2)}, { get() { return 'got'; } }); `, `if (j === 50) Object.freeze(arguments); `, `arguments.more = 1; `, `if (j === 60) arguments[7] = 'far'; `, `var first = arguments[0]; `]);
        const pass = () => r.of(['return g.apply(this, arguments);', 'return g.apply(this, arguments);', 'return Reflect.apply(g, this, arguments);', 'return f1.apply(null, arguments);', 'return Math.max.apply(null, arguments);', 'const r = g.apply(j, arguments); arguments[0] = 5; return r + arguments[0];', 'return g(...arguments);', 'return Reflect.construct(N, arguments).n;', 'return ((...l) => l.join())(...arguments);', 'return (() => g.apply(this, arguments))();']);
        const fun = (k) => `const p${k} = function (${r.of(['', '', '', 'a', 'a, b'])}) { ${r.of(['', '', '"use strict"; '])}${change()}${change()}${pass()} };`;
        const call = () => { const n = r.int(6); return `p${r.int(3)}${r.of(['', '.call(3', '.apply(j'])}`.replace(/^(p\d)$/, `$1(${Array.from({ length: n }, v).join()})`).replace(/call\(3$/, `call(3${Array.from({ length: n }, () => ', ' + v()).join('')})`).replace(/apply\(j$/, `apply(j, [${Array.from({ length: n }, v).join()}])`); };
        const body = Array.from({ length: 2 + r.int(4) }, () => r.of([() => `log(${call()}); `, () => `log(${call()}); `, () => `s += '' + ${call()}; `, () => `if (j === ${30 + r.int(40)}) g = ${r.of(['f1', 'Math.min', 'function (a) { return a; }'])}; `, () => `n = ${r.of(['none', 'n', 'late'])} + ${r.of(['j', '1', '0.5', '"x"'])}; log(n); `, () => `if (j === ${20 + r.int(60)}) late = ${r.of(['1', '"s"', 'null', 'undefined'])}; `])()).join('');
        return `${pad}if (TURN) { let j = 0, s = '', n, none, late; function N(a) { this.n = a + '/' + arguments.length; } const f1 = (x) => typeof x; let g = function (a, b) { return a + '|' + b + '|' + arguments.length + (this === undefined ? 'u' : typeof this); }; ${fun(0)} ${fun(1)} ${fun(2)} for (j = 0; j < ${r.of([90, 130])}; j++) { try { ${body}} catch (e) { log(e.name); } } log(s.length); }\n`;
      }
      case 173: { // sums of texts and values of many types at one place, as functions that escape texts have them, and JSON of single values
        const vals = r.of(['[j, j + 0.5, "t" + j, true, null, undefined]', '[j, "a", j / 3, -j, "", false]', '["x", 1e21, -0, NaN, 1 / 0, j * 1e-7, 5n]', '[j, { toString() { return "o" + j; } }, "b", [j, 1], 2.25]', '[Symbol.iterator, "s", j, 0.1 + j]', '["\\"q\\"", "\\n", j, 123456789.125, true]', '[2 ** 53, 2 ** 31, -(2 ** 31) - 1, "k", 0.000001, 1e-7]']);
        const val = () => r.of(['l[j % l.length]', 'l[(j >> 3) % l.length]', 'l[j < 60 ? 0 : j % l.length]', 'j', 'j / 4', 'l[0]', 'late']), text = () => r.of(['""', '"<"', 's', 't', '"é"', 'String(j)', 'l[j < 100 ? 0 : 1]']);
        const sum = () => r.of([() => `'' + ${val()}`, () => `${val()} + ''`, () => `as(${val()})`, () => `as(${val()})`, () => `to(${val()})`, () => `${text()} + ${val()}`, () => `${val()} + ${text()}`, () => `${text()} + ${val()} + ${text()} + ${val()}`, () => `JSON.stringify(${val()})`, () => `JSON.stringify(${val()})`, () => `js(${val()})`, () => `\`\${${val()}}-\${${val()}}\``, () => `esc(${val()})`, () => `"[" + JSON.stringify(${val()}) + "]"`])();
        const step = () => r.of([() => `log(${sum()}); `, () => `log(${sum()}); `, () => `s += ${val()}; `, () => `s += ${sum()}; if (s.length > 300) { log(s); s = ''; } `, () => `t = ${sum()}; `, () => `if (j === ${20 + r.int(70)}) late = ${r.of(['j', '"late"', '0.5', 'null', '{}', 'true'])}; `, () => `n += (${sum()}).length | 0; `])();
        const body = Array.from({ length: 2 + r.int(5) }, step).join('');
        return `${pad}if (TURN) { const as = (x) => { const h = '' + x; return h; }, to = (x) => x + '', js = (x) => JSON.stringify(x), esc = (x) => { const h = '' + x; const m = /["&<>]/.exec(h); if (!m) return h; let o = '', last = 0; for (let i = m.index; i < h.length; i++) { let e; switch (h.charCodeAt(i)) { case 34: e = '&quot;'; break; case 38: e = '&amp;'; break; default: continue; } if (last !== i) o += h.substring(last, i); last = i + 1; o += e; } return last !== h.length ? o + h.substring(last) : o; }; let s = '', t = 'x', n = 0, late; for (let j = 0; j < ${r.of([90, 130])}; j++) { const l = ${vals}; try { ${body}} catch (e) { log(e.name + e.message); } } log(s, t, n); }\n`;
      }
      case 172: { // Reflect.construct, as classes made by Babel call it for `super(...)`, with functions, new.targets and lists that change
        const makers = ['P', 'Q', 'Old', 'Gives', 'Empty', 'B1', 'B2', 'B3', 'Bnd', 'Prx', 'Map', 'Error', 'Array', 'arrow', 'fs[j % fs.length]', 'fs[j % 3]', 'j > 60 ? Q : P'], who = () => r.of(makers), v = () => r.of(['j', 'j * 0.5', '"t" + j', 'null', 'undefined', '{ j }', 'NaN', '[j]']);
        const list = () => r.of([`[${v()}]`, `[${v()}, ${v()}]`, '[]', `[${v()}, ${v()}, ${v()}]`, 'kept', 'j & 1 ? [j] : [j, 2]', 'ls[j % ls.length]', 'Object.freeze([j, 1])', '[, j]', 'args(j, 2)', '{ length: 1, 0: j }', 'j === 70 ? 5 : [j]']);
        const make = () => r.of([() => `Reflect.construct(${who()}, ${list()})`, () => `Reflect.construct(${who()}, ${list()}, ${who()})`, () => `by(${who()}, ${list()})`, () => `by3(${who()}, ${list()}, ${who()})`, () => `new B1(${v()}, ${v()})`, () => `new B2(${v()})`, () => `new B3(${v()}, ${v()})`, () => `new Q(${v()})`, () => `new (made[j % made.length])(${v()}, 1)`])();
        const step = () => r.of([() => `log(show(${make()})); `, () => `log(show(${make()})); `, () => `s += show(${make()}).length; `, () => `kept = ${list()}; `, () => `if (j === ${30 + r.int(50)}) ${r.of(['Old.prototype = { other: 1 }', 'P.prototype.more = j', 'Object.setPrototypeOf(B1, Old)', 'Object.setPrototypeOf(B2, P)', 'Old.prototype = 3', 'fs.reverse()', 'Object.defineProperty(P.prototype, "a", { set(x) { this.via = x; }, configurable: true })', 'B1.prototype.constructor = B3', 'gc()'])}; `])();
        const body = Array.from({ length: 2 + r.int(5) }, step).join('');
        return `${pad}if (TURN) { const isNew = () => ${r.of(['true', 'typeof Reflect === "object"'])}, up = (t) => Object.getPrototypeOf(t), sure = (t, e) => { if (e && (typeof e === 'object' || typeof e === 'function')) return e; if (e !== undefined) throw new TypeError('wrong'); return t; }, sup = (t, o, e) => (o = up(o), sure(t, isNew() ? Reflect.construct(o, e || [], up(t).constructor) : o.apply(t, e))), heir = (t, e) => { t.prototype = Object.create(e.prototype, { constructor: { value: t, writable: true, configurable: true } }); Object.setPrototypeOf(t, e); return t; }; class P { constructor(a, b) { this.a = a; this.b = b; ${r.of(['', 'this.t = new.target.name; ', 'if (a === 50) throw new RangeError("fifty"); '])}} } class Q extends P { ${r.of(['', 'constructor(...l) { super(...l); this.q = l.length; } ', 'y = 1; ', 'constructor(a) { super(a, 1); this.t2 = new.target === Q; } '])}} function Old(a) { this.a = a; this.n = arguments.length; ${r.of(['', 'this.t = new.target && new.target.name; ', 'if (!(this instanceof Old)) this.not = 1; '])}} function Gives(a) { this.lost = 1; return ${r.of(['{ a }', 'a', 'a === 3 ? this : { given: 1 }'])}; } class Empty {} const arrow = () => 1, args = function () { return arguments; }; const B1 = heir(function B1(a, b) { ${r.of(['if (!(this instanceof B1)) throw new TypeError("call"); ', ''])}const t = sup(this, B1, [a, b]); t.b1 = 1; return t; }, ${r.of(['P', 'Old', 'Gives', 'Empty', 'Q'])}), B2 = heir(function B2() { return sup(this, B2, arguments); }, ${r.of(['B1', 'P', 'Old', 'Error'])}), B3 = heir(function B3(a) { const t = sup(this, B3, ${r.of(['[a]', '[a, 1, 2]', 'undefined', 'a > 40 ? [a, a] : [a]'])}); t.c = a; return t; }, ${r.of(['B2', 'B1', 'Old', 'Empty'])}); const Bnd = P.bind(null, 7), Prx = new Proxy(Old, {}), made = [B1, B2, B3], fs = [P, Q, Old, B1, Empty, Gives], ls = [[], [1], [1, 2], args(4, 5), Object.freeze([6])]; const by = (f, l) => Reflect.construct(f, l), by3 = (f, l, t) => Reflect.construct(f, l, t); const show = (o) => { const q = up(o); return (q && q.constructor ? q.constructor.name : 'none') + (o instanceof Error ? o.message : JSON.stringify(o)) + (o instanceof P); }; let kept = [1], s = 0; for (let j = 0; j < ${r.of([80, 110])}; j++) { try { ${body}} catch (e) { log(e.name); } } log(s); }\n`;
      }
      case 171: { // arrays that are frozen, sealed, closed or keep their length, some of them only once what reads and writes them is warm
        const v = () => r.of(['j', 'j * 0.5', '"t" + j', 'null', 'undefined', 'true', '{ j }', 'NaN', '-0']), of = () => r.of(['u', 'u', 'u', 'w', 'w', 'lists[j % lists.length]', 'lists[j % lists.length]', 'make(j)']), at = () => r.of(['0', '1', 'j % 4', 'j % 7', 'i', `${of()}.length`, '-1', '"1"']);
        const shut = () => r.of([(x) => `Object.freeze(${x})`, (x) => `Object.freeze(${x})`, (x) => `Object.freeze(${x})`, (x) => `Object.seal(${x})`, (x) => `Object.preventExtensions(${x})`, (x) => `Object.defineProperty(${x}, 'length', { writable: false })`])(of());
        const made = () => r.of(['[1, 2, 3]', '[]', '[j, , j]', '["a", "b", "c", "d", "e"]', '[1.5, null, "x", {}]', 'Array.from({ length: j % 40 }, (_, i) => i)', 'new Array(j % 5)', 'Object.assign([1, 2], { name: "n" })', 'u.slice()', '[...w]', 'w.map((x) => x)', 'Object.freeze([j, 2, 3])']);
        const read = () => { const l = of(); return r.of([`${l}[${at()}]`, `${l}.length`, `${l}.map((x) => typeof x)`, `${l}.filter((x) => x)`, `${l}.indexOf(${v()})`, `${l}.lastIndexOf(2)`, `${l}.includes(undefined)`, `${l}.join()`, `${l}.slice(1)`, `[...${l}, 1]`, `${l}.concat(${of()})`, `${l}.some((x) => x === null)`, `${l}.find((x) => x > 1)`, `${l}.toSorted()`, `${l}.with(0, 1)`, `${l}.at(-1)`,
          `Object.keys(${l})`, `Object.isFrozen([7, ...${l}])`, `Object.isSealed(Object.assign(${l}, []))`, `(${l}.length > 0 && Object.keys(${l}).length > 0 ? Object.isFrozen(${l}) : 0)`, `Object.getOwnPropertyDescriptor(${l}, ${at()})`, `Math.max(...${l})`, `Array.from(${l})`, `sum(${l})`, `${l}.reduce((x, y) => x + String(y), '')`, `(([x, ...y]) => [x, y.length])(${l})`, `0 in ${l}`, `structuredClone(${l})`]); };
        const write = () => { const l = of(); return r.of([`${l}[${at()}] = ${v()}`, `${l}[${at()}] = ${v()}`, `${l}[${at()}] = ${v()}`, `put(${l}, ${at()}, ${v()})`, `put(${l}, ${at()}, ${v()})`, `fill(${l}, j)`, `${l}[${at()}]++`, `${l}.push(${v()})`, `${l}.pop()`, `${l}.shift()`, `${l}.unshift(j)`, `${l}.splice(${at()}, ${r.int(3)}${r.of(['', ', j'])})`, `${l}.sort()`, `${l}.sort((x, y) => (x > y) - (x < y))`, `${l}.reverse()`, `${l}.fill(j)`, `${l}.copyWithin(0, 1)`, `delete ${l}[${at()}]`, `Reflect.set(${l}, ${at()}, j)`,
          `Reflect.deleteProperty(${l}, ${at()})`, `Object.defineProperty(${l}, ${r.int(3)}, { ${r.of(['value: j', 'enumerable: false', 'writable: false', 'get() { return j; }', 'value: 1, writable: true, enumerable: true, configurable: true'])} })`, `${l}.extra = j`, `Reflect.set(${l}, 'length', ${r.of(['1', '9', `${l}.length`])})`]); };
        // the same in the middle of an expression, when the array has been looked at already
        const now = (l) => r.of([`Object.freeze(${l})`, `Object.freeze(${l})`, `Object.seal(${l})`, `Object.preventExtensions(${l})`, `Object.defineProperty(${l}, 'length', { writable: false })`]), when = () => r.of(['j === 40', 'j === 70', 'j % 13 === 7', 'j > 50 && j % 3 === 0']);
        const amid = () => { const l = r.of(['u', 'u', 'w', 'lists[j % lists.length]']), k = () => r.of(['0', '1', 'j % 4', `${l}.length`]), then = (x) => `(${when()} ? (${now(l)}, ${x}) : ${x})`, late = (x) => `{ valueOf() { if (${when()}) ${now(l)}; return ${x}; } }`; return r.of([`${l}[${k()}] = ${then('j')}`, `${l}[${then('0')}] = ${v()}`, `${l}[${k()}] += ${then('1')}`, `[${l}[0], ${l}[1]] = [${then('j')}, 7]`, `[${l}[0], ${l}[1]] = (function* () { yield 1; if (${when()}) ${now(l)}; yield 2; })()`, `${l}.push(${then('j')})`, `${l}.unshift(${then('j')}, 2)`, `${l}.splice(${late('0')}, 1, 5)`, `${l}.splice(0, 1, ${then('5')}, 6)`, `${l}.fill(j, ${late('0')})`, `${l}.fill(j, 0, ${late('2')})`, `${l}.copyWithin(0, ${late('1')})`,
          `${l}.sort((x, y) => { if (${when()}) ${now(l)}; return (x > y) - (x < y); })`, `${l}.forEach((x, i, all) => { if (i === 1 && ${when()}) ${now(l)}; all[i] = j; })`, `log(${l}.map((x, i, all) => { if (i === 1 && ${when()}) ${now(l)}; all[0] = i; return x; }))`, `for (const x of ${l}) { if (${when()}) ${now(l)}; ${l}[0] = 9; if (${l}.length > 40) break; ${l}[${l}.length] = 1; }`, `for (let i = 0; i < 6; i++) { ${l}[i] = i; if (i === 3 && ${when()}) ${now(l)}; ${l}[i + 1] = j; }`, `${l}[0] = ${l}[1] = ${then('j')}`, `put(${l}, ${then('1')}, ${then('j')})`, `Array.prototype.push.apply(${l}, [1, ${then('2')}])`, `${l}.length = ${then('1')}`, `Object.assign(${l}, [${then('3')}, 4])`, `${l}.reduceRight((s, x, i, all) => { if (${when()}) ${now(l)}; all[i] = s; return i; }, 0)`, `${l}.toString = 1, ${l}.pop(${then('1')})`, `Reflect.apply(${l}.shift, ${l}, [${then('1')}])`]); };
        const step = () => r.of([() => `log(${read()}); `, () => `log(${read()}); `, () => `try { ${write()}; } catch (e) { log(e.name); } `, () => `try { ${write()}; } catch (e) { log(e.name); } `, () => `try { ${amid()}; } catch (e) { log(e.name); } `, () => `try { ${amid()}; } catch (e) { log(e.name); } `, () => `if (j ${r.of(['=== 30', '=== 45', '% 11 === 5', '> 60'])}) ${shut()}; `, () => `${r.of(['u', 'w'])} = ${made()}; `, () => `if (j % ${2 + r.int(9)} === 1) ${r.of(['u', 'w'])} = ${made()}; `, () => `if (j % 9 === 4) lists[j % lists.length] = ${made()}; `, () => `if (u.length > 60) u = u.slice(0, 5); `])();
        const body = Array.from({ length: 2 + r.int(6) }, step).join('');
        // (V8 leaves the length of an empty array writable that is frozen when it could not grow any more, against the specification)
        const iced = (t) => t.replace(/Object\.freeze\((?!\[)/g, 'iced(');
        return iced(`${pad}if (TURN) { ${r.of(['', '"use strict"; '])}const iced = (l) => Object.keys(l).length || Object.isExtensible(l) ? Object['freeze'](l) : l, put = (l, i, x) => { ${r.of(['', '"use strict"; '])}l[i] = x; }, fill = (l, j) => { ${r.of(['', '"use strict"; '])}for (let i = 0; i < l.length && i < 50; i++) { l[i] = i + j; ${r.of(['', '', 'if (i === 2 && j === 40) Object.freeze(l); ', 'if (i === 1 && j % 7 === 3) again(l); '])}} }, again = (l) => ${r.of(['Object.freeze(l)', 'Object.seal(l)', 'l.length'])}, sum = (l) => { let s = ''; for (const x of l) s += typeof x === 'object' ? 'o' : String(x); for (let i = 0; i < l.length && i < 50; i++) s += typeof l[i]; return s; }; const make = (j) => ${r.of(['[j, 1, 2]', 'Object.freeze([j, 1, 2])', 'j & 1 ? [j, 1] : Object.freeze([j, 1])'])}; let i = 1, u = [1, 2, 3, 4], w = Object.freeze([5, 6, 7]); const lists = [[1, 2, 3], Object.freeze([1, 2, 3]), Object.seal([1, 2]), Object.freeze(['a', 'b']), [], ['x', , 'y']]; for (let j = 0; j < ${r.of([90, 120])}; j++) { try { ${body}} catch (e) { log(e.name); } } log(lists, u, w); }\n`);
      }
      case 170: { // texts whose parts are replaced by functions, which also change what the search goes by
        const by = () => r.of(['/[&<>]/g', '/[&<>]/g', '/-([a-z])/g', '/(\\w)(\\d)?/g', '/(a)|(b)|(c)/g', '/b/', '/\\{(\\w+)\\}/g', '/(?:)/gu', '/x*/g', '/a/y', '/(?<n>a)/g', '/(.)(.)(.)(.)/g', '"b"', '"-"', '""', 'text', 're', 're', 're', 'bys[j % bys.length]']);
        const of = () => r.of(['text', 'text', 'text', '"a<b>-c&d"', '`${j}-b`', 'r', 'long', 'TEXTS[j % 12]', '"plain"', 'odd']);
        const value = () => r.of(['m', 'm + "!"', 'a', 'typeof a + b', 'at', 'j', 'map[m]', 'map[m] || m', '"$&"', '""', 'undefined', '`<${m}|${a}>`', 'o', 'm.toUpperCase()', 'String.fromCharCode(m.charCodeAt(0) + 1)', 'l.length', 'esc(m)', 'RegExp.$1', '"&" + m.length + ";"', '(j % 50 === 49 ? bad : m)', 'text.slice(-2)']);
        const does = () => r.of(['', '', '', 'n++; ', 're.lastIndex = 1; ', 'text = "b" + n % 9; ', 'if (n++ > 400) throw new RangeError("much"); ', 'if (j === 40) gc(); ', 'kept.push(m); ']);
        const f = () => r.of([() => `(m) => ${r.of(['map[m]', 'm + "!"', '"x"', 'm'])}`, () => `(m, a, b, at) => { ${does()}return ${value()}; }`, () => `function (m, a, b) { const l = arguments, at = l[l.length - 2]; ${does()}return ${value()}; }`, () => '(...l) => l.map((x) => typeof x === "object" ? "G" : String(x)).join()', () => 'fs[j % fs.length]', () => 'fs[0]', () => 'String'])();
        const use = () => `r ${r.of(['=', '=', '+='])} ${of()}.${r.of(['replace', 'replace', 'replace', 'replaceAll'])}(${by()}, ${f()}); if (r.length > 500) r = r.slice(0, 40); `;
        const change = r.of(['', '', '', 'if (j === 60) re = /[a-c]/; ', 'if (j === 50) re.exec = () => null; ', 'if (j === 55) String.prototype.slice = () => "own"; ', 'if (j === 45) { let k = 0; RegExp.prototype.exec = function (s) { return k++ % 5 ? exec.call(this, s) : null; }; } ', 'if (j === 50) re[Symbol.replace] = (s, g) => g(s); ', 'if (j === 50) re.lastIndex = { valueOf() { n++; return 0; } }; ', 'if (j === 60) text = new String("b<b"); ', 'if (j === 60) RegExp.prototype[Symbol.replace] = function (s, g) { return "R" + g("b"); }; ']);
        return `${pad}if (TURN) { const { exec } = RegExp.prototype, put = RegExp.prototype[Symbol.replace], { slice } = String.prototype, map = { '&': '&amp;', '<': '&lt;', b: 7 }, kept = [], long = 'a-b <c> & 12 '.repeat(9), odd = new String('b-b'), bad = { toString() { throw new TypeError('no'); } }, o = { toString() { return 'o'; }, valueOf() { return 'v'; } }; const esc = (s) => s.replace(/[&<>]/g, (c) => map[c] || c); const fs = [${f().replace('fs[', '[esc][').replace(/\[j % fs\.length\]/, '[0]')}, (m, a) => a]; const bys = [/b/g, /(b)/g, 'b']; let text = 'a<b>-b&c{a}1', r = '', n = 0, j = 0, re = ${r.of(['/b/g', '/(b)/g', '/[&<]/', '/b|(c)/gy'])}; const f = () => { ${use()}${r.chance(0.4) ? use() : ''}return r; }; try { for (; j < ${r.of([40, 90, 200])}; j++) try { ${change}f(); if (j % 9 === 0) kept.push(r); } catch (e) { kept.push(e.name, e.message.slice(0, 30)); r = ''; } } finally { RegExp.prototype.exec = exec; RegExp.prototype[Symbol.replace] = put; String.prototype.slice = slice; } log(r, n, kept.length, kept.join().slice(-1500)); }\n`;
      }
      case 154: { // keys and short texts that are made over and over, and texts that grow from them
        const p = () => r.of(['"k"', '"k"', 's', 'TEXTS[j % 12]', '"1"', '""', 'KEYED[j % 6]', 'j', '"some/longer/name/of/a/key"', 'part']), q = () => r.of(['(j & 3)', '(j & 7)', '(j % 40)', 'j', '-j', 'j * 0.5', '"," + (j & 3)', 's', 'TEXTS[j & 3]', '(2 ** 40 + (j & 1))', 'part']);
        const k = () => r.of([() => `${p()} + ${q()}`, () => `${p()} + ${q()} + ${q()}`, () => '`${' + p() + '},${' + q() + '}`'])();
        const e = () => r.of([() => 'bag[k] = j;', () => 'bag[k] = (bag[k] ?? 0) + 1;', () => 'log(bag[k]);', () => 'delete bag[k];', () => 'log(k in bag, Object.hasOwn(bag, k));', () => 'log(seen.has(k), seen.get(k)); seen.set(k, j);', () => 't += k;', () => 't = k + t;', () => `t += ${p()};`, () => `{ const u = t + ${q()}; t += ${q()}; log(u.length, u.slice(-9), u === t); }`, () => 'all.push(t);', () => `{ let u; const v = (u = t + ${q()}) + ${p()} + ${q()}, w = (u + "") + ${q()} + k; all.push(u, v); log(w.length, u.slice(-7), v.slice(-9), w.slice(-9)); }`,
          () => `t = ${p()} + ${q()} + (t + k + (all.at(-1) ?? "").slice(0, 9)) + ${q()};`, () => '{ const u = `${t}${k}`, v = `${u}${' + q() + '}|${u}`; all.push(v); log(u.length, v.slice(-20)); }',
          () => `if (t.length > ${r.of([40, 130, 300, 700, 1100])}) { log(t); t = ${r.of(['""', 't.slice(3, 140)', 'all[0] ?? ""', 'k'])}; }`, () => `if (j % 9 === ${r.int(9)}) part = ${r.of(['k', 't.slice(0, 5)', '"x".repeat(j)', 'String(j)'])};`, () => `if (j === ${r.int(60)}) { gc(); for (let i = 0; i < 40; i++) bag["g" + i] = i; for (let i = 0; i < 40; i++) delete bag["g" + i]; gc(); }`])();
        return `${pad}{ const bag = ${r.of(['{ k0: 1, k1: 2, k2: 3 }', '{}', '[1, 2]', 'Object.create({ k1: "up", "k,1": 5 })'])}, seen = new Map(), all = []; let t = "", part = "p"; for (let j = 0; j < ${r.of([30, 90])}; j++) { try { const k = ${k()}; ${e()} ${e()} ${e()} ${e()} } catch (e) { log(e.name ?? e); } } log(Object.keys(bag).join("|")); log(all.length, all.map((x) => x.length + x.slice(-3)).join(), all.at(-1), t); }\n`;
      }
      case 152: case 153: { // arrays and others with more names than fit in the object, in many orders
        const N = ['pos', 'end', 'tr', 'flags', 'p', 'q', 'v5'], name = () => r.of(N), v = () => r.of(['j', 'j', 'x', 'y', 'j / 2', 's', '{ j }', 'false', 'null', '[j]', 'a.length']);
        const from = r.of(['[j]', '[j]', '[]', '[1, 2, 3, 4]', '[, 1]', '[...w]', 'new L(1, 2)', '/(?<g>b)(c)?/.exec("abd")', 'j & 1 ? [j] : { k: 1 }', '[[1], {}, () => 1, Promise.resolve(1), new Map()][j % 5]', 'w.slice(j % 3)', 'Object.assign([], { a: 1, b: 2, c: 3, d: j })']);
        const sets = Array.from({ length: r.of([3, 4, 4, 4, 5, 6, 8]) }, (_, k) => `a.${k < 7 && r.chance(0.8) ? N[k] : name()} = ${v()};`).join(' ');
        const act = () => r.of([() => `a.${name()} = ${v()}`, () => `a.${name()}`, () => `sum += Number(a.${name()}) || 1`, () => `a.push?.(${v()})`, () => `delete a.${name()}`, () => `a[${r.of(['"pos"', '"fl" + "ags"', 'j % 3', 'KS[j & 3]'])}] = ${v()}`, () => `z = [a.hasOwnProperty("${name()}"), Object.hasOwn(a, "${name()}"), "${name()}" in a]`, () => `if (j === 7) Object.defineProperty(a, "${name()}", { get() { return this.pos; }, configurable: true })`,
          () => `if (j % 9 === 4) Object.freeze(a)`, () => 'z = { ...a }', () => 'z = Object.keys(a)', () => 'z = Object.assign([5], a)', () => 'z = Object.create(a).flags', () => 'a.length = 1', () => 'a = structuredClone([a])[0]', () => `a.${name()} ??= 3`, () => `sum += a.flags & 3`, () => 'if (j === 9) gc()', () => 'z = a.concat?.(a)'])();
        return `${pad}if (TURN) { class L extends Array {} const w = [1, 2, "c"], kept = []; let sum = 0; for (let j = 0; j < ${r.of([4, 14, 60])}; j++) { try { let a = ${from}; ${sets} ${act()}; ${act()}; ${act()}; kept[j % 4] = a; const b = kept[(j + 1) % 4]; if (b) { ${act().replace(/\ba\b/g, 'b')}; z = [b.pos, b.tr, b.flags]; } } catch (e) { log(e); } } log(sum, z, kept, kept.map((a) => Object.keys(a))); }\n`;
      }
      default: return `${pad}switch (${this.num(2)}) { case 1: x = 1; case 2: y = 2; break; case "a": z = 3; break; default: c = ${this.num(2)}; }\n`;
    }
  }
  /** Sums of products that are cut to 32 bits, or not quite, of numbers in lists and properties: small ones at first, later on some that are not. */
  products(d, pad) {
    const r = this.r, odd = () => r.of(['-0', '0.5', 'NaN', 'undefined', '2 ** 31', '-(2 ** 31)', '2 ** 53 - 1', '1e300', '65536', '-46341', '"7"', 'null', 'Infinity', '{ valueOf() { n++; return -3; } }', '4294967295', '9007199254740993']);
    const item = () => r.of(['i * 3 & 255', 'i - 20', 'i', '(i * 77777) | 0', 'i % 7', 'i << 12', '-i']), list = () => `Array.from({ length: 64 }, (_, i) => ${item()})`;
    const at = () => r.of(['i', 'i', 'i', 'i & 31', '63 - i', '5', 'i + 1']), f = () => r.of([() => `A[${at()}]`, () => `A[${at()}]`, () => `B[${at()}]`, () => `L[${at()}].a`, () => 'o.b', () => 'p.k', () => 'c', () => 'i', () => `${r.of([7, -5, 31, 33, 255, 65537, 1103515245, 0, -1, 0.5])}`])();
    const sum = () => { let t = r.chance(0.3) ? f() : `${f()} * ${f()}`; for (let n = r.int(3); n--;) t += ` ${r.of(['+', '+', '-'])} ${r.of([() => `${f()} * ${f()}`, () => f(), () => '-0', () => '128', () => `(${f()} & 15)`])()}`; return t; };
    const cut = (t) => r.of([() => `(${t}) | 0`, () => `(${t}) | 0`, () => `(${t}) >>> 0`, () => `(${t}) >> ${r.int(33)}`, () => `(${t}) & ${r.of(['255', 'm', 'p.k', '-1'])}`, () => `~(${t})`, () => `5 ^ ${t}`, () => `(${t}) << 3`, () => `(z = ${t}) | 0`, () => `1 / (${t})`, () => `(${t}) + 1`, () => `\`\${${t}}\``])();
    const use = () => r.of([() => `s = ${cut(`s + ${sum()}`)};`, () => `s ^= ${cut(sum())};`, () => `s += ${cut(sum())};`, () => `t = ${cut(sum())}; if (Object.is(t, -0)) n++;`, () => `s = (s * 31 + ${f()}) | 0;`])();
    const change = () => r.of([() => `A[${r.int(64)}] = ${odd()};`, () => `L[${r.int(64)}].a = ${odd()};`, () => `p.k = ${odd()};`, () => `B[${r.int(64)}] = ${odd()};`, () => `delete A[${r.int(64)}];`, () => 'B = Int32Array.from(B, Number);', () => 'A = A.map((v) => v * 1000);', () => ''])();
    return `${pad}{ let A = ${list()}, B = ${list()}, n = 0, s = ${r.of(['0', '0', '9', '-0', '0.5'])}, t = 0, z = 0; const L = A.map((v, i) => ({ a: v, b: B[i] })), p = { k: ${r.of([31, 255, -7, 3])} }, m = ${r.of([1023, 65535, 7])}; const work = (c, count) => { for (let i = 0; i < count; i++) { const o = L[i & 63]; ${use()} ${use()} ${r.chance(0.3) ? use() : ''} } return s; }; for (let k = 0; k < ${r.of([6, 30, 90])}; k++) { if (k > 3 && k % ${r.of([3, 11, 25])} === 0) { ${change()} } try { work(k & 15, 63); } catch (e) { log(e); } } log(s, t, n, z); }\n`;
  }
  /** BigInts in a loop: small ones, ones at the border of 64 bits and long ones, now and then with something else in between. */
  bigints(d, pad) {
    const r = this.r, names = ['m', 'n', 'k'];
    const small = () => r.of(['0n', '1n', '2n', '-1n', '3n', '7n', '63n', '64n', '-5n', '1000003n']);
    const wide = () => r.of(['0xffffffffn', '-0x80000000n', '0x7fffffffffffffffn', '-0x8000000000000000n', '0x8000000000000000n', '0xffffffffffffffffn', '-0xffffffffffffffffn', '0x123456789abcdefn', '(2n ** 100n)']);
    const odd = () => r.of(['MIXED[j % 11]', 'j', '1.5', '"3"', 'undefined', 'x']);
    const atom = () => { const w = r.int(20); return w < 10 ? r.of(names) : w < 14 ? small() : w < 17 ? wide() : w < 19 ? r.of(['BigInt(j)', 'BigInt(c | 0)', 'BigInt(-j)', 'BigInt(j * 2 ** 42)', 'BigInt(Math.floor(x))', 'BIGS[j % 7]', 'BIGS[j & 1]']) : odd(); };
    const value = (e = 0) => {
      if (e > 2 || r.chance(0.25)) return atom();
      switch (r.int(12)) {
        case 0: case 1: case 2: return `(${value(e + 1)} ${r.of(['+', '-', '+', '-', '*'])} ${value(e + 1)})`;
        case 3: case 4: return `(${value(e + 1)} ${r.of(['&', '|', '^'])} ${value(e + 1)})`;
        case 5: case 6: return `(${value(e + 1)} ${r.of(['<<', '>>'])} ${r.of(['1n', '7n', '31n', '63n', '64n', '65n', '-1n', '-3n', '0n', 'BigInt(j & 63)', '(n & 31n)'])})`;
        case 7: case 8: return `BigInt.${r.of(['asIntN', 'asUintN'])}(${r.of(['64', '64', '32', '63', '1', '8', '0', '65', 'j & 63'])}, ${value(e + 1)})`;
        case 9: return `${r.of(['(-(#))', '(~(#))']).replace('#', () => value(e + 1))}`;
        case 10: return `(${value(e + 1)} ${r.of(['/', '%'])} ${r.of(['3n', '10n', '-7n', '0x100000000n', atom()])})`;
        default: return `(${ask(e + 1)} ? ${value(e + 1)} : ${value(e + 1)})`;
      }
    };
    const ask = (e = 0) => `(${value(e + 1)} ${r.of(['<', '>', '<=', '>=', '===', '!==', '==', '!='])} ${r.chance(0.2) ? odd() : value(e + 1)})`;
    // they stay below a size, or each round would take twice as long as the last one
    const step = () => { const v = r.of(names); return r.of([() => `${v} = BigInt.as${r.of(['Int', 'Uint'])}N(${r.of(['64', '64', '32', '100'])}, ${value()})`, () => `${v}${r.of(['++', '--'])}`, () => `if (${ask()}) ${v} = ${small()}`,
      () => `{ const t = ${value()}; if (t) c++; log(typeof t === "bigint" ? t & 0xffffffffffffffffn : t); }`, () => `log(${ask()})`, () => `log(!${value()})`, () => `BIGS[j % 7] = BigInt.asIntN(${r.of(['64', '70'])}, ${value()})`, () => `log(Number(BigInt.asIntN(64, ${value()})))`])(); };
    const all = Array.from({ length: 1 + r.int(4) }, step);
    return `${pad}{ let m = ${small()}, n = ${wide()}, k = ${small()}; for (let j = 0; j < ${r.of([12, 50, 200])}; j++) { try { ${all.join('; ')}; } catch (e) { log(e.name ?? e); } } log(BigInt.asIntN(200, m)); log(BigInt.asIntN(200, n)); log(k & 0xffffn); }\n`;
  }
  /** Numbers of all kinds that DataViews read and write, at offsets within and beyond them; some of the buffers get longer and shorter, or are gone. */
  dataViews(d, pad) {
    const r = this.r, kinds = ['Int8', 'Uint8', 'Int16', 'Uint16', 'Int32', 'Uint32', 'Float32', 'Float64', 'Float16', 'BigInt64', 'BigUint64'], kind = () => kinds[r.chance(0.15) ? 8 + r.int(3) : r.int(8)];
    const view = () => r.of(['v', 'v', 'v', 'v', 'w', 'DATAS[j % 4]', 'DATAS[j % 8]', 'DATAS[j & 1]']);
    const at = () => r.of(['j & 7', 'j & 15', 'j & 7', 'at', 'at', 'at++ & 31', 'j * 4 & 31', '0', '1', '3', '8', '12', 'j', '24 - (j & 7)', r.of(['-1', 'j - 3', 'j * 0.5', '2 ** 32', 'NaN', 'undefined', '"4"', 'null', 'x', 'MIXED[j % 11]'])]);
    const le = () => r.of(['', '', ', true', ', true', ', false', ', le', ', le', ', j & 1', ', j % 3 === 0', ', undefined', ', !le', ', MIXED[j % 11]']);
    const read = () => `${view()}.get${kind()}(${at()}${le()})`;
    const some = () => r.of(['j', '-j', 'j * 0x1234567', 'n', 'n | 0', 'n >>> 0', '0xfffffffe', '-2147483649', '65535.9', 'j / 3', '1e300', '-0', 'true', '"7"', 'c', 'MIXED[j % 11]']);
    // (which of the many NaNs is written differs from run to run in Node too)
    const write = () => { const k = kind(), x = k.startsWith('Big') ? r.of(['BigInt(j)', '-1n', '0x123456789abcdefn', '3']) : k.startsWith('Float') ? `noNaN(${some()})` : some(); return `${view()}.set${k}(${at()}, ${x}${le()})`; };
    const step = () => r.of([() => `n = Number(${read()}) || n`, () => `n = (n ^ Number(${read()})) | 0`, () => `log(${read()})`, () => `log(${read()}, ${read()})`, write, write, write, () => `log(${write()})`, () => { const T = r.of(['Uint8', 'Uint8', 'Uint8Clamped', 'Int16', 'Int32', 'Uint32', 'Float32', 'Float64']), end = () => r.of(['0', '1', '2', 'j & 7', 'at', 'j', '-1', '99', 'undefined', 'j / 2']); return `new ${T}Array(DATAS[0].buffer, 8, ${r.of(['1', '2', '3'])}).fill(noNaN(${some()})${r.of(['', '', `, ${end()}`, `, ${end()}`, `, ${end()}, ${end()}`])})`; }, () => `BYTES.fill(${r.of(['0', '0', 'j', 'n', 'j * 0.5'])}${r.of(['', `, ${at()}`, `, 0, ${at()}`, ', 1, j & 15'])})`, () => `log(BYTES.join())`, () => `at = (at + ${r.of(['1', '2', '4', '7'])}) & 31`, () => `le = ${r.of(['!le', 'j % 5 === 0', '+le', 'false'])}`,
      () => `log(+(${r.of(['j > 3', 'le', 'n < 0', 'undefined', 'null', '(n >>> 0) < (j >>> 0)'])}))`, () => `n = n + +(n > j) | 0`, () => `log(v.byteLength + v.byteOffset, v.buffer === w.buffer)`, () => `v = DATAS[${r.of(['0', '1', '2', '3', 'j & 3'])}]`,
      () => `if (j % ${r.of(['5', '9', '40'])} === 4) LONGER.resize(${r.of(['8', '20', '64', '(j * 7) & 63'])})`, () => `if (at + 4 <= v.byteLength) n = v.getInt32(at) + n | 0`, () => `for (let q = 0; q < 16; q += ${r.of(['1', '2', '4'])}) n = (n + ${r.of(['v', 'w'])}.get${r.of(kinds.slice(0, 6))}(q${le()})) | 0`])();
    const all = Array.from({ length: 2 + r.int(4) }, step);
    return `${pad}{ let v = DATAS[${r.int(4)}], w = DATAS[${r.int(8)}], n = 1, at = 0, le = ${r.of(['true', 'false'])}; for (let j = 0; j < ${r.of([12, 50, 200])}; j++) { try { ${all.join('; ')}; } catch (e) { log(e.name + ': ' + e.message); } } log(n); log(new Uint8Array(DATAS[0].buffer).join()); LONGER.resize(32); }\n`;
  }
  /** A function that gets hot in its loop, whose variables are integers then, and at some round or at the next call something else. */
  entering(d, pad) {
    const r = this.r, n = r.of([2, 4, 7, 12]), v = () => `e${r.int(n)}`, some = () => r.of([v, v, v, () => 'put', () => 'by', () => 'i', () => '1', () => 'i & 7'])();
    const mixed = () => r.of([() => `(${v()} + ${some()}) | 0`, () => `${v()} + by`, () => `${v()} - ${some()}`, () => `${v()} ^ ${some()}`, () => `${v()} * ${r.of(['by', '0.5', '1', '-1'])}`, () => `${v()} >>> ${r.int(3)}`, some, () => `${v()} / 2`, () => `(${v()} + ${some()}) % 1000`])();
    const step = (deep = 0) => r.of([() => `${v()} = ${mixed()}`, () => `${v()} = ${mixed()}`, () => `{ const t = ${v()}; ${v()} = ${v()}; ${v()} = t; }`, () => `if (i === at) ${v()} = put`, () => `if (${v()} > 1e9 || ${v()} < -1e9) ${v()} = ${r.int(9)}`,
      () => deep < 1 ? `for (let z = 0; z < ${r.of([3, 12])}; z++) { ${step(1)}; ${step(1)}; if (z * i > 90000) break; }` : `${v()} = ${v()}`])();
    const names = Array.from({ length: n }, (_, i) => `e${i}`).join(), what = () => r.of(['1', '7', '0.5', '-0', 'NaN', '2147483647', '4294967296', '-2147483648', '1e300']);
    const body = `let ${names.split(',').map((e) => `${e} = ${r.of(['0', '1', '3', 'by', 'put', '-1', '0.25', '2147483600'])}`).join()}; for (let i = 0; i < n; i++) { ${Array.from({ length: 2 + r.int(7) }, () => step()).join('; ')};`;
    const gen = r.chance(0.2), calls = Array.from({ length: 1 + r.int(3) }, () => `[${r.of([300, 900, 2500])}, ${r.of([0, 5, 200, 1400, 3900, 9999])}, ${what()}, ${what()}]`).join();
    return `${pad}{ const run = function${gen ? '*' : ''} (n, at, by, put) { ${body} ${gen ? `if (i % 500 === 3) { const got = yield i; if (got !== undefined) ${v()} = got; }` : ''} } return [${names}]; }; for (const a of [${calls}]) for (let j = 0; j < ${r.of([1, 2, 3])}; j++) log(...${gen ? '((g) => { let s = g.next(); while (!s.done) s = g.next(j & 1 ? a[2] : undefined); return s.value; })(run(...a))' : 'run(...a)'}.map((x) => (Object.is(x, -0) ? "-0" : x))); }\n`;
  }
  /** Plain objects with indexes: numbers of digits, tables by id and queues, which get a list at some point and lose it again when they are frozen, a prototype, or get a getter. */
  indexed(d, pad) {
    const r = this.r, N = r.of([6, 31, 33, 45, 70, 300]), bag = () => r.of(['o', 'o', 'o', 'u', 'u', 'z']), at = () => r.of(['i', 'i', 'i', 'i', 'n - 1 - i', 'i + 1', 'i - 1', 'i & 7', 'i * 2', 'j', '3', '0', 'String(i)', '(i * 7) % n', 'i * 50', '4000000000', 'n']);
    const value = () => r.of([`${bag()}[${at()}]`, `(${bag()}[${at()}] | 0) + j`, 'i', 'i * 1.5', 'c & 4095', '"t" + i', 'null', 'undefined', `${bag()}.t`, '[i]']);
    const begin = r.of(['{}', '{}', '{ t: 0, s: 1 }', 'new Digits()', '{ __proto__: null }', '{ a: 1, b: 2, c: 3, d: 4 }', '[]', 'Object.create({ 5: "above", up: 1 })', '{ 0: 1, 1: 2, 2: 3, 3: 4, 4: 5, 5: 6, 6: 7, 7: 8, 8: 9 }']);
    const fill = r.of(['for (let i = 0; i < n; i++) o[i] = i;', 'for (let i = n - 1; i >= 0; i--) o[i] = i * 3;', 'for (let i = 0; i < n; i++) o[(i * 7) % n] = i;', 'for (let i = 0; i < n; i++) o[i * 9] = i;', 'for (let i = 0; i < n; i++) { o[i] = i; if (i === 9) o.late = 1; }']);
    const step = () => r.of([...Array(4).fill(() => `c = (c * 31 + Number(${value()})) | 0;`), ...Array(4).fill(() => `${bag()}[${at()}] = ${value()};`), () => `{ const v = (${bag()}[i] | 0) * 77 + (${bag()}[${at()}] | 0) + (c & 15); ${bag()}[${at()}] = v & 4095; c = v >> 12; }`, () => `${bag()}[${at()}] += ${r.of(['1', 'j', '0.5'])};`, () => `if (${r.of([at(), `String(${at()})`])} in ${bag()}) c++;`,
      () => `{ const up = ${r.of(['{}', '{}', bag(), '{ t: 2 }', '{ 3: 3 }'])}, low = Object.create(up); low.s = i; ${r.of([`up[${at()}] = ${value()};`, `low[${at()}] = ${value()};`, `up.t = ${value()};`, 'up[i & 3] = low;'])} c += (low[${at()}] | 0) + (low.t === undefined ? 1 : 2) + (${at()} in low ? 4 : 0); }`,
      () => `if (Object.hasOwn(${bag()}, ${at()})) c += 2;`, () => `delete ${bag()}[${at()}];`, () => `${bag()}.${r.of(['t', 's', 'late', 'more'])} = i;`, () => `if (${bag()}[${at()}] === undefined) c += 3;`])();
    const turn = () => r.of(['Object.freeze(o)', 'Object.seal(o)', 'Object.preventExtensions(u)', 'u = Object.create(o)', 'z = Object.setPrototypeOf({ 2: 1 }, o)', 'Object.defineProperty(o, 4, { get() { return c; }, set(v) { c ^= 1; }, configurable: true })', 'Object.defineProperty(u, 3, { value: 9, writable: false, configurable: true })', 'Object.defineProperty(o, 2, { enumerable: false })',
      'for (const k in o) { if (k > 5) delete o[k]; }', 'o = { ...o }', 'u = Object.assign({}, o, { 3: "x" })', 'u = JSON.parse(JSON.stringify(o)) ?? {}', 'z = structuredClone(u)', 'u = o', 'z = [1, 2, 3]', 'z = new Uint8Array(9)', 'o = new Proxy(o, {})', 'gc()', 'Object.setPrototypeOf(u, { 6: "six" })', 'Object.setPrototypeOf(o, null)', 'for (let q = 0; q < 200; q++) { u[q + 500] = q; delete u[q + 498]; }', 'for (let q = 0; q < 40; q++) o[q * 1000] = q', 'Object.prototype[11] = "eleven"', 'delete Object.prototype[11]']);
    // (others of the same shape begin with a list once two got one)
    const anew = r.chance(0.4) ? `if (j % 3) { u = o; o = ${begin}; ${fill} } ` : '';
    const tell = (x) => `Object.keys(${x}).length, Object.keys(${x}).slice(0, 30).join(), Object.values(${x}).slice(0, 30).map(String).join(), Reflect.ownKeys(${x}).length`;
    return `${pad}if (TURN) { class Digits { constructor() { this.t = 0; this.s = 0; } } const n = ${N}; let o = ${begin}, u = { t: 1 }, z = {}, c = 0; try { ${fill} } catch (e) { log(e.message); } const go = (o, u, z, j) => { for (let i = 0; i < n; i++) { ${Array.from({ length: 1 + r.int(4) }, step).join(' ')} } return c; }; `
      + `for (let j = 0; j < ${r.of([30, 90, 200])}; j++) { try { ${r.chance(0.7) ? `if (j === ${r.of([5, 20, 25, 60])}) { ${turn()}; } ` : ''}${r.chance(0.4) ? `if (j % 29 === 28) { ${turn()}; } ` : ''}${anew}go(o, u, z, j); } catch (e) { if (j % 16 < 2) log(e.name, e.message); } if (j % 23 === 1) log(c, ${tell('o')}); } delete Object.prototype[11]; log(c, ${tell('o')}, ${tell('u')}); for (const k in u) c += k.length; log(c); }\n`;
  }
  /** What hash functions do: more numbers than there are registers, turned and mixed, and typed arrays at constant indexes. */
  /** Typed arrays and DataViews made of others and on buffers, by code that gets hot with one kind of them and may then meet another. */
  madeViews(d, pad) {
    const r = this.r, kind = () => r.of(['Uint8Array', 'Uint8Array', 'Int8Array', 'Uint8ClampedArray', 'Uint16Array', 'Int32Array', 'Uint32Array', 'Float16Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array']);
    // (numbers for arrays of BigInts and the other way round, too)
    const value = () => r.of(['w[0]', 'j', '128', '-3', '1.5', '70000', '5n', '-1n', 'NaN', '"7"', 'undefined']);
    const k = kind(), n = r.of([0, 1, 5, 16, 40, 200, 1100]), end = () => r.of(['0', '1', '-1', '3', '8', '-3', 'j', 'j & 7', '-j', 'undefined', '1.5', 'x', 'n', '"2"', '8 * (j & 1)', '40000']);
    const ends = () => r.of(['', end(), `${end()}, ${end()}`, `${end()}, ${end()}`]), K = () => r.of(['K', 'K', 'K', 'w.constructor', kind()]);
    const make = r.of([() => `w.slice(${ends()})`, () => `w.slice(${ends()})`, () => `w.subarray(${ends()})`, () => `new ${K()}(w)`, () => `${K()}.from(w)`, () => `new ${K()}(w.buffer${r.of(['', `, ${end()}`, `, ${end()}, ${end()}`])})`, () => `new DataView(w.buffer${r.of(['', `, ${end()}`, `, ${end()}, ${end()}`])})`,
      () => `(u => (u.set(w${r.of(['', `, ${end()}`])}), u))(new ${K()}(n + 2))`, () => `w.toSorted()`, () => `${K()}.from([j, x, 3])`, () => `${K()}.of(j, 2)`, () => `w.map((v) => v)`, () => `w.slice(${ends()}).sort()`,
      () => `w.subarray(${ends()}).${r.of(['subarray', 'slice'])}(${ends()})`, () => `w.subarray(${ends()}).fill(w[${r.of(['0', '1'])}])`, () => `w.${r.of(['subarray', 'slice'])}(${ends()}).fill(${value()}${r.of(['', `, ${end()}`, `, ${end()}, ${end()}`])})`, () => `FILLS[${r.int(5)}](w, ${value()})`, () => `FILLS[${r.int(5)}](w, ${r.of(['j', '128', '-3'])})`,
      () => `(u => (u.set([${value()}, ${value()}]${r.of(['', `, ${end()}`])}), u))(new ${K()}(n + 2))`, () => `(w.set(w.subarray(${ends()})${r.of(['', `, ${end()}`])}), w)`, () => `new ${K()}(w.subarray(${ends()}))`]);
    const odd = r.of(['', '', `if (j === ${r.of([20, 45])}) w = new ${kind()}(n);`, `if (j === 30) w = new (class Mine extends K {})(w);`, `if (j === 30) w = new K(new ArrayBuffer(16, { maxByteLength: 64 }));`, 'if (j === 33) w.buffer.transfer();', 'if (j === 33) w.constructor = { [Symbol.species]: K };', 'if (j === 33) w = Buffer.from(new ArrayBuffer(40), 8, 8).fill("abcdefgh");', 'if (j === 33) w.x = 1;', `if (j === 30) w = new K(new ArrayBuffer(16, { maxByteLength: 64 }), 8, 1); if (j === 40) w.buffer.resize(4);`]);
    return `${pad}if (views++ < 25) { const K = ${k}, n = ${n}; let w = new K(n), sum = 0; for (let i = 0; i < n; i++) w[i] = K.name[0] === "B" ? BigInt(i * 77 - 9) : i * 77 - 9.5; for (let j = 0; j < ${r.of([10, 60, 150])}; j++) { ${odd} tame(w); let t = "", e = 0; try { const m = ${make()}; e = m.byteLength; t = m.constructor.name + m.length + "," + (m.buffer.byteLength > 60000 ? "pooled" : m.byteOffset) + "," + m.buffer.byteLength + (m.buffer === w.buffer); if (m.length > 0) { t += m[0] + "," + m[m.length - 1] + m.length; m[0] = tame(m)[m.length >> 1]; t += w[0]; } } catch (err) { t = err.message; } for (let i = 0; i < t.length; i++) sum = (Math.imul(sum, 31) + t.charCodeAt(i) + e) | 0; if (${r.of(['j < 3', 'j === 59', 'false'])}) log(t); } log(sum); c += sum & 1; }\n`;
  }
  /** Methods of typed arrays that call back, by functions that change the array, its buffer and what its class says now and then, and with arrays of other kinds once they are hot. */
  typedCallbacks(d, pad) {
    const r = this.r, kind = () => r.of(['Uint8Array', 'Uint8Array', 'Int8Array', 'Uint8ClampedArray', 'Uint16Array', 'Int32Array', 'Uint32Array', 'Float16Array', 'Float32Array', 'Float64Array', 'BigInt64Array']), k = kind(), n = r.of([0, 1, 2, 5, 16, 40, 200]);
    // (V8 does not look whether a class that makes numbers of BigInts, or the other way round, was meant)
    const like = () => { const big = k.startsWith('Big'); let x; do x = kind(); while (x.startsWith('Big') !== big); return x; };
    const when = () => r.of(['j === 33', 'j % 20 === 19', 'j === 50 && i === 1', 'i === 1 && j > 45', 'j === 0']), value = () => r.of(['x', 'x', 'i', 'j', 'x + x', 'i * 1.5', '-x', 'x > 9', '{ valueOf() { w[0] = x; return x; } }', 'x === undefined ? 1 : x', 'l[i + 1]', 'undefined', 'sum & 255', 'l.length']);
    const act = () => r.of(['', '', '', `if (${when()}) w = new K(n); `, `if (${when()}) l.buffer.transfer(); `, `if (${when()} && l.buffer.resizable) l.buffer.resize(${r.of([0, 8, 16, 64])}); `, `if (${when()}) l[i] = w[0]; `, `if (${when()}) throw new Error("t" + i); `, `if (${when()}) own = x; `, `if (${when()}) l.constructor = { [Symbol.species]: ${like()} }; `, 'sum += i; ', `if (${when()}) K.prototype.constructor = ${like()}; `]);
    const cb = () => r.of([() => `(x, i, l) => { ${act()}return ${value()}; }`, () => `(x, i) => (${value().replace('l[i + 1]', 'w[i]').replace('l.length', 'n')})`, () => `function (x, i, l) { ${act()}return ${r.of(['this', 'this === undefined', 'arguments.length', value()])}; }`, () => r.of(['Boolean', 'Math.abs', 'String', 'same', 'same.bind(w)', 'BACK', '5'])])();
    const order = () => r.of([() => `(x, y) => ${r.of(['x < y ? -1 : x > y ? 1 : 0', 'x < y ? 1 : -1', 'x - y', 'y - x', '0', 'NaN', '(x & y) - 3', 'undefined'])}`, () => `(x, y, i = asked++, l = w) => { ${act()}return ${r.of(['x < y ? -1 : 1', 'x - y', '(i % 3) - 1'])}; }`, () => r.of(['undefined', 'BACK', 'null'])])();
    const fold = () => r.of([() => `(x, v, i, l) => { ${act()}return ${r.of(['x + v', 'v', '`${x}${v}`.slice(0, 20)', 'x', 'x > v ? x : v'])}; }`, () => '(x, v) => x + v', () => '(p, v, i, l) => p + Number(v) * i'])();
    const use = () => r.of([() => `w.${r.of(['map', 'map', 'filter', 'some', 'every', 'find', 'findIndex', 'findLast', 'findLastIndex', 'forEach'])}(${cb()}${r.of(['', '', ', j', ', w'])})`, () => `w.${r.of(['reduce', 'reduceRight'])}(${fold()}${r.of(['', ', 0', ', ""', ', undefined'])})`, () => `w.${r.of(['slice().sort', 'sort', 'toSorted'])}(${order()})`, () => `T.${r.of(['map', 'filter', 'forEach', 'find'])}.call(${r.of(['w', 'w', 'w', '[j]'])}, ${cb()})`])();
    const odd = () => r.of(['', '', `if (j === ${r.of([20, 45])}) { w = new ${like()}(n); w.fill(w.length > 0 && typeof w[0] === "bigint" ? 3n : 3); }`, 'if (j === 30) w = new (class Mine extends K {})(w);', 'if (j === 30) w = new K(new ArrayBuffer(16, { maxByteLength: 64 }));', 'if (j === 35) w = new K(new ArrayBuffer(32, { maxByteLength: 64 }), 8, 1);', k.startsWith('Big') ? '' : 'if (j === 33) w = Buffer.from("hello there");', 'if (j === 33) w.x = 1;', 'if (j === 40) Object.defineProperty(w, "length", { value: 1 });', 'if (j % 30 === 29) w = [3, 1, 2];']);
    return `${pad}if (views++ < 25) { const K = ${k}, n = ${n}, T = Object.getPrototypeOf(K.prototype), was = Object.getOwnPropertyDescriptor(K.prototype, "constructor"), same = (x) => x, BACK = (x, y) => (typeof x === "bigint" ? 0 : y - x); let w = new K(n), own, sum = 0, asked = 0; for (let i = 0; i < n; i++) w[i] = K.name[0] === "B" ? BigInt((i * 77) % 101) : (i * 77) % 101 - 9.5; for (let j = 0; j < ${r.of([10, 60, 150])}; j++) { ${odd()} tame(w); let t = ""; for (const u of ${JSON.stringify(Array.from({ length: 1 + r.int(3) }, (_, i) => i))}) try { let m; switch (u) { case 0: m = ${use()}; break; case 1: m = ${use()}; break; default: m = ${use()}; } t += typeof m === "object" && m !== null ? (ArrayBuffer.isView(m) ? tame(m) : m, m.length + ":" + Array.prototype.slice.call(m, 0, 9).map(String).join()) : String(m); } catch (err) { t += err.name + err.message; } if (j % 25 === 24) K.prototype.constructor = was.value; for (let i = 0; i < t.length; i++) sum = (Math.imul(sum, 31) + t.charCodeAt(i) + asked) | 0; if (${r.of(['j < 3', 'j === 59', 'j % 10 === 9', 'false'])}) log(t); } Object.defineProperty(K.prototype, "constructor", was); log(sum); c += sum & 1; }\n`;
  }
  /** More typed arrays and lists in one loop than there are registers and places for, in an order that comes again, with numbers between them that want registers too; what they hold at the end counts as well. */
  manyPlaces(d, pad) {
    const r = this.r, T = 6 + r.int(5), L = 1 + r.int(4), V = 2 + r.int(6), v = () => `a${r.int(V)}`, at = () => r.of(['i', 'i', 'i', '1', 'i & 3', '7 - i']);
    const use = (n) => Array.from({ length: n }, () => `${v()} = ${v()} ${r.of(['+', '^', '|'])} ${v()} & 1023; `).join(''), order = Array.from({ length: T }, (_, i) => i);
    for (let i = T - 1; i > 0; i--) { const j = r.int(i + 1); [order[i], order[j]] = [order[j], order[i]]; }
    const one = (o) => r.chance(o[0] === 'l' ? 0.3 : 0.08) ? `${o}[${at()}] = ${v()}; ` : `${v()} += ${o}[${at()}]; `, lists = () => Array.from({ length: L }, (_, i) => one(`l[${i}]`) + use(r.int(2))).join(''), views = () => order.map((i) => one(`t[${i}]`) + use(r.int(3))).join('');
    const name = (s) => s.replace(/\b([lt])\[(\d+)\]\[/g, '$1$2['), body = name(lists() + views() + use(r.int(6)) + (r.chance(0.5) ? views() : '') + lists() + (r.chance(0.5) ? `${v()} += l0[i + 20] === undefined ? 1 : 5; ` : ''));
    const names = [...order.map((_, i) => `t${i}`), ...Array.from({ length: L }, (_, i) => `l${i}`)].join(', '), vs = Array.from({ length: V }, (_, i) => `a${i}`);
    return `${pad}if (views++ < 25) { const go = (${names}) => { let ${vs.map((x, i) => `${x} = ${i}`).join(', ')}; for (let i = 0; i < 8; i++) { ${body}${vs.map((x) => `${x} &= 1023;`).join(' ')} } return ${vs.join(' * 3 + ')}; }; const of = [${order.map((_, i) => `new ${r.of(['Uint8Array', 'Int32Array', 'Uint16Array', 'Int8Array', 'Float64Array'])}(${20 + i}).fill(${i * 7 + 1})`).join(', ')}, ${Array.from({ length: L }, (_, i) => `Array.from({ length: ${9 + i} }, (_, k) => k * ${i + 5})`).join(', ')}]; let sum = 0; for (let j = 0; j < 150; j++) sum = (sum * 31 + go(...of)) | 0; log(sum, of.map((o) => o.join()).join("|")); c += sum & 1; }\n`;
  }
  hashing(d, pad) {
    const r = this.r, n = r.of([6, 12, 20, 26]), v = () => `h${r.int(n)}`, view = () => r.of(['p', 'p', 'q', 'q', 'w', 'WORDS[2]']);
    const at = () => r.of(['0', '1', '2', '3', '7', '12', '15', r.int(16), r.int(16), 'j & 15', 'j', `${v()} & 15`, '16', '31', '-1']), read = () => `${view()}[${at()}]`;
    const turn = () => { const n = r.of([1, 7, 8, 13, 16, 25, 31, r.int(33)]), x = v(), y = r.chance(0.7) ? x : v(); return r.of([`turned(${v()}, ${n})`, `((${x} << ${n}) | (${y} >>> ${32 - n}))`, `((${x} >>> ${n}) | (${y} << ${32 - n}))`, `((${x} << ${n}) ^ (${y} >>> ${32 - n}))`, `turned(${v()} ^ ${read()}, ${n})`]); };
    const mixed = () => r.of([turn, turn, () => `(${v()} + ${v()}) | 0`, () => `(${v()} + ${read()} + ${v()}) | 0`, () => `${v()} ^ ${v()} ^ ${read()}`, () => `${v()} ^ (~${v()} & ${v()})`, () => `(${v()} & ${v()}) ^ (${v()} & ${v()})`, read, () => `${read()} | 0`, () => `Math.imul(${v()}, ${v()})`, () => { const x = v(); return `${x} ^ (${x} = ${v()} + ${v()} | 0, ${x} - ${v()})`; }, () => `${v()} >>> ${r.int(32)}`, () => `(${r.of([v(), `((${v()} >>> 0) + (${v()} >>> 0))`, `(${v()} - (${v()} >>> 0))`, `(${v()} * 1.5)`])} / ${r.of(['2', '2 ** 32', '65536', '2 ** 31', '2 ** 33', '3', '1'])}) ${r.of(['| 0', '| 0', '>>> 0', `& ${v()}`, '^ -1', '<< 3'])}`])();
    const step = (deep = 0) => r.of([...Array(7).fill(() => `${v()} = ${mixed()}`), ...Array(4).fill(() => `${view()}[${at()}] = ${r.of([v(), v(), mixed()])}`), () => `{ const t = (${v()} + ${v()}) | 0; ${v()} ^= turned(t, ${r.int(33)}); ${v()} ^= (t << 9) | (t >>> 23); }`,
      () => `if (${v()} & 1) { ${v()} = ${mixed()}; ${view()}[${at()}] = ${v()} } else ${v()} ^= ${read()}`, () => deep < 1 ? `for (let z = 0; z < ${r.of([2, 4, 8])}; z++) { ${Array.from({ length: 2 + r.int(6) }, () => step(1)).join('; ')} }` : `${v()} ^= z`, () => `${view()}.fill(${r.of(['0', v(), 'j'])}${r.of(['', `, ${at()}`, `, 1, ${at()}`])})`,
      () => `{ const other = p; p = q; q = other; }`, () => `log(${v()})`, () => {
        // variables of a block, read for the last time while what was read of them before still waits for its instruction
        const all = Array.from({ length: 3 + r.int(12) }, (_, i) => `d${i}`);
        return `{ const ${all.map((x) => `${x} = (${v()} ${r.of(['+', '-', '^'])} ${v()}) | 0`).join()}; ${v()} = (${all.map((x) => { const y = r.chance(0.7) ? v() : r.of(all); return r.of([`(${x} << ((${x} + ${y}) & 7))`, `(${x} >>> (${x} & 15))`, `Math.imul(${x}, (${x} - ${y}) | 0)`, `(${x} ^ ((${x} + ${y}) | 0))`, `(p[${x} & 15] - ${x})`, `(${x} * ((${x} ^ ${y}) & 3))`]); }).join(r.of([' ^ ', ' + ']))}) | 0; }`;
      }, () => `if (j === ${r.of([3, 10, 40])}) { SHORTER.resize(${r.of([8, 40, 64])}); w = WORDS[${r.int(5)}]; }`])();
    // (with so many variables behind them that what comes on top is beyond the first 96 slots, which are the only ones that have some things)
    const more = r.chance(0.3) ? Array.from({ length: r.of([70, 90, 120]) }, (_, i) => `m${i}`) : [];
    // (half of the time a function of its own: which variables are read later is only known of the first 63 of a function)
    const [head, tail] = r.chance(0.5) ? ['((c) => {', '})(c);'] : ['{', '}'];
    // (what begins with 0x2C looks like the number of a shape: BODE_JIT=check once took it for one)
    return `${pad}${head} let p = WORDS[${r.int(5)}], q = WORDS[${r.int(5)}], w = WORDS[${r.int(6)}], ${Array.from({ length: n }, (_, i) => `h${i} = ${r.of(['c | 0', i * 77 + 1, '0x6a09e667', '-1', `0x2C000000 + ${r.int(900)}`])}`).join()}${more.map((m, i) => `, ${m} = c + ${i}`).join('')}; for (let j = 0; j < ${r.of([10, 40, 150])}; j++) { ${Array.from({ length: 6 + r.int(30) }, () => step()).join('; ')}; } log(${Array.from({ length: n }, (_, i) => `h${i}`).join()});${more.length ? ` log(${more.join()});` : ''} log(WORDS.map((a) => Object.values(a).map(noNaN).join()).join(' ')); SHORTER.resize(64); ${tail}\n`;
  }
  /** Functions that return small objects which are taken apart at once, and objects that never leave the function: what goes wrong on the way, and what else sees them. */
  pairs(d, pad) {
    const r = this.r, id = this.names++, n = r.of([4, 6, 10, 16]), v = () => `h${r.int(n)}`, many = 1 + r.int(4), sizes = Array.from({ length: many }, () => r.of([1, 2, 2, 2, 3, 4, 4, 6, 7]));
    const name = (i) => ['h', 'l', 'a', 'b', 'c', 'd', 'e', '__proto__'][i];
    const e = (atoms, deep = 0) => {
      const a = () => deep > 2 || r.chance(0.4) ? r.of(atoms) : e(atoms, deep + 1);
      return r.of([a, a, () => `((${a()} + ${a()}) | 0)`, () => `((${a()} >>> 0) + (${a()} >>> 0))`, () => `(${a()} ^ ${a()})`, () => `((${a()} / 2 ** 32) | 0)`, () => `turned(${a()}, ${r.int(33)})`, () => `(${a()} >>> 0)`, () => `(${a()} * ${a()})`, () => `(${a()} - ${a()})`,
        () => `Math.imul(${a()}, ${a()})`, () => `(${a()} & 1 ? ${a()} : ${a()})`, () => r.of(['near.p', 'near.q', 'far.p', 'told', '(told++)', 'list[1]', 'list[c & 3]', '"t"', 'null', 'near', '1.5', '[c]', '-0']), () => `small(${a()}, ${a()})`, () => `(t = ${a()})`])();
    };
    const literal = (atoms, k) => `{ ${Array.from({ length: k }, (_, i) => `${r.chance(0.04) ? name(r.int(k)) : name(i)}: ${e(atoms)}`).join(', ')}${r.chance(0.04) ? ', ...near' : ''} }`;
    const makers = sizes.map((k, i) => {
      const own = ['a', 'b', 'c', 'd', 't'], change = () => `${r.of(own)} = ${e(own)}; `, inner = i > 0 && r.chance(0.4) ? `({ h: a, l: ${r.of(['b', 't', 'a'])} = 3 } = make${id}_${r.int(i)}(${e(own)}, ${e(own)}, c, d)); ` : '';
      const last = r.chance(0.1) ? `const made = ${literal(own, k)}; ${r.of(['', 'kept = made; ', 'made.h++; '])}return made;` : r.chance(0.1) && i > 0 ? `return make${id}_${r.int(i)}(b, a, d, c);` : r.chance(0.3) ? `return { ${Array.from({ length: Math.min(k, 4) }, (_, j) => r.chance(0.5) ? own[j] : `${name(j)}: ${r.of(own)}`).join(', ')} };` : `return ${literal(own, k)};`;
      return `${pad}  ${r.of([`function make${id}_${i}(a, b, c, d)`, `const make${id}_${i} = (a, b, c, d) =>`])} { let t = ${r.of(['0', 'a', 'b | 0'])}; ${r.chance(0.6) ? change() : ''}${inner}${r.chance(0.4) ? change() : ''}${r.chance(0.12) ? `if (${r.of(own)} & 1) return ${literal(own, k)}; ` : ''}${last} }\n`;
    }).join('');
    const target = () => r.chance(0.9) ? v() : r.of(['near.p', 'list[2]', 'told', 'h0', 'c']);
    const step = () => {
      const i = r.int(many), k = sizes[i], call = `make${id}_${i}(${Array.from({ length: 4 }, () => r.chance(0.8) ? v() : e([v(), v(), 'j']))})`;
      const from = r.chance(0.2) ? literal([v(), v(), 'j'], k) : call, part = (j) => `${r.chance(0.03) ? 'none' : name(j)}: ${target()}${r.chance(0.08) ? ` = ${v()}` : ''}`;
      const places = () => Array.from({ length: 1 + r.int(4) }, () => r.chance(0.85) ? target() : r.of(['list[j & 3]', 'near.q', 'list[list[1] & 3]', 'far.x.y'])).join(', ');
      const values = () => `[${Array.from({ length: 1 + r.int(4) }, () => r.chance(0.6) ? v() : e([v(), v(), 'j'])).join(', ')}${r.chance(0.03) ? ', ...list' : ''}]`;
      return r.of([...Array(3).fill(() => `;[${places()}] = ${values()};`), () => `{ const [t, u] = ${values()}; ${v()} = t; ${v()} = u; }`, ...Array(7).fill(() => `({ ${Array.from({ length: k }, (_, j) => part(j)).join(', ')}${r.chance(0.03) ? ', ...kept' : ''} } = ${from});`), () => `{ const { ${name(0)}: t, ${name(r.int(k))}: u } = ${from}; ${v()} = t; ${v()} ^= u; }`, () => `${v()} = ${call}.${name(r.int(k))};`,
        () => `${v()} = (${from}).${name(r.int(k))};`, () => `kept = ({ ${part(0)} } = ${from});`, () => `${v()} = ${e([v(), v(), 'j'])};`, () => `log(${v()}, kept);`, () => `if (j === ${r.of([2, 7, 20, 33])}) ${v()} = ${r.of(['1.5', '"s"', 'undefined', 'null', '2 ** 31', '{ valueOf() { return told++; } }', '[4]', '1n', 'NaN'])};`,
        () => `if (j === ${r.of([3, 9, 25])}) ${r.of(['near = { q: 1, get p() { return told++; } }', 'far = near', 'list = [1.5, "x"]', 'far = null', 'Object.prototype.none = 5', 'listed.return = function () { told++; return {}; }', 'near = Object.create(near)'])};`, () => `try { ({ h: ${v()} } = ${call}); } catch (e) { log(String(e), told); }`])();
    };
    const inside = r.chance(0.5) ? ['((c) => {', '})(c);'] : ['{', '}'];
    return `${pad}${inside[0]} const listed = Object.getPrototypeOf([][Symbol.iterator]()); let told = 0, kept = null, near = { p: 3, q: 2 ** 31 }, far = { p: c, x: 1 }, list = [1, 2, 3, 4]; const small = (a, b) => a > b ? a - b : (a | 0) + 1;\n${makers}${pad}  let ${Array.from({ length: n }, (_, i) => `h${i} = ${r.of(['c | 0', i * 77 + 1, '0x6a09e667', '-1', '0.5'])}`).join()};\n`
      + `${pad}  try { for (let j = 0; j < ${r.of([6, 40, 80])}; j++) { ${Array.from({ length: 1 + r.int(6) }, step).join(' ')}${r.chance(0.5) ? ` ${v()} |= 0;` : ''} } } catch (e) { log(String(e)); }\n${pad}  delete Object.prototype.none; delete listed.return; log(told, kept, ${Array.from({ length: n }, (_, i) => `h${i}`).join()}); ${inside[1]}\n`;
  }
  /** Small functions that share variables: of the function that calls them, of a scope around both, of other instances of the same function, and of the rounds of a loop. */
  scopes(d, pad) {
    const r = this.r, id = this.names++, vars = ['u', 'v', 'w'], fs = ['f', 'g', 'h', 'k'];
    const e = (own, deep = 0) => { const a = () => deep > 1 || r.chance(0.5) ? r.of(own) : e(own, deep + 1); return r.of([a, a, a, () => `(${a()} + ${a()})`, () => `(${a()} + ${a()} | 0)`, () => `(${a()} - ${a()})`, () => `(${a()} * 3 % 1000)`, () => `(${a()} & 255)`, () => r.of(['1', '7', '0.5', '-1', '2 ** 30', 'text.length', 'text.charCodeAt(u & 7)']), () => `(${a()} > ${a()} ? ${a()} : 2)`])(); };
    const calls = (own, i) => `${r.of(fs.slice(0, i))}(${e(own)})`;
    const change = (own, i) => r.of([() => `${r.of(vars)} = ${e(own)};`, () => `${r.of(vars)} += ${e(own)};`, () => `${r.of(vars)}++;`, () => `${r.of(vars)} = ${e(own)} | 0;`, () => i > 0 ? `${r.of([...vars, 'x'])} = ${calls(own, i)};` : 'u--;', () => i > 0 ? `${calls(own, i)};` : 'v ^= 5;', () => `if (${e(own)} > ${e(own)}) ${r.of(vars)} -= ${e(own)};`,
      () => `if (${r.of(vars)} === ${r.of([5, 40, 77])}) ${r.of(vars)} = ${r.of(['"t"', '1.5', 'undefined', '2 ** 31', '{ valueOf() { return u; } }'])};`, () => `if (other && (x & ${r.of([1, 7])}) === 1) { ${r.of(vars)} += other.${r.of(fs.slice(0, 2))}(${e(own)}); }`])();
    const bodies = fs.map((f, i) => {
      const own = [...vars, 'x'], inner = r.chance(0.25), head = r.chance(0.5) ? [`const ${f} = (x) => {`, '};'] : [`function ${f}(x) {`, '}'];
      const more = inner ? `let ${r.of(['u', 'y'])} = x; const in${i} = () => { ${change([...own, 'x'], i)} }; in${i}(); ` : '';
      return `${pad}      ${head[0]} ${more}${Array.from({ length: 1 + r.int(3) }, () => change(own, i)).join(' ')} return ${e(own)}; ${head[1]}\n`;
    }).join('');
    const own = [...vars, 'j'], step = () => r.of([() => change(own, 4).replace(/\bx\b/g, 'j'), () => change(own, 4).replace(/\bx\b/g, 'j'), () => `t += Number(${calls(own, 4)});`, () => `{ let u = j; const q = () => { u += 2; v += u; }; q(); ${r.of(['q();', 't += u;', ''])} }`, () => `{ const q = (x) => { ${r.of(vars)} += x; t += x; }; q(${e(own)}); }`,
      () => `if (j % 9 === 4) kept.push(() => ${r.of(['j++', 'u += j', 'v', 't'])});`, () => `if (kept.length > 6) t += Number(kept.shift()());`, () => `list.forEach((x) => { ${r.of(vars)} += x; });`, () => `for (let m = 0; m < 3 && left-- > 0; m++) { ${change(own, 4).replace(/\bx\b/g, 'm')} }`])();
    return `${pad}if (TURN) { const make = (text, other) => { let u = 0, v = 1, w = ${r.of(['2', '0.5', '2 ** 31 - 9', '"s"'])};\n${bodies}`
      + `${pad}      const run = (n) => { let t = 0; const kept = [], list = [1, 2, 3]; let left = 400; for (let j = 0; j < n && left-- > 0; j++) { ${Array.from({ length: 1 + r.int(4) }, step).join(' ')} if (typeof w === "string" && w.length > 90) w = 3; if (typeof v === "string" && v.length > 90) v = 4; if (typeof u === "string" && u.length > 90) u = 5; if (typeof t === "string") t = t.length; } return text + t + "," + kept.map((q) => q()); };\n`
      + `${pad}      return { f, g, run, told: () => [u, v, w].map(String).join() }; };\n${pad}  try { const one = make("some text", null), two = make("another", one); for (let i = 0; i < ${r.of([3, 30])}; i++) { log(one.run(${r.of([5, 30])}), two.run(${r.of([4, 40])}), one.told(), two.told()); } } catch (e) { log(String(e)); } }\n`;
  }
  /** Variables that are read for the last time as an operand that has to live on: over what the interpreter does, over calls, and while registers are short. */
  lastReads(d, pad) {
    const r = this.r, id = this.names++, n = 2 + r.int(7), ps = Array.from({ length: n }, (_, i) => `a${i}`), left = [...ps].sort(() => r.int(3) - 1);
    // mostly each is taken once, and never again
    const num = () => r.chance(0.5) ? r.of(['i', '1', '2.5', 'c']) : (r.chance(0.8) ? left.pop() : r.of(ps)) ?? 'i', obj = () => `${(r.chance(0.85) ? left.pop() : r.of(ps)) ?? 'made'}`;
    const arg = () => r.of([() => `() => ${r.of(ps.concat('i', 'c'))}`, () => `{ k: ${num()}, l: ${num()}, m: ${num()} }`, () => `[${num()}, ${num()}]`, () => `function (z) { return z + ${r.of(['1', 'c', 'i'])}; }`, num, () => '`t${i & 7}`', () => `new K${id}(${num()})`])();
    const name = () => r.of(['f', 'f', 'g', 'h', 'own', '["f", "g", "h", "f"][i & 3]']), dot = (k) => k[0] === '[' ? `[${k}]` : `.${k}`;
    const call = () => `${obj()}${dot(name())}(${Array.from({ length: 1 + r.int(4) }, arg).join(', ')})`;
    const e = (deep = 0) => deep > 2 ? num() : r.of([call, call, call, () => `(${e(deep + 1)} + ${e(deep + 1)})`, () => `[${e(deep + 1)}, ${e(deep + 1)}, ${call()}].length`, () => `${obj()}.${r.of(['n', 'late', 'miss'])}`, () => `(${obj()}[${r.of(['"n"', 'i & 1 ? "n" : "miss"', '"late"'])}] ${r.of(['+=', '-=', '??=', '='])} ${e(deep + 1)})`, () => `(${num()} + ${e(deep + 1)})`, () => `(${r.of(ps)} = ${r.of(['made', 'new K' + id + '(i)'])}, ${call()})`])();
    const lines = Array.from({ length: 1 + r.int(4) }, () => { left.push(...(r.chance(0.3) ? [r.of(ps)] : [])); return r.of([() => `t += show(${e()});`, () => `const v${this.names++} = ${e()}; t += show(${e()});`, () => `if (${r.of(['i & 1', 'i % 7 === 3', 'i > 4'])}) t += show(${e()});`, () => `for (let j = 0; j < 2; j++) t += show(${e()});`])(); });
    return `${pad}{ let out = 0; const show = (v) => (typeof v === "number" ? v | 0 : typeof v === "string" ? v.length : v ? 3 : 1), take = (g, v) => typeof g === "function" ? show(g(1)) : show(g?.k ?? g?.n ?? g) + (v ? 1 : 0);\n`
      + `${pad}  class K${id} { constructor(n) { this.n = n; this.own = function (g, v) { return this.n + take(g, v); }; } g(g, v) { return (this.n | 0) - take(g, v); } get late() { return this.n; } }\n`
      + `${pad}  Object.setPrototypeOf(K${id}.prototype, { get f() { return function (g, v) { return (this.n | 0) + take(g, v); }; }, h: ${r.of(['function (g, v) { return (this.n | 0) ^ take(g, v); }', 'new Proxy(function (g) { return take(g); }, {})', '(g, v) => take(v, g)'])} });\n`
      + `${pad}  const made = new K${id}(7); let last${id} = function (i, ${ps.join(', ')}) { let t = 0; ${lines.join(' ')} return t; };\n`
      + `${pad}  try { for (let i = 0; i < ${r.of([8, 30, 60])}; i++) out = (out * 3 + last${id}(i, ${ps.map(() => r.of([`new K${id}(i)`, `new K${id}(c)`, 'made', `Object.assign(new K${id}(1), { x: i })`])).join(', ')})) | 0; } catch (e) { log(String(e)); }\n${pad}  log(out, made.n); }\n`;
  }
  loop(d, pad) {
    const r = this.r, v = `i${this.names++}`;
    const most = d === 0 ? r.of([5, 12, 40, 90]) : d === 1 ? r.of([3, 6, 14]) : r.of([2, 4]);
    this.loops.push(v);
    this.inLoop++;
    let out;
    switch (r.int(5)) {
      case 0: case 1: out = `${pad}for (let ${v} = ${r.of(['0', '0', '0', '1', '-2'])}; ${v} < ${r.of([`${most}`, `${most}`, `${Math.min(most, 12)} && ${v} < arr.length`])}; ${v}++) {\n${this.block(d + 1)}${pad}}\n`; break;
      case 2: out = `${pad}for (let ${v} = ${most}; ${v} > 0; ${v}${r.of(['--', ' -= 2', '--'])}) {\n${this.block(d + 1)}${pad}}\n`; break;
      case 3: out = `${pad}{ let ${v} = 0; do {\n${this.block(d + 1)}${pad}} while (++${v} < ${most}); }\n`; break;
      default: out = `${pad}{ let ${v} = 0; while (${v}++ < ${most}) {\n${this.block(d + 1)}${pad}} }\n`;
    }
    this.inLoop--;
    this.loops.pop();
    return out;
  }
  make() {
    const r = this.r, k = this.k;
    const strict = r.chance(0.5) ? '  "use strict";\n' : '';
    const array = r.of(['[1, 2, 3, 4, 5, 6, 7, 8]', '[1.5, 2.5, -0, 4]', '[1, , 3, "x", 5]', '[]', 'Array.from({ length: 20 }, (_, i) => i * 3)', '[[1], [2], null]']);
    this.depth = 0;
    const small = this.value(['s.a', 's.b', 'r.a', 'r.b', 's[r.name]', 'r[s.name]', 's.none', '(r.f && r.f(s))', 's.list', '(r.list && r.list[0])', 's', 'r.name']);
    return `function h${k}(s, r) { return ${small}; }
function f${k}(a, b, c) {
${strict}  if (++calls > 400) return calls;
  let x = ${r.of(['0', '1', 'a', 'b', '0.5', '-0'])}, y = ${r.of(['0', '1', 'a', 'c', '1e9'])}, z = ${r.of(OTHERS)}, up = ${r.of(SMALL)}, key = ${r.of(['"p"', '"r"'])};
  let arr = ${array}, ta = new ${r.of(TYPED)}(${r.of(['8', '[1, 2, 3, 200, -5, 1.5]', 'new ArrayBuffer(16)', 'new ArrayBuffer(16, { maxByteLength: 32 })'])}), s = ${r.of(['"hello"', '"12\\u00e9x"', '""', '"ab" + a'])};
  let o = { p: ${r.of(SMALL)}, q: ${r.of(['1.5', 'b', '"q"'])}, r: 0 }, q = { w: ${r.of(SMALL)}, get g() { return x; } }, inst = new ${r.of(['Base', 'Sub'])}(${r.of(SMALL)});
  let inc = () => ++up;
${this.block(0)}${this.loop(0, '  ')}  return [x, y, z, c, up, arr, o, ta, s, inst.v];
}
`;
  }
}

/** Functions that wait and are gone on with: w6 is an async function, w7 an async generator, w8 a generator. They call each other. */
class Waiter {
  constructor(seed, k) { this.r = new Random(seed * 1000 + 500 + k); this.k = k; this.names = 0; this.loops = []; this.vars = ['n', 'a', 'b']; this.waits = k !== 8; this.yields = k !== 6; }
  value() {
    const r = this.r;
    return r.of([() => r.of(this.vars), () => r.of(this.vars), () => r.of(SMALL), () => r.of(['"s"', 'null', '1.5', 'undefined', 'n + 1', 'd', '[a]', 'b?.v', 'typeof a', 'this?.m', 'arguments.length'])])();
  }
  /** Something to wait for. */
  wait() {
    const r = this.r, v = this.value();
    return r.of([() => v, () => v, () => `Promise.resolve(${v})`, () => `new Promise((f) => f(${v}))`, () => `tick(${v})`, () => `micro(${v})`, () => `later(${v})`, () => `w6(${v}, d + 1)`, () => `w6.call({ m: a }, ${v}, d + 1)`,
      () => `Promise.reject(${v})`, () => `(async () => ${v})()`, () => `(async () => { b = await ${v}; return this?.m ?? arguments.length; })()`, () => `{ then(f) { f(${v}); } }`, () => `{ then(f, g) { say("then"); g(${v}); } }`,
      () => `Promise.all([${v}, w6(${this.value()}, d + 1), tick(1)])`, () => `Promise.race([tick(${v}), micro(2)])`, () => `Promise.allSettled([${v}, Promise.reject(1)])`, () => `Promise.any([Promise.reject(1), ${v}])`,
      () => `w7(${v}, d + 1).next()`, () => `Promise.resolve(${v}).then((v) => [v])`, () => `Promise.reject(${v}).catch((e) => e).finally(() => say("f"))`, () => 'settled', () => 'settled'])();
  }
  /** An expression, with places to wait or to hand something out inside. */
  expr() {
    const r = this.r;
    if (r.chance(0.3)) return this.value();
    const stop = () => (this.yields && (!this.waits || r.chance(0.5)) ? `(yield ${this.value()})` : `(await ${this.wait()})`);
    return r.of([stop, stop, () => `mix(${this.value()}, ${stop()}, ${this.value()})`, () => `[${this.value()}, ${stop()}]`, () => `(${this.value()} ?? ${stop()})`, () => `(${this.value()} ? ${stop()} : ${this.value()})`, () => `wbox.sum(${stop()}, ${stop()})`,
      () => '`${' + this.value() + '}-${' + stop() + '}`', () => `{ v: ${stop()}, w: ${this.value()} }`, () => `mix(...[${stop()}, 1], ${stop()})`, () => `(${stop()}, ${this.value()})`, () => `(b = ${stop()})`])();
  }
  block(d) { let s = ''; for (let i = 1 + this.r.int(3); i > 0; i--) s += this.statement(d); return s; }
  statement(d) {
    const r = this.r, pad = '  '.repeat(d + 1), old = this.vars.length;
    const inner = (f) => { const s = f(); this.vars.length = old; return s; };
    if (d < 4 && r.chance(0.42)) switch (r.int(7)) {
      case 0: case 1: {
        const e = `e${this.names++}`, body = this.block(d + 1), shape = r.int(3);
        const c = shape === 2 ? '' : inner(() => { this.vars.push(e); return ` catch (${e}) { say(${e});\n${this.block(d + 1)}${pad}}`; });
        return `${pad}try {\n${body}${pad}}${c}${shape === 0 ? '' : ` finally {\n${this.block(d + 1)}${pad}}`}\n`;
      }
      case 2: case 3: case 4: {
        const i = `i${this.names++}`, label = `L${this.names}`, some = this.waits && r.chance(0.4);
        const head = r.of([() => `for (let ${i} = 0; ${i} < ${r.of([2, 3, 5, 20])}; ${i}++)`, () => `for (const ${i} of ${r.of(['[1, a, 3]', 'new Set([1, "x"])', 'w8(2, d + 1)', '"ab"', 'closing(4)'])})`,
          () => (some ? `for await (const ${i} of ${r.of(['[1, tick(2), Promise.resolve(a)]', 'w7(n, d + 1)', 'w8(1, d + 1)', 'closing(3)', '[Promise.reject(4)]'])})` : `for (let ${i} = 3; ${i}--;)`)])();
        this.loops.push(label);
        const body = inner(() => { this.vars.push(i); return `${pad}  spend();${r.chance(0.2) ? ` kept.push(() => ${i});` : ''}\n${this.block(d + 1)}`; });
        this.loops.pop();
        return `${pad}${label}: ${head} {\n${body}${pad}}\n`;
      }
      case 5: return `${pad}if (${this.expr()}) {\n${this.block(d + 1)}${pad}} else {\n${this.block(d + 1)}${pad}}\n`;
      default: return `${pad}switch (${this.expr()}) { case 1: case "s":\n${this.block(d + 1)}${pad}  break; case ${this.expr()}: a = 3; default:\n${this.block(d + 1)}${pad}}\n`;
    }
    return pad + r.of([() => `a = ${this.expr()};`, () => `a = ${this.expr()};`, () => `say(${this.expr()});`, () => `say(${this.expr()});`, () => `b = ${this.expr()};`, () => `a = small(a, ${this.expr()});`, () => `[a, b = ${this.expr()}] = [${this.expr()}];`,
      () => `({ v: b = ${this.expr()} } = { w: 1 });`, () => { const v = `v${this.names++}`; return `const ${v} = ${this.expr()}; say(${v});`; }, () => held_(r), () => `if (${this.value()} === ${r.of(SMALL)}) throw ${this.value()};`,
      () => `if (${this.value()} == ${r.of(SMALL)}) return ${this.expr()};`, () => (this.loops.length ? `if (${this.value()} ${r.of(['==', '>', '<'])} ${r.of(SMALL)}) ${r.of(['break', 'continue'])} ${r.of(this.loops)};` : 'a = null;'),
      () => (this.yields ? `a = yield* ${this.waits ? r.of(['w7(n, d + 1)', 'w8(n, d + 1)', '[1, tick(2)]', 'closing(3)']) : r.of(['w8(n, d + 1)', '[1, a]', 'closing(3)', '"xy"'])};` : `await w6(a, d + 1);`),
      () => (this.yields ? `say(yield ${this.value()});` : 'await null;')])() + '\n';
  }
  make() {
    return `${['async function', 'async function*', 'function*'][this.k - 6]} w${this.k}(n, d = 0) {\n${this.r.chance(0.5) ? '  "use strict";\n' : ''}  if (d > 3) return d;\n  spend();\n  let a = n, b = 0;\n${this.block(0)}${this.block(0)}${this.block(0)}  return a;\n}\n`
      .replace(/\(n, d = 0\) \{\n  "use strict";/, (m) => '(n, d) {\n  "use strict"; d ??= 0;');
  }
}
const held_ = (r) => r.of(['kept.push(() => a);', 'say(kept.pop()?.());', 'queueMicrotask(() => say("micro"));', 'process.nextTick(say, "tick");']);

// How they are called: one after the other until they are warm, many at a time, and generators by hand.
const WAITING = `
let spent = 0, told = 0, sum = 0; const heard = [], kept = [], settled = Promise.resolve(7), wbox = { m: 2, sum(a, b) { return String(a) + b + this.m; } };
function say(v) { const t = text(v, 0); told++; for (let i = 0; i < t.length; i++) sum = (sum * 33 + t.charCodeAt(i)) >>> 0; if (heard.length < 1500) heard.push(t); }
function spend() { if (++spent > 3000) throw "spent"; }
function mix(a, b, c) { return typeof a === "number" ? a + (b | 0) : [a, b, c]; }
const tick = (v) => new Promise((f) => process.nextTick(f, v)), micro = (v) => new Promise((f) => queueMicrotask(() => f(v))), later = (v) => inLine(false, v);
function closing(n) { let i = 0; return { [Symbol.iterator]() { return this; }, next(v) { return { value: i++, done: i > n }; }, return(v) { say("closed"); return { value: v, done: true }; } }; }
function byHand(g, how) { for (const [m, v] of how) { try { say(g[m](v)); } catch (e) { say(e); } } }
const WAYS = [[["next", 1], ["next", 2], ["next", 3], ["next", 4]], [["next"], ["return", 5], ["next"]], [["next"], ["throw", 6], ["next"], ["next"]], [["return", 1], ["next"]], [["next"], ["next"], ["next"], ["throw", 7], ["return", 8]]];
async function byHands(g, how, waits) { const all = []; for (const [m, v] of how) { const p = g[m](v); all.push(p); if (waits) try { say(await p); } catch (e) { say(e); } } for (const r of await Promise.allSettled(all)) say(r.status + String(r.value?.done)); }
process.on('exit', () => { tidy(); for (let i = 0; i < heard.length; i += 20) print(heard.slice(i, i + 20).join(' ')); print('waited ' + told + ' ' + sum); });
async function waiting() {
  for (let i = 0; i < 30; i++) { spent = 0; try { say(await w6(i % 7)); } catch (e) { say(e); } }
  for (let i = 0; i < 6; i++) { spent = 0; for (const r of await Promise.allSettled([w6(i), w6("x"), w6(1), byHands(w7(i), WAYS[i % 5], i & 1), w6(null)])) say(r.value ?? r.reason); }
  for (let i = 0; i < 20; i++) { spent = 0; byHand(w8(i), WAYS[i % 5]); try { for await (const v of w7(i % 4)) { say(v); if (told % 7 === 0) break; } } catch (e) { say(e); } try { for (const v of w8(i % 4)) { spend(); say(v); if (told % 11 === 0) break; } } catch (e) { say(e); } }
}
tidy(); waiting().then(say, say);
`;

/** Functions that do nothing but change objects: properties come, go and change what they are, on objects of all kinds, and all are told in the end. */
class ObjectMaker {
  constructor(seed, k) { this.r = new Random(seed * 1000 + 500 + k); this.k = k; }
  name() { const r = this.r; return r.chance(0.8) ? `k${r.int(7)}` : r.of(['length', 'name', 'constructor', 'late', 'x']); }
  key() { const r = this.r, x = r.int(12); return x < 7 ? `["k${r.int(7)}"]` : x < 9 ? `[KS[${r.int(5)}]]` : x < 10 ? `[${r.int(6)}]` : x < 11 ? '["n" + (i % 40)]' : `["k" + (i % ${1 + r.int(9)})]`; }
  at() { return this.r.chance(0.6) ? `.${this.name()}` : this.key(); }
  /** The key of `at` as a value. */
  static value(at) { return at[0] === '.' ? `"${at.slice(1)}"` : at.slice(1, -1); }
  object() { const r = this.r; return r.chance(0.5) ? 'o' : r.of(['p', 'q', 'os[i % os.length]', 'os[(i * 7) % os.length]', 'Object(Object.getPrototypeOf(o))']); }
  datum() { const r = this.r; return r.of(['i', 'i', 'i + 0.5', 'a', 'b', '"s" + i', 'null', 'undefined', 'p', '[i]', '{ k1: i }', '() => i', String(r.int(100))]); }
  attributes() { const r = this.r; let t = ''; for (const n of ['writable', 'enumerable', 'configurable']) if (r.chance(0.7)) t += `, ${n}: ${r.chance(n === 'configurable' ? 0.85 : 0.6)}`; return t; }
  accessor() {
    const r = this.r, get = r.of(['get() { return this === undefined ? 0 : i0; }', 'get() { return i0 + 1; }', 'get: undefined']), set = r.of(['set(v) { if (busy) return; busy = true; try { told.push(text(v, 2)); } finally { busy = false; } }', 'set: undefined']), x = r.int(3);
    return (x === 0 ? get : x === 1 ? set : `${get}, ${set}`) + this.attributes().replace(/, writable: \w+/, '');
  }
  made() {
    const r = this.r, n = r.of([0, 1, 2, 2, 3, 3, 4, 5, 8, 12, 30]), from = r.int(3);
    const list = Array.from({ length: n }, (_, j) => `${j + from < 7 ? 'k' : 'm'}${j + from}: ${r.chance(0.8) ? this.datum() : 'i0'}`).join(', ');
    switch (r.int(13)) {
      case 0: case 1: case 2: case 3: return `{ ${list} }`;
      case 4: return `{ ${list}${n ? ', ' : ''}get g() { return this.k1; }, ["c" + (i & 3)]: i }`;
      case 5: return `{ __proto__: ${r.of(['p', 'null', 'q'])}${n ? ', ' : ''}${list} }`;
      case 6: return `Object.assign(Object.create(${r.of(['p', 'null', 'Shared'])}), { ${list} })`;
      case 7: return `Object.assign([1, 2, 3], { ${list} })`;
      case 8: return `Object.assign(${r.of(['() => i', 'function named(x) {}', 'class { static k2 = i; }'])}, { k1: i, k5: 2 })`;
      case 9: return `new (class extends Holder { k1 = i; k2 = 3; k3 = "f"; })(i)`;
      case 10: return `{ ...${r.of(['p', 'q', 'o'])}, k3: i }`;
      case 11: return `JSON.parse(JSON.stringify([flat({ ${list} }), flat({ ${list} })]))[1]`;
      default: return `${r.of(['new Map()', 'new Date(0)', '/x/g', 'new Error("e")', 'Object("ab")', 'Promise.resolve(1)', '(function () { return arguments; })(1, i)', 'small.bind(null, i)', 'new Uint8Array(3)', 'new Proxy({ k1: 1 }, {})'])}`;
    }
  }
  act() {
    const r = this.r, o = this.object(), at = this.at(), key = ObjectMaker.value(at);
    // (what is put on a prototype, perhaps that of all arrays, can be deleted again by `tidy`: Node's own library trips over a setter for element 0)
    const removable = (attributes) => o.includes('getPrototypeOf') ? attributes.replace(/(^|, )configurable: \w+/, '') + ', configurable: true' : attributes;
    switch (r.int(28)) {
      case 0: case 1: case 2: case 3: case 4: case 5: return `${o}${at} = ${this.datum()};`;
      case 6: case 7: case 8: return `told.push(text(${o}${at}, 1));`;
      case 9: return `${o}${at} += 1;`;
      case 10: case 11: case 12: return `delete ${o}${at};`;
      case 13: case 14: return `Object.defineProperty(${o}, ${key}, { value: ${this.datum()}${removable(this.attributes())} });`;
      case 15: case 16: return `{ const i0 = i; Object.defineProperty(${o}, ${key}, { ${removable(this.accessor())} }); }`;
      case 17: return `Object.defineProperty(${o}, ${key}, { ${removable(this.attributes() || ', enumerable: true').slice(2)} });`;
      case 18: {
        // (V8 takes a typed array for sealed when it is only not extensible, and an array without elements for frozen, whose length then stays writable)
        const way = r.of(['freeze', 'seal', 'preventExtensions']);
        return `if (i % 9 === ${r.int(9)}${way === 'seal' ? ` && !ArrayBuffer.isView(${o})` : way === 'freeze' ? ` && !(Array.isArray(${o}) && !Object.isExtensible(${o}))` : ''}) Object.${way}(${o});`;
      }
      case 19: return `if (i % 5 === ${r.int(5)}) Object.setPrototypeOf(${o}, ${r.of(['p', 'null', 'Shared', 'Object.prototype', 'q'])});`;
      case 20: return `told.push(${r.of([`${key} in ${o}`, `Object.hasOwn(${o}, ${key})`, `Object.keys(${o}).length`, `(Array.isArray(${o}) && !Object.isExtensible(${o})) || Object.isFrozen(${o})`, `!ArrayBuffer.isView(${o}) && Object.isSealed(${o})`])});`; // V8 takes a view for sealed as soon as it takes no more properties
      case 21: return `for (const k in walkable(${o})) { told.push(k); if (told.length % 3 === 0) ${r.of([`delete ${o}[k]`, `${o}.late = 1`, `${o}[k] = i`])}; if (told.length > 900) break; }`;
      case 22: return `{ const { ${this.name()}: u, ...rest } = ${o}; told.push(text(u, 2), text(rest, 1)); }`;
      case 23: return `os[i % os.length] = ${this.made()};`;
      case 24: return `if (i % 8 === ${r.int(8)}) for (let j = 0; j < ${r.of([5, 30, 70, 140])}; j++) ${o}["n" + j] = j;`;
      case 25: return `os.push(${r.of([`{ ...${o} }`, `Object.assign({}, ${o})`, `Object.create(${o})`, `JSON.parse(JSON.stringify(flat(${o})))`])}); if (os.length > 12) os.shift();`;
      case 26: return `${r.of(['p', 'q'])} = ${this.made()};`;
      default: return `Object.assign(${o}, ${this.object()});`;
    }
  }
  make() {
    const r = this.r, acts = (n) => Array.from({ length: n }, () => `    try { ${this.act()} } catch (e) { told.push(e.name); }\n`).join('');
    const few = Array.from({ length: 2 + r.int(3) }, () => { const at = this.at(); return r.of([`t = o${at}`, `o${at} = i`, `o${at} = "" + i`, `t = p${at}; o${at} = t`]); }).join('; ');
    return `function f${this.k}(a, b, c) {
  const told = []; let i = 0, i0 = 0, t = 0, p = ${this.made()}, q = { k1: 1 }, o = p;
  const os = [${this.made()}, ${this.made()}, ${this.made()}, p, q];
  const quick = (o, p, i) => { ${few}; return t; };
  for (i = 0; i < ${r.of([20, 50, 100])}; i++) {
    o = os[i % os.length];
${acts(4 + r.int(9))}    if (i % 3 === 0) o = ${this.made()};
    try { told.push(text(quick(o, p, i), 1)); } catch (e) { told.push(e.name); }
${acts(1 + r.int(4))}    if (told.length > 1000) { log(told.join()); told.length = 0; }
  }
  log(told.join());
  return [...os, o, p, q].map(whole).join("\\n");
}
`;
  }
}

/** Functions that copy lists and objects in every way there is, change one side, let the other go or keep it, and tell later what became of them:
 *  a copy shares nothing with what it was made from. */
class CopyMaker {
  static LISTS = ['[].concat(x)', 'x.concat()', 'x.concat(x)', '[i].concat(x)', 'x.concat(i, [i])', 'Array.prototype.concat.apply([], [x, x])', 'Array.from(x)', 'Array.from(x, (v) => v)', 'Array.from(x.values())',
    'Array.from({ length: x.length }, (_, j) => x[j])', 'Array.from(new Set(x))', 'Array.of(...x)', 'x.slice()', 'x.slice(1)', 'x.slice(0, -1)', 'Array.prototype.slice.call(x)', '[...x]', '[i, ...x]', '[...x, ...x]', '[...x.entries()]',
    'x.map((v) => v)', 'x.filter(() => true)', 'x.flat()', '[x].flat()', '[x, x].flat(2)', 'x.flatMap((v) => [v])', '[0].flatMap(() => x)', 'x.toSorted(() => 0)', 'x.toSorted()', 'x.toReversed()', 'x.toSpliced(0, 0)', 'x.toSpliced(1, 1, i)', 'x.with(0, i)',
    'x.splice(0)', 'x.splice(1)', 'x.splice(0, 1, i, i)', 'Object.values(x)', 'Object.entries(x)', 'Object.assign([], x)', 'Object.assign([1, 2, 3, 4], x)', 'Object.values({ ...x })', '{ ...x }',
    'x.values().toArray()', 'x.values().map((v) => v).toArray()', 'x.values().drop(1).toArray()', 'x.values().take(2).toArray()', 'x.values().filter(() => true).toArray()', 'x.values().flatMap((v) => [v]).toArray()', 'Iterator.from(x).toArray()', '[...Iterator.from(x)]',
    'structuredClone(x)', 'JSON.parse(JSON.stringify(x))', 'x.reduce((t, v) => (t.push(v), t), [])', '[...(function* () { yield* x; })()]', '[...new Set(x)]', '[...new Map(x.map((v, j) => [j, v])).values()]', 'Object.groupBy(x, () => "k").k ?? []',
    'all(...x)', 'all(i, ...x)', 'all.apply(null, x)', 'all.call(null, ...x)', 'Reflect.apply(all, null, x)', 'all.bind(null, ...x)()', 'all.bind(null, ...x)(...x)', 'Function.prototype.apply.call(all, null, x)', 'rest1(...x)', 'rest1.apply(null, x)',
    'given(...x)', 'given.apply(null, x)', 'Reflect.apply(given, null, x)', 'given.bind(null, ...x)()', 'names2.apply(null, x)', 'names2(...x)', '[...given(...x)]', 'Array.from(given.apply(null, x))', 'Array.prototype.slice.call(given(...x))', '[].concat(given(...x))',
    'Reflect.construct(Array, x)', 'new Array(...x)', 'new Tail(...x).all', 'Reflect.construct(Tail, x).all', 'new (Tail.bind(null, ...x))().all', '(() => { const [...r] = x; return r; })()', '(() => { const [f, ...r] = x; return r; })()', '(() => { let r; [...r] = x; return r; })()',
    '(([...r]) => r)(x)', 'new Listed(...x)', 'Listed.from(x)', 'new Proxy(x, {}).slice()', '[].concat(new Proxy(x, {}))', 'Array.from(Buffer.from(x))', 'Array.from(new Float64Array(x.length).fill(i))'];
  static OBJECTS = ['{ ...x }', '{ ...x, p0: i }', '{ z: i, ...x }', '{ ...x, ...x }', 'Object.assign({}, x)', 'Object.assign({ p1: 1, y: 2 }, x)', 'Object.assign(Object.create(Object.getPrototypeOf(x)), x)', 'Object.fromEntries(Object.entries(x))', 'structuredClone(x)',
    'JSON.parse(JSON.stringify(x))', '(({ ...r }) => r)(x)', '(({ p0, ...r }) => r)(x)', '(() => { let r; ({ p1: t, ...r } = x); return r; })()', 'Object.create(null, Object.getOwnPropertyDescriptors(x))', 'Object.defineProperties({}, Object.getOwnPropertyDescriptors(x))',
    'Object.values(x)', 'Object.entries(x)', 'Object.keys(x)', 'Object.assign([], x)', 'Reflect.ownKeys(x).reduce((o, k) => (o[k] = x[k], o), {})', 'new Spread(x)'];
  static TABLES = ['new Map(x)', 'new Set(x)', 'new Map([...x.entries()])', 'structuredClone(x)', '[...x]', '[...x.keys()]', 'Array.from(x.values())', 'x.entries().toArray()'];
  constructor(seed, k) { this.r = new Random(seed * 1000 + 700 + k); this.k = k; this.at = seed * 31; }
  /** The ways take turns, so that a few programs have them all. */
  way(ways) { return ways[this.at++ % ways.length]; }
  datum() { const r = this.r; return r.of(['i', 'i', '1', 'i + 0.5', '"s" + i', '[i]', '{ k: i }', 'null', 'undefined', 'a', 'x0', 'true']); }
  list(n) { return Array.from({ length: n }, () => this.datum()).join(', '); }
  made(what) {
    const r = this.r, n = r.of([0, 1, 1, 2, 2, 2, 3, 3, 3, 4, 5]), list = this.list(n);
    if (what === 'table') return r.chance(0.5) ? `new Map([${Array.from({ length: n }, (_, j) => `[${r.of([j, `"k${j}"`, 'i'])}, ${this.datum()}]`).join(', ')}])` : `new Set([${list}].map((v, j) => [j, v]))`;
    if (what === 'object') return r.of([`{ ${Array.from({ length: n }, (_, j) => `p${j}: ${this.datum()}`).join(', ')} }`, `Object.assign(new Point(i, 1), { p0: ${this.datum()} })`, `{ p0: i, ["c" + (i & 3)]: 1 }`]);
    switch (r.int(20)) {
      case 0: return `all(${list})`;
      case 1: return `given(${list})`;
      case 2: return `[${list}${n ? ', ' : ''}, i]`;
      case 3: return `new Array(${n < 2 ? '3' : list})`;
      case 4: return `Array.of(${list})`;
      case 5: return `[${list}].slice(${r.int(2)})`;
      default: return `[${list}]`;
    }
  }
  change(what, s) {
    const r = this.r;
    if (what === 'table') return r.of([`${s}.clear?.()`, `${s}.delete?.(${r.of(['0', '"k0"', 'i'])})`, `${s}.set?.(i, "new")`, `${s}.add?.(i)`, `${s}.push?.(i)`, `${s}.length = 0`]);
    const both = [`${s}[0] = -i - 1`, `${s}[0] = -i - 1`, `${s}[1] = "changed" + i`, `delete ${s}[0]`, `${s}.late = i`, `Object.freeze(${s})`, `${s}[7] = i`];
    if (what === 'object' || r.chance(0.2)) return r.of([...both, `${s}.p0 = -i - 1`, `${s}.p1 = "changed" + i`, `delete ${s}.p0`, `${s}.p2 = [i]`, `for (let j = 0; j < 9; j++) ${s}["n" + j] = j`]);
    if (r.chance(0.6)) return `${s}[${r.of([0, 0, 1, 2])}] = ${r.of(['-1', 'i * 2', '"other"', '[i]'])}`;
    return r.of([`${s}[${s}.length - 1] = "end" + i`, `${s}.push(i)`, `${s}.push(${this.list(4)})`, `${s}.pop()`, `${s}.shift()`, `${s}.unshift("u" + i)`, `${s}.length = 0`, `${s}.length = 1`, `${s}.length = 6`, `${s}.reverse()`, `${s}.fill(i)`, `${s}.fill("f", 1)`,
      `${s}.splice(0, 1)`, `${s}.splice(1, 0, "in" + i)`, `${s}.copyWithin(0, 1)`, `[${s}[0], ${s}[1]] = [${s}[1], ${s}[0]]`, `${s}.push(...${s})`, `${s}.sort(() => -1)`]);
  }
  site() {
    const r = this.r, x = r.int(10), what = x < 7 ? 'list' : x < 9 ? 'object' : 'table', ways = { list: CopyMaker.LISTS, object: CopyMaker.OBJECTS, table: CopyMaker.TABLES }[what], [s, o] = r.of([['x', 'y'], ['y', 'x']]);
    const again = r.chance(0.3) ? ` const z = ${this.way(ways)}; ${this.change(what, 'z')}; held.push(["z", z]);` : '';
    const later = r.chance(0.15) ? ` if (i % 8 === 0) Promise.all(${what === 'object' ? 'Object.values(x)' : 'x'}).then((v) => { v[0] = "later"; note(told2(x)); });` : '';
    return `    try { const x = ${this.made(what)}, y = ${this.way(ways)};${again} ${this.change(what, s)};${r.chance(0.3) ? ` ${this.change(what, r.of([s, o]))};` : ''}${later} held.push(${r.of(['["both", x, y]', '["both", x, y]', '["both", x, y]', `["other", ${o}]`, `["changed", ${s}]`])}); } catch (e) { held.push([e.name]); }\n`;
  }
  make() {
    const r = this.r, every = r.of([7, 16, 25]);
    return `function f${this.k}(a, b, c) {
  let held = [], junk = [], t = 0, x0 = [a];
  for (let i = 0; i < ${r.of([20, 40, 60])}; i++) {
${Array.from({ length: 12 + r.int(20) }, () => this.site()).join('')}    if (i % ${every} === ${every - 1}) {
      for (let j = 0; j < ${r.of([10, 100])}; j++) junk.push([j], { p0: j }, [j, "junk", j]);
      junk = [];${r.chance(0.2) ? ` if (i % 5 === 0) gc();` : ''}
      out.push(held.map((h) => h.map(told2).join("~")).join("\\n  "));
      held = held.filter((_, j) => j % 5 === 0).slice(-40);
    }
  }
  return held.length;
}
`;
  }
}

/** Values that grow by copies in loops, closures made there, and small functions whose arguments get another length, kind or shape after they are hot: what ordinary programs do all day. */
class GrowMaker {
  constructor(seed, k) { this.r = new Random(seed * 1000 + 900 + k); this.k = k; this.n = 0; }
  item() { return this.r.of(['i', 'i', 'i', 'i', 'i * 0.5', '"s" + i', '[i]', '{ k: i }', 'null', 'undefined', 'i & 1 ? i : "t"', 'a', 'v', 'i | 0', '-i', '() => i']); }
  /** One round of growth of `v`, by kind. */
  step(kind) {
    const r = this.r, e = () => this.item();
    if (kind === 'list') return r.of([() => `v = [...v, ${e()}]`, () => `v = [...v, ${e()}]`, () => `v = [${e()}, ...v]`, () => `v = [...v, ${e()}, ${e()}]`, () => `v = [...v, ...[${e()}, ${e()}]]`, () => `v = v.concat(${e()})`, () => `v = v.concat([${e()}])`, () => `v = [...v]; v.push(${e()})`,
      () => `v = v.slice(); v[v.length] = ${e()}`, () => `v = [...v.slice(0, -1), ${e()}, ${e()}]`, () => `{ const w = [...v]; w.push(${e()}); v = w; }`, () => `{ const [h, ...t] = v; v = [${e()}, h, ...t]; }`, () => `{ const w = v; v = [${e()}]; for (const q of w) v.push(q); }`,
      () => `v = i % 5 ? [...v, ${e()}] : [${e()}]`, () => `v = add(v, ${e()})`, () => `v = v.length > ${r.of([3, 9, 20])} ? [] : [...v, ${e()}]`, () => `v = [v.length, ...v.slice(-${r.of([1, 3, 7])})]`, () => `[v, w0] = [[...v, ${e()}], v]`, () => `v = [...v, v.length]; v[0] = ${e()}`,
      () => `v = Array.from(v); v.unshift(${e()})`, () => `v = merge(v, [${e()}])`])();
    if (kind === 'text') return r.of([() => `v = v + i`, () => `v += ${r.of(['i', '"ab"', 's0', 'i % 7', '"\\u1234"', 'v.length'])}`, () => `v = \`\${v}${r.of(['', ','])}\${i}\``, () => `v = i + v`, () => `v = v.slice(${r.of([0, 1, 3])}) + "x"`, () => `v = [v, i].join("")`, () => `v = v.concat(i)`, () => `v = v.length > ${r.of([40, 300, 700])} ? "" : v + v + "k"`,
      () => `v = v.replace("1", "") + i`, () => `v = add(v, "" + i)`, () => `v = (i & 1 ? v : s0 + v) + "."`, () => `v += v.charAt(i % 9) + (v[i % 5] ?? "n")`, () => `v = v.toUpperCase() + i`, () => `v = v.substring(v.length - 30) + i`])();
    if (kind === 'object') return r.of([() => `v = { ...v, ["k" + i % ${r.of([3, 7, 40])}]: ${e()} }`, () => `v = { ...v, a: ${e()} }`, () => `v = { b: ${e()}, ...v }`, () => `v = Object.assign({}, v, { a: ${e()} })`, () => `v = { ...v }; v["k" + i % ${r.of([2, 9])}] = ${e()}`, () => `{ const { a, ...t } = v; v = { ...t, a: ${e()} }; }`,
      () => `v = { prev: i % 4 ? v : null, a: ${e()} }`, () => `v = { ...v, n: (v.n | 0) + 1 }`, () => `{ const w = { ...v }; delete w.a; w.a = ${e()}; v = w; }`, () => `v = merge(v, { ["k" + i % 5]: ${e()} })`, () => `v = Object.fromEntries([...Object.entries(v), ["k" + i % 4, ${e()}]])`, () => `v = { ...v, a: { ...v.a, z: i } }`])();
    return r.of([() => `v = new Map([...v, [i % ${r.of([4, 30])}, ${e()}]])`, () => `v = new Map(v).set("k" + i % 5, ${e()})`, () => `{ const w = new Map(); for (const [k, q] of v) w.set(k, q); w.set(i % 6, ${e()}); v = w; }`, () => `v = new Map([...v].filter(([k]) => k !== i % 3).concat([[i, ${e()}]]))`, () => `v.set(i % 9, ${e()}); if (v.size > 6) v = new Map([...v].slice(1))`,
      () => `v = new Map([...v].map(([k, q]) => [k, i & 1 ? q : ${e()}])).set(i % 7, i)`])();
  }
  /** What a loop also does with the value: reads it, keeps it, or lets a closure have it. */
  beside(kind) {
    const r = this.r;
    return r.of(['', '', '', 'n += size(v);', 'fs.push(() => size(v));', 'fs.push(() => v);', 'if (i % 6 === 2) fs.push((x) => { v = x ?? v; return size(v); });', 'if (i % 11 === 10) w0 = v;', 'if (i % 7 === 6) { n += fs.length; continue; }', 'n += size(w0);', `if (i === ${r.of([5, 19, 33])}) v = ${this.start(kind)};`,
      'try { n += take(v, i, a); } catch (e) { n--; }', 'if (i % 13 === 12) gc();', ...(kind === 'list' ? ['n += v[0] | 0;', 'n += v[v.length - 1] === i ? 1 : 0;', 'for (const q of v) if (q === i) n++;', 'n += v.indexOf(i);', 'const [h, t = 2] = v; n += (h | 0) + (t | 0);', 'if (v.length > 30) v.length = 2;'] : kind === 'text' ? ['n += v.charCodeAt(i % 5) | 0;', 'if (v === w0) n++;', 'n += v.indexOf("3");', 'for (const q of v.slice(0, 4)) if (q === "1") n++;']
        : kind === 'object' ? ['n += v.a | 0;', 'for (const k in v) n += k.length;', 'n += Object.keys(v).length;', 'if ("k1" in v) n++;', 'v.a = i;', 'const { a: q = 1 } = v; n += q | 0;'] : ['n += v.get(1) | 0;', 'for (const [k] of v) n += k | 0;', 'if (v.has("k1")) n++;'])]);
  }
  start(kind) { const r = this.r; return r.of({ list: ['[]', '[]', '[0]', '[a]', '[1, 2, 3]', '[a, b, 1, "x"]', '[0, 1, 2, 3, 4, 5, 6, 7, 8]', '[1, , 3]'], text: ['""', '""', '"a"', '"" + a', '"abc".repeat(b & 3)', '"0123456789".repeat(60)'], object: ['{}', '{}', '{ a: 1 }', '{ a, b }', '{ x: 1, y: { z: 2 } }'], map: ['new Map()', 'new Map([[1, 2]])', 'new Map([["a", a], ["b", b]])'] }[kind]); }
  loop() {
    const r = this.r, kind = r.of(['list', 'list', 'list', 'object', 'object', 'text', 'text', 'map']), rounds = r.of([1, 4, 9, 30, 60]), n = this.n++, twice = r.chance(0.35);
    const head = r.of([`for (let i = 0; i < ${rounds}; i++)`, `for (let i = 0; i < ${rounds}; i++)`, `for (let i = ${rounds}; i--;)`, `for (const i of Array(${rounds}).keys())`, `for (let i = 0, m = ${rounds}; i < m; i += ${r.of([1, 1, 2])})`]);
    const body = `${this.beside(kind)} ${this.step(kind)}; ${twice ? `${this.step(kind)}; ` : ''}${this.beside(kind)}`.replace(/\bconst ([[{][^;]*) = v; ([^;]*;)/g, '{ const $1 = v; $2 }');
    return `  { let v = ${this.start(kind)}; w0 = v; ${r.chance(0.5) ? `${head} { ${body} }` : `const grow${n} = (v, m) => { ${r.chance(0.6) ? head.replace(`${rounds}`, 'm') : head} { ${body} } return v; }; for (const m of [${r.of(['1, 2, 3', '1, 1, 1, 5', '0, 40, 2'])}]) v = grow${n}(${r.of(['v', 'v', `${this.start(kind)}`])}, m);`} note(v); for (const f of fs.splice(0).slice(-9)) note(f(${r.of(['', '', 'v'])})); }\n`;
  }
  /** A small function that is hot with arguments of one sort before it gets others. */
  hot() {
    const r = this.r, n = this.n++, first = () => r.of(['[i]', '[1, 2]', '[i, i, i]', 'i', '{ x: i }', '{ x: i, y: 1 }', '"t" + i', 'i * 0.5', '[]', 'i % 2 === 0', 'new Point(i, 2)', '(q) => q', 'new Early(i)', 'i & 1 ? new Early(i) : new Base(i)', 'new Uint8Array(i & 7)']);
    const body = r.of(['return [...p, q];', 'return { ...p, q };', 'return p.length + q;', 'let t = 0; for (const e of p) t += e; return t + q;', 'return p.x + q;', 'p.x = q; return p;', 'return p + q;', 'let t = []; for (let j = 0; j < p.length; j++) t = [...t, p[j]]; return t;', 'const [u, w = q] = p; return [w, u];', 'return p === q ? 1 : p > q;',
      'return typeof p === "object" ? p?.length ?? q : p;', 'let t = p; for (let j = 0; j < 3; j++) t = [q, ...t]; return t.length;', 'p[1] = q; return p;', 'return few(...p);', 'return p?.x?.y ?? q;', 'const t = {}; for (const k in p) t[k] = p[k]; return t;', 'return [p, q].map((e) => e);', 'return q ? hot_(p, q - 1 | 0) : p;', 'switch (p) { case 1: return q; case "t1": return 2; default: return p; }', 'return p.push?.(q);', 'let t = 0; for (let j = 0; j < arguments.length; j++) t += arguments[j] | 0; return t;', 'return arguments.length > 2 ? [p, q, ...arguments] : q;', 'return Object.hasOwn(p, "length") ? q : [q];', 'return p.add ? p.add(q) + p.v : q;', 'const { x = q, ...own } = p; return [x, own];', 'const [u, v, w] = [q, ...p]; return [u, v, w];']).replace('hot_', `hot${n}`);
    const sorts = Array.from({ length: 1 + r.int(4) }, first), q = () => r.of(['i', 'i', '1', '"q"', '[i]', 'i / 3', 'undefined']);
    return `  { const hot${n} = function hot${n}(p, q) { ${body} };\n${sorts.map((e) => `    for (let i = 0; i < ${r.of([3, 30, 90])}; i++) try { ${r.of(['last = ', 'last = ', 'fs.push(() => last); last = ', 'note(', ''])}`.replace(/note\($/, 'last = ') + `hot${n}(${e}, ${r.chance(0.8) ? 'i' : q()}${r.chance(0.15) ? `, ${q()}, ${q()}` : ''}); } catch (e) { last = e.name; }\n    note(last);\n`).join('')}    fs.length = 0;\n  }\n`;
  }
  /** Properties and numbers from this way or that, which are used at once or in a loop: what is known on one way must not count on the other. */
  met() {
    const r = this.r, n = this.n++, key = () => r.of(['x', 'x', 'y', 'z']), value = () => r.of([() => `o.${key()}`, () => `o.${key()}`, () => `o.${key()}`, () => 'k', () => `${r.of([0, 1, 7, 2147483647, -2147483648, 0.5])}`, () => 'u', () => 'o.in.x', () => 'null', () => 'undefined', () => '"s"', () => 't'])();
    const either = () => r.of([() => `(k ? ${value()} : ${value()})`, () => `(k & 1 ? ${value()} : k & 2 ? ${value()} : ${value()})`, () => `(${value()} ?? ${value()})`, () => `(${value()} || ${value()})`, () => `(k > 2 && ${value()})`])();
    const use = () => { const e = either(); return r.of([`(${e} | 0)`, `(${e} | 0)`, `(${e} | 0) * 1000`, `${e}?.x`, `${e} + 1`, `${e} * 3`, `-${e}`, `(${e} & 255)`, `[${e}]`, `typeof ${e}`, `(${e} === ${value()})`, `\`\${${e}}\``, `o.in[${e}]`, `(${e} >>> 1)`, `Math.max(${e}, 1)`]); };
    const twice = () => { const [v, w] = [key(), key()]; return `m.push((${r.of(['k', 'k & 1', 'k > 1'])} ? o.${v} : o.${w})${r.of([' | 0', ' | 0', '?.x', ' + 1'])}, o.${v}, o.${w});`; };
    const line = () => r.of([twice, twice, () => `t = ${use()};`, () => `m.push(${use()}, ${value()});`, () => `m.push(${use()}, o.${key()});`, () => `if (k & ${r.of([1, 2, 4])}) u = ${r.of(['2147483640', 'k', '-1', '1 << 30', '3'])};`, () => `for (let j = 0; j < ${r.of([1, 3, 9])}; j++) { ${r.of([`t = (u + ${r.of([1, 9, 100])}) | 0;`, 't = u * 3 + j;', `m[j] = ${use()};`, `t = u = (u * 5 + j) | 0;`, `o.${key()} = j;`])} }`,
      () => `o.${key()} = ${use()};`, () => 'JSON.stringify(u);', () => `switch (k) { case 0: u = 1; break; case 1: u = 2; break; case 2: u = 2147483600; break; default: u = k; }`])();
    const rounds = r.of([3, 200, 3000]), body = r.chance(0.25)
      ? `var t${r.of(['', ', u'])}; ${r.of(['for (;;)', 'while (true)'])} { if (t === undefined) { t = 0; n++; } ${r.of(['t++;', 't += 1 + (t & 1);', 'const w = t; t = w + 1;'])} if (t > (k & 1 ? ${rounds} : 3)) return [t, o.x]; }`
      : `const m = []; let t = 0, u = 1; ${Array.from({ length: 2 + r.int(5) }, line).join(' ')} m.push(t, u, o.x, o.y); return m;`;
    const held = () => r.of(['i % 100', 'i % 100', 'i % 100', '200', '{ x: i }', 'i * 0.5', 'i & 4 ? undefined : i', 'null', '"t" + (i & 3)']);
    return `  { let h = 0; const met${n} = ${r.of([`function (o, k) { ${body} }`, `(o, k) => { ${body} }`])};
    for (let i = 0; i < ${r.of([40, 300, 900])}; i++) { try { h = hashed(h, met${n}({ x: ${held()}, y: ${held()}, z: ${held()}, in: { x: i } }, i < ${r.of([0, 30, 250])} ? ${r.of([0, 1])} : ${r.of(['i & 1', 'i % 3', 'i % 8', '1', '0'])})); } catch (e) { h = hashed(h, e.name); } }
    log(h); }\n`;
  }
  make() {
    const r = this.r;
    return `function f${this.k}(a, b, c) {
  let n = 0, w0 = [], s0 = "" + a, fs = [], last, said = 0;
  const size = (v) => v?.size ?? v?.length ?? Object.keys(v ?? {}).length, note = (v) => { if (said++ < 60) log(typeof v === "object" ? told2(v).slice(0, 300) : typeof v === "function" ? "f" : typeof v === "string" ? v.slice(0, 200) + v.length : v); };
  const add = (l, e) => ${r.of(['typeof l === "string" ? l + e : [...l, e]', 'l.concat(e)'])}, merge = (l, m) => Array.isArray(l) ? [...l, ...m] : { ...l, ...m }, take = (v, ...more) => (v.length ?? 1) + more.length;
${Array.from({ length: 4 + r.int(6) }, () => { const x = r.int(20); return x < 10 ? this.loop() : x < 15 ? this.hot() : this.met(); }).join('')}  log(n);
  return n;
}
`;
  }
}

/** What older and looser code does: variables that nobody declared, arguments passed on, functions called through others, and setters, own or inherited, all in loops that change their mind. */
class LooseMaker {
  constructor(seed, k) { this.r = new Random(seed * 1000 + 950 + k); this.k = k; this.n = 0; }
  value() { return this.r.of(['i', 'i', 'i', 'i | 0', 'i * 0.5', '"s" + i', '[i]', '{ k: i }', 'null', 'undefined', 'i & 1 ? i : "t"', 'a', 'b', '-i', '1 << i', 'i % 3 === 0']); }
  when() { const r = this.r; return r.of([`i === ${r.of([7, 40, 150])}`, `i % ${r.of([13, 50])} === 9`, 'i & 1', 'i > 100']); }
  /** Declares what the loop uses, and says what the loop does, as [declarations, statements of the loop]. */
  globals() {
    const r = this.r, g = `free${this.k}_${this.n++}`, v = () => this.value();
    const use = () => r.of([`${g} = ${v()};`, `${g} += ${v()};`, `${g}++;`, `n = mixed(n, ${g});`, `n = mixed(n, ${g} = ${v()});`, `n = mixed(n, globalThis.${g});`, `globalThis.${g} = ${v()};`, `n = mixed(n, typeof ${g});`, `${g} = ${g} | 0;`, `if (${this.when()}) ${g} = ${v()};`, `bump();`]);
    const odd = r.of(['', '', '', `delete globalThis.${g};`, `Object.defineProperty(globalThis, '${g}', { value: 3, writable: ${r.of([true, false])}, configurable: true });`, `Object.defineProperty(globalThis, '${g}', { get() { return i; }, set(q) { n = mixed(n, q); }, configurable: true });`, `(0, eval)('var ${g}_ = 1');`]);
    return [`${g} = ${r.of(['0', '1', '"g"', 'a', 'undefined'])}; const bump = () => { ${g} = ${r.of([`${g} + 1`, 'n', '[n]'])}; return ${g}; };`, `${use()} ${use()} ${use()} ${odd ? `if (${this.when()}) { ${odd} }` : ''}`, `delete globalThis.${g};`];
  }
  passes() {
    const r = this.r, v = () => this.value(), many = () => r.of(['', 'i', 'i, 2', `${v()}, ${v()}`, '1, 2, 3', `i, ${v()}, 3, 4`, '1, 2, 3, 4, 5, 6, 7, 8, 9, 10']);
    const target = r.of(['small', 'few', 'more', 'rest', 'tail', 'count', 'Math.max', 'this.at', 'to', 'who', 'work']), call = r.of([`${target}.apply(this, arguments)`, `${target}.apply(this, arguments)`, `${target}.apply(this, arguments)`, `${target}.call(this, ...arguments)`, `${target}(...arguments)`, `Reflect.apply(${target}, this, arguments)`]);
    return [`let to = small; const holder = { at(p, q) { return [this === holder, p, q]; }, pass(${r.of(['', 'p', 'p, q', 'p, q = 2'])}) { ${r.of(['', '', '', 'arguments[0] = 5;', 'if (arguments.length > 3) return 1;'])} return ${call}; } };`,
      `n = mixed(n, holder.pass(${many()})); ${r.of(['', `n = mixed(n, holder.pass(${many()}));`, `if (${this.when()}) to = ${r.of(['few', 'more', 'Math.min', '(p) => p'])};`, `if (${this.when()}) n = mixed(n, holder.pass(${many()}));`])}`, ''];
  }
  through() {
    const r = this.r, many = r.of([2, 5, 12]), f = () => r.of([`fns[i % ${many}]`, `fns[i % ${many}]`, 'fns[0]', 'box.nothing', 'Math.abs']), how = r.of(['f.call(null, x)', 'f.call(o, x, 1)', 'f.call(x)', 'f.apply(null, [x])', 'f(x)', 'f.bind(o, x)()', 'f.call(o, ...[x, 2])', '[x].map(f)[0]', 'o.m(x)']);
    return [`const fns = Array.from({ length: ${many} }, (_, j) => ${r.of(['(p) => p + j', 'function (p) { return [p, typeof this, j]; }', 'j & 1 ? (p) => p + j : function (p, q) { return q ? j : p; }', 'new Function("p", "return p * " + j)'])}), via = (f, o, x) => ${how};`,
      `{ const g = ${f()}; n = mixed(n, via(g, { m: g, i }, ${this.value()})); }`, ''];
  }
  setters() {
    const r = this.r, v = () => this.value(), body = () => r.of(['this.w = v;', 'this.w = v; return 5;', 'n = mixed(n, v);', 'this.w = (this.w | 0) + 1;', 'Object.defineProperty(this, "v", { value: v, writable: true, configurable: true });', 'if (v === 9) throw new RangeError("nine"); this.w = v;', 'this.#own(v);']);
    const one = body().replace('this.#own(v);', 'this.w = [v];'), kinds = r.of(['new S1(i)', 'new S2(i)', 'i & 1 ? new S1(i) : new S2(i)', '{ __proto__: S1.prototype, i }', '{ set v(v) { this.w = v; }, get v() { return 1; } }', '[() => new S1(i), () => new S2(i), () => ({ v: 1 }), () => Object.create(new S2(i)), () => ({ __proto__: S1.prototype }), () => Object.freeze(new S1(i))][i % 6]()']);
    return [`class S1 { constructor(j) { this.j = j; } get v() { return this.w; } set v(v) { ${one} } } class S2 extends S1 { x = 1; ${r.chance(0.4) ? `set v(v) { super.v = v; } get v() { return super.v; }` : ''} }${r.chance(0.3) ? ' const kept = new S2(1);' : ' const kept = null;'}`,
      `{ const s = kept ?? ${kinds}; ${r.of(['s.v = ', 's.v = ', 'n = mixed(n, s.v = ', 's.v += (', 's["v"] = '])}${v()}`.replace(/(= mixed.*|\(.*)$/, (m) => m.includes('(') && m.split('(').length > m.split(')').length ? m + ')' : m) + `; n = mixed(n, s.w, s.v); ${r.chance(0.2) ? `if (${this.when()}) Object.defineProperty(S1.prototype, 'v', { set(q) { this.w = 'other' + q; }, configurable: true });` : ''} }`, ''];
  }
  make() {
    const r = this.r;
    const part = () => {
      const [before, inside, after] = r.of([() => this.globals(), () => this.globals(), () => this.passes(), () => this.through(), () => this.setters()])();
      return `  try { let n = 0; ${before}\n    for (let i = 0; i < ${r.of([5, 60, 200, 900])}; i++) { try { ${inside} } catch (e) { n = mixed(n, e.name); } }\n    log(n); ${after} } catch (e) { log(e.name); }\n`;
    };
    return `function f${this.k}(a, b, c) {
  const mixed = (h, ...more) => { for (const v of more) h = hashed(h | 0, v === undefined ? 'u' : typeof v === 'function' ? 'f' : v); return h; };
${Array.from({ length: 4 + r.int(5) }, part).join('')}}
`;
  }
}

/** Calculations with more values at a time than there are registers, into arrays of every kind; variables of scripts, and scripts with a time limit; patterns over whatever can be iterated; small constructors that return something. */
class TightMaker {
  constructor(seed, k) { this.r = new Random(seed * 1000 + 970 + k); this.k = k; this.n = 0; }
  /** The body of a function of `n` and a typed array `t`, with so many numbers, integers, booleans and texts. */
  kernel() {
    const r = this.r, many = [r.of([3, 6, 12, 18, 24]), r.of([2, 4, 9, 14]), r.of([1, 3, 6]), r.of([1, 2])], [d, i, b, s] = ['d', 'i', 'b', 's'].map((c, x) => () => c + r.int(many[x]));
    const big = () => r.of(['2147483647', '-2147483648', '4294967295', '4294967296', '1e10', '1e15', '3', '-7', '1000']), small = () => r.of(['1', '2', '3', '7', '8', '16', '100', '-3', '0', '1000003']);
    const one = () => r.of([
      () => `${d()} = ${d()} ${r.of(['+', '-', '*', '/'])} ${d()};`, () => `${d()} = ${d()} * ${d()} + ${d()} * ${d()};`, () => `${d()} = (${d()} - ${d()}) * (${d()} + (${d()} - ${d()} * ${d()}));`, () => `${d()} = Math.${r.of(['round', 'floor', 'ceil', 'trunc', 'sqrt', 'abs', 'fround', 'sign'])}(${d()});`, () => `${d()} = Math.${r.of(['sin', 'cos', 'tan', 'log', 'log2', 'cbrt', 'exp', 'atan', 'tanh'])}(${d()}${r.of(['', ' / 1e3'])});`,
      () => `${d()} = Math.${r.of(['min', 'max', 'hypot', 'pow', 'atan2'])}(${d()}, ${d()});`, () => `${d()} = ${d()} ** ${r.of([d(), '2', '0.5', '-1', '1.5'])};`, () => `${d()} = ${i()};`, () => `${d()} += t[j${r.of(['', '', ' + 1', ' & 7'])}];`, () => `t[j] = ${d()};`, () => `t[${r.of(['j', 'j & 7', 'j + 3', i()])}] = ${i()};`, () => `u[j & 15] = ${r.of([d, i])()};`, () => `c8[j & 7] = ${i()} ${r.of(['- 9', '+ 200', '', '* 3'])};`,
      () => `${i()} = (${i()} ${r.of(['+', '-', '*', '&', '|', '^', '<<', '>>', '>>>'])} ${i()}) | 0;`, () => `${i()} = ${d()} | 0;`, () => `${i()} = (${i()} % ${small()}) | 0;`, () => `${i()} = (${i()} % ${i()}) | 0;`, () => `${d()} = ${i()} + ${big()};`, () => `${d()} = ${i()} - ${big()};`, () => `${d()} = ${i()} * ${i()};`, () => `${d()} = -${i()};`,
      () => `${i()} = Math.${r.of(['abs', 'sign', 'clz32', 'round', 'floor'])}(${i()}) | 0;`, () => `${i()} = Math.imul(${i()}, ${i()});`, () => `${i()} = t[j & 3] ${r.of(['| 0', '>> 1', '>>> 3', '& 255'])};`, () => `${i()}++;`, () => `${i()} = ${i()} >> ${r.int(33)};`, () => `${i()} = ${i()} >>> ${r.int(33)} | 0;`,
      () => `${b()} = ${r.of([d, i])()} ${r.of(COMPARE)} ${r.of([d, i])()};`, () => `${b()} = !${r.of([d, i, b, s])()};`, () => `${b()} = Boolean(${r.of([d, i, s, () => `${d()} !== ${d()}`, () => `${d()} === ${d()}`])()});`, () => `${b()} = Number.${r.of(['isInteger', 'isNaN', 'isFinite', 'isSafeInteger'])}(${r.of([d, d, i, s])()});`, () => `${b()} = isNaN(${r.of([d, i, b, s, () => 'undefined', () => 'null'])()});`,
      () => `if (${b()}) ${d()} = ${d()} + 1;`, () => `if (${d()} ${r.of(COMPARE)} ${d()}) { ${i()} = ${i()} + 1 | 0; } else { ${d()} = ${i()}; }`, () => `${d()} = ${b()} ? ${d()} : ${i()};`, () => `if (${b()} && ${i()} > ${i()}) continue;`, () => `${s()} = String.${r.of(['fromCodePoint', 'fromCharCode'])}(${i()} & ${r.of(['127', '0xffff', '0x1ffff'])});`, () => `${s()} = ${s()} + (${i()} & 3);`,
      () => `if (${s()} < ${s()}) ${i()} = ${s()}.length;`, () => `${i()} = ${s()}.charCodeAt(${i()} & 1) | 0;`, () => `if (${s()}.length > 20) ${s()} = "x";`, () => `other(${r.of([d, i, b, s])()});`, () => `${d()} = same(${d()});`, () => `fs[j & 3] = () => ${r.of([d, i, b])()};`, () => `for (let q = 0; q < 3; q++) { ${d()} += q * ${d()}; ${i()} ^= q; }`, () => `try { ${d()} = maybe(j, ${d()}); } catch { ${i()} = ${i()} + 1 | 0; }`,
    ])();
    const names = [...'dibs'].map((c, x) => Array.from({ length: many[x] }, (_, y) => c + y)), start = [() => r.of(['0.5', 'n / 3', '-0', '1.5', 'n * 1.25', '1e9 + 0.5', 'NaN']), () => r.of(['0', '1', 'n', '-1', 'n * 7 | 0', '65535']), () => r.of(['true', 'false', 'n > 3']), () => r.of(['""', '"a"', '"b" + n'])];
    return `let ${names.flatMap((l, x) => l.map((v) => `${v} = ${start[x]()}`)).join(', ')}; const c8 = new Uint8ClampedArray(8), u = new ${r.of(TYPED)}(16), fs = []; for (let j = 0; j < ${r.of(['n', 'n', 't.length', '40'])}; j++) { ${Array.from({ length: 3 + r.int(12) }, one).join(' ')} } return [${names.flat().join(', ')}, c8.join(), u.join(), fs.length && fs[0]?.()].map(exact).join();`;
  }
  calls(f) { const r = this.r; return `for (let i = 0; i < ${r.of([3, 30, 120])}; i++) h = hashed(h, ${f}(${r.of(['i & 15', 'i % 5', '12', 'i & 1 ? 9 : 9.5'])}, new ${r.of(TYPED)}(${r.of(['10', 'i & 15', '16'])}).fill(${r.of(['1', 'i', '1.5', '-3', '300'])})));`; }
  tight() { return `const f = function tight(n, t) { ${this.kernel()} }; ${this.calls('f')}`; }
  /** In a script, with variables that are neither local nor properties of the global object, maybe with a time limit. */
  script() {
    const r = this.r, id = `x${this.k}_${this.n++}`, limit = r.of(['', '{ timeout: 100000 }', '{ timeout: 100000 }']), e = () => r.of(['i', 'i * 0.5', '"s" + i', 'null', '[i]', `lex + 1`, 'fixed + i', '{ i }', 'i & 1 ? i : "t"']);
    const inside = r.chance(0.5) ? `(function (exact, hashed, other, same, maybe) { let h = 0; const f = function (n, t) { ${this.kernel()} }; ${this.calls('f')} return h; })`
      : `let lex = ${r.of(['0', '1.5', '"g"', '{}', 'null'])}; const fixed = ${r.of(['3', '2.5', '"c"', '[1, 2]', 'Symbol.iterator', '(q) => q'])}; class Made { constructor(v) { this.v = v; } } var loose_ = 0; function next_(i) { lex = ${e()}; loose_ = ${e()}; if (i === 50) late = 1; return [lex, typeof fixed, new Made(lex).v]; } if (tries_ & 1) { let late; } let late = 0; (function (exact) { let n = 0; for (let i = 0; i < 90; i++) { ${r.of(['lex = i;', 'n += lex | 0;', 'try { fixed = i; } catch { n++; }', 'next_(i);'])} n += next_(i).length + late; if (typeof fixed === "function") n += fixed(i); ${r.of(['', `lex = ${e()};`, `n += lex?.length ?? 1;`])} } return exact(n) + exact(lex); })`.replace(/\b(lex|fixed|Made|loose_|next_|late)\b/g, `$1${id}_`);
    return `const id = globalThis.count${id} = (globalThis.count${id} ?? 0) + 1, code = ${JSON.stringify(inside)}.replaceAll(/${id}_/g, '${id}_' + id + '_').replaceAll('tries_', id), vm = require('vm');
    h = hashed(h, vm.runInThisContext(code${limit && r.chance(0.5) ? `, ${limit}` : ''})(exact, hashed, other, same, maybe)); ${limit ? `h = hashed(h, vm.runInThisContext('(function () { const g = globalThis.held${id}; let n = 0; for (let i = 0; i < 300; i++) n += g(i); return n; })()', (globalThis.held${id} = (i) => { let n = 0; for (let j = 0; j < (i & 7); j++) n += j * i; return n; }, ${limit})));` : ''}`;
  }
  /** `const [a, b] = x` and other ways to take a few values of something, which is not always an array. */
  take() {
    const r = this.r, from = () => r.of(['"ab" + i', '"\\u{1f600}x\\ud800" + i', '/(a)(\\d)?/.exec("xa" + (i % 12))', '"a1b2".match(/[a-z]/g)', '"k=v" .split("=")', 'new Set([i, 1, "s"])', 'new Map([[i, 1], [2, [i]]])', 'new Map([[i, i]]).values()', 'Object.entries({ a: i, b: 2 })', '[i, [2, 3]]', 'new Uint8Array([i, 2, 3])', 'new Float64Array([i / 2, 2])', 'arguments', '[]', '(function* () { yield i; yield 2; yield 3; })()', 'Object.assign([1, 2], { more: 3 })', '[, i]', '[1, 2, 3].entries()']);
    const way = r.of(['const [p, q] = x; h = hashed(h, [p, q]);', 'const [p = 7, , q = p] = x; h = hashed(h, [p, q]);', 'const [p, ...q] = x; h = hashed(h, [p, q]);', '[o.p, o["q"]] = x; h = hashed(h, o);', 'let n = 0; for (const v of x) { n++; if (n > 2) break; h = hashed(h, v); }', 'let n = 0; for (const [p, q] of [x, x]) n = p; h = hashed(h, n);', 'h = hashed(h, [...x, ...x]);', 'h = hashed(h, more(...x));', 'h = hashed(h, Math.max(...x));', 'for (const v of x) { h = hashed(h, v); }']);
    const kinds = Array.from({ length: r.of([1, 1, 2, 3]) }, from);
    return `const o = {}, f = function (x) { ${way} }; for (let i = 0; i < ${r.of([20, 90, 300])}; i++) try { f(${kinds.length > 1 ? `i < ${r.of([10, 60, 150])} ? ${kinds[0]} : ${kinds.at(-1)}` : kinds[0]}); } catch (e) { h = hashed(h, e.name); }`;
  }
  /** Constructors that return something, or call `super` in an arrow function, in a small function that is hot. */
  made() {
    const r = this.r, gives = () => r.of(['return v;', 'return v & 1 ? { v } : 1;', 'if (v > 5) return this;', 'return undefined;', 'return { v };', 'return this.w;', '']), id = r.of(['v', 'v + 1', '[v]', '"s"']);
    const what = r.of([`function C(v) { this.v = v; ${gives()} }`, `class C { constructor(v) { this.v = v; ${gives()} } }`, `class A { constructor(v) { this.v = v; ${gives()} } } class C extends A { constructor(v) { ${r.of(['super(v);', 'const go = () => super(v); go();', 'const go = () => { super(v); return this; }; if (v < 90) go(); ', 'super(v); this.x = () => this.v;'])} ${gives()} } }`, `class A { v = ${id}; #p = 1; get p() { return this.#p; } } class C extends A { w = ${id}; constructor(v) { super(); this.x = v; ${gives()} } }`]);
    return `var v = 3; ${what} const f = (${r.of(['v', 'v, w'])}) => ${r.of(['new C(v)', 'new C(v).v', '[new C(v), v]', 'typeof new C(v) + v', '{ const c = new C(v); return c.p ?? c.x ?? c.v; }', 'new C(v).constructor.name'])}; for (let i = 0; i < ${r.of([20, 120, 400])}; i++) try { h = hashed(h, f(${r.of(['i', 'i % 9', 'i & 1 ? i : { i }', 'i * 0.5', '"q"'])})); } catch (e) { h = hashed(h, e.name); }`;
  }
  /** Closures that keep the variables of rounds of a loop, beside many other values. */
  rounds() {
    const r = this.r, many = r.of([2, 6, 11]), all = Array.from({ length: many }, (_, x) => `k${x}`), some = () => r.of(all);
    return `const f = function (n) { const fs = []; let ${all.map((v, x) => `${v} = ${r.of(['n', 'n + ' + x, '"t" + n', 'fs', 'n * 0.5', 'n > 2'])}`).join(', ')}; for (let i = 0, ${r.of(['m = n', 'm = n, z = [n]', 'm = n, y = 1.5, x = "s"'])}; i < m; ${r.of(['i++', 'i += 2', 'i++, ' + some() + ' = i'])}) { ${r.of(['if (i & 1) ', '', 'if (i > 6) '])}fs.push(() => ${r.of(['i', 'i++', '[i, m]', 'm + i', `[i, ${some()}]`])}); ${some()} = ${r.of(['i', some(), 'i + m', 'fs.length'])}; ${r.of(['', 'if (i === 5) continue;', 'try { maybe(i, 1); } catch { ' + some() + ' = i; }'])} } return [${all.filter((v) => v).map((v) => `typeof ${v} === "object" ? 0 : ${v}`).join(', ')}, ...fs.map((g) => g()), ...fs.map((g) => g())]; }; for (let i = 0; i < ${r.of([30, 150])}; i++) h = hashed(h, f(i % ${r.of([4, 9, 14])}));`;
  }
  make() {
    const r = this.r;
    const part = () => { const code = r.of([() => this.tight(), () => this.tight(), () => this.tight(), () => this.script(), () => this.take(), () => this.take(), () => this.made(), () => this.rounds()])(); return `  try { let h = 0; ${code}\n    log(h); } catch (e) { log(e.name); }\n`; };
    return `function f${this.k}(a, b, c) {
  const exact = (v) => v === 0 && 1 / v < 0 ? '-0' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  let heard = 0; const other = (v) => { heard += typeof v === 'number' ? 1 : 2; }, same = (v) => v, maybe = (j, v) => { if (j % 7 === 6) throw j; return v * 2; };
${Array.from({ length: 4 + r.int(4) }, part).join('')}  log(heard);
}
`;
  }
}

const PRELUDE = `'use sloppy';
// (not by console.log: Node's own moves its arguments along a list, and loses one to a setter that the program gave Object.prototype at that index)
const print = (line) => { process.stdout.write(line + '\\n'); };
let top = 1, out = [], logs = 0, calls = 0, keep = { p: 0 }, this_ = 4;
class Point { constructor(a, b) { this.a = a; this.b = b; if (a > 3) this.big = true; } }
function Old(a, b) { this.a = a; this.b = b | 0; if (b === null) return { a: 9 }; if (b === undefined) return 5; }
Old.prototype.a = 7;
function Odd(a) { this.a = a; this.b = new.target === Odd; this.c = new Point(a, this); this.c.b = 0; }
class Fields { a = 1; #hidden = 2; b = this.a + this.#hidden; constructor(x) { this.x = x; } }
const K = 5;
const SHAPES = [{ name: 'a', a: 1, b: undefined }, { name: 'b', a: undefined, b: 'x', f: undefined }, { name: 'none', b: null, f: (o) => o.a }, { a: false, b: true, name: 'a', list: [undefined, 1] }, { name: 'list', a: {}, list: [] },
  { name: 'b', a: undefined, b: undefined, f: (o) => undefined, list: undefined }, Object.assign(Object.create(null), { name: 'a', a: 0.5 }), { name: 'f', a: '', b: NaN, list: [null] }];
var g = 3;
class Base { constructor(v) { this.v = v; } add(n) { return this.v + n; } mix(n) { this.v = n; return this.v | 0; } over(n) { return n - 1; } get dbl() { return this.v * 2; } }
class Sub extends Base { constructor(v) { super(v); this.extra = 1; } over(n) { return super.over(n) + this.extra; } }
class Deep extends Base { constructor(v, w) { super(w === undefined ? v : v + 1); if (v > 5) this.deep = new.target.name; } get half() { return this.v / 2; } set half(n) { this.v = n * 2; } }
class Deeper extends Deep { f = this.v; constructor(...a) { super(...a); if (a[1] === null) return { half: a }; } get half() { return super.half + 1; } }
class Rested extends Deep { get half() { if (this.v > 1000) throw new RangeError('big'); return rest(this.v, 1); } }
class Early extends Base { constructor(v) { const own = () => this, next = () => v + 1; let t = 0; if (v & 1) try { own(); } catch { t = next(); } super(v + t); this.x = own() === this; } }
/** A number that depends on all of a value. */
const hashed = (h, v) => { const s = String(JSON.stringify(v)); for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0; return h; };
function who(a, b) { return [typeof this, this === globalThis, a, b, arguments.length]; }
function Tested() {} Tested.prototype = Array.prototype;
const many = {}; for (let i = 0; i < 200; i++) many["k" + i] = i;
many.count = function (n) { return this.k1 + n; }; many.p = 1; Object.defineProperty(many, "half", { get() { return this.k7 / 2; }, configurable: true });
const bare = Object.create(null); bare.p = 1; bare.v = 2;
let busy = false; // (a setter of Object.prototype[4] that pushes would call itself from every push after it: programs that did nothing but overflow the stack, which is deeper in bode)
let hidden = 1; Object.defineProperty(globalThis, "getter", { get() { if (hidden > 1e6) throw new RangeError("hidden"); return hidden + 1; }, set(v) { hidden = v; }, configurable: true });
class Own { #n; #m() { return 1; } constructor(n) { this.#n = n; } bump(k) { this.#n += k; return this.#n + this.#m(); } get v() { return this.#n; } static peek(o) { return #n in Object(o) ? o.#n : o.#n; } }
function rest(a, ...r) { r.push(a); return r.length * 100 + (r[0] | 0) + (r.pop() | 0); }
function helper(n, d) { return d > 0 && d < 9 ? helper(n + 1, d - 1) + 1 : n; }
const turned = (x, n) => (x << n) | (x >>> (32 - n));
function few() { return arguments.length + (arguments[1] === undefined ? 0 : 10); }
function more(a, b, c, d, e) { return [a, b, c, d, e, arguments.length]; }
const mp = new Map([[1, "one"], ["p", 2]]), st = new Set(["k1", 0]), wm = new WeakMap(), ws = new WeakSet();
const KEYS = ["a", "4", 4, "k3", "none", 1, "length", "k11"], DICTS = [Object.create(null), {}, [1, 2, , 4], Object.create({ up: 1, 4: "four" }), many, Object.freeze([1, 2]), new Float32Array(5), Object.freeze({ a: 1, 4: 2 }), who, Object.assign(Object.create(null), { a: 1, 2: 3 })];
const Shared = { said: 1, none: undefined, add(n) { return (this.p | 0) + n; } };
const KEPT = []; let hoards = 0;
function hoard(n, x) { const all = [x], few = [{ s: "few" + n }, [x, "a" + n]]; for (let i = 0; i < n; i++) all.push(i % 5 === 0 ? { i, s: "o" + i, up: few[i % 2] } : i % 5 === 1 ? ["e" + i, few] : i % 5 === 2 ? few[i % 2] : "t" + i); all.push(few, few, all, few, few, all); return all; }
function tally(all) { let n = 0; for (let i = 1; i < all.length - 6; i++) { const v = all[i]; n += typeof v === "string" ? v.length : v.up ? v.s.length + (v.up.s ?? v.up[1]).length : v.s ? v.s.length : v[0] === all[0] ? v[1].length : v[0].length + v[1][0].s.length; } return n; }
const MANY = Array.from({ length: 16 }, (_, i) => {
  if (i === 5) return [1, 2, 3]; if (i === 9) return Object.assign(Object.create(null), { p: 1, add: Shared.add }); if (i === 11) return Object.freeze({ p: 5, q: 1, add: Shared.add }); if (i === 13) return new Sub(3);
  const o = Object.create(i & 1 ? Shared : Object.create(Shared, { twice: { get() { return (this.p | 0) * 2; }, configurable: true }, own: { value: i, writable: i > 4, configurable: true } }));
  if (i & 2) o.q = i; if (i & 4) o.r = "r" + i; if (i & 8) o.k = null; o.p = i; if (i === 14) for (let j = 0; j < 30; j++) o["late" + j] = j; return o;
});
// (V8's for-in lists elements that are not enumerable, when a prototype of their object is a proxy)
const walkable = (o) => { let hidden = false; for (let p = o; Object(p) === p; p = Object.getPrototypeOf(p)) { if (hidden && require('util').types.isProxy(p)) return {}; for (const k of Reflect.ownKeys(p)) if (/^\\d+$/.test(String(k)) && !Reflect.getOwnPropertyDescriptor(p, k).enumerable) hidden = true; } return o; };
const NUMS = [5, 3, 1, 4, 2], ArrayStep = Object.getPrototypeOf([][Symbol.iterator]()); let fakes = 0, closed = 0;
function small(a, b) { return a > b ? a - b : a + b; }
function middle(a, b) { return small(a, 1) + small(b, a); }
function chain(a, b) { if (a === "n") throw new TypeError("chain"); return middle(small(a, b), b); }
function pickOne(n, ...fs) { return fs[n & 1]; }
function names(e) { return e.name + ":" + e.stack.split("\\n").filter((l) => l.startsWith("    at ")).slice(0, 5).map((l) => { const m = /^    at (.*) \\(/.exec(l); return m ? m[1].replace("Object.constructor.<", "Object.<") : "-"; }).join(">") + ":" + /:(\\d+):\\d+\\)?$/m.exec(e.stack)?.[1]; }
function trail(n) { return n > 0 ? inner(n) : names(new Error("t")); }
function inner(n) { return trail(n - 1); }
function thrower(n) { return small(n, { valueOf() { if (n === 1) throw new RangeError("v"); return 2; } }); }
const box = { held: 1, get n() { return this.held; }, set n(v) { this.held = v; }, get trail() { return names(new Error("t")); } };
const bound = small.bind(null, 3);
class Cell { static #made = 0; #held = 1; #twice() { return this.#held * 2; } get n() { return this.#held; } set n(v) { this.#held = v; } bump(k) { this.#held = small(this.#held, k); Cell.#made++; return this.#twice() | 0; } static sum(c, n) { return c.#held + n + (Cell.#made & 3); } }
const cell = new Cell();
function* steps(n) { try { for (let i = 0; i < n; i++) { const got = yield i; if (got) log(got); } } finally { closed++; } return 9; }
function* both(n) { yield* gen(n); const r = yield* steps(2); yield r; for (const v of NUMS) yield v; }
function closes() { let i = 0; return { [Symbol.iterator]() { return this; }, next() { return { value: i++, done: i > 6 }; }, return(v) { closed++; log(closed & 1); return { value: v, done: true }; } }; }
const KS = [Symbol("a"), Symbol("b"), Symbol.for("c"), Symbol("got"), Symbol("m")];
class Holder { [KS[0]] = 1; [KS[1]] = "b"; constructor(n) { this.n = n; } get [KS[3]]() { return this[KS[0]] + 1; } set [KS[3]](v) { this[KS[0]] = v; } [KS[4]](j) { return j + this.n; } }
class Holder2 extends Holder { late = 1; [KS[2]] = 2; get [KS[3]]() { return super[KS[3]] + 10; } }
function held(i, n) {
  if (i < 2) return new Holder(n); if (i < 4) return new Holder2(n); if (i === 4) return { [KS[1]]: n, __proto__: null }; if (i === 5) return Object.freeze({ [KS[0]]: 1, [KS[1]]: n });
  if (i === 6) { const o = {}; for (let j = 0; j < 90; j++) o["n" + j] = j; o[KS[0]] = 6; o[KS[2]] = 7; delete o.n3; return o; } return [n, 1];
}
const HELD = Array.from({ length: 8 }, (_, i) => held(i, i));
const LISTS = [[], [1], [1, 2], ["a", 2, 3], [1, , 3], [1, 2, 3, 4, 5], Array.from({ length: 40 }, (_, i) => i), [{}, null, undefined, 1.5, "s", 6, 7, 8, 9, 10], [3, "b"]];
const tail = (() => { "use strict"; return function (a, ...rest) { return [typeof this, a, rest.length, rest.at(-1)]; }; })();
function count() { return arguments.length + typeof this; }
class Tail { constructor(...all) { this.n = all.length; this.all = all; } }
const all = (...r) => r, rest1 = (a, ...r) => r; function given() { return arguments; } function names2(a, b) { a = "named"; return arguments; }
class Listed extends Array {} class Spread { constructor(o) { Object.assign(this, o); } }
/** A list, an object or a table in full, for copies. */
function told2(v) { return v instanceof Map || v instanceof Set ? "t" + text([...v], 0) : typeof v === "string" ? v : Object.prototype.toString.call(v) === "[object Arguments]" ? "a" + text(Array.prototype.slice.call(v), 0) : text(v, 0); }
box.last = function (...all) { return this.held + all.length + String(all.at(-1)); };
class SeenA { own = 1; get got() { return this.own + 1; } } class SeenB extends SeenA { more = 2; get got() { return super.got * 2; } } class SeenC extends SeenB { last = 3; set got(v) { this.own = v; } }
class SeenD { x = 1; own = "d"; get got() { if (this.own === 3) throw new RangeError("got"); return names(new Error("t")); } set got(v) { this.own = v; } }
function seen(i) { return [() => new SeenA(), () => new SeenB(), () => new SeenC(), () => new SeenD(), () => ({ get got() { return i; }, own: 1 }), () => ({ own: 2, got: small }), () => [1, 2, 3], () => Object.create(new SeenA(), { y: { value: 1 } }), () => ({ __proto__: SeenD.prototype, own: 5 })][i](); }
class Up0 { name1 = "own"; get got() { return "got0" + this.name1; } both(v) { return "b0" + v; } here() { return "h0"; } static stat(v) { return "s0" + v; } }
Up0.prototype.none = undefined;
class Up1 extends Up0 { get got() { return super.got + 1; } both(v) { return super.both(v) + super.nothing; } viaArrow() { return (() => super.both(1) + [2].map(() => super.here()))(); } sets(v) { super.kept = v; return Object.keys(this).length; } keyed(k) { return super[k]; } here() { return super.here() + "h1"; } static stat(v) { return super.stat(v) + super.name; } }
class Up2 extends Up1 { both(v) { return v & 1 ? super.both(v) : super.got; } here() { const f = super.here; return f.call(1); } static stat(v) { return super.stat(v); } }
const UPS = [new Up2(), new Up1(), new Up0(), { __proto__: { name1: "lit", both(v) { return "l" + v; }, here() { return this.name1; } }, both(v) { return super.both(v) + super.name1; }, viaArrow() { return (() => super.here())(); }, here() { return super.here?.(); } }, Object.create(new Up2(), { name1: { value: 3 } })];
const OWN = (0, eval)('(function (n) { const A = n, B = n > 2 ? "k" + n : n / 2, C = { v: n }, E = () => A + 1, S = Symbol(n); const early = (() => { try { return LATE; } catch (e) { return e.name; } })(); const LATE = n * 3;' +
  'function fn(x) { return x + A; } function turn(x) { if (x === 7) turn = (y) => "turned " + y; return A - x; } class P { static make(x) { const p = new P(); p.x = x + A; return p; } get twice() { return this.x * 2; } }' +
  'return { get: (x) => x + A + C.v, text: (x) => B + String(x), call: (x) => E() + fn(x), late: () => LATE + early, turn: (x) => turn(x), loop(x) { for (const q of [1, 2]) x += q + A; return x; }, inner: (x) => { const y = x + A; return (() => y + A + C.v)(); },' +
  'count: (x) => (C.v += x & 3), make: (x) => P.make(x).twice, name: (x) => { const o = { [S]: x + A, [B]: 1 }; return o[S] + Object.keys(o)[0]; }, *ticks(x) { for (let i = 0; i < 3; i++) { yield x + A; yield fn(i); } }, tick: (x) => [...OWNS[n % 5].ticks(x)].join() }; })');
const OWNS = [0, 1, 2, 3, 4].map(OWN);
require('vm').runInThisContext('var adders = []; for (const y of [1, 2, 3]) { const z = y * 2; adders.push((x) => x + y + z); for (const w of [4, 5]) adders.push((x) => { let t = 0; for (let k = 0; k < 3; k++) { const v = k + x; t += v + w; } return t + z; }); }');
const FILLS = [(a, v) => a.slice().fill(v, 1, 5), (a, v) => a.subarray(1).fill(v), (a, v) => new a.constructor(a.buffer).fill(v, 1), (a, v) => new a.constructor(6).fill(v), (a, v) => { const m = a.slice(0, 4); m.set([v, v]); return m; }];
const VIEWS = [new Uint8Array(new ArrayBuffer(40), 8, 20), Buffer.from(new ArrayBuffer(16), 3, 10), new Float64Array(5), new Int16Array(new ArrayBuffer(32), 4), new Uint8Array(new ArrayBuffer(8, { maxByteLength: 64 }), 2, 4), new Uint8Array(new ArrayBuffer(8, { maxByteLength: 64 })), new BigInt64Array(3),
  Object.defineProperty(new Uint8Array(6), 'byteLength', { value: 'own' }), new DataView(new ArrayBuffer(12), 4), [1, 2]];
{ const gone = new Uint32Array(8); structuredClone(gone.buffer, { transfer: [gone.buffer] }); VIEWS.push(gone); }
function ShapeMaker(i) { this.p1 = i; if (i & 1) this.p2 = i; if (i & 2) this.p3 = i; this["q" + i % 5] = i; } ShapeMaker.prototype.method = function () {}; Object.defineProperty(ShapeMaker.prototype, "method", { enumerable: false });
const SHAPE = (i) => { const o = i % 9 === 8 ? { 5: 1, 1: 2 } : i % 7 === 6 ? Object.create(null) : {}; for (let k = 0; k < i % 5; k++) o["p" + (i * 3 + k) % 7] = k; o["s" + i] = i; return o; }, ALIKE = Array.from({ length: 24 }, (_, i) => SHAPE(i)), HAS = Function.prototype.call.bind(Object.prototype.hasOwnProperty);
const NATIVES = [Object.prototype.hasOwnProperty, Object.prototype.toString, String.prototype.charCodeAt, Array.prototype.slice, Array.prototype.indexOf, Math.max, Object.is];
const BOUND = [...NATIVES.map((f) => Function.prototype.call.bind(f)), Function.prototype.call.bind(function (a) { return typeof this + typeof a; }), Function.prototype.call.bind(work), Math.max.bind(null, 3), Object.is.bind(null), Object.keys.bind(Object), Function.prototype.call.bind(Function.prototype.call), Function.prototype.apply.bind(Math.min, null)];
const SHORTER = new ArrayBuffer(64, { maxByteLength: 64 }), WORDS = [new Int32Array(16), new Uint32Array(16), new Uint8Array(16), new Int32Array(new ArrayBuffer(80), 8, 16), new Int32Array(SHORTER, 0, 16), new Float64Array(16)];
const noNaN = (x) => { x = Number(x); return x === x ? x : 0; };
// (which of the many NaNs an array of floats has is open, and V8 has one of its own for undefined: other arrays on the same bytes would show that)
const tame = (list) => { for (let i = 0; i < list.length; i++) if (list[i] !== list[i]) list[i] = 1; return list; };
// (the last four may be gone or too short)
const BYTES = new Uint8Array(16), LONGER = new ArrayBuffer(32, { maxByteLength: 64 }), DATAS = [new DataView(new ArrayBuffer(32)), new DataView(new ArrayBuffer(48), 5, 32), new DataView(new SharedArrayBuffer(40), 8), new DataView(new ArrayBuffer(9), 1),
  new DataView(LONGER), new DataView(LONGER, 4), new DataView(LONGER, 3, 16), new DataView(new ArrayBuffer(32))];
structuredClone(DATAS[7].buffer, { transfer: [DATAS[7].buffer] });
const TEXTS = ["", "b", "ab", " ab ", "aab", "abab", "\\u00a0x", "caf\\u00e9", "x".repeat(300) + "ab", "ab" + "y".repeat(100), "\\ttab\\n", "a" + "b".repeat(20)];
const BIGS = [0n, 1n, -1n, 2n ** 63n - 1n, -(2n ** 63n), 2n ** 64n, 12345678901234567890123n];
const MIXED = [1, 2.5, "7", "text", null, undefined, true, 3n, { valueOf() { return 4; } }, [5], NaN], KEYED = [0, "1", "n", Symbol.iterator, null, 1.5];
function work() { let s = "" + (this && this.k); for (let i = 0; i < arguments.length; i++) s += arguments[i]; return s; }
const WORKS = [[1], [1, 2], [], [1, , 3], Array.from({ length: 40 }, (_, i) => i), ["a", 2.5, null], { length: 2, 0: 5, 1: 6 }, [1, 2, 3, 4, 5, 6, 7, 8, 9], 7].map((args, i) => ({ run: [work, work, (...a) => a.length, work, work.bind({ k: 9 }), work, work, Math.max, work][i], k: i, args,
  size: [1, 3, 2, 4, 300, -1, 1.5, 0, 7][i], text: ["abc", "word", "", " x", "y ", "\\u00a0z", "Plain Text", "caf\\u00e9", "ab ab ab"][i], find: ["b", "d", "", "x", "zz", "z", "Text", "\\u00e9", "ab"][i], list: [1, 2, 3, 4, i] })), w0 = WORKS[0];
const SEEN = Array.from({ length: 9 }, (_, i) => seen(i));
// What asynchronous code says, told when the program ends.
const notes = []; let jobs = 0, works = 0, views = 0, unsaid = 0; const turnsOf = [];
// (elements left on these prototypes get in the way of Node's own library as soon as something is written or waits)
function tidy() { for (const o of [Array.prototype, Object.prototype]) for (const k of Object.getOwnPropertyNames(o)) if (/^\\d+$/.test(k)) try { delete o[k]; } catch {} }
globalThis.note = (v) => { if (notes.length < 3000) notes.push(text(v, 0)); }; globalThis.small = small;
globalThis.ticks = async function* (n) { try { for (let i = 0; i < n; i++) { if (i & 1) await i; yield i; } } finally { note("ticks"); } };
// A timer of a millisecond and an immediate that are both under way race each other, and Node itself says one thing or the other. So they never are: those of one kind run
// together, and one of the other kind waits until they are through. (A list by hand, as programs change arrays.)
let lineFirst = null, lineLast = null, lineTimed = false, underWay = 0;
function inLine(timed, value) {
  return new Promise((done) => { const one = { timed, value, done, next: null }; if (lineLast) lineLast.next = one; else lineFirst = one; lineLast = one; moveOn(); });
}
function moveOn() {
  while (lineFirst && (underWay === 0 || lineFirst.timed === lineTimed)) {
    const { timed, value, done } = lineFirst; lineFirst = lineFirst.next; if (!lineFirst) lineLast = null;
    lineTimed = timed; underWay++;
    if (timed) setTimeout(arrive, 1, done, value); else setImmediate(arrive, done, value);
  }
}
function arrive(done, value) { underWay--; done(value); moveOn(); }
globalThis.timed = (value) => inLine(true, value);
const gate = inLine(false, "gate");
process.on('exit', () => { tidy(); for (let i = 0; i < notes.length; i += 20) print(notes.slice(i, i + 20).join(' ')); });
process.on('unhandledRejection', (e) => note(e));
function* gen(n) { for (let i = 0; i < n; i++) yield i * 1.5; }
function drop(ta) { try { structuredClone(ta.buffer, { transfer: [ta.buffer] }); } catch {} }
function text(v, d) {
  if (typeof v === 'number') return Object.is(v, -0) ? '-0' : String(v);
  if (typeof v === 'string') { let h = 0; for (let i = 0; i < v.length; i += i < 200 || i > v.length - 200 ? 1 : 1 + (v.length >> 9)) h = (h * 33 + v.charCodeAt(i)) >>> 0; return JSON.stringify(v.slice(0, 12)) + v.length + ':' + h; }
  if (typeof v === 'bigint') return v + 'n';
  if (typeof v === 'function') return 'function';
  if (typeof v === 'symbol' || v === null || typeof v !== 'object') return String(v);
  if (v instanceof Error) return v.name + (globalThis.bodeOnly ? v.message : '');
  if (d > 2) return '..';
  if (Array.isArray(v) || ArrayBuffer.isView(v)) { let t = '['; for (let i = 0; i < Math.min(v.length, 24); i++) t += (i in v ? text(v[i], d + 1) : 'hole') + ','; return t + v.length + ']'; }
  let t = '{'; for (const k of Object.keys(v)) { let w; try { w = v[k]; } catch (e) { w = e; } t += k + ':' + text(w, d + 1) + ','; } return t + '}';
}
/** An object with all its properties, in order, and what they are. */
function whole(o) {
  if (Object(o) !== o) return text(o, 1);
  let t = Object.isExtensible(o) ? "{" : "{!"; const up = Object.getPrototypeOf(o);
  for (const k of Reflect.ownKeys(o)) { if (k === "stack") continue; const d = Reflect.getOwnPropertyDescriptor(o, k); t += String(k) + (d.writable ? "w" : "") + (d.enumerable ? "e" : "") + (d.configurable ? "c" : "") + (d.get ? "G" : "") + (d.set ? "S" : "") + ":" + ("value" in d ? text(shown(d.value), 1) : "") + ","; }
  return t + "}" + (up === null ? "null" : up === Object.prototype ? "" : Reflect.ownKeys(up).length);
}
/** Its properties, without the objects among the values: in JSON, objects that share others would grow without end. */
function flat(o) { const to = {}; for (const k of Object.keys(o)) { const v = o[k]; to[k] = Object(v) === v ? [k] : typeof v === "bigint" ? 0 : v; } return to; }
/** What may be told of a value without running code of it that never ends. */
function shown(v) { return v instanceof Error ? v.name : typeof v === "function" ? "function" : v; }
/** A text of n units that is not like others. */
const PIECES = {};
function piece(n, k) { k &= 7; let t = PIECES[n * 8 + k] ?? ""; if (!t) { for (let i = 0; i < n; i++) t += String.fromCharCode(97 + (i * (k + 3) + (i >> 4)) % 26); PIECES[n * 8 + k] = t = [t].join(); } return t; }
function log(v) { if (logs++ >= 4000) return; sayOut(text(v, 0)); for (let i = 1; i < arguments.length; i++) sayOut(text(arguments[i], 0)); }
/** The first ones are printed as they are, and of the others a sum: what a pattern found must not be lost because others before it had much to say. */
function sayOut(t) { if (logs <= 400) out.push(t); else for (let i = 0; i < t.length; i++) unsaid = (unsaid * 31 + t.charCodeAt(i)) | 0; }
/** Whether place k has its turn: each one does its work a few times, however often the others come by. */
function turn(k) { return (turnsOf[k] = (turnsOf[k] ?? 0) + 1) <= 10; }
function run(name, f, ...a) {
  out = []; logs = 0; unsaid = 0; calls = 0; closed = 0; fakes = 0;
  let r;
  try { r = text(f(...a), 0); } catch (e) { r = 'throws ' + text(e, 0); }
  print(name + ' ' + out.join(' ') + (unsaid ? ' and ' + unsaid : '') + ' => ' + r);
}
`;

const ARGS = ['1, 2, 3', '1, 2, 3', '5, -3, 100', '0.5, 1, -0', '-1, 2147483647, 7', '1, 2', '"4", null, undefined', 'NaN, 1e300, -7.25', '3, 2, 1', '1000000, 3, 0'];

/** So many functions has a program: six over numbers, lists and calls, two over the properties of objects, three that wait or yield, and one each over copies, over what grows by them, over older and looser code, and over calculations with many values. */
const PLAIN = 8, COPIES = PLAIN + 3, GROWS = COPIES + 1, LOOSE = GROWS + 1, TIGHT = LOOSE + 1, FUNCTIONS = TIGHT + 1;

/** Functions that work on typed arrays they just made, each hot with one kind of them and then with a second one: only that one gets code for which there is no sample of such an array. */
function meetKinds(r) {
  const hard = ['Float16', 'BigInt64', 'BigUint64'], all = [...hard, ...hard, 'Uint8', 'Uint8Clamped', 'Int16', 'Uint32', 'Float32', 'Float64'], many = (from, n) => Array.from({ length: n }, () => r.of(from));
  const texts = ['a.slice().fill(v, 1, 5)', 'a.subarray(1).fill(v)', 'a.slice(1, 5).fill(v, 1)', 'a.slice(0, 3).fill(v)', 'a.subarray(2, 5).fill(v, 0, 2)', '(m => (m.set([v, v], 1), m))(a.slice())', 'a.slice().with(1, v)', 'a.subarray(1).slice(1, 3).fill(v)'];
  return `for (const K of [${many(all, 2 + r.int(2)).map((x) => `${x}Array`).join()}]) for (const text of ${JSON.stringify(many(texts, 2 + r.int(3)))}) {
  const way = new Function('a', 'v', 'return ' + text), a = new K(6);
  for (const v of [${many(['128', '-3', '7', '70000', '5n', '0.5'], 3).join()}]) { const all = new Set(); for (let i = 0; i < ${r.of([1000, 2500, 4000])}; i++) { let t; try { t = way(a, v).join(); } catch (e) { t = e.message; } all.add(t); } print(K.name + ' ' + v + ' ' + text + ': ' + [...all].join(' or ')); }
}
`;
}

/** With --contexts: every now and then, also in the middle of what the program does, a new context or an older one changes built-ins of its own, and some code of it and of the program works with objects of both. */
function shaking(r) {
  const change = () => r.of(['Array.prototype.foo = N', 'Object.prototype.bar = N', 'Object.prototype.bar = N; delete Object.prototype.bar', 'Function.prototype.toString = () => N; Array.toString = 5', 'Array.prototype.map = () => [N]', 'Array.prototype[Symbol.iterator] = function* () { yield N; }',
    'Promise.prototype.then = N', 'Math.max = () => N', 'globalThis.Math = { max: () => N }', 'String.prototype.trim = () => "t" + N', 'Object.setPrototypeOf(Array.prototype, { foo: N, __proto__: Object.prototype })', 'Object.defineProperty(Object.prototype, "bar", { get: () => N, configurable: true })', 'Array.prototype[5] = N']);
  const known = '({ list: [1, 2, 3], o: { a: 1 }, Kin: class { up() { return 1; } }, run: (t) => (0, eval)(t), sees: (o) => [o.a, o.bar, o.foo].join(), counts: (l) => { let n = 0; for (const x of l) n += +x || 1; return n + l.map((v) => v).length + Math.max(1, 2); }, trims: (t) => t.trim() })';
  return `const elders = [], shakes = [${Array.from({ length: 12 }, () => JSON.stringify(change()))}];
let shaken = 0, shakenSum = 0, atShake = false;
const looks = (c, p) => { let t = ''; for (let i = 0; i < 40; i++) t = [c.o.a, c.o.bar, c.list.foo, c.list.map((v) => v + 1).length, new c.Kin().up(), c.list[5], c.sees(p), c.sees(c.o), c.counts([1, 2, 3]), c.counts(c.list), c.trims(' x ')].join(); return t; };
function shake() {
  if (atShake || shaken >= 70) return;
  atShake = true;
  const n = shaken++, what = shakes[n % 12].replaceAll('N', n % 9);
  let t = '';
  try {
    if (n % ${r.of([2, 3, 5])} !== 0 || elders.length < 2) { const c = require('vm').runInNewContext(${JSON.stringify(known)}); if (n % 4) t += looks(c, keep); c.run(what); elders[n % ${r.of([2, 4, 9])}] = c; if (n % 2) t += looks(c, keep); }
    else { const c = elders[n % elders.length]; t += looks(c, keep); ${r.of(['c.run(what);', "if (n & 1) c.run(what); else c.Kin.prototype.up = () => n;", 'Object.setPrototypeOf(c.o, elders[0].o === c.o ? null : elders[0].o); c.run(what);'])} t += looks(c, keep); }
  } catch (e) { t += 'threw ' + (e && e.name); }
  for (let i = 0; i < t.length; i++) shakenSum = shakenSum * 31 + t.charCodeAt(i) | 0;
  atShake = false;
}
process.on('exit', () => { print('contexts ' + shakenSum); });
`;
}

function program(seed, keepOnly) {
  const plain = [...Array(PLAIN).keys(), COPIES, GROWS, LOOSE, TIGHT], kept = (k) => !keepOnly || keepOnly.has(k);
  let text = PRELUDE.replace("'use sloppy';\n", '');
  if (CONTEXTS) text = text.replace('function log(v) {', 'function log(v) { if (logs % 23 === 9) shake();').replace('  let r;\n  try { r = text(f(...a), 0); }', '  shake();\n  let r;\n  try { r = text(f(...a), 0); }') + shaking(new Random(seed ^ 0xeeeee));
  if (VIEWED && !KINDS) text += meetKinds(new Random(seed ^ 0xddddd));
  for (const k of plain) if (kept(k)) text += new (k < 6 ? Maker : k < PLAIN ? ObjectMaker : k === COPIES ? CopyMaker : k === GROWS ? GrowMaker : k === LOOSE ? LooseMaker : TightMaker)(seed, k).make();
  const r = new Random(seed ^ 0x55555), others = new Random(seed ^ 0x33333), grows = new Random(seed ^ 0x77777), looses = new Random(seed ^ 0x99999), tights = new Random(seed ^ 0xbbbbb);
  for (let round = 0; round < 4; round++) for (const k of plain) {
    const from = k < PLAIN ? r : k === COPIES ? others : k === GROWS ? grows : k === LOOSE ? looses : tights, a = from.of(ARGS), b = from.of(ARGS);
    if (kept(k)) text += `run('f${k}', f${k}, ${a});\nrun('f${k}', f${k}, ${b});\n`;
  }
  for (const k of plain) if (!kept(k)) text += `function f${k}() { return ${k}; }\n`;
  const waits = [6, 7, 8].filter((k) => !keepOnly || keepOnly.has(k - 6 + PLAIN));
  if (waits.length) {
    for (const k of [6, 7, 8]) text += waits.includes(k) ? new Waiter(seed, k).make() : `${['async function', 'async function*', 'function*'][k - 6]} w${k}() { return ${k}; }\n`;
    text += WAITING;
  }
  let places = 0;
  // (a script that says the name `eval` may do anything with its variables, so nothing is taken for certain about these: that is so in one of four)
  if (seed % 4) text = text.replaceAll('(0, eval)', 'globalThis.eval');
  // (V8 takes the other elements of a sealed array for configurable after one was made read-only: docs/ARCHITECTURE.md)
  text = text.replace(/Object\.defineProperty\(([^(),]+), (\d), \{ writable: false \}\)/g, 'Object.defineProperty(Object.isSealed($1) && !Object.isFrozen($1) ? [1, 2, 3] : $1, $2, { writable: false })');
  return text.replace(/\bTURN\b/g, () => `turn(${places++})`);
}

// ---------------------------------------------------------------- running

// What Node says when no memory is left for the stack of the thread that watches over the `timeout` of node:vm: it checks only that the thread began.
const NO_THREAD = /node::Watchdog::Watchdog\(.*\n.*Assertion failed: \(0\) == \(rc\)/;

let runs = 0;
/** Runs a program: what it prints, how it ends, and in `why` what kept it from its end, if something did. */
function run(command, argv, mode, time = limit, piped = false) {
  return new Promise((done) => {
    // (to a file: Node loses what an 'exit' listener prints when it cannot be written at once)
    const text = join(dir, `out${runs++}`), fd = openSync(text, 'w+');
    const child = spawn('/bin/sh', ['-c', `ulimit -d ${memory * 1024} && exec "$@"`, 'sh', command, ...argv], { env: { ...process.env, BODE_JIT: JIT && mode !== 'off' ? [mode, JIT].filter(Boolean).join(',') : mode }, stdio: ['ignore', piped ? 'pipe' : fd, 'pipe'] });
    let err = '', out = '', late = false, over = false;
    child.stdout?.setEncoding('utf8').on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    const timer = setTimeout(() => { late = true; child.kill('SIGKILL'); }, time);
    const end = (code, signal, failed) => {
      if (over) return;
      over = true;
      clearTimeout(timer); closeSync(fd);
      if (!piped) out = readFileSync(text, 'utf8');
      rmSync(text);
      const why = failed ?? (late ? 'time' : signal === 'SIGKILL' ? 'killed' : (signal || code) && (/out[ _]of[ _]memory|std::bad_alloc/i.test(err) || NO_THREAD.test(err)) ? 'memory' : undefined);
      done({ out, err, end: signal ?? code, why });
    };
    child.on('error', (e) => end(null, null, e.message));
    child.on('close', (code, signal) => end(code, signal));
  });
}

// What was not compared: seeds by reason. `left`: Node did not finish it either.
const left = {}, lost = {};
const note = (list, why, seed) => { (list[why] ??= []).push(seed); };

/** The first difference between the ways to run a program, or null. */
async function check(text, file, seed, reducing = false) {
  writeFileSync(file, text);
  const modes = ['off', `always,${EVERY}`, `always`, `check:0`], n = modes.length;
  const once = (i, time) => i < n ? run(bode, ['--expose-gc', file], modes[i], time) : run(node, ['--expose-gc', file], '', time);
  // (first, since some programs are too much for anyone)
  const theirs = node ? [await once(n, Math.min(limit, 10000))] : [];
  if (theirs[0]?.why) { if (!reducing) note(theirs[0].why === 'time' || theirs[0].why === 'memory' ? left : lost, `${theirs[0].why}, in Node`, seed); return null; }
  // (a program may set read-only elements on Array.prototype, on which Node's own library fails; bode's ways to run it are then compared with each other)
  if (theirs[0]?.end && theirs[0].err.startsWith('node:')) { if (!reducing) broken++; theirs.pop(); }
  if (theirs[0]?.end && theirs[0].out === '') {
    if (!reducing) { console.log(`Node cannot run ${seed}: ${theirs[0].err.split('\n').find((l) => /Error/.test(l))}`); note(lost, 'Node cannot run it', seed); }
    return null;
  }
  const results = [];
  for (let i = 0; i < n; i += 2) results.push(...await Promise.all([once(i), once(i + 1)]));
  results.push(...theirs);
  const names = [...modes, 'node'];
  if (reducing && results.some((r) => r.why)) return null;
  // the machine may just have been busy or full: once more, one at a time
  for (let i = 0; i < n; i++) if (results[i].why && results[i].why !== 'memory') {
    console.log(`${seed}, ${names[i]}: ${results[i].why === 'time' ? `more than ${limit / 1000} s, once more with five times that` : `${results[i].why}, once more`}`);
    results[i] = await once(i, limit * 5);
  }
  const stuck = results.findIndex((r) => r.why);
  if (stuck >= 0) {
    // (without Node, what no way gets through is not bode's fault for certain)
    const all = !node && results.every((r) => r.why === results[0].why);
    note(all ? left : lost, all ? results[0].why : `${results[stuck].why}, with ${results.flatMap((r, i) => r.why ? [names[i]] : []).join(' and ')}`, seed);
    return null;
  }
  // (a program may set `length` on Uint8Array.prototype. Node then writes that many bytes of a line when its output is a file, and all of it to a pipe)
  const own = results[n];
  if (own && (own.out !== results[0].out || own.end !== results[0].end)) {
    const through = await run(node, ['--expose-gc', file], '', limit * 5, true);
    if (through.out === results[0].out && through.end === results[0].end) { if (!reducing) cut++; results[n] = through; }
  }
  for (let i = 1; i < results.length; i++) {
    const [a, b] = [results[0], results[i]];
    if (a.out === b.out && a.end === b.end) continue;
    const [la, lb] = [a.out.split('\n'), b.out.split('\n')];
    const at = la.findIndex((l, j) => l !== lb[j]);
    let from = 0;
    while (la[at]?.[from] !== undefined && la[at][from] === lb[at]?.[from]) from++;
    from = Math.max(0, from - 30);
    return { kind: names[i], text: `off against ${names[i]}, line ${at + 1}:\n    ${la[at]?.slice(from, from + 130)} (${a.end})\n    ${lb[at]?.slice(from, from + 130)} (${b.end}) ${(/^jit: check: [^]*?\n.*$/m.exec(b.err)?.[0] ?? b.err).slice(0, 700)}` };
  }
  return null;
}

async function test(seed, dir) {
  const file = join(dir, `${seed}.js`);
  let bad = await check(program(seed, only), file, seed);
  if (!bad) { rmSync(file); return true; }
  // which functions are needed for it
  const all = only ? [...only] : Array.from({ length: FUNCTIONS }, (_, k) => k);
  let set = new Set(all);
  for (const k of all) {
    const less = new Set(set);
    less.delete(k);
    if (less.size === 0) break;
    const still = await check(program(seed, less), file, seed, true);
    if (still && still.kind === bad.kind && !still.text.includes('jit: check:') === !bad.text.includes('jit: check:')) { set = less; bad = still; }
  }
  mkdirSync(keep, { recursive: true });
  const kept = join(keep, `${seed}.js`);
  writeFileSync(kept, program(seed, set.size === FUNCTIONS ? undefined : set));
  console.log(`seed ${seed}: ${bad.text}\n    in ${kept}`);
  return false;
}

// (all of it: what a slow reader of a pipe has not taken yet would be lost at the exit)
if (args.includes('--show')) { await new Promise((written) => process.stdout.write(program(first, only), written)); process.exit(0); }
const dir = mkdtempSync(join(tmpdir(), 'jitfuzz-'));
let next = first, bad = 0, broken = 0, cut = 0, done = 0;
const now = new Set();
// (as when the limit of memory of the whole run is reached)
for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(s, () => { console.log(`${s} after ${done} of ${count} programs, during ${[...now].join(', ')}`); rmSync(dir, { recursive: true, force: true }); process.exit(1); });
await Promise.all(Array.from({ length: jobs }, async () => {
  while (next < first + count) {
    const seed = next++;
    now.add(seed);
    if (!await test(seed, dir)) bad++;
    now.delete(seed);
    done++;
  }
}));
rmSync(dir, { recursive: true });
const told = (list, what) => Object.entries(list).map(([why, seeds]) => `, ${seeds.length} ${what} (${why}: ${seeds.join(', ')})`).join('');
console.log(`${count} programs, ${bad} with differences${told(lost, 'LOST')}${told(left, 'left out')}${broken ? `, ${broken} without Node, whose own library failed` : ''}${cut ? `, ${cut} where Node cuts off what it writes to a file` : ''}`);
process.exitCode = bad || Object.keys(lost).length ? 1 : 0;
