#!/usr/bin/env node
// Differential fuzzing of the built-in functions with hostile arguments, against Node: objects whose valueOf, toString, getters, traps, species and callbacks
// detach, shrink, freeze or empty what the function is working on, lengths and positions near all limits, wrong receivers.
//
//   node tools/apifuzz.mjs [--only TEXT] and the options of tools/fuzz_cases.mjs
//
// Each case makes a few things, calls some functions with them, and shows what became of all. --only takes just the functions whose names contain the text.
import { Random, compare, option } from './fuzz_cases.mjs';

const only = option('--only', '');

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
await compare({ name: 'apifuzz', about: ` of ${all.length} functions`, sources: (seed, cases) => { const r = new Random(seed); return Array.from({ length: cases }, () => new Case(r, all).make_()); } });
