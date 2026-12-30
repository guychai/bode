// Generators that give a few values or none, loops that leave them early, and what may change about them meanwhile, often enough for machine code to do it.
'use strict';
const assert = require('node:assert');
const { inspect } = require('node:util');
const v8 = require('node:v8');
v8.setFlagsFromString('--expose-gc');
const gc = require('node:vm').runInNewContext('gc');
const N = 600;
const log = [];
const many = (f, n = N) => { for (let i = 0; i < n; i++) f(i); };

function* up(n, from = 0, ...rest) { for (let i = 0; i < n; i++) yield from + i; return rest; }
function* none() {}
function* walk(o) { let c = o.up; while (c) { yield c; c = c.up; } }
function* tidy(n) { try { for (let i = 0; i < n; i++) yield i; } finally { log.push('tidy'); } }
function* nested(l) { for (const x of l) { yield x; } }
function* inner(l) { for (const x of tidy(l)) yield x; }
function* star(n) { yield* up(n); yield* [7, 8]; }
function* caught() { try { yield 1; throw new Error('x'); } catch { yield 2; } }
function* sends() { const got = []; for (;;) { const x = yield got.length; if (x === undefined) return got; got.push(x); } }
function* self() { yield this; yield arguments.length; }
const first = (it) => { for (const x of it) return x; };
const sum = (it, most = Infinity) => { let s = 0, k = 0; for (const x of it) { s += +x; if (++k >= most) break; } return s; };
const find = (o, f) => { for (const x of walk(o)) if (f(x)) return x; };

// all of it, some of it, the first one, none
many((i) => {
  assert.strictEqual(sum(up(i % 5, i)), Array.from({ length: i % 5 }, (_, k) => i + k).reduce((a, b) => a + b, 0));
  assert.strictEqual(sum(up(5, 1), i % 7 || 1), [1, 1, 3, 6, 10, 15, 15][i % 7]);
  assert.strictEqual(first(up(3, i)), i);
  assert.strictEqual(first(none()), undefined);
});
const tree = { name: 0, up: { name: 1, up: { name: 2, up: { name: 3, up: null } } } };
many((i) => { const at = i % 5; assert.strictEqual(find(tree, (x) => x.name === at)?.name, at === 0 || at === 4 ? undefined : at); });

// the way out runs what has to be run
many((i) => {
  log.length = 0;
  assert.strictEqual(first(tidy(3)), 0);
  assert.deepStrictEqual(log, ['tidy']);
  assert.strictEqual(first(inner(3)), 0);
  assert.deepStrictEqual(log, ['tidy', 'tidy']);
  assert.strictEqual(first(nested([i, 2])), i);
  assert.strictEqual(first(nested(tidy(2))), 0);
  assert.strictEqual(log.length, 3);
  assert.strictEqual(sum(star(3), 1 + i % 5), [0, 1, 3, 10, 18][i % 5]);
  assert.strictEqual(sum(caught(), 1 + i % 2), [1, 3][i % 2]);
  const l = nested(new Set([1, 2]));
  assert.strictEqual(first(l), 1);
  assert.deepStrictEqual(l.next(), { value: undefined, done: true });
});

// what is over stays over, whatever others do meanwhile
{
  const old = [];
  many((i) => {
    const g = up(2, i);
    if (i % 3 === 0) sum(g); else if (i % 3 === 1) first(g); else g.return(5);
    old.push(g);
    const h = up(3, 100);
    assert.strictEqual(h.next().value, 100);
    assert.deepStrictEqual(g.next(), { value: undefined, done: true });
    assert.deepStrictEqual(g.return(i), { value: i, done: true });
    assert.throws(() => g.throw(new RangeError('r' + i)), { message: 'r' + i });
    assert.strictEqual(first(g), undefined);
    assert.deepStrictEqual([...g], []);
    assert.deepStrictEqual([h.next(), h.next(), h.next()], [{ value: 101, done: false }, { value: 102, done: false }, { value: [], done: true }]);
    if (i % 100 === 0) gc();
  });
  for (const g of old) { assert.strictEqual(inspect(g), 'Object [Generator] {}'); assert.deepStrictEqual(g.next(), { value: undefined, done: true }); }
}

// many at a time, in any order, with things that only they hold
{
  const live = [];
  many((i) => { live.push(nested([{ i }, { i: -i }, 'end' + i])); if (i % 150 === 149) gc(); });
  for (let k = 0; k < 3; k++) for (let i = 0; i < N; i++) assert.deepStrictEqual(live[(i * 7) % N].next(), { value: k === 2 ? 'end' + (i * 7) % N : { i: k ? -((i * 7) % N) : (i * 7) % N }, done: false });
  gc();
  for (const g of live) assert.deepStrictEqual(g.next(), { value: undefined, done: true });
}

// values sent, `this`, arguments, defaults that throw or make others
many((i) => {
  const g = sends();
  assert.deepStrictEqual([g.next('lost').value, g.next(i).value, g.next('b').value, g.next()], [0, 1, 2, { value: [i, 'b'], done: true }]);
  const o = { self };
  assert.deepStrictEqual([...o.self(1, 2, 3)], [o, 3]);
});
function* bad(a = (() => { throw new TypeError('early'); })()) { yield a; }
function* pattern([a, b], { c = first(up(1, 4)) } = {}) { yield a; yield b; yield c; }
many((i) => { assert.throws(() => bad(), { message: 'early' }); assert.strictEqual(first(bad(i)), i); assert.deepStrictEqual([...pattern([i, 2])], [i, 2, 4]); });
many((i) => { const [a, , b] = up(9, i); const [c] = tidy(2); assert.deepStrictEqual([a, b, c], [i, i + 2, 0]); const [d, ...e] = up(3, i); assert.deepStrictEqual([d, e], [i, [i + 1, i + 2]]); });

// one that asks itself, that throws, or that is left by an exception of the loop
function* own() { yield 1; for (const x of it) yield x; }
let it;
many(() => { it = own(); assert.throws(() => sum(it), { message: 'Generator is already running' }); assert.deepStrictEqual(it.next(), { value: undefined, done: true }); });
function* throws(n) { yield n; throw new Error('g' + n); }
many((i) => {
  assert.throws(() => sum(throws(i)), { message: 'g' + i });
  assert.strictEqual(first(throws(i)), i);
  log.length = 0;
  const g = tidy(3);
  assert.throws(() => { for (const x of g) if (x === 1) throw new Error('loop'); }, { message: 'loop' });
  assert.deepStrictEqual(log, ['tidy']);
  assert.deepStrictEqual(g.next(), { value: undefined, done: true });
});

// deep, in each other, and made by functions that are made anew
function* deep(n) { yield n; if (n > 0) for (const x of deep(n - 1)) yield x; }
many((i) => { assert.strictEqual(sum(deep(i % 12)), (i % 12) * (i % 12 + 1) / 2); assert.strictEqual(first(deep(5)), 5); }, 200);
many((i) => { const g = function* (k) { yield k; yield i; }; assert.strictEqual(sum(g(1)), 1 + i); assert.strictEqual(first(g(2)), 2); assert.strictEqual(Object.getPrototypeOf(g(1)), g.prototype); });
class Tree { constructor(l) { this.l = l; } *[Symbol.iterator]() { for (const x of this.l) if (x instanceof Tree) yield* x; else yield x; } *some(n) { yield* this.l.slice(0, n); } static *of(...l) { yield* l; } }
many((i) => { const t = new Tree([1, new Tree([2, 3]), i]); assert.strictEqual(sum(t), 6 + i); assert.strictEqual(first(t), 1); assert.strictEqual(sum(t.some(1)), 1); assert.strictEqual(sum(Tree.of(1, i)), 1 + i); assert.throws(() => new t.some(1), { name: 'TypeError', message: 't.some is not a constructor' }); });

// their prototypes: other ones, none, and with other methods from some moment on
{
  function* p(n) { yield n; yield n + 1; }
  const all = () => { let r = 0; for (const x of p(1)) r += x; return r; }, one = () => { for (const x of p(1)) return x; };
  many(() => { assert.strictEqual(all(), 3); assert.strictEqual(one(), 1); });
  const GP = Object.getPrototypeOf(Object.getPrototypeOf(p())), other = { __proto__: GP, kind: 'other' };
  p.prototype = other;
  many(() => { assert.strictEqual(all(), 3); assert.strictEqual(one(), 1); assert.strictEqual(p(1).kind, 'other'); });
  p.prototype = 5;
  many(() => { assert.strictEqual(all(), 3); assert.strictEqual(one(), 1); assert.strictEqual(Object.getPrototypeOf(p(1)), GP); });
  p.prototype = other;
  let closed = 0;
  other.return = function () { closed++; return {}; };
  many(() => assert.strictEqual(one(), 1));
  assert.strictEqual(closed, N);
  other.return = () => 5;
  assert.throws(one, { name: 'TypeError', message: 'Iterator result 5 is not an object' });
  delete other.return;
  many(() => assert.strictEqual(one(), 1));
  const was = Object.getOwnPropertyDescriptor(GP, 'return');
  GP.return = function (v) { closed--; return was.value.call(this, v); };
  many(() => assert.strictEqual(one(), 1));
  assert.strictEqual(closed, 0);
  Object.defineProperty(GP, 'return', was);
  many(() => assert.strictEqual(one(), 1));
  const next = Object.getOwnPropertyDescriptor(GP, 'next');
  GP.next = function () { const r = next.value.call(this); if (!r.done) r.value *= 10; return r; };
  many(() => { assert.strictEqual(all(), 30); assert.strictEqual(one(), 10); });
  Object.defineProperty(GP, 'next', next);
  many(() => { assert.strictEqual(all(), 3); assert.strictEqual(one(), 1); });
  const IP = Object.getPrototypeOf(GP), iter = Object.getOwnPropertyDescriptor(IP, Symbol.iterator);
  Object.defineProperty(IP, Symbol.iterator, { ...iter, value: function () { return [5, 6][Symbol.iterator](); } });
  many(() => { assert.strictEqual(all(), 11); assert.strictEqual(one(), 5); });
  Object.defineProperty(IP, Symbol.iterator, iter);
  many(() => { assert.strictEqual(all(), 3); assert.strictEqual(one(), 1); });
  // one of them with a method of its own
  const mine = () => { const g = p(1); g.next = () => ({ done: true }); return g; };
  many((i) => assert.strictEqual(sum(i % 2 ? mine() : p(1)), i % 2 ? 0 : 3));
}

// traces and errors on the way
function* traced() { yield new Error('here').stack.split('\n')[1].trim().split(' ')[1]; }
many(() => assert.strictEqual(first(traced()), 'traced'), 60);

// setters of objects of many kinds, whose result is dropped or not
{
  class S { f = 0; get p() { return this.f; } set p(v) { this.f = v; return 'lost'; } }
  class T extends S { a = 1; } class U extends T { b = 2; } class V extends S { c = 3; set p(v) { this.f = v * 2; } }
  const own = () => { const o = { f: 0, get p() { return this.f; }, set p(v) { this.f = -v; } }; return o; };
  const wide = () => { const o = {}; for (let k = 0; k < 9; k++) o['x' + k] = k; Object.defineProperty(o, 'p', { set(v) { this.f = v + 1; }, configurable: true }); return o; };
  const table = () => { const o = { q: 1 }; delete o.q; o.f = 0; Object.setPrototypeOf(o, S.prototype); for (let k = 0; k < 40; k++) { o['y' + k] = k; } delete o.y3; return o; };
  const makes = [() => new S(), () => new T(), () => new U(), () => new V(), own, wide, table, () => ({ p: 0, get f() { return this.p; } }), () => ({ get f() { return this.p; } }), () => Object.assign([], { f: 0 })];
  const put = (o, v) => { o.p = v; }, used = (o, v) => (o.p = v), wants = [(v) => v, (v) => v, (v) => v, (v) => v * 2, (v) => -v, (v) => v + 1, (v) => v, (v) => v, (v) => v, () => 0];
  const l = makes.map((f) => f());
  many((i) => { const k = i % l.length; put(l[k], i); assert.strictEqual(l[k].f, wants[k](i)); assert.strictEqual(used(l[k], i + 1), i + 1); assert.strictEqual(l[k].f, wants[k](i + 1)); }, 4 * N);
  // it calls the one of now
  const d = Object.getOwnPropertyDescriptor(S.prototype, 'p'), to = (o, v) => { o.p = v; return o.f; };
  const three = [new S(), new T(), new U()];
  many((i) => assert.strictEqual(to(three[i % 3], i), i));
  Object.defineProperty(S.prototype, 'p', { set(v) { this.f = v + 5; } });
  many((i) => assert.strictEqual(to(three[i % 3], i), i + 5));
  Object.defineProperty(S.prototype, 'p', { get: d.get, set: undefined });
  for (let i = 0; i < 40; i++) assert.throws(() => to(three[i % 3], i), { name: 'TypeError', message: /^Cannot set property p of (#<.>|\[object Object\]) which has only a getter$/ });
  Object.defineProperty(S.prototype, 'p', d);
  many((i) => assert.strictEqual(to(three[i % 3], i), i));
  Object.defineProperty(T.prototype, 'p', { set(v) { throw new RangeError('no ' + v); }, configurable: true });
  many((i) => { if (i % 3) assert.throws(() => to(three[i % 3], i), { message: 'no ' + i }); else assert.strictEqual(to(three[0], i), i); });
  delete T.prototype.p;
  many((i) => assert.strictEqual(to(three[i % 3], i), i));
  // one that throws the shapes about, or makes room while it runs
  Object.defineProperty(S.prototype, 'p', { set(v) { this['z' + v % 50] = [v]; this.f = v; if (v % 97 === 0) gc(); } });
  many((i) => assert.strictEqual(to(three[i % 3], i), i));
}
console.log('ok');
