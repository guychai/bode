'use strict';
// Sets and maps made of lists, sets taken apart again, the greatest of a list, and descriptors: the short ways in machine code and the long ones have to agree.
const assert = require('node:assert');
const hot = (f, ...args) => { let r; for (let i = 0; i < 3000; i++) r = f(...args); return r; };
const values = [undefined, null, true, false, 0, -0, 1, -1.5, NaN, Infinity, 'a', '', 'long text '.repeat(9), Symbol.iterator, 12345678901234567890n, 7n, {}, [], () => 1];

// a set made of a list, and a list made of the set
{
  const spread = (s) => [...s], from = (s) => Array.from(s), beside = (s) => [0, ...s, 1], both = (s, t) => [...s, ...t];
  for (let n = 0; n <= 40; n++) {
    const list = Array.from({ length: n }, (_, i) => (i < values.length ? values[i] : i * 3)), want = [];
    for (const v of list) if (!want.some((w) => w === v || (w !== w && v !== v))) want.push(Object.is(v, -0) ? 0 : v);
    const s = hot((x) => new Set(x), list);
    assert.strictEqual(s.size, want.length);
    for (const f of [spread, from]) { const got = hot(f, s); assert.strictEqual(got.length, want.length); for (let i = 0; i < got.length; i++) assert(Object.is(got[i], want[i])); got.push(1); assert.strictEqual(got.length, want.length + 1); }
    assert.deepStrictEqual(hot(beside, s), [0, ...want, 1]);
    assert.deepStrictEqual(hot(both, s, new Set([1, 'q'])), [...want, 1, 'q']);
    for (const v of list) assert(s.has(v));
    // entries that were deleted, and then all new ones
    if (n > 2) { s.delete(want[1]); assert.deepStrictEqual(hot(spread, s), want.filter((_, i) => i !== 1)); assert.deepStrictEqual(hot(from, s), want.filter((_, i) => i !== 1)); s.add(want[1]); assert.strictEqual(hot(spread, s).at(-1), want[1]); }
    s.clear(); assert.deepStrictEqual(hot(spread, s), []); assert.deepStrictEqual(hot(from, s), []);
  }
  const large = new Set(Array.from({ length: 5000 }, (_, i) => i ^ 1));
  let sum = 0; for (let i = 0; i < 50; i++) { const l = spread(large), m = from(large); assert.strictEqual(l.length, 5000); sum += l[4999] + m[0]; } assert.strictEqual(sum, 50 * 4999);
}

// iterators of them, new and begun, while others go through the same map
{
  const keys = (m) => [...m.keys()], vals = (m) => [...m.values()], rest = (it) => [...it], two = (m) => { const it = m.keys(); it.next(); const a = [...it], b = [...it]; return [a, b, it.next()]; };
  for (let n = 0; n < 12; n++) {
    const m = new Map(Array.from({ length: n }, (_, i) => [values[i], values[i + 4]])), s = new Set(m.keys()), ks = [], vs = [];
    m.forEach((v, k) => { ks.push(k); vs.push(v); });
    assert.deepStrictEqual(hot(keys, m), ks); assert.deepStrictEqual(hot(vals, m), vs); assert.deepStrictEqual(hot(keys, s), ks); assert.deepStrictEqual(hot(vals, s), ks);
    assert.deepStrictEqual(hot(two, m), [ks.slice(1), [], { value: undefined, done: true }]);
    const it = m.values(); if (n > 3) { it.next(); it.next(); m.delete(ks[0]); m.delete(ks[2]); m.set('new', 'last'); assert.deepStrictEqual(rest(it), [...vs.slice(3), 'last']); assert.deepStrictEqual(rest(it), []); }
    assert.deepStrictEqual(hot(vals, m).length, m.size); assert.deepStrictEqual(hot(keys, m).length, m.size);
    // the entries move up once nobody goes through the map any more
    for (let i = 0; i < 100; i++) { m.set(i + 0.5, i); if (i > 5) m.delete(i - 5.5); }
    assert.strictEqual(keys(m).length, m.size); assert.strictEqual(vals(m).at(-1), 99);
  }
  const it = new Map([[1, 2]]).keys(); it[Symbol.iterator] = function* () { yield 'own'; }; assert.deepStrictEqual(hot(rest, it), ['own']);
  const proto = Object.getPrototypeOf(it), next = proto.next, m = new Map([[1, 2]]); let calls = 0; hot(keys, m);
  proto.next = function() { calls++; return next.call(this); }; assert.deepStrictEqual(keys(m), [1]); assert.strictEqual(calls, 2); proto.next = next; assert.deepStrictEqual(keys(m), [1]);
}

// copies, which have nothing in common with what they were made of
{
  const copySet = (s) => new Set(s), copyMap = (m) => new Map(m), union = (s) => s.union(new Set());
  for (const n of [0, 1, 4, 5, 8, 9, 31, 32, 33, 64, 200]) for (const gone of [false, true]) {
    const s = new Set(Array.from({ length: n }, (_, i) => (i % 3 ? i : `k${i}`))), m = new Map([...s].map((v) => [v, [v]]));
    if (gone && n > 2) { s.delete(1); m.delete(1); }
    for (const [f, x] of [[copySet, s], [copyMap, m], [union, s]]) {
      const y = hot(f, x); assert.notStrictEqual(y, x); assert.deepStrictEqual([...y], [...x]);
      for (const k of x.keys()) assert(y.has(k)); assert(!y.has('no'));
      const before = [...x]; for (let i = 0; i < 50; i++) { if (f === copyMap) y.set(`new${i}`, i); else y.add(`new${i}`); } assert.strictEqual(y.size, x.size + 50); for (let i = 0; i < 50; i++) assert(y.has(`new${i}`));
      for (const k of x.keys()) y.delete(k); assert.strictEqual(y.size, 50); assert.deepStrictEqual([...x], before); for (const k of x.keys()) assert(x.has(k));
    }
  }
  // many that live on, among others that do not
  const kept = []; for (let i = 0; i < 30000; i++) { const s = new Set([i, i + 1, i + 2]); if (i % 100 === 0) kept.push(new Map([[i, s]]), s); }
  for (let i = 0; i < 300; i++) { assert.deepStrictEqual([...kept[2 * i + 1]], [i * 100, i * 100 + 1, i * 100 + 2]); assert.strictEqual(kept[2 * i].get(i * 100), kept[2 * i + 1]); }
}

// the same keys twice, and pairs
{
  const make = (x) => new Map(x);
  for (const [list, want] of [[[[1, 'a'], [1, 'b'], [2, 'c']], [[1, 'b'], [2, 'c']]], [[[-0, 1], [0, 2]], [[0, 2]]], [[[NaN, 1], [NaN, 2]], [[NaN, 2]]], [[['x', 1, 9], ['y', 2]], [['x', 1], ['y', 2]]]]) assert.deepStrictEqual([...hot(make, list)], want);
  for (const bad of [[1], [[1, 2], 3], [null]]) assert.throws(() => hot(make, bad), { name: 'TypeError', message: /is not an entry object/ });
  assert.deepStrictEqual([...hot(make, [[1]])], [[1, undefined]]);
  assert.deepStrictEqual([...hot((x) => new Set(x), [1, , 2, , 1])], [1, undefined, 2]);
  const many = Array.from({ length: 300 }, (_, i) => [i % 100, i]); const m = make(many); assert.strictEqual(m.size, 100); for (let i = 0; i < 100; i++) assert.strictEqual(m.get(i), 200 + i);
}

// what a program changes counts from then on, and not before
{
  const make = (x) => new Set(x), pairs = (x) => new Map(x), spread = (s) => [...s], from = (s) => Array.from(s), list = [3, 4], s = new Set(list);
  hot(make, list); hot(pairs, [[1, 2]]); hot(spread, s); hot(from, s);
  class Loud extends Set { add(v) { super.add(v * 2); return this; } }
  assert.deepStrictEqual([...hot((x) => new Loud(x), list)], [6, 8]);
  const add = Set.prototype.add, set = Map.prototype.set, seen = [];
  Set.prototype.add = function(v) { seen.push(v); return add.call(this, v); };
  make(list); assert.deepStrictEqual(seen, [3, 4]); Set.prototype.add = add; make(list); assert.strictEqual(seen.length, 2);
  Map.prototype.set = function(k, v) { seen.push(v); return set.call(this, k, v); };
  pairs([[1, 2]]); assert.strictEqual(seen.length, 3); Map.prototype.set = set; pairs([[1, 2]]); assert.strictEqual(seen.length, 3);
  Object.defineProperty(Set.prototype, 'add', { get() { seen.push('get'); return add; }, configurable: true });
  make(list); assert.strictEqual(seen.at(-1), 'get'); Object.defineProperty(Set.prototype, 'add', { value: add, writable: true, configurable: true });
  Set.prototype.add = 1; assert.throws(() => make(list), TypeError); assert.strictEqual(make().size, 0); Set.prototype.add = add;
  const own = new Set(list); own[Symbol.iterator] = function* () { yield 'own'; };
  assert.deepStrictEqual(spread(own), ['own']); assert.deepStrictEqual(from(own), ['own']);
  const iterate = Set.prototype[Symbol.iterator];
  Set.prototype[Symbol.iterator] = function* () { yield 'all'; };
  assert.deepStrictEqual(spread(s), ['all']); assert.deepStrictEqual(from(s), ['all']); Set.prototype[Symbol.iterator] = iterate;
  assert.deepStrictEqual(spread(s), list);
  for (const f of [spread, from]) assert.deepStrictEqual([list, 'ab', new Map([[1, 2]]), new Loud([1])].map((x) => f(x)), [[3, 4], ['a', 'b'], [[1, 2]], [2]]);
}

// the greatest and the least of a list
{
  const most = (x) => Math.max(...x), least = (x) => Math.min(...x), more = (x) => Math.max(1, ...x, 2), applied = (x) => Math.max.apply(null, x), reflected = (x) => Reflect.apply(Math.max, null, x);
  hot(most, [1, 2]); hot(least, [1, 2]);
  for (const list of [[1], [3, 1, 2], [-1, -5], [0, -0], [-0, 0], [-0, -0], [1.5, 2, -3e300], [Infinity, 1], [-Infinity], [1, NaN, 2], [NaN], [], ['4', 3], [null, -1], [true, 0], [undefined], [1, , 3], [{ valueOf: () => 9 }, 1], Array.from({ length: 500 }, (_, i) => (i * 7919) % 501)]) {
    let a = -Infinity, b = Infinity;
    for (const v of Array.from(list, Number)) { a = Math.max(a, v); b = Math.min(b, v); }
    for (let i = 0; i < 3; i++) {
      assert(Object.is(hot(most, list), a), `${list}`); assert(Object.is(hot(least, list), b), `${list}`); assert(Object.is(hot(applied, list), a)); assert(Object.is(hot(reflected, list), a)); assert(Object.is(hot(more, list), Math.max(a, 2)));
    }
  }
  assert.throws(() => hot(most, [1n]), TypeError); assert.throws(() => most(5), TypeError);
  assert.throws(() => applied(5), TypeError); assert.strictEqual(applied(), -Infinity); assert.strictEqual(applied({ length: 2, 0: 4, 1: 5 }), 5); assert.throws(() => reflected(), TypeError);
  const max = Math.max; Math.max = () => 'mine'; assert.strictEqual(most([1]), 'mine'); Math.max = max; assert.strictEqual(most([1]), 1);
  for (const [l, r] of [[[3, 4], 5], [[2, 3, 6], 7], [[1, 1, 1, 1], 2], [[], 0], [[-0], 0], [[NaN, Infinity], Infinity], [[NaN, 1, 2], NaN], [Array(9).fill(1), 3], [Array(8).fill(0), 0], [[1, '2', 2], 3]]) assert(Object.is(hot((x) => Math.hypot(...x), l), r), `${l}`);
}

// Reflect.get with a receiver, as traps call it
{
  const get = (t, k, r) => Reflect.get(t, k, r), hidden = Symbol('hidden');
  class Up { get who() { return this.name; } } class Low extends Up { name = 'low'; plain = 1; }
  const o = new Low(), other = { name: 'other', plain: 2 }, list = [5, 6]; o[hidden] = 'h';
  for (const [t, k, r, want] of [[o, 'plain', other, 1], [o, 'who', other, 'other'], [o, 'who', o, 'low'], [o, 'none', other, undefined], [o, hidden, other, 'h'], [list, 1, other, 6], [list, '0', other, 5], [list, 'length', other, 2], [o, 'who', 'text', undefined], [o, 'toString', null, Object.prototype.toString], [Object.create(o), 'who', other, 'other']])
    assert.strictEqual(hot(get, t, k, r), want);
  assert.throws(() => hot(get, 'text', 'length', other), { name: 'TypeError', message: 'Reflect.get called on non-object' });
  const seen = [], p = new Proxy(o, { get(t, k, r) { if (k === 'who') seen.push(r); return Reflect.get(t, k, r); } }), read = (x) => `${x.plain} ${x.who} ${x.none}`;
  assert.strictEqual(hot(read, p), '1 low undefined'); assert(seen.length === 3000 && seen.every((r) => r === p));
  assert.strictEqual(hot(get, p, 'plain', other), 1); assert.strictEqual(hot(get, p, 'who', other), 'other');
  let keyed = 0; assert.strictEqual(get(o, { toString() { keyed++; return 'plain'; } }, other), 1); assert.strictEqual(keyed, 1);
}

// descriptors
{
  const describe = (o, k) => Object.getOwnPropertyDescriptor(o, k), reflect = (o, k) => Reflect.getOwnPropertyDescriptor(o, k);
  const o = { a: 1, get b() { return 2; }, set b(v) {}, 5: 'five', [Symbol.iterator]: 3 }; Object.defineProperty(o, 'hidden', { value: o }); Object.defineProperty(o, 'fixed', { value: 1, enumerable: true });
  const f = function name() {}, table = Object.assign(Object.create(null), { z: 1 });
  for (const g of [describe, reflect]) {
    assert.deepStrictEqual(hot(g, o, 'a'), { value: 1, writable: true, enumerable: true, configurable: true });
    assert.deepStrictEqual(Object.keys(g(o, 'a')), ['value', 'writable', 'enumerable', 'configurable']);
    assert.deepStrictEqual(hot(g, o, 'hidden'), { value: o, writable: false, enumerable: false, configurable: false });
    assert.deepStrictEqual(hot(g, o, 'fixed'), { value: 1, writable: false, enumerable: true, configurable: false });
    assert.deepStrictEqual(Object.keys(hot(g, o, 'b')), ['get', 'set', 'enumerable', 'configurable']);
    assert.strictEqual(hot(g, o, 5).value, 'five'); assert.strictEqual(hot(g, o, '5').value, 'five'); assert.strictEqual(g(o, Symbol.iterator).value, 3);
    assert.strictEqual(hot(g, o, 'none'), undefined); assert.strictEqual(hot(g, table, 'z').value, 1); assert.strictEqual(g(table, 'y'), undefined);
    assert.deepStrictEqual(hot(g, f, 'name'), { value: 'name', writable: false, enumerable: false, configurable: true });
    assert.deepStrictEqual(hot(g, f, 'prototype'), { value: f.prototype, writable: true, enumerable: false, configurable: false });
    assert.strictEqual(hot(g, Math.max, 'length').value, 2); assert.strictEqual(hot(g, [1, 2], 'length').value, 2); assert.strictEqual(hot(g, [1, 2], 1).value, 2);
    assert.strictEqual(g(new Proxy(o, { getOwnPropertyDescriptor: () => undefined, }), 'a'), undefined);
    const d = g(o, 'a'); d.more = 1; d.value = 2; assert.strictEqual(o.a, 1); assert.strictEqual(g(o, 'a').more, undefined);
  }
  assert.strictEqual(hot(describe, 'text', 0).value, 't'); assert.throws(() => reflect('text', 0), TypeError); assert.strictEqual(describe(globalThis, 'performance') === undefined, false);
}
console.log('ok');
