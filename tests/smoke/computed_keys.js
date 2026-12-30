'use strict';
// Object literals with computed keys: machine code makes the properties like an assignment, which must not show where the two differ.
const assert = require('node:assert');
const many = (f, n = 3000) => { for (let i = 0; i < n; i++) f(i); };
const S = Symbol('s'), T = Symbol('t'), K = ['a', 'b', 'c', 'd'], say = [];
const shown = (o) => Reflect.ownKeys(o).map((k) => { const d = Reflect.getOwnPropertyDescriptor(o, k); return `${String(k)}:${'value' in d ? d.value : 'get'}:${+!!d.writable}${+d.enumerable}${+d.configurable}`; }).join(' ');

const one = (k, v) => ({ [k]: v }), two = (k, l, v) => ({ x: 1, [k]: v, y: 2, [l]: v + 1, z: 3 });
many((i) => assert.strictEqual(shown(one(K[i & 3], i)), `${K[i & 3]}:${i}:111`));
many((i) => assert.strictEqual(shown(two(K[i & 3], K[i & 1], i)), (i & 3) < 2 ? `x:1:111 ${K[i & 3]}:${i + 1}:111 y:2:111 z:3:111` : `x:1:111 ${K[i & 3]}:${i}:111 y:2:111 ${K[i & 1]}:${i + 1}:111 z:3:111`));
// numbers, texts of numbers, symbols, objects, and texts that were just joined
many((i) => assert.strictEqual(shown(one(i % 5, i)), `${i % 5}:${i}:111`));
many((i) => assert.strictEqual(shown(one([1, '1', -0, 1.5, 'x' + (i % 7), S, T, null, undefined, true][i % 10], 2)), `${[1, 1, 0, 1.5, 'x' + (i % 7), 'Symbol(s)', 'Symbol(t)', null, undefined, true][i % 10]}:2:111`));
many((i) => { const o = { [S]: i, [T]: 1, [S]: i + 1 }; assert.strictEqual(o[S], i + 1); assert.strictEqual(shown(o), `Symbol(s):${i + 1}:111 Symbol(t):1:111`); });
let turn = 0;
const key = { toString() { say.push('key'); return K[turn++ & 1]; } };
many((i) => { say.length = 0; const o = { [key]: say.push('value'), [key]: say.push('second') }; assert.deepStrictEqual(say, ['key', 'value', 'key', 'second']); assert.strictEqual(Object.keys(o).length, 2); });

// `__proto__` that is computed is a property like others, and one that is not is the prototype
const proto = (k, p) => ({ __proto__: p, [k]: 7 });
many((i) => { const o = one(i % 3 ? 'a' : '__proto__', i); assert.strictEqual(Object.getPrototypeOf(o), Object.prototype); assert.strictEqual(shown(o), `${i % 3 ? 'a' : '__proto__'}:${i}:111`); });
// prototypes with setters and constants, and those that are proxies: nothing of them is asked
const setter = { set a(v) { throw new Error('called'); }, get b() { return 1; } }, constant = Object.freeze({ a: 1, b: 2 }), proxy = new Proxy({}, { set() { throw new Error('trapped'); }, defineProperty() { throw new Error('trapped'); }, has() { throw new Error('trapped'); } });
many((i) => { const p = [setter, constant, proxy, null, Object.prototype, []][i % 6], o = proto(K[i & 1], p); assert.strictEqual(shown(o), `${K[i & 1]}:7:111`); assert.strictEqual(Object.getPrototypeOf(o), p); });
// over an accessor and a constant of the same literal
many((i) => assert.strictEqual(shown({ get a() { return 1; }, b: 2, [K[i & 1]]: 3 }), i & 1 ? 'a:get:011 b:3:111' : 'a:3:111 b:2:111'));
many((i) => assert.strictEqual(shown({ [K[i & 1]]: 3, get a() { return 1; } }), i & 1 ? 'b:3:111 a:get:011' : 'a:get:011'));
// spreads before and behind, and what comes after a call
const all = { a: 1, b: 2, c: 3 }, other = { b: 5, e: 6 };
many((i) => assert.strictEqual(shown({ ...all, [K[i & 3]]: 9 }), ['a:9:111 b:2:111 c:3:111', 'a:1:111 b:9:111 c:3:111', 'a:1:111 b:2:111 c:9:111', 'a:1:111 b:2:111 c:3:111 d:9:111'][i & 3]));
many((i) => assert.strictEqual(shown({ [K[i & 3]]: 9, ...other }), [`a:9:111 b:5:111 e:6:111`, 'b:5:111 e:6:111', 'c:9:111 b:5:111 e:6:111', 'd:9:111 b:5:111 e:6:111'][i & 3]));
const get = (i) => (i % 500 === 499 ? Object(i) : i);
many((i) => { const o = { p: get(i), [K[i & 3]]: get(i), q: get(i), r: 1 }; assert.strictEqual(+o.p + +o.q, 2 * i); assert.deepStrictEqual(Object.keys(o), ['p', K[i & 3], 'q', 'r']); });
// many properties: more than an object has room for, and more than have shapes
many((i) => { const o = {}; let s = ''; for (let j = 0; j < 40; j++) { const x = { a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7, ['k' + j]: j, h: 8 }; s += x['k' + j] + x.h; } assert.strictEqual(s.length, 78); }, 60);

// a rest leaves out what was read by a computed key: one that is always the same, one that changes, symbols, numbers, objects; and spreads of objects with symbols
const src = { a: 1, b: 2, [S]: 3, c: 4 }, omit = (o, k) => { const { [k]: v, ...r } = o; return [v, shown(r)]; };
many((i) => { const { [K[0]]: v, ...r } = src; assert.strictEqual(v, 1); assert.strictEqual(shown(r), 'b:2:111 c:4:111 Symbol(s):3:111'); });
many((i) => { const { [S]: v, ...r } = src; assert.strictEqual(v, 3); assert.strictEqual(shown(r), 'a:1:111 b:2:111 c:4:111'); });
many((i) => { const { [K[i >> 9 & 1]]: v, b, [S]: w = 0, ...r } = src; assert.deepStrictEqual([v, b, w], [1 + (i >> 9 & 1), 2, 3]); assert.strictEqual(shown(r), i >> 9 & 1 ? 'a:1:111 c:4:111' : 'c:4:111'); });
many((i) => assert.deepStrictEqual(omit(src, [S, 'a', 'b', 'c', 'none', T][i % 6]), [[3, 'a:1:111 b:2:111 c:4:111'], [1, 'b:2:111 c:4:111 Symbol(s):3:111'], [2, 'a:1:111 c:4:111 Symbol(s):3:111'], [4, 'a:1:111 b:2:111 Symbol(s):3:111'], [undefined, 'a:1:111 b:2:111 c:4:111 Symbol(s):3:111'], [undefined, 'a:1:111 b:2:111 c:4:111 Symbol(s):3:111']][i % 6]));
many((i) => assert.deepStrictEqual(omit([5, 6], i & 1 ? 1 : '0'), i & 1 ? [6, '0:5:111'] : [5, '1:6:111']));
many((i) => { say.length = 0; const { [key]: v, ...r } = src; assert.deepStrictEqual(say, ['key']); assert.strictEqual(shown(r), v === 1 ? 'b:2:111 c:4:111 Symbol(s):3:111' : 'a:1:111 c:4:111 Symbol(s):3:111'); });
many((i) => { const { a: { [K[i & 1]]: x, ...p }, [`${'n'}${'p'}`]: y, ...q } = { a: { a: 1, b: 2 }, np: 5, z: i }; assert.deepStrictEqual([x, p, y, q], [1 + (i & 1), i & 1 ? { a: 1 } : { b: 2 }, 5, { z: i }]); });
many((i) => { let x, r; ({ [K[i & 1]]: x, ...r } = src); assert.strictEqual(x, 1 + (i & 1)); ({ [K[i & 1]]: x = r, ...r.rest } = {}); assert.strictEqual(x, r); assert.deepStrictEqual(r.rest, {}); });
// options of several shapes that are spread, among them what is no plain object, and rests by several keys
const forms = [{ a: 1 }, { b: 1, a: 2 }, { [S]: 1, a: 3 }, { c: 1, d: 2, e: 3, a: 4, f: 5, g: 6 }, Object.assign(() => 1, { a: 5 }), Object.assign([7], { a: 6 }), Object.create({ z: 1 }, { a: { value: 7, enumerable: true }, h: { value: 1 } }), { get a() { return 8; } }, new (class { a = 9; })(), null, 'x'];
for (const m of [2, 3, 4, forms.length]) many((i) => {
  const o = forms[i % m], n = i % m, r = { x: i, ...o, y: 2 };
  assert.strictEqual(r.a, [1, 2, 3, 4, 5, 6, 7, 8, 9][n]); assert.strictEqual(r.x + r.y, i + 2); assert.strictEqual(r.h, undefined);
  assert.strictEqual(shown({ ...o }), ['a:1:111', 'b:1:111 a:2:111', 'a:3:111 Symbol(s):1:111', 'c:1:111 d:2:111 e:3:111 a:4:111 f:5:111 g:6:111', 'a:5:111', '0:7:111 a:6:111', 'a:7:111', 'a:8:111', 'a:9:111', '', '0:x:111'][n]);
  assert.strictEqual(Object.keys({ a: 0, ...o, ...forms[(i >> 3) % m] }).length >= 1, true);
});
const seen = (function* () { for (;;) { const { [yield 1]: v, ...r } = yield 2; yield shown(r) + v; } })();
many((i) => { assert.strictEqual(seen.next().value, 2); assert.strictEqual(seen.next(src).value, 1); assert.strictEqual(seen.next(i & 1 ? S : 'a').value, i & 1 ? 'a:1:111 b:2:111 c:4:1113' : 'b:2:111 c:4:111 Symbol(s):3:1111'); }, 600);
class Priv { #p = 1; a = 2; [S] = 3; static has(o) { return #p in o; } }
many((i) => { const o = { ...new Priv(), [T]: i }; assert.ok(!Priv.has(o)); assert.strictEqual(shown(o), `a:2:111 Symbol(s):3:111 Symbol(t):${i}:111`); const { a, ...r } = new Priv(); assert.strictEqual(shown(r), 'Symbol(s):3:111'); assert.ok(!Priv.has(r)); });
many((i) => { const o = { [S]: get(i), q: 1 }, p = { [T]: 1, ...o, [S]: get(i) }; assert.strictEqual(+p[S], i); assert.strictEqual(shown({ ...p, ...o }), `q:1:111 Symbol(t):1:111 Symbol(s):${i}:111`); });

// Object.prototype changes once all is hot
let called = 0;
Object.defineProperty(Object.prototype, 'c', { set() { called++; }, configurable: true });
Object.defineProperty(Object.prototype, S, { value: 1, writable: false, configurable: true });
many((i) => { assert.strictEqual(shown(one(K[i & 3], i)), `${K[i & 3]}:${i}:111`); assert.strictEqual(shown({ [S]: i }), `Symbol(s):${i}:111`); const o = { p: get(i), c: get(i) }; assert.ok(Object.hasOwn(o, 'c')); });
delete Object.prototype.c; delete Object.prototype[S];
assert.strictEqual(called, 0);
console.log('ok');
