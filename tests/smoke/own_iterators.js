// Iterators that a program writes itself: what is read and called in which order, by for...of, spreads, patterns, yield* and what else takes an iterable, with results,
// methods and objects of all kinds, hot and with changes while it runs.
'use strict';
const assert = require('node:assert');
const N = 600;
const many = (f) => { for (let i = 0; i < N; i++) f(i); };
const same = assert.deepStrictEqual;
class Upto { constructor(n) { this.n = n; this.i = 0; } [Symbol.iterator]() { return this; } next() { return this.i < this.n ? { value: this.i++, done: false } : { value: undefined, done: true }; } }
const closures = (n) => ({ [Symbol.iterator]() { let i = 0; return { next: () => (i < n ? { value: i++, done: false } : { value: 'end', done: true }), return() { closures.ended++; return {}; } }; } });
closures.ended = 0;
// values, and what is made of them
many((i) => {
  const n = i & 7; let s = 0, t = 0;
  for (const x of new Upto(n)) s += x;
  for (const x of closures(n)) { if (x === 5) continue; t += x; }
  assert.strictEqual(s, n * (n - 1) / 2 + 0); assert.strictEqual(t, s - (n > 5 ? 5 : 0));
  same([...new Upto(n)].length, n); same([9, ...closures(3), ...new Upto(2), 8], [9, 0, 1, 2, 0, 1, 8]);
  same(Math.max(...new Upto(n), -1), n - 1);
  const [a, b = 'no', ...r] = new Upto(n); same([a, b, r.length], [n > 0 ? 0 : undefined, n > 1 ? 1 : 'no', n > 2 ? n - 2 : 0]);
  same(Array.from(closures(n)).length + new Set(new Upto(n)).size + new Map([...new Upto(n)].map((x) => [x, x])).size, 3 * n);
  function* g() { const e = yield* closures(2); yield e; } same([...g()], [0, 1, 'end']);
});
assert.strictEqual(closures.ended, 0);
// each step, in order
const told = (log, steps, more = {}) => ({
  get [Symbol.iterator]() { log.push('get iterator'); return function () { log.push('iterator'); let i = 0; return {
    get next() { log.push('get next'); return function (...a) { log.push('next' + a.length); const n = i++; return { get done() { log.push('done'); return n >= steps; }, get value() { log.push('value'); return n; } }; }; },
    get return() { log.push('get return'); return more.none ? undefined : function (...a) { log.push('return' + a.length); return more.returns ?? {}; }; } }; }; } });
{
  const all = (k) => ['get iterator', 'iterator', 'get next', ...Array(k).fill(['next0', 'done', 'value']).flat(), 'next0', 'done'], some = (k, none) => [...all(k).slice(0, -2), 'get return', ...(none ? [] : ['return0'])];
  many((i) => {
    const none = (i & 1) === 1; let log = []; for (const x of told(log, 2)); same(log, all(2));
    log = []; for (const x of told(log, 9, { none })) if (x === 1) break; same(log, some(2, none));
    log = []; assert.strictEqual((() => { for (const x of told(log, 9, { none })) return x; })(), 0); same(log, some(1, none));
    log = []; same([...told(log, 2)], [0, 1]); same(log, all(2));
    log = []; { const [a, b] = told(log, 9, { none }); } same(log, some(2, none));
    log = []; { const [a, b, c] = told(log, 2, { none }); } same(log, all(2));
    log = []; out: for (const y of [1]) for (const x of told(log, 9, { none })) continue out; same(log, some(1, none));
    log = []; assert.throws(() => { for (const x of told(log, 9, { none })) throw new Error('own'); }, { message: 'own' }); same(log, some(1, none));
  });
}
// what goes wrong, and where
{
  const fails = (x, f, message, ended = 0) => { const was = closures.ended; assert.throws(() => f(x), (e) => { assert.strictEqual(e.message, message); return true; }); assert.strictEqual(closures.ended - was, ended); };
  const loop = (x) => { let n = 0; for (const y of x) n += y; return n; }, early = (x) => { for (const y of x) break; }, first = (x) => { for (const y of x) return y; }, spread = (x) => [...x], pattern = (x) => { const [y] = x; return y; };
  const made = (it) => ({ [Symbol.iterator]: () => it }), ends = { return() { closures.ended++; return {}; } };
  many((i) => {
    if (i % 3) { loop(new Upto(2)); early(closures(2)); first(closures(1)); spread(closures(2)); pattern(closures(1)); return; }
    for (const f of [loop, spread, pattern]) {
      for (const [v, text] of [[undefined, 'undefined'], [5, '5'], ['x', 'x'], [null, 'null']]) fails(made({ next: () => v, ...ends }), f, `Iterator result ${text} is not an object`);
      for (const v of [undefined, 5, 'x']) fails({ [Symbol.iterator]: () => v }, f, 'Result of the Symbol.iterator method is not an object');
      fails(made({ next() { throw new Error('in next'); }, ...ends }), f, 'in next');
      fails(made({ next: () => ({ get done() { throw new Error('in done'); } }), ...ends }), f, 'in done');
      fails(made({ next: () => ({ get value() { throw new Error('in value'); } }), ...ends }), f, 'in value');
      fails({ [Symbol.iterator]() { throw new Error('in iterator'); } }, f, 'in iterator');
      fails(made({ get next() { throw new Error('in get next'); }, ...ends }), f, 'in get next');
    }
    for (const f of [early, first, pattern]) {
      fails(made({ next: () => ({ value: 1 }), return: () => 5 }), f, 'Iterator result 5 is not an object');
      fails(made({ next: () => ({ value: 1 }), return() { throw new Error('in return'); } }), f, 'in return');
      fails(made({ next: () => ({ value: 1 }), return: 5 }), f, 'number 5 is not a function');
    }
    // the error of the body wins, whatever `return` does
    for (const ret of [() => 5, () => { throw new Error('in return'); }, 5]) fails(made({ next: () => ({ value: 1 }), return: ret }), (x) => { for (const y of x) throw new Error('of the body'); }, 'of the body');
  });
}
// a trace shows `next` and the loop
{
  let e; class Bad extends Upto { next() { if (this.i === 2) throw new RangeError('bad'); return super.next(); } }
  const over = (x) => { let n = 0; for (const y of x) n += y; return n; };
  many((i) => { try { over(i % 5 ? new Upto(4) : new Bad(4)); } catch (x) { e = x; } });
  same(e.stack.split('\n').slice(1, 3).map((l) => l.trim().split(' ')[1]), ['Bad.next', 'over']);
}
// what is changed on the way: the method, the iterator's prototype, `next` after the loop began (which nobody looks at)
{
  const sum = (x) => { let s = 0; for (const y of x) { s += y; if (s === 1 && x.late) x.next = () => ({ done: true }); } return s; };
  many((i) => { const u = new Upto(4); u.late = i % 4 === 1; assert.strictEqual(sum(u), 6); });
  const { next } = Upto.prototype, make = Upto.prototype[Symbol.iterator];
  many((i) => {
    if (i === 300) Upto.prototype.next = function () { const r = next.call(this); return r.done ? r : { value: r.value * 2 }; };
    if (i === 400) Upto.prototype[Symbol.iterator] = function* () { yield 7; };
    if (i === 500) Upto.prototype[Symbol.iterator] = function () { return [1, 2][Symbol.iterator](); };
    assert.strictEqual(sum(new Upto(4)), i < 300 ? 6 : i < 400 ? 12 : i < 500 ? 7 : 3);
    assert.strictEqual([...new Upto(4)].length, i < 400 ? 4 : i < 500 ? 1 : 2);
  });
  Object.assign(Upto.prototype, { next, [Symbol.iterator]: make });
}
// of all kinds at one place, and loops within loops, in generators and async functions
{
  const kinds = [() => [1, 2], () => new Upto(3), () => new Set([1, 2]), () => closures(3), () => 'ab', function* () { yield 1; yield 2; }, () => new Map([[1, 2]]).keys(), () => new Upto(0), () => new Proxy(closures(2), {}), () => ({ [Symbol.iterator]: Array.prototype.values, length: 2, 0: 1, 1: 2 })];
  const count = (x) => { let n = 0; for (const y of x) { for (const z of closures(2)) n += z; if (n > 90) break; } return n; }, sizes = [2, 3, 2, 3, 2, 2, 1, 0, 2, 2];
  many((i) => { const k = i > 300 ? i % kinds.length : 1 + (i & 2); assert.strictEqual(count(kinds[k]()), sizes[k]); assert.strictEqual([...kinds[k]()].length, sizes[k]); });
  function* inner(n) { for (const x of new Upto(n)) { const back = yield x; if (back) return back; } } many((i) => { const g = inner(3); same([g.next(), g.next(), i & 1 ? g.next('x') : g.return(5)], [{ value: 0, done: false }, { value: 1, done: false }, { value: i & 1 ? 'x' : 5, done: true }]); });
  (async () => { let n = 0; for (let i = 0; i < 200; i++) for (const x of closures(3)) n += await x; assert.strictEqual(n, 600); for (let i = 0; i < 50; i++) for await (const x of new Upto(3)) n += x; assert.strictEqual(n, 750); console.log('ok'); })();
}
// yield* hands on the result objects themselves; a loop reads `done` twice of them, and `value` once
{
  const give = (l) => { let i = 0; return { [Symbol.iterator]() { return this; }, next(v) { this.got = v; return l[i++] ?? { done: true, value: 'last' }; }, return(v) { this.left = v; return { value: 'left', done: true }; } }; };
  function* g(o) { return yield* o; } function* gg(o) { return yield* g(o); }
  many((i) => {
    const made = [{ value: 1, done: false, more: i }, { done: 0, value: 2 }, { value: 3 }], f = i & 1 ? g : gg, by = f(give(made));
    assert(by.next() === made[0] && by.next() === made[1] && by.next() === made[2]);
    same(by.next(), { value: 'last', done: true });
    let sum = 0; for (const v of f(give(made))) sum += v;
    assert.strictEqual(sum, 6);
    same([...f(give(made))], [1, 2, 3]);
  });
  many(() => {
    const log = [], one = (n) => ({ get done() { log.push('d' + n); return n > 1; }, get value() { log.push('v' + n); return n; } });
    let n = 0; for (const v of g({ [Symbol.iterator]() { return this; }, next: () => one(n++) })) log.push(v);
    assert.strictEqual(log.join(), 'd0,d0,v0,0,d1,d1,v1,1,d2,v2');
  });
  // the first values by a loop, the next by hand
  many((i) => {
    const made = [{ value: 1, done: false }, { value: 2, done: false }, { value: 3, done: false }], o = give(made), it = g(o), keep = { [Symbol.iterator]: () => ({ next: () => it.next() }) };
    for (const v of keep) { assert.strictEqual(v, 1); break; }
    assert.strictEqual(it.next(i), made[1]); assert.strictEqual(o.got, i);
    same(it.return('r'), { value: 'left', done: true }); assert.strictEqual(o.left, 'r');
  });
  for (const bad of [1, undefined, null, 'text']) many(() => assert.throws(() => { for (const v of g({ [Symbol.iterator]: () => ({ next: () => bad }) })); }, { message: `Iterator result ${bad} is not an object` }));
}
// texts
{
  const text = (f) => { try { f(); } catch (e) { return e.message; } }, x = 5, o = { x }, cannot = 'is not iterable (cannot read property Symbol(Symbol.iterator))';
  const P = Object.getPrototypeOf(Object.getPrototypeOf((function* () {})()));
  function* c() { yield 1; } c.prototype = { __proto__: null, [Symbol.iterator]() { return this; } }; const made = c();
  for (const [f, t] of [
    [function* () { yield* x; }, `number 5 ${cannot}`], [function* () { yield* o; }, `object ${cannot}`], [function* () { yield* null; }, `object null ${cannot}`], [function* () { yield* !x; }, `boolean false ${cannot}`],
    [function* () { yield* o.x; }, 'yield* (intermediate value) is not iterable'], [function* () { yield* (x + 1); }, 'yield* (intermediate value) is not iterable'], [function* () { yield* c(); }, 'yield* (intermediate value) is not iterable'], [function* () { yield* made; }, 'undefined is not a function'],
  ]) assert.strictEqual(text(() => f().next()), t);
  for (const m of ['next', 'return', 'throw']) assert.strictEqual(text(() => P[m].call({})), `Method [Generator].prototype.${m} called on incompatible receiver #<Object>`);
  assert.strictEqual(text(() => [...c()]), 'c is not a function or its return value is not iterable');
  assert.strictEqual(text(() => [...made]), 'made is not iterable');
  const all = { N: class {}, M: class { [Symbol.iterator]() { return {}; } } }, nor = 'is not a function or its return value is not iterable';
  assert.strictEqual(text(() => [...new all.N()]), `all.N ${nor}`);
  assert.strictEqual(text(() => [...new all.M()]), `all.M ${nor}`);
  assert.strictEqual(text(() => { for (const y of new all.N()); }), `all.N ${nor}`);
  assert.strictEqual(text(() => { const [y] = new all.N(); }), `all.N ${nor}`);
  // the steps of a pattern after one that found nothing, and after one that found something
  const few = (n) => ({ [Symbol.iterator]() { return this; }, next() { return n-- > 0 ? { value: n, done: false } : { value: 7, done: true }; } });
  let sum = 0, none = 0;
  for (let i = 0; i < 4000; i++) { const [p, q, r] = few(i % 5); sum += (p ?? 0) + (q ?? 0) + (r ?? 0); none += (p === undefined) + (q === undefined) + (r === undefined); }
  assert.deepStrictEqual([sum, none], [8000, 4800]);
}
