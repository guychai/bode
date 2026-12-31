// The short ways of built-in functions rely on things that a program may change: iterators and their `next`, species and constructors, own properties, subclasses, the
// methods of dates, tags, `toJSON`. Each short way here meets each such change twice: with code that is new, and with code that has become warm without it.
'use strict';
const assert = require('node:assert');

// what a program does, as text: each use is a function of its own, so nothing is known of it at first
const uses = {
  'Array.from': ['(x) => Array.from(x)', () => [1, 2, 3]],
  'Array.from set': ['(x) => Array.from(x)', () => new Set([1, 2, 3])],
  'Array.from map': ['(x) => Array.from(x)', () => new Map([[1, 2]])],
  'Array.from values': ['(x) => Array.from(x)', () => new Set([4, 5]).values()],
  'Array.from generator': ['(x) => Array.from(x)', () => steps()],
  'Array.from steps': ['(x) => Array.from(x, (v) => v)', () => ({ __proto__: Walk.prototype, n: 0 })],
  'Array.from arguments': ['(x) => { function f() { return Array.from(arguments); } return f(x, 2); }', () => 1],
  'slice.call arguments': ['(x) => { function f() { return Array.prototype.slice.call(arguments, 1); } return f(0, x, 2); }', () => 1],
  'spread arguments': ['(x) => { function f() { return [...arguments]; } return f(x, 2); }', () => 1],
  'spread set': ['(x) => [...x]', () => new Set([1, 2, 3])],
  'new Set': ['(x) => new Set(x)', () => [1, 2, 2]],
  'new Set generator': ['(x) => new Set(x)', () => steps()],
  'new Map': ['(x) => new Map(x)', () => [[1, 2], [3, 4]]],
  flatMap: ['(x) => x.flatMap((v) => [v, [v]])', () => [1, 2, 3]],
  'flatMap to values': ['(x) => x.flatMap((v) => v)', () => [1, [2, 3]]],
  'filter Boolean': ['(x) => x.filter(Boolean)', () => [1, 0, 3]],
  'splice out': ['(x) => { const r = x.splice(1, 1); return [r, x]; }', () => [1, 2, 3]],
  'splice in': ['(x) => { const r = x.splice(1, 0, 9); return [r, x]; }', () => [1, 2, 3]],
  'splice in place of': ['(x) => { const r = x.splice(1, 1, 9); return [r, x]; }', () => [1, 2, 3]],
  pop: ['(x) => [x.pop(), x.length]', () => []],
  shift: ['(x) => [x.shift(), x.length]', () => []],
  'tag of list': ['(x) => Object.prototype.toString.call(x)', () => [1]],
  'tag of object': ['(x) => Object.prototype.toString.call(x)', () => ({ a: 1 })],
  'tag of number': ['(x) => Object.prototype.toString.call(x)', () => 5],
  'tag of boolean': ['(x) => Object.prototype.toString.call(x)', () => true],
  'tag of date': ['(x) => Object.prototype.toString.call(x)', () => new Date(5)],
  getTime: ['(x) => x.getTime()', () => new Date(5)],
  'date - date': ['(x) => x - new Date(3)', () => new Date(5)],
  'date < date': ['(x) => x < new Date(3)', () => new Date(5)],
  'plus date': ['(x) => +x', () => new Date(5)],
  'text of boolean': ['(x) => "" + x + String(x) + `${x}`', () => true],
  'text * number': ['(x) => x * 2', () => '21'],
  'number == text': ['(x) => 21 == x', () => '21'],
  'JSON.stringify': ['(x) => JSON.stringify(x)', () => ({ a: 1, b: [2, 'c', new Date(5)] })],
  'JSON.stringify list': ['(x) => JSON.stringify(x)', () => [1, true, 'x', 7]],
  'spread object': ['(x) => ({ a: 0, ...(x && { b: 1 }), ...x })', () => ({ c: 3 })],
  'spread nothing': ['(x) => ({ a: 0, ...(x && { b: 1 }) })', () => false],
  'key of digits': ['(x) => x["5"]', () => ({ a: 1, 5: 'five' })],
  'key of digits, none': ['(x) => x["7"]', () => ({ a: 1 })],
  'key of digits in list': ['(x) => x["1"]', () => [5, 6]],
  'Object.is': ['(x) => Object.is(x, x)', () => NaN],
  parseFloat: ['(x) => parseFloat(x)', () => '1.5'],
  concat: ['(x) => "a".concat(x, 1, true)', () => 'b'],
  toFixed: ['(x) => x.toFixed(2)', () => 1.005],
  'Object.fromEntries': ['(x) => Object.fromEntries(x)', () => [['a', 1], ['b', 2]]],
  'Object.fromEntries map': ['(x) => Object.fromEntries(x)', () => new Map([['a', 1], ['b', 2]])],
  'Array.from map.values()': ['(x) => Array.from(x.values())', () => new Map([[1, 2], [3, 4]])],
  'spread map.keys()': ['(x) => [...x.keys()]', () => new Map([[1, 2], [3, 4]])],
  'names of a list': ['(x) => { const r = []; for (const k in x) r.push(k); return r; }', () => [1, 2]],
  'keys and entries of a list': ['(x) => [Object.keys(x), Object.entries(x)]', () => [1, 2]],
  'day of a date': ['(x) => [x.getUTCFullYear(), x.getUTCHours()]', () => new Date(5)],
  'same plain data': ['(x) => same(x, { a: 1, b: [2] })', () => ({ a: 1, b: [2] })],
  'same lists': ['(x) => same(x, [1, 2])', () => [1, 2]],
  'counts under numbers': ['(x) => { const o = {}; for (const k of x) o[k] = (o[k] || 0) + 1; return o; }', () => [3, 1, 3]],
  'class of lists': ['(x) => { class A extends Array {} const a = new A(); a.push(x); return a; }', () => 1],
  'class of maps': ['(x) => { class A extends Map {} const a = new A(); a.set(x, 2); return a; }', () => 1],
  'loop over matches': ['(x) => { const r = []; for (const m of x) { r.push(m[0]); if (r.length > 4) break; } return r; }', () => 'a1b22c333'.matchAll(/\d+/g)],
  'first of the matches': ['(x) => { for (const m of x) return m[0]; }', () => 'a1b22c333'.matchAll(/\d+/g)],
  'spread matches': ['(x) => [...x].map((m) => m[0])', () => 'a1b22c333'.matchAll(/\d+/g)],
  'matches of a text': ['(x) => { const r = []; for (const m of x.matchAll(/(?:)|z/g)) r.push(m.index); return r; }', () => 'abc'],
  'replaceAll': ['(x) => x.replaceAll(/b|z/g, "-")', () => 'abcb'],
  'split by a pattern': ['(x) => x.split(/b|z/)', () => 'abcb'],
  'matches at once': ['(x) => x.match(/b|z/g)', () => 'abcb'],
  'delete and set': ['(x) => { x.delete(1); x.set(1, 2); return [...x.keys()]; }', () => new Map([[1, 1], [3, 3]])],
};
// (Node's own code goes through lists with the iterators of the program here, which is no more than how it is made)
const { isDeepStrictEqual } = require('node:util');
globalThis.same = (a, b) => { const r = isDeepStrictEqual(a, b); seen.length = 0; return r; };
function* steps() { yield 1; yield 2; }
class Walk { constructor() { this.n = 0; } [Symbol.iterator]() { return this; } next() { return { done: this.n++ > 1, value: this.n }; } }

const ofArrays = Object.getPrototypeOf([][Symbol.iterator]()), ofSets = Object.getPrototypeOf(new Set().values()), ofMaps = Object.getPrototypeOf(new Map().entries()), ofAll = Object.getPrototypeOf(ofArrays), ofMatches = Object.getPrototypeOf(''.matchAll(/a/g)), ofGenerators = Object.getPrototypeOf(steps.prototype);
/** Puts property `key` of `o` in for as long as the use lasts. */
const put = (o, key, value) => { const was = Object.getOwnPropertyDescriptor(o, key); Object.defineProperty(o, key, { ...value, configurable: true }); return () => { if (was) Object.defineProperty(o, key, was); else delete o[key]; }; };
const seen = [], method = (f) => ({ value: f, writable: true }), getter = (f) => ({ get: f });
const mine = function* () { yield 'mine'; }, once = (name) => function () { seen.push(name); this.did = !this.did; return { done: !this.did, value: name }; };
const isObject = (x) => typeof x === 'object' && x !== null;
class Other extends Array { constructor(...a) { super(...a); seen.push('Other'); } }

// what it changes: [for the whole program (returns the way back), or for the value (returns the value)]
const hooks = {
  nothing: [],
  'iterator of arrays': [() => put(Array.prototype, Symbol.iterator, method(mine))],
  'iterator of sets': [() => put(Set.prototype, Symbol.iterator, method(mine))],
  'iterator of maps': [() => put(Map.prototype, Symbol.iterator, method(mine))],
  'iterator of iterators': [() => put(ofAll, Symbol.iterator, method(mine))],
  'getter of the iterator': [() => { const f = Set.prototype.values; return put(Set.prototype, Symbol.iterator, getter(() => { seen.push('get'); return f; })); }],
  'next of arrays': [() => put(ofArrays, 'next', method(once('next')))],
  'next of sets': [() => put(ofSets, 'next', method(once('next')))],
  'next of maps': [() => put(ofMaps, 'next', method(once('next')))],
  'next of generators': [() => put(ofGenerators, 'next', method(once('next')))],
  'next of matches': [() => put(ofMatches, 'next', method(once('next')))],
  'iterator of matches': [() => put(ofMatches, Symbol.iterator, method(mine))],
  'return of iterators': [() => put(ofAll, 'return', method(() => { seen.push('return'); return {}; }))],
  'exec of patterns': [() => { let n = 0; return put(RegExp.prototype, 'exec', method(function (text) { seen.push(`exec ${text}`); return n++ < 2 ? [`my ${n}`] : null; })); }],
  'flags of patterns': [() => put(RegExp.prototype, 'flags', getter(() => { seen.push('flags'); return 'gy'; }))],
  'match of patterns': [() => put(RegExp.prototype, Symbol.match, getter(() => { seen.push('match'); return undefined; }))],
  'matchAll of patterns': [() => put(RegExp.prototype, Symbol.matchAll, method(() => { seen.push('matchAll'); return [{ index: 'mine' }]; }))],
  'replace of patterns': [() => put(RegExp.prototype, Symbol.replace, method(() => { seen.push('replace'); return 'mine'; }))],
  'split of patterns': [() => put(RegExp.prototype, Symbol.split, method(() => { seen.push('split'); return 'mine'; }))],
  'species of patterns': [() => put(RegExp, Symbol.species, getter(() => { seen.push('species'); return RegExp; }))],
  'next of steps': [() => put(Walk.prototype, 'next', method(once('next')))],
  'species': [() => put(Array, Symbol.species, getter(() => { seen.push('species'); return Other; }))],
  'constructor of arrays': [() => put(Array.prototype, 'constructor', method({ [Symbol.species]: Other }))],
  'own iterator': [, (x) => { if (isObject(x)) put(x, Symbol.iterator, method(mine)); return x; }],
  'own constructor': [, (x) => { if (Array.isArray(x)) x.constructor = { [Symbol.species]: Other }; return x; }],
  'own property': [, (x) => { if (isObject(x)) x.extra = 1; return x; }],
  'own next': [, (x) => { if (isObject(x) && typeof x.next === 'function') put(x, 'next', method(once('own next'))); return x; }],
  'subclass': [, (x) => {
    if (Array.isArray(x)) return Other.from(x);
    if (x instanceof Set) return new (class More extends Set { *[Symbol.iterator]() { yield 'more'; } })(x);
    if (x instanceof Map) return new (class More extends Map { delete(k) { seen.push(`delete ${k}`); return super.delete(k); } })(x);
    if (x instanceof Date) return new (class More extends Date { getTime() { return 77; } valueOf() { return 78; } toJSON() { return 'more'; } })(x);
    return x;
  }],
  'subclass that adds nothing': [, (x) => (Array.isArray(x) ? (class Same extends Array {}).from(x) : x instanceof Set ? new (class Same extends Set {})(x) : x instanceof Map ? new (class Same extends Map {})(x) : x instanceof Date ? new (class Same extends Date {})(x) : x)],
  'frozen': [, (x) => (isObject(x) ? Object.freeze(x) : x)],
  'no prototype': [, (x) => (isObject(x) && !(Symbol.iterator in x && !Array.isArray(x)) && !(x instanceof Date) ? Object.setPrototypeOf(x, Array.isArray(x) ? { __proto__: Array.prototype } : null) : x)],
  'hole': [, (x) => { if (Array.isArray(x) && x.length > 1) delete x[1]; return x; }],
  'hole that the prototype fills': [() => put(Array.prototype, 1, { value: 'up', writable: true }), (x) => { if (Array.isArray(x) && x.length > 1) delete x[1]; return x; }],
  'number in Object.prototype': [() => put(Object.prototype, 7, { value: 'seven', writable: true })],
  'setter in Object.prototype': [() => put(Object.prototype, 'b', { get() { return 'up'; }, set(v) { seen.push('set b'); } })],
  'setter under a number in Object.prototype': [() => put(Object.prototype, 3, { get() { return 'up'; }, set(v) { seen.push('set 3'); } })],
  'add of sets': [() => { const { add } = Set.prototype; return put(Set.prototype, 'add', method(function (v) { seen.push(`add ${v}`); return add.call(this, v); })); }],
  'set of maps': [() => { const { set } = Map.prototype; return put(Map.prototype, 'set', method(function (k, v) { seen.push(`set ${k}`); return set.call(this, k, v); })); }],
  'tag of all objects': [() => put(Object.prototype, Symbol.toStringTag, { value: 'All' })],
  'tag of arrays': [() => put(Array.prototype, Symbol.toStringTag, { value: 'Rows' })],
  'tag of numbers': [() => put(Number.prototype, Symbol.toStringTag, getter(() => 'Num'))],
  'tag of booleans': [() => put(Boolean.prototype, Symbol.toStringTag, { value: 'Bool' })],
  'own tag': [, (x) => { if (isObject(x)) put(x, Symbol.toStringTag, { value: 'Own' }); return x; }],
  'getTime': [() => put(Date.prototype, 'getTime', method(() => 99))],
  'valueOf of dates': [() => put(Date.prototype, 'valueOf', method(() => 98))],
  'toPrimitive of dates': [() => put(Date.prototype, Symbol.toPrimitive, method((hint) => `97${seen.push(hint) ? '' : ''}`))],
  'own valueOf': [, (x) => { if (x instanceof Date) x.valueOf = () => 96; return x; }],
  'text of booleans': [() => put(Boolean.prototype, 'toString', method(() => 'changed'))],
  'number of texts': [() => put(String.prototype, 'valueOf', method(() => 5))],
  'toJSON of dates': [() => put(Date.prototype, 'toJSON', method(() => 'json'))],
  'toJSON of all': [() => put(Object.prototype, 'toJSON', method(function (key) { return typeof this === 'object' && !Array.isArray(this) ? `json ${key}` : this; }))],
  'toJSON of numbers': [() => put(Number.prototype, 'toJSON', method(() => 'n'))],
  'own toJSON': [, (x) => { if (isObject(x)) Object.defineProperty(x, 'toJSON', { value: () => 'own' }); return x; }],
  'the functions themselves': [() => {
    const back = [[Object, 'fromEntries'], [Object, 'keys'], [Map.prototype, 'values'], [Date.prototype, 'getUTCHours'], [Array, 'from'], [Array.prototype, 'slice'], [Array.prototype, 'flatMap'], [Array.prototype, 'filter'], [Array.prototype, 'splice'], [Array.prototype, 'pop'], [Array.prototype, 'shift'], [Object.prototype, 'toString'], [JSON, 'stringify'], [Object, 'is'], [globalThis, 'parseFloat'], [globalThis, 'String'], [String.prototype, 'concat'], [Number.prototype, 'toFixed'], [Map.prototype, 'delete']]
      .map(([o, name]) => put(o, name, method(() => `my ${name}`)));
    return () => back.forEach((f) => f());
  }],
};

const { stringify } = JSON, { from } = Array, { isArray } = Array, { call } = Function.prototype, entries = Map.prototype.entries, values = Set.prototype.values, tags = Object.prototype.toString;
/** A value as text, made while nothing is changed. */
function show(v, deep = 0) {
  if (isArray(v)) { const l = []; for (let i = 0; i < v.length; i++) l.push(i in v ? show(v[i], deep + 1) : '-'); return `${v.constructor?.name ?? '?'}[${l.join()}]`; }
  if (v instanceof Set) return `Set{${[...values.call(v)].map((x) => show(x)).join()}}`;
  if (v instanceof Map) return `Map{${[...entries.call(v)].map((x) => show(x)).join()}}`;
  if (v instanceof Date) return 'date';
  if (isObject(v)) return `{${Object.entries(v).map(([k, x]) => `${k}:${deep > 3 ? '' : show(x, deep + 1)}`).join()}}`;
  return typeof v === 'string' ? stringify(v) : Object.is(v, -0) ? '-0' : String(v);
}
/** One use while a change is there: what it gives, or how it fails, and what was called on the way. */
function under([change, turn], f, make) {
  let x = make();
  if (turn) x = turn(x);
  seen.length = 0;
  const back = change?.();
  let r, e;
  try { r = f(x); } catch (err) { e = err; } finally { back?.(); }
  const said = seen.join();
  return `${e ? `${e.name}: ${e.message}` : show(r)}${said && ` after ${said}`}`;
}

const lines = [];
for (const [use, [text, make]] of Object.entries(uses)) {
  const fresh = () => (0, eval)(text), usual = under([], fresh(), make);
  for (const [name, hook] of Object.entries(hooks)) {
    const cold = under(hook, fresh(), make), f = fresh();
    for (let i = 0; i < 400; i++) f(make());
    const warm = under(hook, f, make);
    if (warm !== cold) assert.fail(`${use}, ${name}: ${warm} once it is warm, ${cold} before`);
    // and the code that was warm goes on as before, also with one after the other
    for (let i = 0; i < 30; i++) f(make());
    if (under([], f, make) !== usual) assert.fail(`${use}, after ${name}: ${under([], f, make)}, not ${usual}`);
    for (let i = 0; i < 60; i++) { const got = under(hook, f, make); if (got !== cold) assert.fail(`${use}, ${name}, again: ${got}, not ${cold}`); f(make()); }
    if (cold !== usual) lines.push(`${use}, ${name}: ${cold}`);
  }
}
if (process.argv[2] === 'show') console.log(lines.join('\n'));
// (what Node says to all of them)
assert.strictEqual(`${lines.length} ${require('node:crypto').createHash('sha256').update(lines.join('\n')).digest('hex').slice(0, 16)}`, '247 c0d8e7007dadf961');
console.log('changed_hooks: ok');
