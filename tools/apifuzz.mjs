#!/usr/bin/env node
// Differential fuzzing of the built-in functions with hostile arguments, against Node: objects whose valueOf, toString, getters, traps, species and callbacks
// detach, shrink, freeze or empty what the function is working on, lengths and positions near all limits, wrong receivers.
//
//   node tools/apifuzz.mjs [--seed N] [--count N] [--cases N] [--bin PATH] [--node PATH] [--gc MODE] [--jit MODE] [--only TEXT] [--show N] [--case SEED:N] [--texts] [--each N]
//
// Each seed is one process with --cases independent cases, each a small function that is made from text; it prints one line for each. What differs is printed with its
// source, which can be run alone with --case. A process that dies names the case at which it did. --texts shows those too that differ in nothing but the text of
// an error. --only takes just the functions whose names contain the text.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..'), args = process.argv.slice(2);
const option = (name, value) => { const i = args.indexOf(name); return i < 0 ? value : args[i + 1]; };
const first = Number(option('--seed', 1)), count = Number(option('--count', 10)), cases = Number(option('--cases', 1000)), bode = path.resolve(option('--bin', path.join(root, 'bode'))), node = option('--node', process.execPath);
const gc = option('--gc', ''), jit = option('--jit', ''), only = option('--only', ''), most = Number(option('--show', 40)), one = option('--case', ''), jobs = Number(option('--jobs', 2)), each = Number(option('--each', 1)), textsToo = args.includes('--texts');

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

// ---- what each process has before the cases: shows values without running anything of theirs that could change something
const HEAD = String.raw`'use strict';
const { getPrototypeOf, getOwnPropertyDescriptor, getOwnPropertyNames } = Object, { ownKeys } = Reflect, types = require('node:util').types, toS = Object.prototype.toString, U8 = Uint8Array, slice = Function.prototype.call.bind(String.prototype.slice);
const typedLength = Function.prototype.call.bind(getOwnPropertyDescriptor(getPrototypeOf(U8.prototype), 'length').get), mapEach = Function.prototype.call.bind(Map.prototype.forEach), setEach = Function.prototype.call.bind(Set.prototype.forEach), num = Function.prototype.call.bind(Date.prototype.getTime);
const reSource = (r) => { try { return String(Object.getOwnPropertyDescriptor(RegExp.prototype, 'source').get.call(r)); } catch { return '?'; } };
const bytes = Function.prototype.call.bind(getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength').get);
let budget = 0;
globalThis.show = (v, depth = 0) => {
  if (budget-- < 0) return '…';
  switch (typeof v) {
    case 'string': return v.length > 60 ? JSON.stringify(slice(v, 0, 30)) + '#' + v.length : JSON.stringify(v);
    case 'number': return Object.is(v, -0) ? '-0' : '' + v;
    case 'bigint': { const t = '' + v; return (t.length > 60 ? slice(t, 0, 30) + '#' + t.length : t) + 'n'; }
    case 'symbol': return String(v);
    case 'function': { const n = getOwnPropertyDescriptor(v, 'name'); return 'fn ' + (n && typeof n.value === 'string' ? n.value : '?'); }
    case 'object': break;
    default: return '' + v;
  }
  if (v === null) return 'null';
  if (types.isProxy(v)) return 'proxy';
  if (depth > 3) return '{…}';
  const go = (x) => show(x, depth + 1);
  if (types.isNativeError(v)) return (getOwnPropertyDescriptor(getPrototypeOf(v) ?? {}, 'name')?.value ?? '?') + '<' + String(getOwnPropertyDescriptor(v, 'message')?.value) + '>';
  const own = (skip) => { let t = '', n = 0; for (const k of ownKeys(v)) { if (skip && typeof k === 'string' && (k === 'length' || skip === 1 && /^\d+$/.test(k))) continue; if (n++ > 12) { t += ' …'; break; } const d = getOwnPropertyDescriptor(v, k); t += ' ' + String(k) + (d.enumerable ? '' : '~') + (d.configurable ? '' : '!') + ('value' in d ? (d.writable ? '=' : ':') + go(d.value) : ' accessor'); } return t; };
  const p = getPrototypeOf(v), kind = p === null ? 'null' : getOwnPropertyDescriptor(p, 'constructor')?.value?.name ?? (typeof getOwnPropertyDescriptor(p, Symbol.toStringTag)?.value === 'string' ? getOwnPropertyDescriptor(p, Symbol.toStringTag).value : '-');
  const more = Object.isExtensible(v) ? '' : '|';
  if (types.isTypedArray(v)) { const n = typedLength(v); let t = ''; for (let i = 0; i < n && i < 20; i++) t += (i ? ',' : '') + v[i]; return kind + more + '(' + n + ')[' + t + ']' + own(1); }
  if (types.isAnyArrayBuffer(v)) { let n = -1; try { n = bytes(v); } catch { n = v.byteLength; } return kind + more + '(' + n + ')'; }
  if (Array.isArray(v)) { let t = '', n = v.length; for (let i = 0; i < n && i < 24; i++) { const d = getOwnPropertyDescriptor(v, i); t += (i ? ',' : '') + (d ? ('value' in d ? go(d.value) : 'accessor') + (d.writable === false ? ':' : '') : ''); } return kind + more + '(' + n + ')[' + t + ']' + own(1); }
  if (types.isMap(v)) { let t = ''; mapEach(v, (x, k) => { t += go(k) + '=>' + go(x) + ' '; }); return kind + '{' + t + '}' + own(); }
  if (types.isSet(v)) { let t = ''; setEach(v, (x) => { t += go(x) + ' '; }); return kind + '{' + t + '}' + own(); }
  if (types.isDate(v)) return 'Date(' + num(v) + ')' + own();
  if (types.isRegExp(v)) return '/' + reSource(v) + '/' + own();
  return kind + more + '{' + own() + '}';
};
let log = [];
globalThis.say = (...a) => { if (log.length < 60) { budget = 60; log.push(a.map((x) => show(x)).join(' ')); } };
/** Runs f and notes what it gives. */
globalThis.r = (f) => { let v; try { v = f(); } catch (e) { say('!', e); return undefined; } say(v); return v; };
/** A value that does something when it is converted. */
globalThis.ev = (act, v, how = 0) => { let done = false; const go = () => { if (!done) { done = true; act(); } return v; };
  return how === 0 ? { valueOf: go, toString: go } : how === 1 ? { [Symbol.toPrimitive](hint) { say(hint); return go(); } } : { get valueOf() { go(); return () => v; }, toString: () => v }; };
/** A function that does something at its n-th call. */
globalThis.cb = (act, f, n = 1) => { let i = 0; return function (...a) { if (++i === n) act(); if (i > 300) throw new Error('enough'); return f.apply(this, a); }; };
globalThis.px = (t, quiet) => new Proxy(t, quiet ? {} : new Proxy({}, { get(_, trap) { return (...a) => { say(trap, typeof a[1] === 'object' ? 0 : a[1]); return Reflect[trap](...a); }; } }));
globalThis.detach = (b) => { structuredClone(b, { transfer: [b] }); };
globalThis.churn = () => { const all = []; for (let i = 0; i < 300; i++) all.push({ i, t: 'x' + i }, [i, i + 0.5]); return all.length; };
globalThis.it = (list, act, at = 1) => ({ [Symbol.iterator]() { let i = 0; return { next(...a) { if (i === at) act(); return i < list.length ? { value: list[i++], done: false } : { value: 'end', done: true }; }, return(v) { say('return'); return {}; } }; } });
const loose = [];
process.on('unhandledRejection', (e) => { say('unhandled', e); });
(async () => {
  const fs = require('node:fs'), list = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')), from = Number(process.argv[3] ?? 0);
  for (let i = from; i < list.length; i++) {
    log = [];
    let f;
    fs.writeSync(1, i + '\t');
    try { f = (0, eval)('(function () {' + list[i] + '\n})'); } catch (e) { say('source', e); }
    try { if (f) f(); } catch (e) { say('!!', e); }
    for (let k = 0; k < 6; k++) await null;
    await new Promise(setImmediate);
    fs.writeSync(1, log.join(' ; ').replace(/[\n\r\t]/g, ' ').slice(0, 6000) + '\n');
  }
})();
`;

// ---- the functions
const AVOID = /^(Date|Date\.now|Error\.prepareStackTrace|Math\.random|Atomics\.(wait|waitAsync|notify|pause)|Function|globalThis|SuppressedError|FinalizationRegistry.*|WeakRef|Symbol\.keyFor)$/;
const LOCAL = /Locale|localeCompare|Temporal|Intl/;
function everything() {
  const all = [];
  const names = ['Object', 'Array', 'String', 'Number', 'Boolean', 'BigInt', 'Symbol', 'Function', 'RegExp', 'Date', 'Map', 'Set', 'WeakMap', 'WeakSet', 'Promise', 'Proxy', 'ArrayBuffer', 'SharedArrayBuffer', 'DataView', 'Uint8Array', 'Float64Array', 'BigInt64Array',
    'Int16Array', 'Error', 'AggregateError', 'TypeError', 'JSON', 'Math', 'Reflect', 'Atomics', 'Iterator', 'DisposableStack', 'AsyncDisposableStack'];
  const add = (path, call, type, fn, kind) => { if (!AVOID.test(path) && !LOCAL.test(path) && (!only || path.includes(only))) all.push({ path, call, type, length: fn?.length ?? 0, kind }); };
  const members = (o, base, type, isStatic) => {
    for (const k of Reflect.ownKeys(o)) {
      if (k === 'constructor' || k === 'prototype' || (typeof k === 'symbol' && !k.description.startsWith('Symbol.'))) continue;
      const at = typeof k === 'symbol' ? `[${k.description}]` : `.${k}`, d = Object.getOwnPropertyDescriptor(o, k);
      if (typeof d.value === 'function') add(`${base}${at}`, isStatic ? `${base}${at}` : `${base}${at}.call`, type, d.value, isStatic ? 'static' : 'method');
      else if (d.get && !isStatic) add(`${base}${at}`, `Object.getOwnPropertyDescriptor(${base}, ${typeof k === 'symbol' ? k.description : JSON.stringify(k)}).get.call`, type, d.get, 'getter');
    }
  };
  for (const n of names) {
    const c = globalThis[n];
    if (typeof c === 'function') { add(n, `new ${n}`, n, c, 'static'); if (['Object', 'Array', 'String', 'Number', 'Boolean', 'BigInt', 'Symbol', 'RegExp', 'Date', 'Error'].includes(n)) add(n, n, n, c, 'static'); }
    members(c, n, n, true);
    if (c.prototype) members(c.prototype, `${n}.prototype`, n, false);
  }
  members(Object.getPrototypeOf(Uint8Array), 'Object.getPrototypeOf(Uint8Array)', 'Typed', true);
  members(Object.getPrototypeOf(Uint8Array.prototype), 'Object.getPrototypeOf(Uint8Array.prototype)', 'Typed', false);
  const protos = { ArrayIterator: '[][Symbol.iterator]()', MapIterator: 'new Map().entries()', SetIterator: 'new Set().values()', StringIterator: "''[Symbol.iterator]()", RegExpIterator: "'a'.matchAll(/a/g)", Generator: '(function* () {})()', HelperIterator: '[].values().map((x) => x)' };
  for (const [type, source] of Object.entries(protos)) members(Object.getPrototypeOf((0, eval)(source)), `Object.getPrototypeOf(${source})`, type, false);
  return all;
}

const VIEWS = ['Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array', 'Float16Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array'];
class Case {
  constructor(r, all) { this.r = r; this.all = all; this.n = 0; this.head = []; this.about = []; }
  /** Declares a thing and what may be done to it meanwhile. */
  make(source, ...acts) { const v = `v${this.n++}`; this.head.push(`const ${v} = ${source};`); for (const a of acts) this.about.push(a.replaceAll('$', v)); return v; }
  act() {
    const r = this.r;
    if (this.about.length === 0 || r.chance(0.06)) return r.of(['churn()', 'globalThis.gc?.()', "{ throw 'thrown'; }", "say('acts')"]);
    return r.of(this.about) + (r.chance(0.3) ? '; churn()' : '');
  }
  number() { return this.r.of(['0', '1', '2', '3', '5', '8', '-1', '-2', '-0', '0.5', '1.5', '-1.5', '7.999', 'NaN', 'Infinity', '-Infinity', '15', '16', '17', '31', '32', '33', '63', '64', '65', '100', '255', '256', '2**31', '2**31 - 1', '-(2**31)', '2**32', '2**32 - 1', '2**32 - 2', '2**53', '2**53 - 1', '-(2**53)', '1e21', '1e-7', '5e-324', '1.7976931348623157e308']); }
  small() { return this.r.of(['0', '1', '2', '3', '4', '5', '-1', '-3', '6', '8', '10', 'undefined', '1.5', 'NaN', '-0', "'2'", 'null', 'true']); }
  text() { return this.r.of(["''", "'a'", "'abc'", "'abcabcabc'", "'0'", "'1'", "'12'", "'-0'", "'length'", "'constructor'", "'__proto__'", "'x'.repeat(100)", "'ab'.repeat(600)", "'\\ud83d\\ude00'", "'\\ud83d'", "'\\ude00a'", "'\\u0130\\u00df\\ufb01'", "'\\u0000'", "'a,b,,c'", "'$1$&$<n>$$'", "' \\t1e3 '", "'0x1F'", "'4294967295'", "'4294967294'", "'1.0'", "'toString'", "'2020-01-01T00:00:00Z'", "'[1,{\"a\":[]}]'", "'yes, no'", "'\\u2028'", "('q'.repeat(300) + 'r'.repeat(300))", "'(a)(?<n>b)?'"]); }
  primitive() { return this.r.of([() => this.number(), () => this.small(), () => this.text(), () => this.r.of(['undefined', 'null', 'true', 'false', '10n', '-1n', '0n', '2n**64n', '-(2n**63n)', '2n**200n', 'Symbol.iterator', "Symbol('s')", "Symbol.for('t')"])])(); }
  hostile(v) { return `ev(() => { ${this.act()}; }, ${v}, ${this.r.int(3)})`; }
  list() { const r = this.r; return `[${Array.from({ length: r.int(7) }, () => (r.chance(0.12) ? '' : r.chance(0.6) ? r.int(20) : r.chance(0.1) ? this.any(2) : this.primitive())).join(', ')}]`; }
  callback() {
    const r = this.r, body = r.of(['(a) => a', '(a, b) => a > b', '(a, b) => (a < b ? -1 : a > b ? 1 : 0)', '() => true', '() => false', '(...a) => a.length', '(a, b) => b', "(...a) => (say('cb', ...a), a[0])", '(a) => [a, a]', '() => undefined', '(a, b) => a + b', '(a) => a % 2', '() => ({})', '(a, b) => b - a', 'function () { say(this); return 1; }', "() => { throw new Error('cb'); }", 'async (a) => a', '(a) => ({ value: a, done: false })', '(x) => new Set([x])']);
    return r.chance(0.55) ? `cb(() => { ${this.act()}; }, ${body}, ${1 + r.int(4)})` : `(${body})`;
  }
  view() {
    const r = this.r, kind = r.of(VIEWS), big = kind.startsWith('Big'), size = globalThis[kind].BYTES_PER_ELEMENT, n = r.int(9), shape = r.int(5);
    let v;
    if (shape === 0) v = this.make(`new ${kind}([${Array.from({ length: n }, () => (big ? `${r.int(300) - 100}n` : r.of([r.int(300) - 100, 1.5, 'NaN', '-0'])))}])`, 'detach($.buffer)', '$.fill($[0])', '$.sort()');
    else if (shape < 4) {
      const b = this.make(`new ArrayBuffer(${n * size}, { maxByteLength: ${size * 16} })`, '$.resize(0)', `$.resize(${size * 16})`, `$.resize(${size * r.int(5)})`, `$.resize(${size * r.int(5) + 1})`, 'detach($)', '$.transfer()');
      const at = Math.min(n, r.int(3)) * size;
      v = this.make(`new ${kind}(${b}, ${at}${r.chance(0.5) ? `, ${r.int(n - at / size + 1)}` : ''})`, '$[0] = $[1]', '$.reverse()');
      this.head.push(`for (let i = 0; i < ${v}.length; i++) ${v}[i] = ${big ? 'BigInt(i * 7 % 5)' : 'i * 7 % 5'};`);
    } else v = this.make(`new ${kind}(new SharedArrayBuffer(${n * size}, { maxByteLength: ${size * 16} }))`, `$.buffer.grow(${size * 16})`, '$[0] = $[1]');
    return v;
  }
  array() {
    const r = this.r, i = r.int(6);
    return this.make(r.of([() => this.list(), () => this.list(), () => this.list(), () => `Array.from({ length: ${r.of([10, 30, 70, 200])} }, (_, i) => i * 7 % 11)`, () => `new Array(${r.of([0, 1, 5, 40])})`, () => `Object.assign(${this.list()}, { ${r.of([40, 300, 100000])}: 1 })`, () => `(class A extends Array {}).from(${this.list()})`, () => `Array.from({ length: 50 }, (_, i) => 'k' + i)`, () => 'Object.freeze([1, 2, 3])', () => `Object.assign(${this.list()}, { name: 1, more: 2, third: 3, fourth: 4 })`, () => '[1.5, 2.5, , 3.5]'])(),
      '$.length = 0', '$.length = 1', `$.length = ${r.int(60)}`, '$.push(1, 2, 3)', '$.shift()', '$.unshift(7)', '$.splice(1, 2)', `$.splice(1, 0, ${this.list().slice(1, -1) || 0})`, `delete $[${i}]`, '$[5000] = 1', '$.reverse()', '$.sort()', "Object.defineProperty($, 1, { get() { return say('g1'), 9; }, configurable: true })", 'Object.freeze($)', 'Object.preventExtensions($)', "Object.defineProperty($, 'length', { writable: false })",
      'Object.setPrototypeOf($, null)', 'Object.setPrototypeOf($, [7, 8, 9, 10])', '$.fill($)', `for (let i = 0; i < 100; i++) $.push(i)`, "$.constructor = { [Symbol.species]: function (n) { return $; } }", "$.constructor = { [Symbol.species]: function (n) { return new Proxy([], {}); } }");
  }
  keyed(type) {
    const r = this.r, inner = Array.from({ length: r.int(12) }, (_, i) => (r.chance(0.8) ? i : this.primitive()));
    return this.make(type === 'Map' ? `new Map([${inner.map((k) => `[${k}, ${r.int(9)}]`)}])` : `new Set([${inner}])`, '$.clear()', '$.delete(1)', '$.delete(0)', type === 'Map' ? '$.set(99, 1)' : '$.add(99)', type === 'Map' ? "for (let i = 20; i < 60; i++) $.set(i, i)" : 'for (let i = 20; i < 60; i++) $.add(i)', 'for (let i = 0; i < 9; i++) $.delete(i)', '$.clear(); ' + (type === 'Map' ? '$.set(1, 1)' : '$.add(1)'));
  }
  plain() {
    const r = this.r;
    return this.make(r.of([() => '{}', () => '{ a: 1, b: 2 }', () => `{ get a() { ${this.act()}; return 1; }, b: 2, c: 3 }`, () => `{ length: ${this.small()}, 0: 'z', 1: ${this.primitive()}, 2: 2 }`, () => `{ get length() { ${this.act()}; return 3; }, 0: 5, 2: 6 }`, () => `{ length: 3, get 0() { ${this.act()}; return 1; }, 1: 2, 2: 3 }`, () => 'Object.create(null)', () => 'Object.create({ up: 1 }, { a: { value: 1, enumerable: true } })', () => `{ toJSON() { ${this.act()}; return [1]; } }`,
      () => `{ size: ${this.small()}, has: ${this.callback()}, keys() { ${this.act()}; return [1, 2, 3][Symbol.iterator](); } }`, () => `{ value: ${this.primitive()}, writable: ${r.chance(0.5)}, configurable: ${r.chance(0.5)} }`, () => `{ get: ${this.callback()}, enumerable: true, configurable: true }`, () => `{ then: ${this.callback()} }`, () => `{ [Symbol.toStringTag]: ${this.primitive()} }`, () => 'Object.freeze({ a: 1, b: [1] })', () => `(() => { const o = {}; for (let i = 0; i < 40; i++) o['k' + i] = i; return o; })()`,
      () => `{ maxByteLength: ${this.r.of(['0', '8', '64', '-1', '2**53'])} }`, () => `{ cause: ${this.primitive()} }`, () => `{ mode: ${this.r.of(["'longest'", "'strict'", "'shortest'", '1'])}, padding: ${this.any(2)} }`, () => `{ alphabet: ${this.r.of(["'base64url'", "'base64'", '1'])}, lastChunkHandling: ${this.r.of(["'strict'", "'loose'", "'stop-before-partial'"])} }`])(),
    '$.a = 5', 'delete $.a', 'delete $.b', '$.z = 1', 'Object.freeze($)', 'Object.setPrototypeOf($, null)', 'Object.setPrototypeOf($, { b: 8, q: 1 })', "Object.defineProperty($, 'b', { get() { say('gb'); return 3; }, enumerable: true, configurable: true })", "for (let i = 0; i < 30; i++) $['n' + i] = i", '$.length = 1');
  }
  regexp() {
    const r = this.r;
    return this.make(`/${r.of(['a', '(a)(b)?', '(?<n>b)|(c)', '', '^', 'b*', '(?:)', '[^]', '\\d+', '(?=a)', '.', '$', 'a|ab', '(?<!a)b', '\\ud83d'])}/${r.of(['', 'g', 'y', 'gy', 'gu', 'i', 'gi', 'd', 'gd', 'gv', 'm'])}`, '$.lastIndex = 0', '$.lastIndex = 1', '$.lastIndex = 1000', "$.compile('b', 'g')", "$.compile('(((c)))')", `$.lastIndex = ${this.number()}`, `$.exec = () => null`, "$.exec = cb(() => {}, () => { const m = ['ab', 'a']; m.index = 1; return m; })", "$.exec = cb(() => {}, () => ({ length: 3, index: 1e9, 0: 'abc' }), 1)", "Object.defineProperty($, 'lastIndex', { writable: false })", "Object.defineProperty($, 'flags', { get() { say('flags'); return 'gu'; } })", 'Object.freeze($)', "$.constructor = { [Symbol.species]: function (s, f) { say('species', f); return /b/g; } }");
  }
  iterator() {
    const r = this.r;
    return this.make(r.of([() => `it(${this.list()}, () => { ${this.act()}; }, ${r.int(3)})`, () => `${this.array()}[Symbol.iterator]()`, () => `${this.keyed('Map')}.entries()`, () => `${this.keyed('Set')}.values()`, () => `(function* () { try { yield 1; ${this.act()}; yield 2; yield 3; } finally { say('fin'); ${r.of(['yield 9;', '', "return 'r';", "throw new Error('fin');"])} } })()`, () => `it([1, 2, 3, 4], () => { ${this.act()}; })[Symbol.iterator]()`, () => `Iterator.from(it([5, 6], () => {}))`,
      () => `${this.array()}.values().${r.of(['map', 'filter', 'flatMap'])}(${this.callback()})`, () => `${this.array()}.values().${r.of(['take', 'drop'])}(${r.int(4)})`, () => "'a\\ud83d\\ude00b'[Symbol.iterator]()", () => `'aXbXc'.matchAll(${this.regexp()})`, () => `${this.view()}.values()`])(), '$.next?.()', '$.return?.()', "$.next = () => ({ value: 1, done: true })", "$.next = () => 5", "$.throw?.(new Error('t'))", '$.return = undefined');
  }
  /** Something of a type, mostly. */
  typed(type) {
    const r = this.r;
    switch (type) {
      case 'Array': return r.chance(0.8) ? this.array() : r.of([() => this.plain(), () => this.view(), () => `px(${this.array()}, ${r.chance(0.5)})`])();
      case 'Typed': return r.chance(0.95) ? this.view() : this.any();
      case 'Uint8Array': case 'Float64Array': case 'BigInt64Array': case 'Int16Array': return this.view();
      case 'Map': case 'Set': return this.keyed(type);
      case 'WeakMap': return this.make('new WeakMap([[Array, 1], [Map, 2]])');
      case 'WeakSet': return this.make('new WeakSet([Array, Map])');
      case 'String': return r.chance(0.8) ? this.text() : this.any();
      case 'Number': return r.chance(0.9) ? this.number() : 'new Number(5)';
      case 'BigInt': return r.of(['10n', '-255n', '2n**70n', 'Object(5n)', '0n']);
      case 'Boolean': return r.of(['true', 'new Boolean(false)']);
      case 'Symbol': return r.of(['Symbol.iterator', "Object(Symbol('q'))", "Symbol('w')", 'Symbol()']);
      case 'Function': return r.of([() => '(function f(a, b) { return say(this, ...arguments), a; })', () => this.callback(), () => 'class A { constructor() { this.a = new.target === A; } }', () => 'Math.max', () => '(function f() {}).bind(null, 1)', () => `px(${this.callback()}, true)`, () => 'Array', () => 'function* g() {}', () => 'async () => {}'])().replace(/^(class|function|async)(.*)$/s, '($1$2)');
      case 'RegExp': return this.regexp();
      case 'Date': return this.make(`new Date(${r.of(['0', 'NaN', '1e12', '-1e12', '8.64e15', '2020, 1, 29, 5'])})`, '$.setTime(NaN)', '$.setTime(5e11)', '$.setTime(0)');
      case 'Promise': return this.make(r.of(['Promise.resolve(1)', "(() => { const p = Promise.reject(new Error('no')); p.catch(() => {}); return p; })()", 'new Promise(() => {})']), "$.then = () => { say('then'); }", '$.constructor = { [Symbol.species]: function (e) { e(() => {}, () => {}); } }', '$.constructor = 5');
      case 'ArrayBuffer': return r.chance(0.5) ? `${this.view()}.buffer` : this.make(`new ArrayBuffer(${r.int(20)}, { maxByteLength: 64 })`, '$.resize(0)', '$.resize(3)', '$.resize(64)', 'detach($)', '$.transfer(5)', '$.constructor = { [Symbol.species]: function (n) { return new ArrayBuffer(n, { maxByteLength: 100 }); } }', '$.constructor = { [Symbol.species]: function (n) { return $; } }');
      case 'SharedArrayBuffer': return this.make(`new SharedArrayBuffer(${r.int(20)}, { maxByteLength: 64 })`, '$.grow(64)', '$.grow(20)', '$.constructor = { [Symbol.species]: function (n) { return $; } }');
      case 'DataView': return this.make(`new DataView(${this.typed('ArrayBuffer')})`, 'detach($.buffer)', '$.buffer.resize?.(1)', '$.buffer.resize?.(64)');
      case 'Atomics': return this.view();
      case 'Error': case 'AggregateError': case 'TypeError': return this.make(r.of(["new Error('e')", "new TypeError('t', { cause: 1 })", "new AggregateError([1], 'g')"]), "$.name = 'N'", '$.message = 5', "$.name = undefined", "$.stack = 'st'");
      case 'Iterator': case 'ArrayIterator': case 'MapIterator': case 'SetIterator': case 'StringIterator': case 'RegExpIterator': case 'Generator': case 'HelperIterator': return this.iterator();
      case 'DisposableStack': case 'AsyncDisposableStack': return this.make(`(() => { const s = new ${type}(); s.defer(() => say('d1')); s.adopt(1, (x) => say('d2', x)); return s; })()`, '$.dispose?.()', '$.disposeAsync?.()', "$.defer(() => { throw new Error('d'); })", '$.move()');
      default: return r.chance(0.6) ? this.plain() : this.any();
    }
  }
  any(depth = 0) {
    const r = this.r;
    if (depth > 1) return this.primitive();
    return r.of([() => this.primitive(), () => this.primitive(), () => this.number(), () => this.small(), () => this.small(), () => this.hostile(this.small()), () => this.hostile(this.number()), () => this.hostile(this.text()), () => this.callback(), () => this.callback(), () => this.array(), () => this.plain(), () => this.view(), () => this.regexp(), () => this.iterator(),
      () => this.keyed(r.of(['Map', 'Set'])), () => `px(${this.plain()})`, () => `px(${this.array()})`, () => (this.n ? `v${r.int(this.n)}` : '0'), () => (this.n ? `v${r.int(this.n)}` : '1'), () => this.typed(r.of(['Date', 'Error', 'Promise', 'Function', 'ArrayBuffer', 'DataView', 'Symbol', 'String']))])();
  }
  /** What a function mostly gets at this place. */
  argument(f, i) {
    const r = this.r, p = f.path;
    if (r.chance(0.12)) return this.any();
    if (/repeat|padStart|padEnd/.test(p) && i === 0) return r.of([() => this.small(), () => '2**20', () => '2**29', () => r.of(['1e9', '2**31', '-1', 'NaN', 'Infinity', '2**53']), () => this.hostile('3')])();
    if (/^(Reflect|Object)\./.test(p) && !p.includes('prototype') && i === 0) return p === 'Object.fromEntries' ? r.of([() => this.iterator(), () => this.keyed('Map'), () => `[[1, 2], ['a', ${this.any(1)}]]`])() : p === 'Reflect.apply' || p === 'Reflect.construct' ? this.typed('Function') : r.of([() => this.plain(), () => this.plain(), () => this.array(), () => this.view(), () => `px(${this.plain()})`, () => this.typed('Function')])();
    if (/Array\.from|\.from$|^(Map|Set|Uint8Array|Float64Array|Int16Array|BigInt64Array|Iterator\.(from|concat|zip)|AggregateError)$|Promise\.(all|any|race)|fromAsync/.test(p) && i === 0) return r.of([() => this.iterator(), () => this.array(), () => this.plain(), () => this.view(), () => this.typed('ArrayBuffer'), () => this.keyed('Set'), () => this.text()])();
    if (/(union|intersection|difference|symmetricDifference|isSubsetOf|isSupersetOf|isDisjointFrom)$/.test(p)) return r.of([() => this.keyed('Set'), () => this.keyed('Map'), () => this.plain()])();
    if (/^Atomics|DataView.prototype/.test(p)) return i === 0 && p.startsWith('Atomics') ? this.view() : r.of([() => this.small(), () => this.hostile(this.small()), () => this.hostile(r.of(['1n', '3'])), () => r.of(['5n', '7']), () => this.number()])();
    if (/^JSON/.test(p)) return i === 0 ? r.of([() => this.any(), () => this.array(), () => this.plain(), () => r.of(["'[1,2,{\"a\":[3,null],\"b\":{\"__proto__\":1}}]'", "'{\"a\":1,\"a\":2,\"0\":3}'", "'[1,]'", "'{\"a\":01}'", "'\"\\\\ud83d\"'", "'[[[[1]]],{}]'", "' 1e999'"])])() : i === 1 ? r.of([() => this.callback(), () => `['a', 1, ${this.any(1)}]`, () => this.any()])() : this.any(1);
    if (/String.prototype.*(match|replace|search|split)/i.test(p) && i === 0 && r.chance(0.6)) return this.regexp();
    if (/RegExp.prototype/.test(p) && i === 0) return r.chance(0.8) ? r.of(["'abcabcabc'", "'aXbXc'", "'\\ud83d\\ude00b\\ud83d'", "''", this.hostile("'abab'")]) : this.any();
    if (/(every|some|map|filter|find\w*|forEach|reduce\w*|flatMap|groupBy|sort|toSorted|then|catch|finally|getOrInsertComputed|defer|adopt|try)$/i.test(p) && i === (/groupBy|adopt/.test(p) ? 1 : 0)) return this.callback();
    if (/^(Reflect|Object)\.(define|get|set|has|delete|own)/i.test(p) && i === 1) return r.of([() => this.text(), () => r.of(["'a'", "'b'", '0', '1', "'length'"]), () => this.hostile("'a'"), () => this.plain()])();
    if (/defineProperty$/.test(p) && i === 2) return this.plain();
    return r.of([() => this.small(), () => this.small(), () => this.hostile(this.small()), () => this.hostile(this.small()), () => this.number(), () => this.text(), () => this.any(), () => this.hostile(this.number())])();
  }
  step() {
    const r = this.r, f = r.of(this.all), list = [];
    if (f.kind !== 'static') list.push(r.chance(0.94) ? this.typed(f.type) : this.any());
    const n = f.kind === 'getter' ? 0 : r.chance(0.6) ? f.length : r.int(5);
    for (let i = 0; i < n; i++) list.push(this.argument(f, i));
    const call = `${f.call}(${list.join(', ')})`, at = this.n++;
    this.head.push(`const v${at} = r(() => ${call});`);
  }
  make_() {
    const steps = 1 + this.r.int(3);
    for (let i = 0; i < steps; i++) this.step();
    for (let i = 0; i < this.n && i < 12; i++) this.head.push(`say(${`v${i}`});`);
    return this.head.join('\n');
  }
}

const all = everything();
// (what waits for the functions of the language's texts of time zones and locales is left to others)
const sources = (seed) => { const r = new Random(seed); return Array.from({ length: cases }, () => new Case(r, all).make_()); };
const dir = fs.mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(), 'apifuzz-')), program = path.join(dir, 'run.js');
fs.writeFileSync(program, HEAD);
const env = (bin) => ({ ...process.env, TZ: 'UTC', ...(bin === bode ? { ...(gc && { BODE_GC: gc }), ...(jit && { BODE_JIT: jit }) } : {}) });
const run = (bin, file, from) => new Promise((done) => {
  const p = spawn(bin, ['--expose-gc', '--no-warnings', program, file, String(from)], { env: env(bin), stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '', end;
  let last = Date.now();
  const timer = setInterval(() => {
    let pages = 0;
    try { pages = Number(fs.readFileSync(`/proc/${p.pid}/statm`, 'utf8').split(' ')[1]); } catch {}
    if (Date.now() - last > 10000) end ??= 'hangs';
    if (pages * 4096 > 900e6) end ??= 'takes more than 900 MB';
    if (end) p.kill('SIGKILL');
  }, 50);
  p.stdout.setEncoding('utf8').on('data', (t) => { out += t; last = Date.now(); });
  p.stderr.setEncoding('utf8').on('data', (t) => { err = (err + t).slice(-3000); });
  p.on('close', (code, signal) => { clearInterval(timer); done({ out, err, end: end ?? signal ?? code }); });
});
/** All lines, going on behind a case that ends the process. */
async function lines(bin, file, n) {
  const got = [];
  for (let from = 0; from < n;) {
    const { out, err, end } = await run(bin, file, from), list = out.split('\n');
    for (const l of list) { const t = l.indexOf('\t'); if (t > 0) { got[Number(l.slice(0, t))] = l.slice(t + 1); from = Number(l.slice(0, t)) + 1; } }
    if (end === 0) break;
    const rest = list.at(-1);
    if (!rest) { got[Math.min(from, n - 1)] ??= `ENDED ${end} ${err.trim()}`; from++; continue; }
    got[from - 1] = `ENDED ${end} ${err.trim().split('\n').slice(-6).join(' | ')}`;
  }
  return got;
}
if (one) {
  const [s, n] = one.split(':').map(Number), source = sources(s)[n], file = path.join(dir, 'one.json');
  fs.writeFileSync(file, JSON.stringify([source]));
  console.log(source);
  for (const bin of [node, bode]) console.log(`\n${bin === node ? 'Node' : 'bode'}: ${(await lines(bin, file, 1))[0]?.replaceAll(' ; ', '\n  ')}`);
  fs.rmSync(dir, { recursive: true });
  process.exit(0);
}
/** Whether two results only differ in the texts of errors. */
const plainText = (t) => t.replace(/<.*>$/, '<>');
const textOnly = (x, y) => x.length === y.length && x.every((t, i) => t === y[i] || (/^("!"|"!!"|\w*Error<)/.test(t) && plainText(t) === plainText(y[i])));
const mask = (t) => t.replace(/-?\d+(\.\d+)?(e[+-]?\d+)?n?/g, '0').replace(/"(?:[^"\\]|\\.)*"(?!!)/g, (q) => (q === '"!"' || q === '"!!"' ? q : '""')).slice(0, 220);
const groups = new Map();
let different = 0, ended = 0, done = 0, texts = 0;
const work = async (seed) => {
  const list = sources(seed), file = path.join(dir, `${seed}.json`);
  fs.writeFileSync(file, JSON.stringify(list));
  const [a, b] = [await lines(node, file, list.length), await lines(bode, file, list.length)];
  for (let i = 0; i < list.length; i++) {
    done++;
    if (a[i] === b[i] || a[i]?.startsWith('ENDED')) continue;
    different++;
    const x = (a[i] ?? '').split(' ; '), y = (b[i] ?? '').split(' ; '), at = x.findIndex((t, k) => t !== y[k]), k = at < 0 ? x.length : at;
    const end = b[i]?.startsWith('ENDED'), mild = !end && textOnly(x, y);
    if (end) ended++;
    if (mild) texts++;
    const name = end ? `ends ${mask(b[i]).slice(0, 200)}` : `${mask(x[k] ?? 'nothing')}\n    ${mask(y[k] ?? 'nothing')}`, group = groups.get(name) ?? { mild, end, times: 0, list: [] };
    group.times++;
    if (group.list.length < 3) group.list.push(`--- ${seed}:${i}\n${list[i]}\n  Node: ${x.slice(k, k + 3).join(' ; ').slice(0, 400)}\n  bode: ${y.slice(k, k + 3).join(' ; ').slice(0, 900)}`);
    groups.set(name, group);
  }
  fs.rmSync(file);
};
const waiting = Array.from({ length: count }, (_, i) => first + i);
await Promise.all(Array.from({ length: jobs }, async () => { while (waiting.length) await work(waiting.shift()); }));
fs.rmSync(dir, { recursive: true });
const rank = (g) => (g.end ? 0 : g.mild ? 2 : 1);
const sorted = [...groups].sort(([, a], [, b]) => rank(a) - rank(b) || b.times - a.times);
let shown = 0;
for (const [name, g] of sorted) {
  if (g.mild && !textsToo) continue;
  if (shown++ === most) break;
  console.log(`\n=== ${g.times} times: ${name}\n${g.list.slice(0, each).join('\n')}`);
}
console.log(`${done} cases of ${all.length} functions, ${different} differ in ${groups.size} ways: ${ended} end the process, ${texts} only in the texts of errors`);
process.exitCode = different > 0 ? 1 : 0;
