// Generators that are spread into arrays, and that give values from within `try` and `for…of`, often enough for machine code to do it; and what may change meanwhile.
'use strict';
const assert = require('node:assert');
const v8 = require('node:v8');
v8.setFlagsFromString('--expose-gc');
const gc = require('node:vm').runInNewContext('gc');
const N = 700;
const many = (f, n = N) => { for (let i = 0; i < n; i++) f(i); };
const log = [];

function* up(n, from = 0) { for (let i = 0; i < n; i++) yield from + i; return 'never seen'; }
function* chain(o) { while (o) { yield o; o = o.up; } }
function* through(l) { for (const x of l) yield x; }
function* deep(l) { for (const x of l) for (const y of x) { try { yield y; } finally { log.length++; } } }
function* caught(n) { for (let i = 0; i < n; i++) { try { yield i; throw i; } catch (e) { yield -e; } } }
function* scopes(n) { for (let i = 0; i < n; i++) { let j = i * 2; try { yield () => i + j++; } finally { j = 100; } } }
function* throwsAt(k) { for (let i = 0; ; i++) { if (i === k) throw new RangeError('at ' + k); yield i; } }
const spread = (g) => [...g];

// one place, one kind; then many kinds
many((i) => assert.deepStrictEqual(spread(up(i % 5, i)), Array.from({ length: i % 5 }, (_, k) => i + k)));
const o = { up: { up: { up: null } } };
many(() => { const l = [0, ...chain(o), 1, ...chain(o.up), ...[], ...'ab']; assert.strictEqual(l.length, 9); assert.strictEqual(l[1], o); assert.strictEqual(l[3], o.up.up); assert.strictEqual(l[5], o.up); assert.strictEqual(l[8], 'b'); });
const kinds = [() => up(3), () => [0, 1, 2], () => new Set([0, 1, 2]), () => through([0, 1, 2]), () => [0, 1, 2].values(), () => ({ * [Symbol.iterator]() { yield* up(3); } }), () => new Map([[0, 1]]).keys(), () => ''];
many((i) => { const k = i % kinds.length; assert.deepStrictEqual(spread(kinds[k]()), k === 6 ? [0] : k === 7 ? [] : [0, 1, 2]); }, 3000);
assert.throws(() => spread(null), TypeError); assert.throws(() => spread(1), TypeError); assert.throws(() => spread({}), TypeError);
// a function that saw arrays for long before the first generator, and is a part of others
{
  const both = (a, b) => [...a, ...b], outer = (a, b) => both(a, b).length;
  many((i) => assert.strictEqual(outer([1, 2], [i]), 3), 5000);
  many((i) => { assert.strictEqual(outer(up(4), [i]), 5); assert.strictEqual(outer([i], through([1, 2])), 3); assert.deepStrictEqual(both(up(2), up(2, 5)), [0, 1, 5, 6]); });
}
// long ones, with collections meanwhile
many((i) => { const l = [...up(3000, i)]; assert.strictEqual(l.length, 3000); assert.strictEqual(l[2999], i + 2999); }, 60);
{
  function* makes(n) { for (let i = 0; i < n; i++) { if (i % 50 === 0) gc(); yield { i, s: 's' + i }; } }
  many(() => { const l = [...makes(200)]; assert(l.every((x, i) => x.i === i && x.s === 's' + i)); }, 8);
}
// values given from within handlers
many((i) => {
  assert.deepStrictEqual([...through([i, 'a', null])], [i, 'a', null]);
  assert.deepStrictEqual([...through(through(through([1, 2])))], [1, 2]);
  assert.deepStrictEqual([...deep([[1], [], [2, 3]])], [1, 2, 3]);
  assert.deepStrictEqual([...caught(3)], [0, -0, 1, -1, 2, -2]);
  let sum = 0; for (const x of deep([[1, 2], [i]])) sum += x; assert.strictEqual(sum, 3 + i);
  assert.deepStrictEqual([...scopes(3)].map((f) => [f(), f()]), [[100, 101], [101, 102], [102, 103]]);
});
// left early, with everything that is to be done on the way out
{
  const first = (g) => { for (const x of g) return x; };
  log.length = 0;
  many((i) => assert.strictEqual(first(deep([[i], [2]])), i));
  assert.strictEqual(log.length, N);
  let closed = 0;
  const it = { [Symbol.iterator]() { return { next: () => ({ value: 1, done: false }), return() { closed++; return {}; } }; } };
  many(() => assert.strictEqual(first(through(it)), 1));
  assert.strictEqual(closed, N);
}
// errors: from the generator, through its handlers, and what a trace says
many((i) => {
  assert.throws(() => spread(throwsAt(i % 4)), { name: 'RangeError', message: 'at ' + i % 4 });
  const g = through(throwsAt(1));
  assert.throws(() => [...g], RangeError); assert.deepStrictEqual([...g], []);
});
{
  let stack; const f = () => [...throwsAt(2)]; many(() => { try { f(); } catch (e) { stack = e.stack; } });
  const lines = stack.split('\n').map((l) => l.trim().split(' ')[1]);
  assert.strictEqual(lines[1], 'throwsAt'); assert.strictEqual(lines[2], 'throwsAt.next'); assert.strictEqual(lines[3], 'f');
}
// a generator that spreads itself, one that is over, one begun before
{
  let g; function* self() { yield 1; yield [...g]; }
  many(() => { g = self(); assert.throws(() => spread(g), { name: 'TypeError', message: 'Generator is already running' }); });
  many(() => { const h = up(4); h.next(); assert.deepStrictEqual(spread(h), [1, 2, 3]); assert.deepStrictEqual(spread(h), []); });
}
// `next` by hand between loops: values that are sent arrive
{
  function* echo() { let x; for (const _ of [1, 2, 3]) { try { x = yield x; } catch (e) { x = 'caught ' + e; } } return x; }
  many((i) => {
    const g = echo(); g.next();
    assert.strictEqual(g.next(i).value, i); assert.strictEqual(g.throw('t').value, 'caught t'); assert.deepStrictEqual(g.next('end'), { value: 'end', done: true });
    const h = echo(); assert.deepStrictEqual([...h], [undefined, undefined, undefined]);
  });
}
// in classes, where the code of fields is moved
{
  class K { static all = [...up(3), ...[9]]; own = [...up(2), 7]; static { this.more = [...this.all, ...through([1])]; } }
  assert.deepStrictEqual(K.all, [0, 1, 2, 9]); assert.deepStrictEqual(K.more, [0, 1, 2, 9, 1]);
  many(() => assert.deepStrictEqual(new K().own, [0, 1, 7]));
}
// a `next` or `[Symbol.iterator]` of the program's own
{
  const proto = Object.getPrototypeOf(up.prototype), base = Object.getPrototypeOf(proto), was = Object.getOwnPropertyDescriptor(proto, 'next');
  const own = up(3); own.next = () => ({ done: true });
  assert.deepStrictEqual(spread(own), []);
  const other = up(3); other[Symbol.iterator] = () => [5, 6][Symbol.iterator]();
  assert.deepStrictEqual(spread(other), [5, 6]);
  let calls = 0;
  proto.next = function (...a) { calls++; return was.value.apply(this, a); };
  assert.deepStrictEqual(spread(up(3)), [0, 1, 2]); assert.strictEqual(calls, 4);
  Object.defineProperty(proto, 'next', was);
  assert.deepStrictEqual(spread(up(3)), [0, 1, 2]); assert.strictEqual(calls, 4);
  up.prototype[Symbol.iterator] = function () { calls = 'asked'; return this; };
  assert.deepStrictEqual(spread(up(3)), [0, 1, 2]); assert.strictEqual(calls, 'asked');
  delete up.prototype[Symbol.iterator];
  assert(Object.hasOwn(base, Symbol.iterator));
}
console.log('ok');
