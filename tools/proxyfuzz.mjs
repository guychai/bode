#!/usr/bin/env node
// Differential fuzzing of proxies: random targets, handlers and accesses, which change while machine code is at work. Each program must print the same with
// machine code in several ways, without it, and in Node.
//
//   node tools/proxyfuzz.mjs [--seed N] [--count N] [--jobs N] [--bin PATH] [--node PATH] [--keep DIR] [--gc MODE] [--show]
//
// A program calls a few functions with accesses in them over and over, mostly with the same proxies. Now and then a trap is replaced, taken away, or put on a
// prototype of the handler, a target is frozen or gets a property that has to stay, a proxy is revoked; traps do such things themselves as well.
// --gc sets BODE_GC for all ways, for example `dead,2000`. Those that end in Node but not in bode are lost, and named by their seeds: they count as failures.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expectJit } from './jit_check.mjs';
import { expectSource } from './lint_src.mjs';

const root = path.resolve(import.meta.dirname, '..'), args = process.argv.slice(2);
const option = (name, value) => { const i = args.indexOf(name); return i < 0 ? value : args[i + 1]; };
const first = Number(option('--seed', 1)), count = Number(option('--count', 100)), jobs = Number(option('--jobs', 2)), bode = path.resolve(option('--bin', path.join(root, 'bode'))), node = option('--node', process.execPath), gc = option('--gc', '');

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

const HEAD = `const lines = [], SYM = Symbol('sym'), proxies = [], handlers = [], targets = [], revokes = [];
let line = '', turn = 0, quiet = 0;
const name = (v) => { const p = proxies.indexOf(v); if (p >= 0) return 'P' + p; const t = targets.indexOf(v); if (t >= 0) return 'T' + t; const h = handlers.indexOf(v); return h >= 0 ? 'H' + h : ''; };
const show = (v) => (v === null ? 'null' : typeof v === 'object' || typeof v === 'function' ? name(v) || (typeof v === 'function' ? 'fn' : 'obj') : typeof v === 'symbol' ? String(v) : typeof v === 'string' ? JSON.stringify(v) : Object.is(v, -0) ? '-0' : typeof v === 'bigint' ? v + 'n' : String(v));
const say = (what, ...v) => { if (line.length < 4000) line += ' ' + what + ':' + v.map(show).join(','); };
const wrong = (e) => { say('!', e instanceof Error ? e.name + ' ' + e.message : e); };
class Plain { constructor(a) { this.a = a; this.b = 2; } get sum() { return say('sum', this), this.a; } set put(v) { say('put', this, v); this.b = v; } method(x) { return say('method', this), x; } }
class Private { #x = 7; a = 1; static has(o) { return #x in o; } read() { return this.#x; } }
const KEYS = ['a', 'b', 'zz', 'length', 'sum', 'put', '0', '1', 'x', 'fixed'];
const textual = { toString() { say('toString'); return 'a'; } };
`;

class Program {
  // (in some programs the proxies mostly stand for functions, and are called)
  constructor(seed) { this.r = new Random(seed); this.calls = this.r.chance(0.35); }
  key() { return this.r.of(["'a'", "'a'", "'b'", "'zz'", "'length'", "'sum'", "'0'", "'fixed'", 'SYM', '0', '1', '-0', '1.5', '7', 'key', 'key', 'i % 3', 'textual', 'Symbol.toStringTag', 'null', 'KEYS[i % KEYS.length]', "'a' + (i & 1)"]); }
  dot() { return this.r.of(['a', 'a', 'a', 'b', 'zz', 'length', 'sum', 'fixed', 'x', 'put']); }
  value() { return this.r.of(['i', 'v', '1.5', "'text'", 'undefined', 'null', 'p', '{ i }', '-0', '2n', "'t' + i", '1', 'NaN']); }
  target() {
    if (this.calls && this.r.chance(0.85)) {
      return this.r.of([
        "function near(x, y) { say('t', this, x, y, arguments.length); return x; }", "function near(x, y) { 'use strict'; say('t', this, x, y); return this; }", '(x, y) => x', "(...all) => { say('t', ...all); return all.length; }", '((x) => x + 1)', "({ method(x) { return say('t', this), x; } }).method",
        "(function (x) { return say('t', this, x), 1; }).bind(3, 4)", 'Math.max', 'String', 'class A { static a = 1; constructor(x) { this.x = x; } }', "function* steps(x) { yield x; }", "async (x) => { say('t', x); }", "(x) => { if (turn % 40 === 39) throw new Error('from the target'); return x; }", 'Array.prototype.slice', '(function () { return arguments; })',
      ]);
    }
    return this.r.of([
      '{ a: 1, b: 2 }', '{ a: 1, b: 2 }', '{ a: 1, b: 2, x: 3, y: 4, z: 5, w: 6 }', 'new Plain(3)', 'new Plain(4)', 'new Private()', '[1, 2, 3]', '[1, , 3]', '[]', 'Object.freeze({ a: 1, b: { c: 1 } })', 'Object.freeze([4, 5])', 'Object.seal({ a: 1 })',
      'Object.preventExtensions({ b: 1 })', 'Object.create(null, { a: { value: 1, configurable: true, writable: true } })', "Object.defineProperty({ a: 1 }, 'fixed', { value: 9 })", "Object.defineProperty({ b: 1 }, 'a', { get() { return say('ga', this), 5; }, configurable: true })",
      "Object.defineProperty({ b: 1 }, 'a', { set(v) { say('sa', this, v); } })", 'function a(x, y) {}', 'class A { static a = 1 }', 'new Map([[1, 2]])', 'new Uint8Array(4)', 'new Date(0)', "new String('abc')", '(() => { const o = {}; for (let i = 0; i < 40; i++) o["k" + i] = i; o.a = 1; delete o.k3; return o; })()',
      "Object.create({ a: 'up', get sum() { return say('sum', this), 1; } })", '(function () { return arguments; })(1, 2)', "Object.create(Object.freeze({ a: 'up' }))",
    ]);
  }
  /** What a trap does besides, seldom. */
  aside(h) {
    const r = this.r;
    if (r.chance(0.72)) return '';
    const when = `if (turn === ${r.int(120)})`;
    return r.of([
      () => `${when} throw new Error('thrown');`, () => `${when} throw 'text';`, () => `${when} handlers[${h}].${r.of(['get', 'set', 'has'])} = undefined;`, () => `${when} delete handlers[${h}].${r.of(['get', 'set', 'has'])};`,
      () => `${when} try { Object.defineProperty(t, k, { value: 'fixed', configurable: false, writable: false }); } catch (e) { wrong(e); }`, () => `${when} try { Object.freeze(t); } catch (e) { wrong(e); }`, () => `${when} revokes.forEach((f) => f());`,
      () => `${when} try { Object.defineProperty(t, k, { set: undefined, get: undefined, configurable: false }); } catch (e) { wrong(e); }`, () => `${when} try { Object.preventExtensions(t); } catch (e) { wrong(e); }`, () => 'if (turn % 50 === 0) say("this", this);',
      () => `${when} handlers[${h}].get = (t, k) => 'other';`, () => `${when} { const all = []; for (let j = 0; j < 3000; j++) all.push({ j }); }`,
    ])();
  }
  trap(kind, h) {
    const r = this.r, log = r.chance(0.5) ? `say('${kind}', k${kind === 'set' ? ', v' : ''}${kind !== 'has' && r.chance(0.5) ? ', r' : ''});` : '';
    if (kind === 'apply') {
      const e = r.of(['t(...l)', 'Reflect.apply(t, self, l)', 'Reflect.apply(t, self, l)', 'Reflect.apply(...arguments)', 't.apply(self, l)', 'l', 'l.length', 'self', 'l[0]', 't(l[0], l[1])', '(l.push(7), l[1] = 8, t(...l))', 't.call(this, ...l)', '[l, self]', 'l.map((x) => x)', 'undefined']);
      const text = r.chance(0.5) ? "say('apply', self, l.length, ...l);" : '', rest = this.aside(h).replaceAll('(t, k, {', "(t, 'a', {");
      return !e.includes('arguments') && !e.includes('this') && r.chance(0.4) ? `(t, self, l) => { ${text} ${rest} return ${e}; }` : `function (t, self, l) { ${text} ${rest} return ${e}; }`;
    }
    const list = kind === 'has' ? '(t, k)' : kind === 'get' ? '(t, k, r)' : '(t, k, v, r)';
    const end = {
      get: ['t[k]', 't[k]', 't[k]', 'Reflect.get(t, k, r)', 'Reflect.get(t, k, r)', 'Reflect.get(t, k)', 'Reflect.get(...arguments)', '5', 'k', 'undefined', "k === 'a' ? 1 : t[k]", 'typeof t[k] === "function" ? t[k].bind(t) : t[k]', '({ k })'],
      set: ['(t[k] = v, true)', '(t[k] = v, true)', 'Reflect.set(t, k, v, r)', 'Reflect.set(t, k, v, r)', 'Reflect.set(t, k, v)', 'true', 'false', "''", "'yes'", 'undefined', 'Reflect.set(...arguments)', 'turn % 9 > 0'],
      has: ['k in t', 'k in t', 'Reflect.has(t, k)', 'true', 'false', "k === 'a'", "''", '{}', 'turn % 9 > 0'],
    }[kind];
    const e = r.of(end), arrow = !e.includes('arguments') && r.chance(0.4);
    return arrow ? `${list} => { ${log} ${this.aside(h)} return ${e}; }` : `function ${list} { ${log} ${this.aside(h)} return ${e}; }`;
  }
  handler(h) {
    const r = this.r, traps = this.calls ? ['get', 'set', 'has', 'apply'].filter((k) => r.chance(k === 'apply' ? 0.75 : 0.2)) : ['get', 'set', 'has'].filter(() => r.chance(0.6));
    const more = this.calls && r.chance(0.12) ? r.of(['apply: undefined', 'apply: null', 'apply: 5', "get apply() { say('trap'); return (t, self, l) => l.length; }", 'apply: Reflect.apply', 'apply: ((x, t, self, l) => l[0]).bind(null, 1)', "construct(t, l) { say('new', ...l); return { l }; }"]) : r.chance(0.12) ? r.of(["getOwnPropertyDescriptor(t, k) { say('gopd', k); return Reflect.getOwnPropertyDescriptor(t, k); }", "defineProperty(t, k, d) { say('define', k); return Reflect.defineProperty(t, k, d); }", 'get: undefined', 'get: null', 'set: null', 'get: 5', 'has: undefined',
      "get get() { say('trap'); return (t, k) => t[k]; }", 'get: Reflect.get', 'has: Reflect.has', 'get: ((x, t, k) => t[k]).bind(null, 1)']) : '';
    const body = traps.map((k) => `${k}: ${this.trap(k, h)}`);
    if (more) body.push(more);
    const all = `{ ${body.join(', ')} }`;
    if (r.chance(0.12)) return `Object.create(${all})`;
    if (r.chance(0.12)) return `new (class { ${traps.map((k) => { const f = this.trap(k, h); const g = f.startsWith('function') ? f.slice(9) : `${f.slice(0, f.indexOf(' =>'))} ${f.slice(f.indexOf('{'))}`; return `${k}${g}`; }).join(' ')} })()`;
    if (r.chance(0.06) && h > 0) return `new Proxy(${all}, handlers[${r.int(h)}])`;
    return all;
  }
  access() {
    const r = this.r, p = r.of(['p', 'p', 'p', 'p', 'q']);
    if (this.calls && r.chance(0.75)) {
      return r.of([
        () => `say('c', ${p}(i, ${this.value()}));`, () => `say('c', ${p}(i, ${this.value()}));`, () => `${p}(i);`, () => `say('c', ${p}());`, () => `say('c', ${p}(i, 2, 3, 4));`, () => `say('c', ${p}(i, 2, 3, 4, 5));`, () => `say('c', ${p}(...[i, ${this.value()}]));`,
        () => `say('c', holder.m(i));`, () => `holder.m = ${p}; say('c', holder.m(i, v));`, () => `say('c', ${p}.call(${this.value()}, i));`, () => `say('c', ${p}.apply(q, [i, 1]));`, () => `say('c', Reflect.apply(${p}, holder, [i]));`, () => `say('c', ...[i, 2].map(${p}));`,
        () => `say('c', typeof new ${p}(i));`, () => `say('c', ${p}?.(i));`, () => `{ const l = ${p}(i, v); if (Array.isArray(l)) say('l', l.length, ...l, Object.getPrototypeOf(l) === Array.prototype); }`, () => `for (let j = 0; j < 3; j++) n += ${p}(j) === j ? 1 : 2;`, () => `return ${p}(i, n);`,
        () => `say('c', \`${'$'}{typeof ${p}(i)}\`);`, () => `say('c', ${p}\`text\`?.length);`,
      ])();
    }
    return r.of([
      () => `say('r', ${p}.${this.dot()});`, () => `say('r', ${p}.${this.dot()});`, () => `say('r', ${p}[${this.key()}]);`, () => `say('r', ${p}[${this.key()}]);`, () => `n += ${p}.a === 1 ? 1 : 0;`,
      () => `${p}.${this.dot()} = ${this.value()};`, () => `${p}[${this.key()}] = ${this.value()};`, () => `say('s', ${p}.${this.dot()} = ${this.value()});`, () => `say('s', ${p}[${this.key()}] = ${this.value()});`,
      () => `say('h', ${this.key()} in ${p});`, () => `if (${this.key()} in ${p}) n++;`, () => `say('m', ${p}.method(i));`, () => `say('m', ${p}.method?.(i));`, () => `${p}.a += 1;`, () => `${p}.b++;`, () => `say('g', Reflect.get(${p}, ${this.key()}, ${r.of(['p', 'q', '{}'])}));`,
      () => `say('w', Reflect.set(${p}, ${this.key()}, i, ${r.of(['p', 'q', '{}'])}));`, () => `const { a${++this.n}: x${this.n} = 3, a: y${this.n} } = ${p}; say('d', x${this.n}, y${this.n});`, () => `for (let j = 0; j < 3; j++) n += ${p}[j] === undefined ? 1 : 2;`, () => `say('u', under.a, 'b' in under); under.c = i;`,
      () => `say('hr', Reflect.has(${p}, ${this.key()}));`, () => `delete ${p}.zz;`, () => `say('o', Object.hasOwn(${p}, 'a'));`, () => `say('pr', Private.has(${p}));`, () => `{ const near = ${p}.a, far = ${p}.b; say('n', near, far, n); }`,
    ])();
  }
  make() {
    const r = this.r;
    this.n = 0;
    const T = 2 + r.int(3), H = 2 + r.int(3), P = 3 + r.int(4), F = 2 + r.int(3), turns = r.of([60, 150, 300]);
    const text = [r.chance(0.5) ? "'use strict';\n" : '', HEAD];
    for (let i = 0; i < T; i++) text.push(`targets.push(${this.target()});\n`);
    for (let i = 0; i < H; i++) text.push(`handlers.push(${this.handler(i)});\n`);
    for (let i = 0; i < P; i++) {
      const t = i > 0 && r.chance(0.25) ? `proxies[${r.int(i)}]` : `targets[${r.int(T)}]`, h = `handlers[${r.int(H)}]`;
      text.push(r.chance(0.2) ? `{ const { proxy, revoke } = Proxy.revocable(${t}, ${h}); proxies.push(proxy); revokes.push(revoke); }\n` : `proxies.push(new Proxy(${t}, ${h}));\n`);
    }
    if (this.calls) text.push(`const holder = { m: proxies[0] };\n`);
    text.push(`const under = Object.create(proxies[${r.int(P)}]);\n`);
    for (let i = 0; i < F; i++) {
      const own = r.chance(0.3) ? '"use strict"; ' : '', kind = r.of(['', '', '', '', 'async ', 'function*']);
      const all = Array.from({ length: 1 + r.int(4) }, () => (r.chance(0.6) ? `try { ${this.access()} } catch (e) { wrong(e); }` : this.access()));
      const wait = kind === 'async ' ? ' say("aw", await p.a);' : kind ? ' say("y", yield p.a);' : '';
      text.push(`${kind === 'function*' ? 'function*' : `${kind}function`} f${i}(p, q, i, key, v) { ${own}let n = 0; ${all.join(' ')}${wait} return n; }\n`);
      text.push(`const go${i} = (...all) => ${kind === 'function*' ? `{ const g = f${i}(...all); g.next(); return g.next(3).value; }` : kind ? `f${i}(...all).then((n) => say('then', n), wrong)` : `f${i}(...all)`};\n`);
    }
    const odd = (h) => (this.calls && r.chance(0.6) ? r.of([
      `delete handlers[${h}].apply`, `handlers[${h}].apply = ${this.trap('apply', h)}`, `handlers[${h}].apply = ${this.trap('apply', h)}`, `Object.setPrototypeOf(handlers[${h}], { apply: ${this.trap('apply', h)} })`, "Object.prototype.apply = (t, self, l) => 'from above'", 'delete Object.prototype.apply',
      `handlers[${h}].apply = null`, 'revokes.forEach((f) => f())', `proxies[${r.int(P)}] = proxies[${r.int(P)}]`, `Object.defineProperty(handlers[${h}], 'apply', { get() { return (t, self, l) => l.length; }, configurable: true })`, "Object.defineProperty(Array.prototype, '1', { get() { return 'hole'; }, configurable: true })", 'delete Array.prototype[1]',
    ]) : r.of([
      `delete handlers[${h}].get`, `handlers[${h}].get = ${this.trap('get', h)}`, `handlers[${h}].set = ${this.trap('set', h)}`, `handlers[${h}].has = ${this.trap('has', h)}`, `Object.setPrototypeOf(handlers[${h}], { get: ${this.trap('get', h)} })`,
      "Object.prototype.get = (t, k) => 'from above'", 'delete Object.prototype.get', "Object.prototype.has = () => true", 'delete Object.prototype.has', "Object.prototype.a = 'far up'", 'delete Object.prototype.a', "Object.prototype.defineProperty = (t, k, d) => (say('up', k), Reflect.defineProperty(t, k, d))", 'delete Object.prototype.defineProperty',
      `Object.freeze(targets[${r.int(T)}])`, `Object.defineProperty(targets[${r.int(T)}], 'a', { value: 'stays', configurable: false, writable: false })`, `targets[${r.int(T)}].a = 'new'`, `delete targets[${r.int(T)}].a`, `Object.setPrototypeOf(targets[${r.int(T)}], new Plain(8))`,
      `handlers[${h}].get = undefined`, `handlers[${h}].set = null`, 'revokes.forEach((f) => f())', `proxies[${r.int(P)}] = proxies[${r.int(P)}]`, `Object.defineProperty(handlers[${h}], 'get', { get() { return (t, k) => k; }, configurable: true })`,
    ]));
    const events = Array.from({ length: r.int(5) }, () => `if (turn === ${r.int(turns)}) try { ${odd(r.int(H))}; } catch (e) { wrong(e); }`);
    if (r.chance(0.6)) {
      // for a few rounds a trap is something else than a function of the program
      const from = turns / 3 + r.int(turns / 2), trap = this.calls ? 'apply' : r.of(['get', 'set', 'has']), what = r.of(['{}', '[]', '5', 'class K {}', 'Math.max', '((...a) => a.length).bind(null)', 'new Proxy((...a) => a.length, {})', 'new Proxy({}, {})']);
      events.push(`if (turn === ${from}) try { globalThis.changed = handlers.find((h) => typeof h.${trap} === 'function') ?? handlers[0]; globalThis.was = changed.${trap}; changed.${trap} = ${what}; } catch (e) { wrong(e); }`,
        `if (turn === ${from + 3}) try { changed.${trap} = was; } catch (e) { wrong(e); }`);
    }
    const calls = [];
    for (let i = 0; i < F; i++) {
      const p = r.int(P), other = r.chance(0.4) ? `turn > ${r.int(turns)} ? ${r.int(P)} : ${p}` : r.chance(0.3) ? `turn % ${P}` : `${p}`;
      const q = r.chance(0.3) ? `targets[${r.int(T)}]` : `proxies[${r.int(P)}]`;
      calls.push(`for (let j = 0; j < 4; j++) try { say('f${i}', go${i}(proxies[${other}], ${q}, turn * 4 + j, KEYS[(turn >> 3) % KEYS.length], j)); } catch (e) { wrong(e); }`);
    }
    text.push(`(function next() {
  if (line) { lines.push(turn + ':' + line); line = ''; }
  if (turn++ >= ${turns}) { require('node:fs').writeFileSync(1, lines.join('\\n') + '\\n'); return; }
  ${events.join('\n  ')}
  ${calls.join('\n  ')}
  setImmediate(next);
})();\n`);
    return text.join('');
  }
}

const run = (bin, file, env) => new Promise((done) => {
  const to = `${file}.out`, fd = fs.openSync(to, 'w');
  const child = spawn(bin, [file], { env: { ...process.env, ...env }, stdio: ['ignore', fd, fd] });
  fs.closeSync(fd);
  let late = false;
  const timer = setTimeout(() => { late = true; child.kill('SIGKILL'); }, 30000);
  child.on('close', (code, signal) => {
    clearTimeout(timer);
    // (a program that dies of an error shows places in Node's library, whose lines are not ours)
    const out = fs.readFileSync(to, 'utf8').replace(/\((node:[\w\/]+):\d+:\d+\)$/gm, '($1)');
    fs.rmSync(to);
    done({ out: `${out}end ${signal ?? code}\n`, lost: late || signal !== null });
  });
});

const differ = (a, b) => {
  const [x, y] = [a.split('\n'), b.split('\n')], i = x.findIndex((l, k) => l !== y[k]);
  if (i < 0) return '  one is longer';
  const p = x[i], q = y[i] ?? '';
  let k = 0;
  while (k < p.length && p[k] === q[k]) k++;
  k = Math.max(0, k - 80);
  return `  line ${i + 1}\n    ${p.slice(0, 8)} … ${p.slice(k, k + 260)}\n    ${q.slice(0, 8)} … ${q.slice(k, k + 260)}`;
};

const MODES = [['always', { BODE_JIT: 'always' }], ['check', { BODE_JIT: 'always,check' }], ['twinless', { BODE_JIT: 'always,twinless,small' }], ['jit', {}], ['off', { BODE_JIT: 'off' }]];
if (args.includes('--show')) { console.log(new Program(first).make()); process.exit(0); }
if (fs.existsSync(bode) && bode.startsWith(root)) expectSource();
expectJit(bode);
const dir = option('--keep', fs.mkdtempSync(path.join(os.tmpdir(), 'proxyfuzz-')));
fs.mkdirSync(dir, { recursive: true });
let next = first, bad = 0;
const left = [], lost = [];
await Promise.all(Array.from({ length: jobs }, async () => {
  while (next < first + count) {
    const seed = next++, file = path.join(dir, `p${seed}.js`);
    fs.writeFileSync(file, new Program(seed).make());
    const right = await run(node, file, {});
    if (right.lost) { left.push(seed); fs.rmSync(file); continue; }
    const odd = [];
    for (const [name, env] of MODES) {
      const r = await run(bode, file, gc ? { ...env, BODE_GC: gc } : env);
      if (r.lost) lost.push(`${seed} (${name})`);
      if (r.out !== right.out) odd.push([name, r.out]);
    }
    if (odd.length) { bad++; console.log(`seed ${seed}: ${odd.map(([n]) => n).join(', ')} not as Node\n${differ(right.out, odd[0][1])}`); } else fs.rmSync(file);
  }
}));
if (!args.includes('--keep') && !bad) fs.rmSync(dir, { recursive: true });
if (left.length) console.log(`left out, as Node did not finish them: ${left.join(', ')}`);
if (lost.length) console.log(`LOST: ${lost.join(', ')}`);
console.log(`${count} programs, ${bad} with a difference${bad ? `, in ${dir}` : ''}`);
process.exit(bad || lost.length ? 1 : 0);
