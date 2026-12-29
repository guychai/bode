#!/usr/bin/env node
// Random programs of promises: what runs after what, in which async context, and what is told about rejections, with and without the JIT and in Node.
//
//   node tools/promisefuzz.mjs [--seed N] [--count N] [--jobs N] [--bin PATH] [--node PATH | --no-node] [--keep DIR] [--show]
//
// One program in four is a module, which waits at its top level. Each program does the same things for many turns, so that its functions get machine code on the way. With --show the program of --seed is printed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expectSource } from './lint_src.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
for (const a of args) if (a.startsWith('--') && !['--seed', '--count', '--jobs', '--bin', '--node', '--no-node', '--keep', '--show'].includes(a)) throw new Error(`unknown option ${a}`);
const option = (name, or) => (args.includes(name) ? args[args.indexOf(name) + 1] : or);
const first = Number(option('--seed', 1)), count = Number(option('--count', 100)), jobs = Number(option('--jobs', 2));
const bode = path.resolve(option('--bin', path.join(root, 'bode'))), node = args.includes('--no-node') ? undefined : option('--node', process.execPath);

/** Numbers that depend only on the seed. */
class Dice {
  constructor(seed) { this.s = (seed * 2654435761) >>> 0 || 1; for (let i = 0; i < 8; i++) this.next(); }
  next() { this.s ^= this.s << 13; this.s >>>= 0; this.s ^= this.s >>> 17; this.s ^= this.s << 5; this.s >>>= 0; return this.s / 4294967296; }
  int(n) { return Math.floor(this.next() * n); }
  of(list) { return list[this.int(list.length)]; }
  chance(p) { return this.next() < p; }
}

const HEAD = `'use strict';
const { AsyncLocalStorage, createHook, executionAsyncId } = require('node:async_hooks');
const store = new AsyncLocalStorage();
const lines = [];
let line = '', turn = 0;
const show = (v) => (typeof v === 'object' && v !== null ? (v instanceof Error ? v.name + ':' + v.message.slice(0, 40) : v instanceof Promise ? 'promise' : JSON.stringify(v)) : typeof v === 'function' ? 'function' : String(v));
const say = (what, v) => { line += what + '=' + show(v) + '@' + (store.getStore() ?? '-') + ' '; return v; };
process.on('unhandledRejection', (e) => say('unhandled', e));
process.on('rejectionHandled', () => say('handled', 0));
class Point { constructor(x) { this.x = x; } toJSON() { return 'p' + this.x; } }
class Mine extends Promise { then(a, b) { say('mine', 1); return super.then(a, b); } }
const thenable = (v, k) => ({ then(f, g) { say('then', v); if (k === 0) f(v); else if (k === 1) g(v); else if (k === 2) throw v; else { f(v); f(1); throw 2; } } });
const later = (v, how, bad) => new Promise((f, g) => { const go = bad ? g : f; if (how === 0) queueMicrotask(() => go(v)); else if (how === 1) process.nextTick(() => go(v)); else if (how === 2) setImmediate(() => go(v)); else Promise.resolve().then(() => go(v)); });
`;

/** One program. */
class Program {
  constructor(seed) { this.module = seed % 4 === 0; this.r = new Dice(seed); this.names = []; this.n = 0; this.level = 3; }

  value() { return this.r.of(['turn', '1.5', '"s"', 'undefined', 'null', '{ a: turn }', '[turn]', 'new Point(turn)', 'true', '(() => 1)', 'Buffer.from("b")', 'x']); }
  error() { return this.r.of(['new Error("e" + turn % 3)', '"bad"', 'undefined', 'new RangeError("r")', 'new Point(2)']); }
  known() { return this.names.length && this.r.chance(0.7) ? this.r.of(this.names) : this.promise(2); }

  /** An expression whose value is a promise, or something like it. */
  promise(deep = 0) {
    const r = this.r, more = () => (deep > 2 ? 'Promise.resolve(turn)' : this.promise(deep + 1));
    return r.of([
      () => `Promise.resolve(${this.value()})`, () => `Promise.resolve(${this.value()})`, () => `Promise.reject(${this.error()})`, () => `new Promise((f, g) => { f(${this.value()}); g(1); })`,
      () => `new Promise(() => { throw ${this.error()}; })`, () => `later(${this.value()}, ${r.int(4)}, false)`, () => `later(${this.value()}, ${r.int(4)}, false)`, () => `later(${this.error()}, ${r.int(4)}, true)`,
      () => `Promise.resolve(thenable(${this.value()}, ${r.int(4)}))`, () => `new Promise((f) => f(${more()}))`, () => `later(${more()}, ${r.int(4)}, false)`, () => this.job(this.value(), 0),
      () => this.job(more(), 0), () => `${more()}.then(${this.handler(deep)}${r.chance(0.3) ? `, ${this.handler(deep)}` : ''})`, () => `${more()}.catch(${this.handler(deep)})`, () => `${more()}.finally(${this.handler(deep)})`,
      () => `Promise.${r.of(['all', 'allSettled', 'any', 'race'])}([${Array.from({ length: r.int(5) }, () => r.of([() => this.value(), more, more])()).join(', ')}])`, () => `Mine.resolve(${this.value()})`,
      () => `store.run(${r.int(9)}, () => ${more()})`, () => `Promise.try(${this.handler(deep)}, turn)`, () => `new Promise((f, g) => { ${more()}.then(f${r.chance(0.5) ? ', g' : ''}); })`, () => `Promise.resolve(Object.create({ get then() { say("get", 1); return ${r.of(['undefined', '1', '(f) => f(3)'])}; } }))`,
    ])();
  }

  /** A call of an async function: of those before it only, or there would be no end. */
  job(x, d) { const k = this.r.int(3); return k < this.level ? `job${k}(${x}, ${d})` : `Promise.resolve(${x})`; }

  handler(deep = 0) {
    const r = this.r, k = ++this.n;
    if (r.chance(0.1)) return r.of(['undefined', 'null', '1', 'String', 'Array.isArray', '{}', 'say.bind(null, "bound")']);
    const end = r.of([() => '', () => `return ${this.value()};`, () => `return ${this.value()};`, () => 'return v;', () => `throw ${this.error()};`, () => `return ${deep > 2 ? 'Promise.resolve(1)' : this.promise(deep + 1)};`, () => `return thenable(${this.value()}, ${r.int(4)});`, () => 'if (turn % 5 === 3) throw new Error("some"); return turn;'])();
    const more = r.chance(0.2) ? r.of([() => `queueMicrotask(() => say("m${k}", 0));`, () => `process.nextTick(() => say("t${k}", 0));`, () => `store.enterWith(${r.int(9)});`, () => (this.names.length ? `if (${r.of(this.names)}) ${r.of(this.names)}.then(${deep > 1 ? 'undefined' : this.handler(deep + 1)});` : '')])() : '';
    return `${r.of(['', '', '', 'async '])}(v) => { say("h${k}", v); ${more} ${end} }`;
  }

  step() {
    const r = this.r;
    return r.of([
      () => { const p = `p${this.names.length}`, text = `${p} = ${this.promise()};`; this.names.push(p); return text; },
      () => { const p = `p${this.names.length}`, text = `${p} = ${this.promise()};`; this.names.push(p); return text; },
      () => `${this.known()}.then(${this.handler()}, ${this.handler()});`, () => `${this.known()}.then(${this.handler()});`, () => `${this.known()}.catch(${this.handler()});`, () => `${this.known()}.finally(${this.handler()});`,
      () => `${this.job(this.known(), 1)}.then(${this.handler()}, ${this.handler()});`, () => `queueMicrotask(() => say("q${++this.n}", 0));`, () => `process.nextTick(() => say("n${++this.n}", 0));`,
      () => `store.run(${r.int(9)}, () => ${this.known()}.then(${this.handler()}, ${this.handler()}));`,
    ])();
  }

  /** The body of an async function. */
  body(k) {
    const r = this.r;
    this.level = k;
    const wait = () => r.of([() => 'await x', () => 'await x', () => `await ${this.value()}`, () => `await ${this.promise(2)}`, () => (k > 0 ? `await job${k - 1}(x, d + 1)` : 'await null'), () => `await thenable(turn, ${r.int(4)})`, () => `(await Promise.all([x, ${this.promise(2)}])).length`])();
    const one = () => r.of([
      () => `say("a${++this.n}", ${wait()});`, () => `s = ${wait()};`, () => `try { say("b${++this.n}", ${wait()}); } catch (e) { say("c${++this.n}", e); }`, () => `try { ${wait()}; } finally { say("f${++this.n}", s); }`,
      () => `for (let i = 0; i < ${1 + r.int(3)}; i++) { say("l${++this.n}", ${wait()}); }`, () => `if (turn % ${2 + r.int(4)} === 1) ${r.of(['return s;', 'throw s;', 'return x;', 'throw new Error("j");'])}`,
      () => `try { return ${wait()}; } catch (e) { s = e; }`, () => `store.enterWith(${r.int(9)});`, () => `for await (const y of [1, x]) { say("y${++this.n}", y); }`,
    ])();
    return `let s = d; say("j${k}", x); ${Array.from({ length: 1 + r.int(4) }, one).join(' ')} return ${r.of(['s', 'x', 'd', this.value()])};`;
  }

  make() {
    const r = this.r;
    const functions = [0, 1, 2].map((k) => `async function job${k}(x, d) { ${this.body(k)} }`);
    this.level = 3;
    const steps = Array.from({ length: 4 + r.int(9) }, () => this.step());
    const turns = r.of([40, 120, 300]), odd = r.int(6), at = 1 + r.int(turns);
    // something happens on the way that machine code did not count on
    const change = [
      '', '', '', `if (turn === ${at}) { const then = Promise.prototype.then; let n = 0; Promise.prototype.then = function(a, b) { if (n++ < 50) say("own", 1); return then.call(this, a, b); }; }`,
      `if (turn === ${at}) { let n = 0; hook = createHook({ init(id, type) { if (type === "PROMISE" && n++ < 200) line += "i"; }, before() { line += "<"; }, after() { line += ">"; } }).enable(); } if (turn === ${at + 5}) hook.disable();`,
      `if (turn === ${at}) Object.prototype.then = undefined; if (turn === ${at + 3}) delete Object.prototype.then;`,
    ][this.module && odd === 4 ? 0 : odd];
    const go = `let hook;\n${functions.join('\n')}\nfunction go(x) {\n  let ${this.names.length ? this.names.join(', ') : 'none'};\n  ${steps.join('\n  ')}\n}\n`;
    if (this.module) {
      return `${HEAD.replace(/const (.*) = require\((.*)\);/, 'import $1 from $2;')}${go}while (turn++ < ${turns}) {
  ${change}
  go([turn, 'x', { b: 1 }, Promise.resolve(turn)][turn % 4]);
  await new Promise((f) => setImmediate(() => setImmediate(() => setImmediate(f))));
  ${r.of(['', 'await turn;', 'try { await job0(turn, 0); } catch (e) { say("top", e); }', 'await Promise.allSettled([job1(turn, 0), job2(turn, 1)]);'])}
  if (line) { lines.push(turn + ': ' + line); line = ''; }
}
console.log(lines.join('\\n'));
process.removeAllListeners();\n`;
    }
    return `${HEAD}${go}(function next() {
  if (line) { lines.push(turn + ': ' + line); line = ''; }
  if (turn++ >= ${turns}) { process.removeAllListeners(); require('node:fs').writeFileSync(1, lines.join('\\n') + '\\n'); process.exit(0); }
  ${change}
  go([turn, 'x', { b: 1 }, Promise.resolve(turn)][turn % 4]);
  setImmediate(() => setImmediate(() => setImmediate(next)));
})();\n`;
  }
}

/** What a program that died says, without the lines that show the library's own source: each has its own there. The error itself stays. */
const own = (text) => text.replace(/^node:internal\/.*:\d+\n.*\n *\^+\n/gm, '').replace(/^ {4}at .*node:internal\/.*$/gm, '').replace(/\n+/g, '\n');

/**
 * Runs a file: what it says and how it ends. What it says goes to a file: a program that dies loses in Node what a pipe has not taken yet, which is all after the
 * first 64 KB or so.
 */
const run = (bin, file, env) => new Promise((done) => {
  const to = `${file}.out`, fd = fs.openSync(to, 'a');
  const child = spawn(bin, [file], { env: { ...process.env, ...env }, stdio: ['ignore', fd, fd] });
  fs.closeSync(fd);
  const timer = setTimeout(() => child.kill('SIGKILL'), 20000);
  child.on('close', (code, signal) => {
    clearTimeout(timer);
    const out = fs.readFileSync(to, 'utf8');
    fs.rmSync(to);
    done(`${code ? own(out) : out}\nend ${signal ?? code}`);
  });
});

/** The first line in which two texts differ. */
const differ = (a, b) => {
  const [x, y] = [a.split('\n'), b.split('\n')], i = x.findIndex((l, k) => l !== y[k]);
  if (i < 0) return '';
  const p = x[i], q = y[i] ?? '';
  let k = 0;
  while (k < p.length && p[k] === q[k]) k++;
  k = Math.max(0, p.lastIndexOf(' ', k - 1) - 60);
  return `  line ${i + 1}\n    ${p.slice(k, k + 240)}\n    ${q.slice(k, k + 240)}`;
};

const MODES = [['always', { BODE_JIT: 'always' }], ['check', { BODE_JIT: 'always,check' }], ['jit', {}], ['off', { BODE_JIT: 'off' }]];
if (args.includes('--show')) { console.log(new Program(first).make()); process.exit(0); }
if (fs.existsSync(bode) && bode.startsWith(root)) expectSource();
const dir = option('--keep', fs.mkdtempSync(path.join(os.tmpdir(), 'promisefuzz-')));
fs.mkdirSync(dir, { recursive: true });
let next = first, bad = 0;
await Promise.all(Array.from({ length: jobs }, async () => {
  while (next < first + count) {
    const seed = next++, program = new Program(seed), file = path.join(dir, `p${seed}.${program.module ? 'mjs' : 'js'}`);
    fs.writeFileSync(file, program.make());
    const results = [];
    if (node) results.push(['node', await run(node, file, {})]);
    for (const [name, env] of MODES) results.push([name, await run(bode, file, env)]);
    const odd = results.slice(1).filter(([, text]) => text !== results[0][1]);
    if (odd.length) { bad++; console.log(`seed ${seed}: ${odd.map(([n]) => n).join(', ')} not as ${results[0][0]}\n${differ(results[0][1], odd[0][1])}`); } else fs.rmSync(file);
  }
}));
if (!args.includes('--keep') && !bad) fs.rmSync(dir, { recursive: true });
console.log(`${count} programs, ${bad} with a difference${bad ? `, in ${dir}` : ''}`);
process.exit(bad ? 1 : 0);
