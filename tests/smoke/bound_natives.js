// Native functions behind `Function.prototype.call.bind(f)`, other bound native functions, and `f.call(...)` of native ones, in hot loops.
'use strict';
const { deepStrictEqual, strictEqual, throws } = require('assert');
const own = { a: 1, b: undefined }, child = Object.create(own, { c: { value: 1 } }), list = [3, 1, 2];
const uncurry = (f) => Function.prototype.call.bind(f);
const has = uncurry(Object.prototype.hasOwnProperty), kind = uncurry(Object.prototype.toString), unit = uncurry(String.prototype.charCodeAt), slice = uncurry(Array.prototype.slice), join = uncurry(Array.prototype.join);
const sum = uncurry(function (a, b) { return this.n + a + b; }), map = uncurry(Array.prototype.map), twice = uncurry(uncurry(Object.prototype.hasOwnProperty)), strict = uncurry(function () { return this; });
const push = Array.prototype.push.bind(list), most = Math.max.bind(null), keys = Object.keys.bind(Object), with9 = Math.max.bind(null, 9), call = Function.prototype.call.bind(Function.prototype.call), apply = Function.prototype.apply.bind(Math.min, null);
const cases = [
  (i) => has(own, i & 1 ? 'a' : 'c'), (i) => has(i & 1 ? own : child, 'c'), (i) => has('text', i % 7), (i) => kind(i % 3 ? list : null), (i) => kind(), (i) => unit('hello', i % 6), (i) => slice(list, i & 1, 3), (i) => slice('abc', 1), (i) => join(list, i & 1 ? '-' : undefined),
  (i) => sum({ n: i }, 1, 2), (i) => map(list, (x) => x + i), (i) => twice(null, own, i & 1 ? 'b' : 'x'), (i) => strict(), (i) => strict(i), (i) => most(i, 5, -i), (i) => keys(i & 1 ? own : list), (i) => with9(i & 15), (i) => call(Object.prototype.hasOwnProperty, own, 'b'), (i) => apply([i, 4]),
  (i) => Object.prototype.toString.call(i % 2 ? own : i), (i) => String.prototype.charCodeAt.call(i, 0), (i) => Array.prototype.indexOf.call('abc', 'c'), (i) => (i & 1 ? has : unit)('ab', 1), (i) => `${kind(i)}${has(own, 'b')}${i}`, (i) => { let n = 0; for (const k in own) if (has(own, k)) n += i; return n; },
];
// (before any of it is hot)
const expected = cases.map((f) => Array.from({ length: 24 }, (_, i) => f(i)));
cases.forEach((f, k) => {
  const hot = new Function('f', 'n', `let last; for (let i = 0; i < n; i++) last = f(i); return last; // ${k}`);
  for (let round = 0; round < 60; round++) for (let i = 0; i < 24; i++) { const v = f(i); if (round > 56) deepStrictEqual(v, expected[k][i], `${f} ${i}`); }
  hot(f, 3000);
  for (let i = 0; i < 24; i++) deepStrictEqual(f(i), expected[k][i], `${f} ${i}`);
});

// what they throw, and that they go on afterwards
const asks = (o, k) => has(o, k), asks2 = (o) => Object.prototype.valueOf.call(o);
for (let i = 0; i < 2000; i++) {
  if (i % 100 === 99) { throws(() => asks(null, 'a'), { name: 'TypeError', message: 'Cannot convert undefined or null to object' }); throws(() => asks2(undefined), TypeError); throws(() => has(), TypeError); } else { strictEqual(asks(own, 'a'), true); strictEqual(asks2(own), own); }
}
// the key is made a name once
let made = 0; const key = { toString() { made++; return 'a'; } };
for (let i = 0; i < 2000; i++) strictEqual(has(own, key), true);
strictEqual(made, 2000);
// functions that change, are made anew each time, and whose parts nobody else has
const run = (f, o, k) => f(o, k);
for (let i = 0; i < 3000; i++) strictEqual(run(i % 500 < 490 ? has : i & 1 ? Reflect.has : (o, k) => k in o, own, 'b'), true);
for (let i = 0; i < 3000; i++) strictEqual(run(Function.prototype.call.bind(Object.prototype.hasOwnProperty), own, 'b'), true);
{
  let f = Function.prototype.call.bind(new Function('return this.a')), sums = 0;
  const loop = () => { for (let i = 0; i < 400; i++) sums += f(own, 1); };
  for (let i = 0; i < 20; i++) { loop(); f = Function.prototype.call.bind(new Function('return this.a')); if (i % 5 === 0) global.gc?.(); }
  strictEqual(sums, 8000);
}
// pushes count
{ const before = list.length; const more = (i) => push(i, i); for (let i = 0; i < 2000; i++) strictEqual(more(i), before + 2 * (i + 1)); }
// where an error was thrown
{
  const where = uncurry(function () { return new Error('x').stack.split('\n')[2].trim().split(' ')[1]; });
  function caller() { return where(own); }
  for (let i = 0; i < 1000; i++) strictEqual(caller(), 'caller');
}
// other realms, `new`, targets that are bound themselves, and what stands before hasOwnProperty
{
  const vm = require('vm'), inner = vm.runInNewContext("({ has: Function.prototype.call.bind(Object.prototype.hasOwnProperty), keys: Object.keys.bind(Object), slice: Function.prototype.call.bind(Array.prototype.slice), own: {}, List: Array, Err: TypeError })");
  const Made = Date.bind(null, 2000), Text = String.bind(null, 'x'), again = has.bind(null), deep = again.bind(null, own), Two = Array.bind(null, 1).bind(null, 2);
  const seen = [], proxy = new Proxy({ a: 1 }, { getOwnPropertyDescriptor(t, k) { seen.push(k); return Reflect.getOwnPropertyDescriptor(t, k); } }), got = { get a() { throw new Error('never read'); } };
  const all = {
    has: (i) => inner.has(own, i & 1 ? 'a' : 'z'), keys: () => Object.getPrototypeOf(inner.keys(own)) === inner.List.prototype, slice: () => inner.slice(list, 0, 2).length,
    fails: () => { try { return inner.has(null, 'a'); } catch (e) { return e instanceof inner.Err && !(e instanceof TypeError); } },
    made: () => new Made(3, 4).getMonth(), text: () => typeof new Text() + Text(), again: (i) => again(own, i & 1 ? 'a' : 'z'), deep: (i) => deep(i & 1 ? 'a' : 'z'), two: () => new Two(3).length + Two(3, 4).length,
    proxy: (i) => has(proxy, i & 1 ? 'a' : 'z'), got: () => has(got, 'a'),
  };
  const want = {}; for (const k in all) want[k] = [all[k](0), all[k](1)];
  deepStrictEqual(want, { has: [false, true], keys: [true, true], slice: [2, 2], fails: [true, true], made: [3, 3], text: ['objectx', 'objectx'], again: [false, true], deep: [false, true], two: [7, 7], proxy: [false, true], got: [true, true] });
  for (const k in all) { const f = all[k]; for (let i = 0; i < 1500; i++) strictEqual(f(i & 1), want[k][i & 1], k); }
  strictEqual(seen.length, 1502);
  throws(() => new has(own, 'a'), TypeError);
}
// the stack of an error of the target, and of one that comes out of a callback
{
  const each = uncurry(Array.prototype.forEach), told = (f) => { try { f(); } catch (e) { return e.stack.split('\n').slice(0, 5).map((l) => l.replace(/\(.*[\\/]/, '(').replace(/at \/.*\//, 'at ')); } };
  function fails(o) { return has(o, 'a'); }
  function inside() { return each([1], function cb() { throw new Error('inside'); }); }
  const a = told(() => fails(null)), b = told(inside);
  for (let i = 0; i < 1500; i++) { if (i % 50 !== 49) { fails(own); each([1], () => 0); continue; } deepStrictEqual(told(() => fails(null)).slice(0, 3), a.slice(0, 3)); deepStrictEqual(told(inside).slice(0, 4), b.slice(0, 4)); }
  strictEqual(a[0], 'TypeError: Cannot convert undefined or null to object'); strictEqual(a.find((l) => l.includes('at fails')) !== undefined, true);
  strictEqual(b[1].startsWith('    at cb ('), true); strictEqual(b[2], '    at Array.forEach (<anonymous>)'); strictEqual(b[3].startsWith('    at inside ('), true);
}
// Function.prototype.call replaced: what is bound already goes on with the old one
{
  const before = Function.prototype.call, one = (o) => has(o, 'a'), two = (o) => Object.prototype.hasOwnProperty.call(o, 'a');
  for (let i = 0; i < 1500; i++) { strictEqual(one(own), true); strictEqual(two(own), true); }
  Function.prototype.call = function () { return 'mine'; };
  const got = [one(own), two(own)];
  Function.prototype.call = before;
  deepStrictEqual(got, [true, 'mine']); deepStrictEqual([one(own), two(own)], [true, true]);
}
