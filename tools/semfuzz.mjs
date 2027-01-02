#!/usr/bin/env node
// Random small programs of the parts of the language that have the most rules, against Node: generators that are told to return or throw at every place, iterators that break
// their protocol, the helpers of iterators, classes with all their members, and the scopes of `with` and sloppy eval.
//
//   node tools/semfuzz.mjs [--seed N] [--count N] [--cases N] [--kinds gen,iter,class,scope] [--jobs N] [--bin PATH] [--node PATH] [--show N] [--no-shrink] [--case SEED:N] [--ends]
//
// Each of `count` programs has `cases` cases, which are compiled from their text one by one, so that a wrong error of syntax is found as well. It runs in Node, and in bode with
// machine code from the start, with that of an ordinary run, and with a collection every few allocations. A case that differs is made smaller, line by line, and shown.
// With --ends only what ends a process counts as a failure.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expectSource } from './lint_src.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
for (const a of args) if (a.startsWith('--') && !['--seed', '--count', '--cases', '--kinds', '--jobs', '--bin', '--node', '--show', '--no-shrink', '--case', '--ends'].includes(a)) throw new Error(`unknown option ${a}`);
const option = (name, or) => (args.includes(name) ? args[args.indexOf(name) + 1] : or);
const first = Number(option('--seed', 1)), count = Number(option('--count', 10)), cases = Number(option('--cases', 300)), jobs = Number(option('--jobs', 2)), most = Number(option('--show', 12));
const bode = path.resolve(option('--bin', path.join(root, 'bode'))), node = option('--node', process.execPath);
const kinds = option('--kinds', 'gen,iter,class,scope').split(',');

/** Numbers that depend only on the seed. */
class Dice {
  constructor(seed) { this.s = (seed * 2654435761) >>> 0 || 1; for (let i = 0; i < 8; i++) this.next(); }
  next() { this.s ^= this.s << 13; this.s >>>= 0; this.s ^= this.s >>> 17; this.s ^= this.s << 5; this.s >>>= 0; return this.s / 4294967296; }
  int(n) { return Math.floor(this.next() * n); }
  of(list) { const x = list[this.int(list.length)]; return typeof x === 'function' ? x() : x; }
  chance(p) { return this.next() < p; }
  many(n, make) { return Array.from({ length: n }, make); }
}

/** What all cases can use. It runs in both, so it is written with care for neither. */
const HEAD = String.raw`
const seen = [];
let ticks = 0;
const show = (v, deep = 0) => {
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'function') { let n; try { n = Function.prototype.toString.call(v).startsWith('class') ? 'class ' : 'function '; n += String(Object.getOwnPropertyDescriptor(v, 'name')?.value); } catch (e) { n = 'function'; } return n; }
  if (typeof v !== 'object' || v === null) return Object.is(v, -0) ? '-0' : typeof v === 'bigint' ? v + 'n' : String(v);
  if (v instanceof Error) return v.name + ':' + v.message;
  if (v instanceof Promise) return 'promise';
  if (deep > 2) return '...';
  let keys;
  try { keys = Reflect.ownKeys(v); } catch (e) { return 'odd'; }
  const list = keys.slice(0, 12).map((k) => {
    const d = Object.getOwnPropertyDescriptor(v, k);
    if (!d) return String(k) + '?';
    const flags = (d.writable === false ? 'r' : '') + (d.enumerable ? '' : 'h') + (d.configurable ? '' : 'c');
    return String(k) + (flags && !Array.isArray(v) ? '/' + flags : '') + ':' + ('value' in d ? show(d.value, deep + 1) : (d.get ? 'get' : '') + (d.set ? 'set' : ''));
  });
  return (Array.isArray(v) ? '[' : '{') + list.join(',') + (Array.isArray(v) ? ']' : '}');
};
globalThis.say = (what, v) => { if (seen.length > 150) throw new RangeError('enough'); seen.push(what + '=' + show(v)); return v; };
globalThis.tick = () => { if (++ticks > 400) throw new RangeError('no end'); return ticks; };
globalThis.boom = (x) => { say('boom', x); throw new Error('boom ' + String(x)); };
globalThis.attempt = (what, f) => { try { return say(what, f()); } catch (e) { say(what + '!', e); } };
/** An iterator of n numbers that is odd in one way. */
globalThis.odd = (n, how, more = {}) => {
  let i = 0;
  const it = {
    next(v) {
      say('next', v);
      tick();
      if (how === 1 && i === 1) throw new Error('next failed');
      if (how === 2 && i === 1) return 5;
      if (how === 3 && i === 1) return { get done() { throw new Error('done failed'); } };
      if (how === 4 && i === 1) { i++; return { done: false, get value() { throw new Error('value failed'); } }; }
      if (how === 5 && i === 1) { i++; return {}; }
      if (how === 6) return Promise.resolve({ done: i >= n, value: i++ });
      if (how === 7 && i === 1) return Promise.reject(new Error('next rejected'));
      return { done: i >= n, value: how === 8 ? Promise.resolve(i++) : i++ };
    },
    return(v) {
      say('return', v);
      if (how === 9) throw new Error('return failed');
      if (how === 10) return undefined;
      if (how === 11) return { done: false, value: 'going on' };
      if (how === 6) return Promise.resolve({ done: true, value: v });
      return { done: true, value: v };
    },
    throw(e) {
      say('throw', e);
      if (how === 12) return { done: false, value: 'caught' };
      if (how === 13) return { done: true, value: 'over' };
      if (how === 14) return 'nothing';
      throw e;
    },
    [Symbol.iterator]() { say('iterator', how); return how === 15 ? 1 : this; },
  };
  if (how === 6 || how === 7) it[Symbol.asyncIterator] = function() { say('asyncIterator', how); return this; };
  if (how === 16) delete it.return;
  if (how === 17) delete it.throw;
  if (how === 18) { delete it.return; delete it.throw; }
  if (how === 19) it.return = 1;
  if (how === 20) Object.defineProperty(it, 'return', { get() { say('get return', 0); throw new Error('no return'); } });
  if (how === 21) it.return = null;
  return Object.assign(it, more);
};
const before = new Set(Reflect.ownKeys(globalThis));
const note = (what, v) => { if (seen.length < 200) seen.push(what + '=' + show(v)); };
process.on('unhandledRejection', (e) => note('unhandled', e));
const print = console.log;
const realEval = eval;
globalThis.runCases = async (texts) => {
  const lines = [];
  for (let k = 0; k < texts.length; k++) {
    // (a case may have put something else there, and where it ends with an error before that, all after it would differ)
    globalThis.eval = realEval;
    seen.length = 0;
    let f;
    try { f = (0, eval)(texts[k]); } catch (e) { say('text', e); }
    for (let turn = 0; f && turn < 3; turn++) {
      ticks = 0;
      const from = seen.length;
      if (turn) seen.push('|');
      try { const r = f(); if (r instanceof Promise) r.then((v) => note('settled', v), (e) => note('failed', e)); } catch (e) { seen.push('ended=' + show(e)); }
      await new Promise((go) => setImmediate(() => setImmediate(go)));
      if (turn && seen.slice(from + 1).join() === seen.slice(0, seen.indexOf('|') < 0 ? undefined : seen.indexOf('|')).join()) seen.length = from;
    }
    for (const key of Reflect.ownKeys(globalThis)) if (!before.has(key)) { try { delete globalThis[key]; } catch {} }
    lines.push(k + ' ' + seen.join(' ').replaceAll('\n', '\\n'));
  }
  require('node:fs').writeSync(1, lines.join('\n') + '\n');
  process.exit(0);
};
`;

/** Makes cases. A line of a case is a statement, or the head or the end of one, so that lines can be left out. */
class Maker {
  constructor(seed, k) { this.r = new Dice(seed * 4099 + k * 7 + 1); this.kind = kinds[k % kinds.length]; this.n = 0; this.names = ['a', 'b', 'c']; this.inner = 0; this.loops = 0; this.labels = []; }
  id() { return ++this.n; }
  text() { return this[this.kind](); }

  literal() { return this.r.of(['0', '1', '-1', '2.5', '"s"', '"length"', 'null', 'undefined', 'true', 'NaN', '[1, 2]', '{ x: 1 }', '[]', '7n', '(() => 3)']); }
  odd(async = false) {
    const how = this.r.chance(async ? 0.7 : 0.5) ? this.r.int(22) : 0;
    // (what an iterator that is not async does when `value` throws, V8 answers by closing it, against the standard)
    return `odd(${this.r.int(4)}, ${async && how === 4 ? 5 : how})`;
  }

  // ------------------------------------------------------------------ generators

  /** An expression in the body of a generator. */
  expr(deep = 0) {
    const r = this.r, e = () => (deep > 2 ? r.of([() => this.literal(), () => r.of(this.names)]) : this.expr(deep + 1)), name = () => r.of(this.names);
    const stop = this.yields ? [() => `(yield ${e()})`, () => `(yield ${e()})`, () => '(yield)', () => `(yield* ${this.many()})`] : [];
    const wait = this.waits ? [() => `(await ${e()})`, () => `(await Promise.reject(${e()}))`] : [];
    return r.of([
      () => this.literal(), name, name, ...stop, ...stop, ...wait, () => `say(${this.id()}, ${e()})`, () => `[${e()}, ...${this.many()}, ${e()}]`, () => `{ x: ${e()}, [${e()}]: ${e()} }`.replace(/^/, '(') + ')',
      () => `(${name()} = ${e()})`, () => `(${e()}, ${e()})`, () => `(${e()} ? ${e()} : ${e()})`, () => `(${e()} ?? ${e()})`, () => `(${e()} || ${e()})`, () => `(${e()} && ${e()})`, () => `\`<\${${e()}}>\``,
      () => `boom(${this.id()})`, () => `(${e()})?.x`, () => `(${e()}).x`, () => `(${e()})[${e()}]`, () => `((x, y = ${this.literal()}) => [x, y])(${e()}, ${e()})`, () => `typeof ${e()}`, () => `(${e()} + ${e()})`,
      () => `(${name()} += ${e()})`, () => `(${name()} ??= ${e()})`, () => `new (class { [${e()}] = ${this.literal()}; })()`, () => `(${e()} === ${e()})`, () => `Math.max(...${this.many()}, ${e()})`, () => `(${e()} in (${e()}))`,
    ]);
  }
  /** Something to go through. */
  many() {
    const r = this.r;
    return r.of([() => this.odd(this.waits), () => this.odd(this.waits), () => this.odd(this.waits), () => `[${this.literal()}, 2]`, '"ab"', 'new Set([1, 2])', '[]', '3', ...(this.inner < 2 ? [() => this.generator(), () => this.generator()] : [])]);
  }
  /** A call of a generator that is written there. */
  generator() {
    const { yields, waits, names, labels, loops } = this;
    this.inner++;
    this.yields = true;
    this.waits = waits && this.r.chance(0.6);
    this.labels = [];
    this.loops = 0;
    this.names = ['a', 'b', 'd'];
    const text = `(${this.waits ? 'async ' : ''}function* (a, d) {\n${this.block(2)}\n})(1)`;
    Object.assign(this, { yields, waits, names, labels, loops });
    this.inner--;
    return text;
  }
  pattern() {
    const r = this.r, name = () => r.of(this.names), or = () => (r.chance(0.5) ? ` = ${this.expr(2)}` : '');
    return r.of([
      () => `[${name()}${or()}, ${name()}]`, () => `[, ${name()}${or()}]`, () => `[${name()}, ...${name()}]`, () => `[]`, () => `[...[${name()}, ${name()}${or()}]]`, () => `{ x: ${name()}${or()} }`, () => `{ [${this.expr(2)}]: ${name()}${or()}, ...${name()} }`,
      () => `[{ x: ${name()}${or()} } = {}]`, () => `[${name()}, [${name()}]${or()}]`, () => `[(${this.expr(2)}, c).x]`,
    ]);
  }
  block(n) { return this.r.many(1 + this.r.int(n), () => this.statement(n - 1)).join('\n'); }
  statement(n) {
    const r = this.r, e = () => this.expr();
    const simple = [
      () => `${e()};`.replace(/^([{[(`]|function|class)/, ';$1'), () => `say(${this.id()}, ${e()});`, () => `${r.of(this.names)} = ${e()};`, () => `(${this.pattern()} = ${r.of([() => this.many(), e])});`, () => `return ${e()};`, () => `throw ${e()};`,
      ...(this.loops ? ['break;', 'continue;'] : []), ...this.labels.map((l) => () => `break ${l};`),
    ];
    if (n < 1) return r.of(simple);
    return r.of([
      ...simple,
      () => `try {\n${this.block(n)}\n} finally {\n${this.block(n)}\n}`, () => `try {\n${this.block(n)}\n} catch (e) {\nsay(${this.id()}, e);\n${this.block(n)}\n}`, () => `try {\n${this.block(n)}\n} catch {\n${this.block(n)}\n} finally {\n${this.block(n)}\n}`,
      () => `try {\n${this.block(n)}\n} finally {\nsay("finally", ${this.id()});\n}`,
      () => `if (${e()}) {\n${this.block(n)}\n} else {\n${this.block(n)}\n}`,
      () => this.loop(() => `for (const v of ${this.many()}) {\ntick();\n${this.block(n)}\n}`), () => this.loop(() => `for (${this.pattern()} of ${this.many()}) {\ntick();\n${this.block(n)}\n}`),
      () => this.loop(() => `for (let i = 0; i < ${1 + r.int(3)}; i++) {\ntick();\n${this.block(n)}\n}`), () => this.loop(() => `do {\ntick();\n${this.block(n)}\n} while (tick() < 6);`), () => this.loop(() => `for (const k in ${e()}) {\n${this.block(n)}\n}`),
      ...(this.waits ? [() => this.loop(() => `for await (const v of ${this.many()}) {\ntick();\n${this.block(n)}\n}`), () => this.loop(() => `for await (${this.pattern()} of ${this.many()}) {\ntick();\n${this.block(n)}\n}`)] : []),
      () => { const l = `L${this.id()}`; this.labels.push(l); const t = `${l}: {\n${this.block(n)}\n}`; this.labels.pop(); return t; },
      () => `switch (${e()}) {\ncase ${e()}:\n${this.block(n)}\ndefault:\n${this.block(n)}\n}`,
      () => `{\nconst w = ${e()};\nsay(${this.id()}, (() => w)());\n}`,
      () => `{\nusing u = { [Symbol.dispose]() { say("dispose", ${this.id()}); ${r.chance(0.2) ? 'throw new Error("disposed");' : ''} } };\n${this.block(n)}\n}`,
      ...(this.waits ? [() => `{\nawait using u = { async [Symbol.asyncDispose]() { say("async dispose", ${this.id()}); ${r.chance(0.2) ? 'throw new Error("disposed");' : ''} } };\n${this.block(n)}\n}`] : []),
    ]);
  }
  loop(make) { this.loops++; const { labels } = this; const t = make(); this.labels = labels; this.loops--; return t; }

  gen() {
    const r = this.r;
    this.waits = r.chance(0.5);
    this.yields = true;
    const params = r.of(['a, b', 'a, b', 'a, b = a', '{ a, b } = {}', () => `a = ${this.literal()}, ...b`, '[a, b] = [1]']);
    const head = this.waits ? 'async function*' : 'function*', strict = r.chance(0.5) && !/[={[.]/.test(params) ? '"use strict";\n' : '';
    const body = `${head} g(${params}) {\n${strict}let c = 3;\n${this.block(3)}\n${this.block(3)}\n}`;
    const order = () => { const how = r.of(['next', 'next', 'next', 'next', 'return', 'throw']); return `${how}(${how === 'throw' ? `new Error("told ${this.id()}")` : r.chance(0.6) ? this.literal() : ''})`; };
    const orders = r.many(3 + r.int(7), order);
    const start = `const it = g(${this.literal()}, ${this.literal()});`;
    const end = r.of([
      () => orders.map((o, i) => `attempt("${i} ${o.split('(')[0]}", () => it.${o});`).join('\n'), () => orders.map((o, i) => `attempt("${i} ${o.split('(')[0]}", () => it.${o});`).join('\n'),
      () => `attempt("all", () => [...it]);`, () => `for (const x of it) {\nsay("of", x);\n${r.of(['break;', 'tick();', 'if (x) throw new Error("left");'])}\n}`, () => `attempt("first", () => { const [x, y] = it; return [x, y]; });`,
    ]);
    if (!this.waits) return `(function () {\n${body}\n${start}\n${end}\n})`;
    const told = r.of([
      () => orders.map((o, i) => `it.${o}.then((v) => say("${i}", v), (e) => say("${i}!", e));`).join('\n'),
      () => orders.map((o, i) => `try {\nsay("${i}", await it.${o});\n} catch (e) {\nsay("${i}!", e);\n}`).join('\n'),
      () => `for await (const x of it) {\nsay("of", x);\n${r.of(['break;', 'tick();', 'if (x) throw new Error("left");'])}\n}`,
    ]);
    return `(async function () {\n${body}\n${start}\n${told}\n})`;
  }

  // ------------------------------------------------------------------ helpers of iterators

  callback() {
    const r = this.r;
    return r.of([
      '(x, i) => x', '(x, i) => say("f", [x, i])[0]', '(x, i) => i % 2 === 0', '(x) => [x, x]', '(x) => x > 0', () => `(x) => ${this.odd()}`, () => `(x, i) => (i === ${r.int(3)} ? boom(i) : x)`, '() => undefined', '(x) => String(x)', 'undefined', '5', 'null', '{}',
      '(x, i) => { attempt("inner", () => it.next()); return x; }', '(x, i) => { attempt("inner", () => it.return()); return [x]; }', 'function (x) { return [this === undefined, x]; }', '(x) => ({ x })', '(...z) => z.length', '(x) => new Map([[x, 1]])', 'Array.of', '(x) => "ab"',
    ]);
  }
  amount() { return this.r.of(['0', '1', '2', '3', '1', '2', 'Infinity', 'NaN', '-1', '-0.5', '2.9', '"2"', 'undefined', '{ valueOf() { say("valueOf", 1); return 2; } }', '{ valueOf() { throw new Error("no number"); } }', '1n', 'Symbol()', '2 ** 53', '-Infinity']); }
  source() {
    const r = this.r;
    return r.of([
      () => `Iterator.from(${this.odd()})`, () => `Iterator.from(${this.odd()})`, () => `Object.setPrototypeOf(${this.odd()}, Iterator.prototype)`, () => `Object.setPrototypeOf(${this.odd()}, Iterator.prototype)`, '[3, 4, 5].values()', '"a\\u{1f600}b"[Symbol.iterator]()', 'new Map([[1, 2], [3, 4]]).entries()',
      () => `(function* () { try { yield 1; yield 2; yield 3; } finally { say("closed", ${this.id()}); ${r.of(['', 'yield 9;', 'boom(9);', 'return 4;'])} } })()`, () => `Iterator.from({ [Symbol.iterator]: ${r.of(['null', 'undefined', '() => odd(2, 0)', '() => 1', '1'])}, next() { return { done: true }; } })`,
      () => `Iterator.concat(${r.many(r.int(3), () => r.of([() => this.odd(), '[1, 2]', '[]', '"ab"', '5'])).join(', ')})`, () => `Iterator.from(${this.literal()})`,
      () => `Iterator.zip([${r.many(r.int(3), () => r.of([() => this.odd(), '[1, 2]', '[7]'])).join(', ')}]${r.of(['', '', ', { mode: "longest" }', ', { mode: "strict" }', ', { mode: "longest", padding: [8] }', ', { mode: "odd" }'])})`,
    ]);
  }
  iter() {
    const r = this.r, lines = [`let it = ${this.source()};`];
    for (let k = r.int(4); k > 0; k--) lines.push(`it = it.${r.of([() => `map(${this.callback()})`, () => `filter(${this.callback()})`, () => `flatMap(${this.callback()})`, () => `flatMap(${this.callback()})`, () => `take(${this.amount()})`, () => `drop(${this.amount()})`])};`);
    const end = () => r.of([
      () => `attempt("next", () => it.next(${r.of(['', '1'])}));`, () => `attempt("next", () => it.next());`, () => `attempt("next", () => it.next());`, () => `attempt("return", () => it.return(${r.of(['', '1'])}));`, () => 'attempt("throw", () => it.throw?.(1));', () => 'attempt("toArray", () => it.toArray());', () => 'attempt("spread", () => [...it]);',
      () => `attempt("each", () => it.forEach(${this.callback()}));`, () => `attempt("some", () => it.some(${this.callback()}));`, () => `attempt("every", () => it.every(${this.callback()}));`, () => `attempt("find", () => it.find(${this.callback()}));`, () => `attempt("reduce", () => it.reduce((s, x, i) => say("r", [s, x, i])${r.of(['', ', 0', ', undefined'])}));`,
      () => 'attempt("two", () => { const [x, y] = it; return [x, y]; });', () => `attempt("of", () => { for (const x of it) { say("x", x); ${r.of(['', 'break;', 'boom(1);', 'it.return?.();'])} } });`, () => 'attempt("from", () => Array.from(it, (x) => x));', () => 'attempt("map", () => new Map(it));', () => 'attempt("tag", () => [it[Symbol.toStringTag], it === it[Symbol.iterator](), it instanceof Iterator]);',
      () => 'attempt("dispose", () => it[Symbol.dispose]?.());', () => 'attempt("called", () => Object.getPrototypeOf(it).next.call({}));', () => 'attempt("set", () => new Set([1, 2, 3]).union({ size: 1, has: () => true, keys: () => it }));', () => 'attempt("entries", () => Object.fromEntries(it));',
    ]);
    lines.push(...r.many(1 + r.int(5), end));
    return `(function () {${r.chance(0.5) ? ' "use strict";' : ''}\n${lines.join('\n')}\n})`;
  }

  // ------------------------------------------------------------------ classes

  key() { const r = this.r; return r.of(['x', 'x', 'y', '"s t"', '3', 'get', 'set', 'static', 'async', 'name', 'length', 'toString', 'constructor', '"constructor"', 'prototype', '"prototype"', '__proto__', () => `[say(${this.id()}, "x")]`, () => `[${this.literal()}]`, '[Symbol.iterator]', () => `[boom(${this.id()})]`, '#p', '#p', '#q', '#r', '#constructor']); }
  /** An expression in a member of a class. */
  inside(deep = 0) {
    const r = this.r, e = () => (deep > 1 ? r.of([() => this.literal(), 'this']) : this.inside(deep + 1)), p = () => r.of(['#p', '#p', '#q', '#r']);
    const who = () => r.of(['this', 'this', 'this', 'A', 'B', 'o', () => this.literal(), 'new B()']);
    return r.of([
      () => this.literal(), 'this', 'new.target', 'super.x', 'super.y', 'super["to" + "String"]', () => `(super.x = ${e()})`, () => `super.m(${e()})`, () => `super.toString()`, () => `${who()}.x`, () => `${who()}.${p()}`, () => `${who()}.${p()}`, () => `(${who()}.${p()} = ${e()})`, () => `(${who()}.${p()} += ${e()})`, () => `${who()}.${p()}++`,
      () => `${who()}.${p()}(${e()})`, () => `(${p()} in ${who()})`, () => `(${p()} in ${e()})`, () => `${who()}?.${p()}`, () => `say(${this.id()}, ${e()})`, () => `(() => ${e()})()`, () => `eval(${JSON.stringify(e())})`, 'arguments.length', '(() => super.x)()', () => `(${who()}.${p()} ??= ${e()})`, () => `({ x: this.${p()} } = { x: ${e()} })`, () => `delete ${who()}.x`,
      'A.name', () => `(A = ${e()})`, () => `${who()}.${p()}\`t\``, () => `[${who()}.${p()}] = [${e()}]`, () => `super[say(${this.id()}, "x")]`, () => `(super[say(${this.id()}, "x")] = ${e()})`, () => `delete super.x`, () => `super.x++`,
    ]);
  }
  member() {
    const r = this.r, key = this.key(), s = r.chance(0.35) ? 'static ' : '', body = () => `{\n${r.of([() => `return ${this.inside()};`, () => `say(${this.id()}, ${this.inside()});\nreturn ${this.inside()};`])}\n}`;
    return r.of([
      () => `${s}${key} = ${this.inside()};`, () => `${s}${key} = ${this.inside()};`, () => `${s}${key};`, () => `${s}${key}(v) ${body()}`, () => `${s}${key}(v) ${body()}`, () => `${s}get ${key}() ${body()}`, () => `${s}set ${key}(v) ${body()}`,
      () => `static {\nsay(${this.id()}, ${this.inside()});\n}`, () => `${s}*${key}() {\nyield ${this.inside()};\n}`, () => `${s}async ${key}() ${body()}`, () => `${s}${key} = () => ${this.inside()};`, () => `${s}m(v) ${body()}`, () => `${s}async *${key}() {\nyield ${this.inside()};\n}`,
    ]);
  }
  heritage() { return this.r.of(['', '', ' extends B', ' extends B', ' extends B', ' extends B', ' extends null', ' extends Array', ' extends Error', ' extends function () { return o; }', ' extends (() => 1)', ' extends Object', () => ` extends (${this.literal()})`, ' extends Proxy', ' extends B.bind()', ' extends (function* () {})', ' extends new Proxy(B, {})', ' extends (say("heritage", 1), B)', ' extends A', ' extends Map']); }
  class() {
    const r = this.r, h = this.heritage();
    const construct = () => (h ? r.of(['super(...z);', 'super(1);', 'super(1);\nsuper(2);', '', () => `return ${this.literal()};`, 'super();\nreturn { x: 5 };', 'super();\nreturn 1;', '(() => super())();', 'eval("super()");', 'say("this", this);\nsuper();', 'try {\nsuper(boom(1));\n} catch {}', 'return;', () => `super(this.x);`, () => `super(${this.inside()});`]) : r.of(['', () => `return ${this.literal()};`, 'this.x = 1;']));
    const base = `class B {\n${r.of(['x = 1;', '#p = 2;', 'get x() {\nreturn "bx";\n}', 'static x = "sx";', 'm(v) {\nreturn ["m", v];\n}', 'constructor(...z) {\nsay("B", z);\nsay("target", new.target);\n}', 'set x(v) {\nsay("set x", v);\n}', 'constructor() {\nreturn o;\n}', ''])}\n${r.of(['m(v) {\nreturn v;\n}', ''])}\n}`;
    const own = `${r.of(['class A', 'class A', 'class A', 'const A = class', 'const A = class A', 'let A = class C'])}${h} {\n${r.chance(0.6) ? `constructor(...z) {\n${construct()}\nsay(${this.id()}, ${this.inside()});\n}\n` : ''}${r.many(1 + r.int(5), () => this.member()).join('\n')}\n}`;
    const use = r.many(2 + r.int(4), () => r.of([
      'attempt("new", () => a = new A(1, 2));', 'attempt("new", () => a = new A(1, 2));', 'attempt("m", () => a.m(3));', 'attempt("x", () => a.x);', 'attempt("set", () => (a.x = 4, a.x));', 'attempt("static", () => A.x);', 'attempt("keys", () => A);', 'attempt("statics", () => Object.getOwnPropertyDescriptors(A));', 'attempt("proto", () => A.prototype);',
      'attempt("name", () => [A.name, A.length]);', 'attempt("call", () => A());', 'attempt("m of other", () => A.prototype.m?.call(o, 1));', 'attempt("m of none", () => (0, A.prototype.m)?.(1));', 'attempt("twice", () => Reflect.construct(A, [], B));', 'attempt("iterate", () => [...a]);', 'attempt("string", () => String(a));', 'attempt("static m", () => A.m?.(1));', 'attempt("sub", () => new (class extends A {})());',
      'attempt("as target", () => Reflect.construct(B, [], A));', 'attempt("get", () => a.get?.(1));', 'attempt("proxy", () => new (new Proxy(A, {}))());', 'attempt("frozen", () => { Object.preventExtensions(A.prototype); return new A(); });',
    ]));
    return `(function () {${r.chance(0.3) ? ' "use strict";' : ''}\nconst o = { x: "ox" };\nlet a = o;\n${base}\n${own}\n${use.join('\n')}\n})`;
  }

  // ------------------------------------------------------------------ scopes

  variable() { return this.r.of(['a', 'a', 'b', 'b', 'c', 'd', 'f', 'e', 'arguments', 'w', 'let', 'undefined', 'x', 'eval']); }
  scoped(deep = 0) {
    const r = this.r, e = () => (deep > 1 ? r.of([() => this.literal(), () => this.variable()]) : this.scoped(deep + 1)), v = () => this.variable();
    return r.of([
      v, v, v, () => this.literal(), () => `typeof ${v()}`, () => `delete ${v()}`, () => `(${v()} = ${e()})`, () => `(${v()} = ${e()})`, () => `(${v()} += ${e()})`, () => `${v()}++`, () => `(${v()} ??= ${e()})`, () => `(() => ${e()})()`, () => `(function () { return ${e()}; })()`, () => `eval(${JSON.stringify(this.script(1))})`, () => `eval(${JSON.stringify(this.script(1))})`,
      () => `(0, eval)(${JSON.stringify(this.script(1))})`, () => `say(${this.id()}, ${e()})`, () => `f?.()`, () => `(function () { "use strict"; return ${e()}; })()`, () => `new Function("a", ${JSON.stringify(`return ${r.of(['a', 'typeof b', 'this === globalThis', 'typeof c'])};`)})(1)`, () => `arguments[0]`, () => `(arguments[0] = ${e()})`, () => `(({ a, b = a } = {}) => [a, b])(${e()})`,
      () => `((a, g = () => a) => { var a = ${this.literal()}; return [a, g()]; })(${e()})`, () => `(function ${v()}() { return typeof ${v()}; })()`, () => `((a = eval("var b = 5; 1"), c = b) => [a, b, c])()`, 'this === globalThis', () => `(function (a) { arguments[0] = 9; return [a, arguments.length]; })(${e()})`, () => `(function (a, a) { return a; })(1, ${e()})`,
    ]);
  }
  scopeObject() {
    const r = this.r;
    return r.of(['{ a: 10, b: 20 }', '{ a: 10, [Symbol.unscopables]: { a: true } }', '{ get a() { say("get a", 0); return 1; }, set a(v) { say("set a", v); } }', '[1, 2]', 'null', '5', '"str"', 'undefined', '{ f() { return this; }, eval: (x) => x }', 'Object.create({ a: "inherited" })', 'Object.freeze({ a: 1, b: 2 })',
      '{ get a() { delete this.a; return "gone"; }, b: 1 }', 'new Proxy({ a: 1 }, { has(t, k) { say("has", k); return k in t; }, get(t, k) { say("get", k); return t[k]; }, set(t, k, v) { say("set", k); t[k] = v; return true; } })', '{ [Symbol.unscopables]: { get a() { say("unscopable", 0); return false; } }, a: 6 }', 'Math', '{ w: 1, arguments: 2, let: 3 }', '{ a: undefined }', '(() => 1)', '{ undefined: 5, NaN: 6 }']);
  }
  scopeStatement(n) {
    const r = this.r, v = () => this.variable(), e = () => this.scoped(), inner = () => r.many(1 + r.int(3), () => this.scopeStatement(n - 1)).join('\n');
    const simple = [
      () => `say(${this.id()}, ${e()});`, () => `say(${this.id()}, ${e()});`, () => `${v()} = ${e()};`, () => `var ${v()} = ${e()};`, () => `var ${v()};`, () => `function ${v()}() {\nreturn ${this.literal()};\n}`, () => `function f() {\nreturn typeof ${v()};\n}`, () => `let ${v()} = ${e()};`, () => `const ${v()} = ${e()};`, () => `eval(${JSON.stringify(this.script(2))});`, () => `class ${v()} {}`,
    ];
    if (n < 1) return r.of(simple);
    return r.of([
      ...simple, () => `with (${this.scopeObject()}) {\n${inner()}\n}`, () => `with (${this.scopeObject()}) {\n${inner()}\n}`, () => `with (${this.scopeObject()}) {\n${inner()}\n}`, () => `{\n${inner()}\n}`, () => `try {\n${inner()}\nthrow [1, 2];\n} catch (${r.of(['e', 'a', '[a, b]', '{ length: a }', 'f'])}) {\n${inner()}\n}`, () => `for (let ${v()} = 0, n = 0; n < 2; n++) {\ntick();\n${inner()}\n}`,
      () => `for (var ${v()} of [1, 2]) {\ntick();\n${inner()}\n}`, () => `(function (a, b) {\n${inner()}\n})(${this.literal()});`, () => `switch (1) {\ncase 0:\n${inner()}\ncase 1:\n${inner()}\n}`, () => `if (${this.r.of(['true', 'false', 'a'])}) function ${v()}() {\nreturn 2;\n}`, () => `for (var ${v()} = 5 in { k: 1 }) {\ntick();\n${inner()}\n}`, () => `lab: function ${v()}() {}`,
      () => `for (const ${v()} in { k: 1, l: 2 }) {\ntick();\n${inner()}\n}`, () => `try {\n${inner()}\n} catch (e) {\nsay(${this.id()}, e);\n}`, () => `try {\n${inner()}\n} catch (e) {\nsay(${this.id()}, e);\n}`,
    ]);
  }
  /** The text of an eval. */
  script(n) { this.deep = (this.deep ?? 0) + 1; const t = this.deep > 3 ? this.literal() : this.r.many(1 + this.r.int(2), () => this.scopeStatement(n - 1)).join('\n'); this.deep--; return t; }
  scope() {
    const r = this.r;
    const params = r.of(['', 'a', 'a, b', 'a, b', 'a = 1, b = () => a', '{ a } = {}', 'a, ...b', () => `a = ${this.scoped()}`, () => `a, b = ${this.scoped()}`]);
    return `(function (${params}) {\n${r.many(2 + r.int(4), () => this.scopeStatement(2)).join('\n')}\n${r.of(['say("a", typeof a);', 'say("f", typeof f);', 'return [typeof a, typeof b, typeof c, typeof d];', 'say("args", [...arguments]);'])}\n})`;
  }
}

// -------------------------------------------------------------------- running

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'semfuzz-'));
let files = 0;
/** Runs cases: the line that each of them gives, and how the program ended. */
const run = (bin, texts, env, limit = 60000) => new Promise((done) => {
  const file = path.join(dir, `s${++files}.js`);
  fs.writeFileSync(file, `${HEAD}\nrunCases(${JSON.stringify(texts)});\n`);
  const child = spawn(bin, ['--no-warnings', '--js-explicit-resource-management', file].filter((a) => bin === node || a !== '--js-explicit-resource-management'), { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '', late = false;
  child.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
  child.stderr.setEncoding('utf8').on('data', (d) => { if (err.length < 4000) err += d; });
  const timer = setTimeout(() => { late = true; child.kill('SIGKILL'); }, limit);
  child.on('close', (code, signal) => { clearTimeout(timer); fs.rmSync(file); const lines = out.split('\n'); lines.pop(); done({ lines, end: late ? 'too late' : code === 0 ? '' : `${signal ?? code} ${err.trim().split('\n').slice(0, 3).join(' / ')}` }); });
});
const MODES = [['always', { BODE_JIT: 'always' }], ['plain', {}], ['gc', { BODE_JIT: 'always', BODE_GC: 'always,7' }]];

/** What a line has seen, one by one (a value may have spaces in it). */
const entries = (line) => line.split(/ (?=[^\s=]+=)/);
/** What differs and stays, with the reason: V8's own mistakes, by the standard and by test262. See "Mistakes of V8 that bode does not make" in docs/ARCHITECTURE.md. */
const STAYS = [
  // V8 looks at what a class extends after it has evaluated the keys of its members; the standard does so before
  (a, b) => {
    if (!b.includes('Class extends value')) return false;
    const x = entries(a), y = entries(b).filter((e) => !e.startsWith('ended='));
    let k = 0;
    for (const e of x) if (e === y[k]) k++;
    return !a.includes('Class extends value') || k === y.length;
  },
  // V8 closes an iterator that failed itself (`next`, `done`, `value` or what they give) in `yield*` and `for await` of an async function in Iterator.concat and Object.fromEntries. By the standard only what goes
  // wrong with a value that came closes it (test262: Iterator/concat/underlying-iterator-not-closed-when-step-throws.js, Object/fromEntries/iterator-not-closed-for-throwing-done-accessor.js, and `? IteratorStepValue`, AsyncFromSyncIteratorContinuation in the text)
  (a, b, text) => {
    if (!/yield\*|for await|Iterator\.concat|Object\.fromEntries/.test(text)) return false;
    const x = entries(a.replaceAll('get return=', 'return=got:')), y = entries(b.replaceAll('get return=', 'return=got:'));
    let k = 0, last = '';
    for (const e of x) {
      if (e === y[k]) k++;
      else if (!/^return=/.test(e) || !/^(next|throw)=/.test(last)) return false;
      // (of iterators in one another each is closed)
      if (!/^return=/.test(e)) last = e;
    }
    return k === y.length;
  },
  // more than Number.MAX_SAFE_INTEGER is a RangeError for `take` and `drop` since 2025 (test262: Iterator/prototype/drop/limit-rangeerror.js), which V8 does not have yet
  (a, b, text) => /2 \*\* 53/.test(text) && b.includes('RangeError:9007199254740992 must be positive') && !a.includes('RangeError:9007199254740992'),
  // in a `with`, V8 looks for the variable that is assigned to only when it has the value; the standard does so before and then once more
  // (test262: language/statements/with/set-mutable-binding-idref-with-proxy-env.js). For `a++` and `a += 1` V8 looks for it twice, the standard once.
  // So a proxy there, and what `Symbol.unscopables` names, are asked in another order and number
  (a, b, text) => {
    if (!/has\(t, k\)|unscopables/.test(text)) return false;
    const other = (line) => entries(line).filter((e) => !/^(has|unscopable)=|^get=Symbol\(Symbol\.unscopables\)/.test(e)).join(' ');
    return other(a) === other(b);
  },
  // a variable that is read or assigned too early: where its name passes a `with` or what a sloppy `eval` has declared, V8 says that it is not defined, though it is
  (a, b, text) => {
    const x = entries(a), y = entries(b);
    return /with \(|eval\(/.test(text) && x.length === y.length && x.every((e, k) => e === y[k] || e === y[k].replaceAll(/Cannot access '([^']+)' before initialization/g, '$1 is not defined'));
  },
  // `var b` in a sloppy eval is the parameter `b`, also when that is a rest or in a pattern: a function whose parameters have no expressions has one scope (FunctionDeclarationInstantiation, step 28).
  // V8 makes a new `b` that is undefined
  (a, b, text) => {
    const name = /^\((?:async )?function\*? ?\([^)]*\.\.\.(\w+)\)/.exec(text)?.[1];
    return name !== undefined && new RegExp(`eval\\(.*var ${name}\\b`).test(text) && entries(a).length === entries(b).length;
  },
  // `arguments` declared by a sloppy eval among the parameters is there already: a SyntaxError (test262: language/eval-code/direct/func-decl-no-pre-existing-arguments-bindings-are-present-declare-arguments.js
  // and its like). V8 declares it once more
  (a, b, text) => /eval\(.*(var|function\*?) arguments\b/s.test(text) && b.includes("SyntaxError:Identifier 'arguments' has already been declared") && !a.includes("'arguments' has already"),
  // `yield*` of something that cannot be iterated, in what a call gets: V8 says of the function that is called that it cannot be iterated, or is no function
  (a, b, text) => {
    const but = (line) => line.replaceAll(/TypeError:[^=]+? is not (a function|iterable( \(cannot read property Symbol\(Symbol\.iterator\)\))?)/g, '');
    return /\(.*yield\*/.test(text) && a.includes('TypeError:') && a !== but(a) && but(a) === but(b);
  },
];
const same = (a, b, text) => a === b || STAYS.some((f) => f(a, b, text));

/** Which of some texts differ in a mode: the two lines for each that does. */
async function differs(texts, env) {
  const [a, b] = await Promise.all([run(node, texts, {}, 20000), run(bode, texts, env, 60000)]);
  if (a.end) return [];
  // the one that ends the process hides the others
  if (b.end) {
    if (texts.length === 1) return [[a.lines[0], `ended: ${b.end}`]];
    const half = texts.length >> 1;
    return [...await differs(texts.slice(0, half), env), ...await differs(texts.slice(half), env)];
  }
  return texts.map((t, k) => (same(a.lines[k], b.lines[k], t) ? undefined : [a.lines[k].replace(/^\d+/, '0'), b.lines[k].replace(/^\d+/, '0')]));
}
/** Texts with less in them: without some lines, without what is around some lines, and with something short in place of an expression. */
function* smaller(text) {
  const lines = text.split('\n'), end = (i) => { let d = 0; for (let k = i; k < lines.length; k++) { if (lines[k].startsWith('}')) d--; if (d < 0) return -1; if (d === 0 && k > i && !lines[k].endsWith('{')) return k; if (lines[k].endsWith('{')) d++; if (d === 0) return k; } return -1; };
  const spans = [];
  for (let i = 1; i < lines.length - 1; i++) { const e = end(i); if (e >= 0 && e < lines.length - 1) spans.push([i, e]); }
  spans.sort((x, y) => (y[1] - y[0]) - (x[1] - x[0]));
  for (const [i, e] of spans) yield [...lines.slice(0, i), ...lines.slice(e + 1)].join('\n');
  for (const [i, e] of spans) if (e > i) for (let k = i + 1; k <= e; k++) if (lines[k].startsWith('}')) { yield [...lines.slice(0, i), ...lines.slice(i + 1, k), ...lines.slice(e + 1)].join('\n'); break; }
  const pairs = { '(': ')', '[': ']', '{': '}' }, parts = [];
  for (let i = 1; i < text.length; i++) {
    if (!pairs[text[i]]) continue;
    let d = 0, k = i;
    for (; k < text.length; k++) { if (pairs[text[k]]) d++; else if (')]}'.includes(text[k])) { d--; if (d === 0) break; } }
    if (d === 0 && k > i + 1 && k < text.length - 1) parts.push([i, k]);
  }
  parts.sort((x, y) => (y[1] - y[0]) - (x[1] - x[0]));
  for (const [i, k] of parts) for (const by of text[i] === '(' ? ['0', '()', text.slice(i + 1, k)] : text[i] === '[' ? ['[]'] : ['{}']) yield text.slice(0, i) + by + text.slice(k + 1);
  for (const m of text.matchAll(/, [^,()[\]{}\n]+| [-+=|&?<>]+ [^,()[\]{}\n;]+|"[^"\n\\]+"/g)) yield text.slice(0, m.index) + (m[0][0] === '"' ? '""' : '') + text.slice(m.index + m[0].length);
}
/** Makes a case smaller while it differs. If it was no matter of syntax, it does not become one. */
async function shrink(text, env, was) {
  let result = was;
  const bad = (p) => /^0 text=/.test(p[0]) || /^0 text=/.test(p[1]), syntax = bad(was);
  for (let round = 0, tries = 0; round < 60 && tries < 6000; round++) {
    let found = false, some = [];
    const look = async () => {
      const got = await differs(some, env), k = got.findIndex((p) => p && bad(p) === syntax && /ended: /.test(p[1]) === /ended: /.test(was[1]));
      tries += some.length;
      if (k >= 0) { text = some[k]; result = got[k]; found = true; }
      some = [];
    };
    for (const t of smaller(text)) { if (t.length < text.length) some.push(t); if (some.length === 60) { await look(); if (found) break; } }
    if (!found && some.length) await look();
    if (!found) break;
  }
  return [text, result];
}
const cut = (a, b) => { let k = 0; while (k < a.length && a[k] === b[k]) k++; k = Math.max(0, k - 70); return [a.slice(k, k + 260), b.slice(k, k + 260)]; };

if (args.includes('--case')) {
  const [seed, k] = option('--case').split(':').map(Number), text = new Maker(seed, k).text();
  console.log(text);
  for (const [name, bin, env] of [['node', node, {}], ...MODES.map(([m, env]) => [m, bode, env])]) { const r = await run(bin, [text], env); console.log(`${name}: ${r.lines[0]} ${r.end}`); }
  fs.rmSync(dir, { recursive: true });
  process.exit(0);
}
if (fs.existsSync(bode) && bode.startsWith(root)) expectSource();
let next = first, bad = 0, shown = 0, lost = 0, ended = 0, unsure = 0;
const kinds_seen = new Map();
await Promise.all(Array.from({ length: jobs }, async () => {
  while (next < first + count) {
    const seed = next++, texts = Array.from({ length: cases }, (_, k) => new Maker(seed, k).text());
    const want = await run(node, texts, {});
    if (want.end) { lost++; console.log(`seed ${seed}: Node ended with ${want.end}`); continue; }
    const found = new Map();
    for (const [name, env] of MODES) {
      const got = await run(bode, texts, env, 240000);
      if (got.end) {
        ended++;
        // which case ends the process: by halves
        let part = texts.map((_, k) => k);
        while (part.length > 1) { const half = part.slice(0, part.length >> 1), r = await run(bode, half.map((k) => texts[k]), env, 240000); part = r.end ? half : part.slice(part.length >> 1); }
        found.set(part[0], [name, env]);
        console.log(`seed ${seed}: ${name} ended with ${got.end}, by case ${seed}:${part[0]}`);
      } else for (let k = 0; k < cases; k++) if (!same(want.lines[k], got.lines[k], texts[k]) && !found.has(k)) found.set(k, [name, env]);
    }
    // (a case to which Node itself gives two answers says nothing: it is named and left out)
    const again = found.size > 0 ? await run(node, texts, {}) : want;
    for (const [k, [name, env]] of found) {
      if (!again.end && again.lines[k] !== want.lines[k]) { unsure++; console.log(`case ${seed}:${k}: Node says something else the second time\n  first ${want.lines[k]}\n  then  ${again.lines[k]}`); continue; }
      bad++;
      kinds_seen.set(kinds[k % kinds.length], (kinds_seen.get(kinds[k % kinds.length]) ?? 0) + 1);
      if (shown >= most) continue;
      shown++;
      let text = texts[k], [pair] = await differs([text], env);
      if (!pair) { console.log(`case ${seed}:${k} (${name}) differs only after the ones before it`); continue; }
      if (!args.includes('--no-shrink')) [text, pair] = await shrink(text, env, pair);
      const [a, b] = cut(...pair);
      console.log(`case ${seed}:${k} (${name})\n${text.replace(/^/gm, '    ')}\n  node ${a}\n  bode ${b}`);
    }
  }
}));
fs.rmSync(dir, { recursive: true });
console.log(`${count * cases} cases, ${bad} differ${bad ? ` (${[...kinds_seen].map(([k, n]) => `${k} ${n}`).join(', ')})` : ''}${lost ? `, ${lost} programs left out, as Node did not finish them` : ''}${unsure ? `, ${unsure} cases left out, as Node is not sure of them` : ''}`);
process.exit((args.includes('--ends') ? ended : bad || lost) ? 1 : 0);
