// What patterns read of an iterator, and what is said of iterators that keep no rules.
'use strict';
const assert = require('assert');
const many = (f) => { for (let i = 0; i < 300; i++) f(i); };
const text = (f) => { try { f(); } catch (e) { return `${e.name}: ${e.message}`; } return 'nothing'; };

// an element that is left out is stepped over, but its value is not read
{
  let log = [];
  const from = (n, wrap = (f) => f) => { let i = 0; return { [Symbol.iterator]() { return this; }, next: wrap(() => { const k = i++; return { get done() { log.push(`d${k}`); return k >= n; }, get value() { log.push(`v${k}`); return k; } }; }) }; };
  const uses = [
    [(x) => { const [a, , b] = x; return [a, b]; }, [0, 2], 'd0 v0 d1 d2 v2'],
    [(x) => { const [, , ...b] = x; return b; }, [2, 3, 4], 'd0 d1 d2 v2 d3 v3 d4 v4 d5'],
    [(x) => { let b; [, b = 7] = x; return [b]; }, [1], 'd0 d1 v1'],
    [(x) => { const [,] = x; return []; }, [], 'd0'],
    [([, a], b = 1) => [a, b], [1, 1], 'd0 d1 v1'],
    [(x) => { const [{}, , {}] = x; return []; }, [], 'd0 v0 d1 d2 v2'],
    [(x) => { for (const [, a] of [x]) return [a]; }, [1], 'd0 d1 v1'],
  ];
  // (called by the engine itself, too: a bound function is not one that the loop calls)
  for (const wrap of [undefined, (f) => f.bind(null), (f) => new Proxy(f, {})]) for (const [f, r, l] of uses) many(() => {
    log = [];
    assert.deepStrictEqual(f(from(5, wrap)), r);
    assert.strictEqual(log.join(' '), l);
  });
  many(() => { log = []; const [a, , , b] = from(1); assert.deepStrictEqual([a, b, log.join(' ')], [0, undefined, 'd0 v0 d1']); });
  for (const wrap of [(f) => f, (f) => f.bind(null)]) many(() => {
    let i = 0;
    const o = { [Symbol.iterator]() { return this; }, next: wrap(() => i++ ? 5 : { done: false }), return() { throw new Error('closed'); } };
    assert.strictEqual(text(() => { const [, , a] = o; }), 'TypeError: Iterator result 5 is not an object');
  });
  function* g() { log.push('a'); yield 1; log.push('b'); yield 2; log.push('c'); }
  many(() => { log = []; const [, a] = g(); assert.deepStrictEqual([a, log.join('')], [2, 'ab']); });
  many(() => { const [, a, , b] = [1, 2, 3, 4], [, c] = 'xyz', [, d] = new Map([[1, 2], [3, 4]]), [, e] = new Set([5, 6]); assert.deepStrictEqual([a, b, c, d, e], [2, 4, 'y', [3, 4], 6]); });
}

const no = () => ({ [Symbol.iterator]() { return { next: 3 }; } });
const bad = (r) => { let i = 0; return { __proto__: Iterator.prototype, next() { return { value: i++, done: false }; }, return() { return r; }, [Symbol.iterator]() { return this; } }; };
// a spread as the last argument alone: V8 blames what is called
{
  const o = { m() {}, k: { f() {} } };
  class K { constructor() {} }
  class L extends K { constructor(x) { super(...x); } t(x) { super.toString(...x); } }
  const use = () => use;
  const cases = [
    [(x) => Math.max(...x), 'Math.max'], [(x) => new Array(...x), 'Array'], [(x) => ((...a) => a)(...x), '(intermediate value)(intermediate value)'], [(x) => o.m(...x), 'o.m'],
    [(x) => o.k.f(1, ...x), 'o.k.f'], [(x) => o['m'](...x), 'o.m'], [(x) => new L(x), 'super'], [(x) => new K(...x), 'K'], [(x) => o?.m(...x), 'o?.m'], [(x) => new (class {})(...x), '(intermediate value)'],
    [(x) => L.prototype.t(x), '(intermediate value).toString'], [(x) => o.m(o.k.f(...x)), 'o.k.f'], [(x) => o.m(...o.k.f(...x)), 'o.k.f'], [(x) => 'a'.at(...x), '"a".at'],
    [(x) => ((a) => a)(...x), '(intermediate value)'], [(x) => (({ a }) => a)(...x), '(intermediate value)(intermediate value)'], [(x) => use`a`(...x), 'use(...)'], [(x) => (o.q = use)(...x), 'o.q'], [(x) => `${1}`.at(...x), '1.at'], [(x) => `a`.at(...x), '"a".at'],
    [(x) => o.k.f(...x, ...x), 'number 3'], [(x) => o.m(...x, 2), 'number 3'], [(x) => new K(...x, 2), 'number 3'], [(x) => eval(...x), 'number 3'],
  ];
  for (const [f, t] of cases) for (let i = 0; i < 30; i++) assert.strictEqual(text(() => f(no())), `TypeError: ${t} is not a function`);
}

// `return` that gives no object: loops and patterns speak of its result, the library does not
for (const r of [1, undefined, null, 'a']) {
  const said = 'TypeError: return called on non-object';
  for (const f of [
    (x) => x.take(2).toArray(), (x) => x.map((v) => v).return(), (x) => { const h = x.drop(1); h.next(); h.return(); }, (x) => x.some((v) => v === 1), (x) => x.every((v) => v === 0),
    (x) => x.find((v) => v === 1), (x) => { const h = Iterator.from([1]).flatMap(() => x); h.next(); h.return(); }, (x) => new Set([1]).isSupersetOf({ size: 1, has() {}, keys: () => x }),
  ]) assert.strictEqual(text(() => f(bad(r))), said);
  for (const f of [(x) => { for (const v of x) break; }, (x) => { const [a] = x; }, (x) => { const g = (function* () { yield* x; })(); g.next(); g.return(); }]) many(() => assert.strictEqual(text(() => f(bad(r))), `TypeError: Iterator result ${r} is not an object`));
}

// the same where the program gives the built-in iterators such a `return`, as a method or by a getter that makes garbage
for (const list of [[1, 2], new Map([[1, 2], [3, 4]]), new Set([1, 2]), 'ab', new Uint8Array(2)]) for (const r of [1, undefined, 'a', 7n]) for (const getter of [false, true]) {
  const proto = Object.getPrototypeOf(list[Symbol.iterator]()), give = function () { assert.strictEqual(Object.getPrototypeOf(this), proto); return r; };
  Object.defineProperty(proto, 'return', { configurable: true, ...getter ? { get() { for (let i = 0; i < 50; i++) [{ i }]; return (...a) => give.apply(this, a); } } : { value: give } });
  try {
    for (const f of [(x) => { for (const v of x) break; }, (x) => { const [a] = x; }]) for (let i = 0; i < 40; i++) assert.strictEqual(text(() => f(list)), `TypeError: Iterator result ${r} is not an object`);
  } finally { delete proto.return; }
}

// objects that are not iterable, or whose method gives no object
{
  const one = { [Symbol.iterator]() { return 1; } }, four = { [Symbol.iterator]: 4 };
  const from = "TypeError: '4' returned for property 'Symbol(Symbol.iterator)' of object '#<Object>' is not a function";
  const result = 'TypeError: Result of the Symbol.iterator method is not an object';
  for (const [f, t] of [
    [() => Iterator.from(one), 'TypeError: #<Object> is not iterable'], [() => Iterator.from(four), from], [() => Iterator.from(5), 'TypeError: Iterator.from called on non-object'],
    [() => Iterator.from([1]).flatMap(() => one).toArray(), 'TypeError: #<Object> is not iterable'], [() => Iterator.from([1]).flatMap(() => four).toArray(), from],
    [() => Iterator.from([1]).flatMap(() => 'ab').toArray(), 'TypeError: Iterator.prototype.flatMap called on non-object'],
    [() => Array.from(one), result], [() => new Set(one), result], [() => Object.fromEntries(one), result],
    [() => Array.from(four), 'TypeError: %Array%.from requires that the property of the first argument, items[Symbol.iterator], when exists, be a function'],
    [() => new Uint8Array(four), "TypeError: TypedArray's constructor requires that the property of the first argument, items[Symbol.iterator], when exists, be a function"],
    [() => Uint8Array.from(four), 'TypeError: %TypedArray%.from requires that the property of the first argument, items[Symbol.iterator], when exists, be a function'],
    [() => Object.fromEntries(undefined), 'TypeError: undefined is not iterable'], [() => Object.fromEntries(null), 'TypeError: undefined is not iterable'],
    [() => Object.fromEntries([0]), 'TypeError: Iterator value 0 is not an entry object'], [() => Object.fromEntries('é'), 'TypeError: Iterator value é is not an entry object'],
    [() => Object.fromEntries([Symbol('a')]), 'TypeError: Iterator value Symbol(a) is not an entry object'],
  ]) assert.strictEqual(text(f), t);
}
// what is called, or is not iterable, where it is something else than a name
{
  const use = () => use, x = 1, o = {};
  let q;
  for (const [f, t] of [
    [() => `abc`.zz(), '"abc".zz is not a function'], [() => `a${x}b${o.z}`.zz(), 'xo.z.zz is not a function'], [() => (q = 1)(), 'q is not a function'], [() => (o[x] = 1)(), 'o[x] is not a function'],
    [() => ([q] = [1])(), '[q] is not a function'], [() => use`a``b`.c(), 'use(...)(...).c is not a function'], [() => String.raw`a`(), 'String.raw(...) is not a function'], [() => (async ({ a }) => a).x(), '(intermediate value)(intermediate value).x is not a function'],
    [() => { for (const a of q = 1); }, 'q is not iterable'], [() => { for (const a of use`a`); }, 'use is not a function or its return value is not iterable'], [() => new (q = 5)(), 'q is not a constructor'],
    [() => { const { a } = `${null}`.b; }, "Cannot destructure property 'a' of 'null.b' as it is undefined."],
  ]) assert.strictEqual(text(f), `TypeError: ${t}`);
}
console.log('ok');
