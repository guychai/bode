// `yield*`, and `next`, `throw` and `return` called by hand, often enough for machine code to do it; what they give, and what may change meanwhile.
'use strict';
const assert = require('node:assert');
const v8 = require('node:v8'), vm = require('node:vm');
v8.setFlagsFromString('--expose-gc');
const gc = vm.runInNewContext('gc');
const N = 700;
const many = (f, n = N) => { for (let i = 0; i < n; i++) f(i); };
const same = assert.deepStrictEqual;

function* up(n, from = 0) { for (let i = 0; i < n; i++) yield from + i; return 'over ' + n; }
function* star(x) { const r = yield* x; return [r]; }
function* tree(t) { if (t) { yield* tree(t.l); yield t.v; yield* tree(t.r); } }
function all(g) { const l = []; for (;;) { const r = g.next(); if (r.done) { l.push(r.value); return l; } l.push(r.value); } }

// what `next` gives
many((i) => {
  const g = up(2, i), a = g.next(), b = g.next(), c = g.next(), d = g.next();
  same([a, b, c, d], [{ value: i, done: false }, { value: i + 1, done: false }, { value: 'over 2', done: true }, { value: undefined, done: true }]);
  assert.strictEqual(Object.getPrototypeOf(a), Object.prototype); assert.strictEqual(Object.keys(c).join(), 'value,done');
  a.value = 7; a.more = 1; delete b.done; assert.strictEqual(b.done, undefined); assert.notStrictEqual(a, b);
});
// what it hands in, with too few and too many arguments, and all kinds of values both ways
{
  function* echo() { let x = yield 'first'; for (;;) x = yield x; }
  const o = {}, values = [1, -0, 1.5, NaN, 'text', '', o, null, undefined, true, false, 3n, Symbol.iterator, 2 ** 40];
  const g = echo(), h = star(echo());
  assert.strictEqual(g.next('lost').value, 'first'); assert.strictEqual(h.next('lost').value, 'first');
  many((i) => { for (const v of values) { assert(Object.is(g.next(v).value, v)); assert(Object.is(h.next(v, 2, 3).value, v)); } assert.strictEqual(g.next().value, undefined); assert.strictEqual(h.next().value, undefined); });
}
// `yield*` over generators, in depth, and over everything else
{
  const t = (d) => d ? { l: t(d - 1), v: d, r: t(d - 1) } : null, five = t(5), want = [];
  (function walk(t) { if (t) { walk(t.l); want.push(t.v); walk(t.r); } })(five);
  many(() => { same([...tree(five)], want); }, 60);
  many(() => { const l = all(tree(five)); assert.strictEqual(l.pop(), undefined); same(l, want); }, 60);
}
const over = [() => [1, 2], () => new Set([1, 2]), () => up(2, 1), () => [1, 2].values(), () => star([1, 2]), () => star(star([1, 2])), () => new Uint8Array([1, 2]), () => ({ [Symbol.iterator]: () => up(2, 1) }), () => new Map([[1, 0], [2, 0]]).keys(), () => (function* () { yield 1; yield* [2]; })()];
for (const one of over) { function* g() { yield 0; return yield* one(); } many(() => { let n = 0; for (const x of g()) n = n * 10 + x; assert.strictEqual(n, 12); assert.strictEqual(all(g()).length, 4); }); }
many((i) => { same([...star(over[i % over.length]())], [1, 2]); same(all(star(over[i % over.length]())).slice(0, 2), [1, 2]); }, 4000);
many(() => { same([...star('a\u{1F600}b')], ['a', '\u{1F600}', 'b']); same([...star(new Map([[1, 2]]))], [[1, 2]]); same([...star([, 1])], [undefined, 1]); same([...star([])], []); });
for (const bad of [null, undefined, 1, {}, { [Symbol.iterator]: 1 }, { [Symbol.iterator]: () => 1 }]) assert.throws(() => [...star(bad)], TypeError);
// what the other one returns
many((i) => { same(star(up(0)).next(), { value: ['over 0'], done: true }); const g = star(up(1, i)); assert.strictEqual(g.next().value, i); same(g.next(), { value: ['over 1'], done: true }); same(star([]).next(), { value: [undefined], done: true }); });
// the result of an iterator of the program's own goes through as it is, unread
{
  let read = 0;
  const own = () => { let i = 0; return { [Symbol.iterator]() { return this; }, next: (...a) => { const done = i++ > 1; return { get value() { read++; return a[0]; }, get done() { return done; }, a }; } }; };
  many((i) => { const g = star(star(own())); read = 0; const r = g.next(1); same(r.a, [undefined]); assert.strictEqual(read, 0); const q = g.next(i); same(q.a, [i]); assert.strictEqual(q.value, i); });
  many(() => { read = 0; const g = star(own()); assert.strictEqual([...g].length, 2); assert.strictEqual(read, 3); });
}
// `throw` and `return` go to the other one
{
  const log = [];
  function* inner() { for (;;) { try { yield 1; } catch (e) { log.push(e); yield 'caught'; } finally { log.push('f'); } } }
  many((i) => {
    log.length = 0;
    const g = star(inner()); g.next();
    assert.strictEqual(g.throw(i).value, 'caught'); assert.strictEqual(g.next().value, 1); same(g.return('r'), { value: 'r', done: true }); same(g.next(), { value: undefined, done: true });
    same(log, [i, 'f', 'f']);
    // no `throw` there: the iterator is closed
    for (const l of [[1, 2], 'ab', new Set([1]), [1].values(), new Uint8Array(2)]) { const h = star(l); h.next(); assert.throws(() => h.throw(1), { name: 'TypeError', message: 'The iterator does not provide a \'throw\' method.' }); same(h.next(), { value: undefined, done: true }); }
    for (const l of [[1, 2], 'ab', new Set([1]), new Map([[1, 2]])]) { const h = star(l); h.next(); same(h.return(5), { value: 5, done: true }); assert.strictEqual(h.next().done, true); }
  });
}
// a `throw` and `return` that the program gave the library's iterators
{
  const p = Object.getPrototypeOf([][Symbol.iterator]()), seen = [];
  const f = (l, how) => { const h = star(l); h.next(); return h[how](9); };
  many(() => assert.strictEqual(f([1, 2], 'return').value, 9));
  p.throw = function (x) { seen.push(x, this.next().value); return { value: 'given', done: false }; };
  p.return = function (x) { seen.push('r', x); return { value: 'closed', done: true }; };
  assert.strictEqual(f([1, 2], 'throw').value, 'given'); same(seen, [9, 2]);
  same(f([1, 2], 'return'), { value: 'closed', done: true }); same(seen, [9, 2, 'r', 9]);
  delete p.throw; delete p.return;
}
// errors, and what a trace says
{
  function* fails(k) { for (let i = 0; ; i++) { if (i === k) throw new RangeError('at ' + k); yield i; } }
  let e;
  const names = () => e.stack.split('\n').slice(1, 5).map((l) => l.trim().split(' ')[1]);
  const byHand = (g) => { for (;;) g.next(); };
  many((i) => { const g = fails(i % 3); try { byHand(g); } catch (x) { e = x; } assert.strictEqual(e.message, 'at ' + i % 3); assert.strictEqual(g.next().done, true); });
  same(names().slice(0, 3), ['fails', 'fails.next', 'byHand']);
  many((i) => { const g = star(fails(i % 3)); try { byHand(g); } catch (x) { e = x; } assert.strictEqual(g.next().done, true); });
  same(names(), ['fails', 'fails.next', 'star', 'star.next']);
  function* holds(g) { try { yield* g; } catch (x) { yield x.message; } finally { yield 'last'; } }
  many((i) => same([...holds(fails(2))], [0, 1, 'at 2', 'last']));
}
// one that calls itself, one that is over, and others
{
  let g; function* self() { yield 1; g.next(); }
  many(() => { g = self(); g.next(); assert.throws(() => g.next(), { name: 'TypeError', message: 'Generator is already running' }); });
  const next = Object.getPrototypeOf(up.prototype).next;
  for (const x of [undefined, null, 1, {}, [], (async function* () {})()]) assert.throws(() => next.call(x), TypeError);
  many((i) => { assert.strictEqual(next.call(up(3, i)).value, i); assert.strictEqual(Reflect.apply(next, up(3, i), []).value, i); assert.strictEqual(next.bind(up(3, i))().value, i); });
  const kinds = [() => up(3), () => [0][Symbol.iterator](), () => ({ next: () => ({ value: 0, done: false }) }), () => star(up(2)), () => new Set([0]).values()];
  many((i) => same(kinds[i % kinds.length]().next(), { value: 0, done: false }), 4000);
}
// long ones, collections, calls in between, and many that wait at the same time
{
  many(() => { const g = star(up(5000)); let n = 0, r; while (!(r = g.next()).done) { n += r.value; if (r.value % 1000 === 0) gc(); } assert.strictEqual(n, 12497500); }, 4);
  const waiting = Array.from({ length: 300 }, (_, i) => star(up(9, i)));
  for (let k = 0; k < 9; k++) waiting.forEach((g, i) => assert.strictEqual(g.next().value, i + k));
  const kept = []; many((i) => { const g = up(2, { i }); kept.push(g.next()); }, 3000); assert(kept.every((r) => r.done === false && typeof r.value === 'string'));
}
// a program that runs others by their generators, as libraries for asynchronous code do
{
  function* add(a, b) { const x = yield a, y = yield b; return x + y; }
  function* job(i) { const s = yield* add(i, 1); try { yield 'bad'; } catch (e) { return s + e; } }
  const run = (g) => { let r = g.next(); while (!r.done) r = r.value === 'bad' ? g.throw('!') : g.next(r.value * 2); return r.value; };
  many((i) => assert.strictEqual(run(job(i)), i * 2 + 2 + '!'));
}
// another realm, whose objects have other prototypes
{
  const c = vm.createContext({ up, star }), there = vm.runInContext('(function* () { yield 1; yield 2; return 3; })', c), take = vm.runInContext('(function (g) { return g.next(); })', c), P = vm.runInContext('Object.prototype', c);
  many(() => {
    const r = there().next(); assert.strictEqual(r.value, 1); assert.strictEqual(Object.getPrototypeOf(r), P);
    assert.strictEqual(Object.getPrototypeOf(take(up(1))), Object.prototype); assert.strictEqual(Object.getPrototypeOf(take(there())), P);
    same([...star(there())], [1, 2]); assert.strictEqual(Object.getPrototypeOf(up(1).next()), Object.prototype);
  });
}
// a `next` of the program's own
{
  const p = Object.getPrototypeOf(up.prototype), was = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(p), 'next') ? Object.getPrototypeOf(p) : p, next = was.next;
  const f = (g) => g.next(), h = (g) => [...star(g)].length;
  many(() => { assert.strictEqual(f(up(1)).value, 0); assert.strictEqual(h(up(3)), 3); });
  let n = 0;
  was.next = function (...a) { n++; return next.apply(this, a); };
  assert.strictEqual(f(up(1)).value, 0); assert.strictEqual(n, 1); assert.strictEqual(h(up(3)), 3); assert.strictEqual(n, 9);
  Object.defineProperty(was, 'next', { value: next, writable: true, configurable: true, enumerable: false });
  assert.strictEqual(f(up(1)).value, 0); assert.strictEqual(n, 9);
  const own = up(3); own.next = () => ({ value: 'own', done: true });
  assert.strictEqual(f(own).value, 'own'); assert.strictEqual(h(own), 0);
}
// a setter on Object.prototype is not asked
{
  const f = (g) => g.next();
  Object.defineProperty(Object.prototype, 'value', { set() { throw new Error('asked'); }, get() { return 'up'; }, configurable: true });
  many((i) => { const r = f(up(1, i)); assert(Object.hasOwn(r, 'value') && r.value === i); });
  delete Object.prototype.value;
}
// a loop that is left early ends the generators that others wait for, too, though those have no handler of their own there
{
  let log = '';
  function* deep(d) { if (d > 3) return d; try { yield d; yield -d; } finally { log += 'f' + d; log += 'a' + (yield* deep(d + 1)); } }
  const on = function* (g) { yield 'on'; yield* g; }, twice = (g) => on(on(g)), closes = (l) => ({ __proto__: Iterator.prototype, i: 0, next() { return { value: this.i++, done: false }; }, return() { log += l; return {}; } });
  const first = (g, n) => { for (const v of g) if (n-- === 0) break; };
  many((i) => { log = ''; first(deep(0), i % 8); assert.strictEqual(log, ['f0', 'f0f1', 'f0f1f2', 'f0f1f2f3a4'][i % 8 >> 1]); });
  many((i) => { log = ''; first(twice(up(9)), i % 5); first(twice(closes('c')), 1 + i % 5); assert.strictEqual(log, i % 5 ? 'c' : ''); });
  many(() => { log = ''; const [, , a] = twice(closes('p')); assert.strictEqual(a, 0); assert.strictEqual(log, 'p'); });
}
console.log('ok');
