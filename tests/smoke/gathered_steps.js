// Array.from, new Set and new Map of what a program goes through itself, generators and iterators of its own: what comes, when they are closed, what they see on the way, and errors.
const assert = require('node:assert');
const seen = [];
class Own {
  constructor(n, bad) { this.n = n; this.i = 0; this.bad = bad; }
  [Symbol.iterator]() { seen.push('begin'); return this; }
  next() { if (this.i === this.bad) throw new Error('next'); return this.i < this.n ? { value: this.i++, done: false } : { value: 'end', done: true }; }
  return() { seen.push('return'); return {}; }
}
function* gen(n, bad) { try { for (let i = 0; i < n; i++) { if (i === bad) throw new Error('gen'); yield i; } } finally { seen.push('end'); } }
const list = (n) => Array.from({ length: n }, (_, i) => i);
const took = () => seen.splice(0).join();
for (let round = 0; round < 400; round++) {
  const n = round % 13;
  assert.deepStrictEqual(Array.from(new Own(n)), list(n));
  assert.deepStrictEqual(Array.from(gen(n)), list(n));
  assert.deepStrictEqual(Array.from(gen(n), undefined), list(n));
  assert.strictEqual(took(), 'begin,end,end');
  assert.deepStrictEqual(Array.from(gen(n), function (x, i) { return [x, i, this.t, arguments.length]; }, { t: 1 }), list(n).map((i) => [i, i, 1, 2]));
  assert.deepStrictEqual(Array.from(new Own(n), (x) => x * 2), list(n).map((i) => i * 2));
  assert.deepStrictEqual([...new Set(gen(n))], list(n));
  assert.deepStrictEqual([...new Set(new Own(n))], list(n));
  assert.strictEqual(took(), 'end,begin,end,begin');
  assert.deepStrictEqual([...new Set((function* () { yield* [0, -0, NaN, NaN, 'a', 'a', undefined]; })())], [0, NaN, 'a', undefined]);
  // the same pair over and over, with other values each time
  const pair = [0, 0];
  assert.deepStrictEqual([...new Map((function* () { for (let i = 0; i < n; i++) { pair[0] = i; pair[1] = -i; yield pair; } })())], list(n).map((i) => [i, -i]));
  // errors: of a step, which closes nothing, and of the callback or a wrong pair, which do
  for (const f of [(x) => Array.from(x), (x) => new Set(x), (x) => new Map(x)]) assert.throws(() => f(new Own(3, 0)), { message: 'next' });
  assert.throws(() => Array.from(gen(3, 1)), { message: 'gen' });
  assert.strictEqual(took(), 'begin,begin,begin,end');
  assert.throws(() => Array.from(new Own(3), () => { throw new Error('called'); }), { message: 'called' });
  assert.throws(() => new Map(new Own(3)), { name: 'TypeError', message: 'Iterator value 0 is not an entry object' });
  assert.strictEqual(took(), 'begin,return,begin,return');
  for (const wrong of [5, undefined, null]) assert.throws(() => Array.from({ [Symbol.iterator]: () => ({ next: () => wrong }) }), { name: 'TypeError', message: `Iterator result ${wrong} is not an object` });
  assert.throws(() => Array.from({ [Symbol.iterator]: () => 1 }), { name: 'TypeError', message: 'Result of the Symbol.iterator method is not an object' });
  assert.throws(() => new Set({ [Symbol.iterator]: () => 1 }), { name: 'TypeError', message: 'Result of the Symbol.iterator method is not an object' });
}
// the lines of a trace
const lines = (f) => { let stack; const it = { [Symbol.iterator]: () => ({ next() { stack = new Error('x').stack; return { done: true }; } }) }; for (let i = 0; i < 300; i++) f(it); return stack.split('\n').slice(1, 4).map((l) => l.replace(/\(.*[\\/]/, '(').trim().replace(/:\d+/g, '')); };
assert.deepStrictEqual(lines((it) => Array.from(it)).slice(0, 2), ['at Object.next (gathered_steps.js)', 'at Array.from (<anonymous>)']);
assert.deepStrictEqual(lines((it) => new Set(it)).slice(0, 2), ['at Object.next (gathered_steps.js)', 'at new Set (<anonymous>)']);
// a subclass whose `add` counts, and one changed later
class Counting extends Set { count = 0; add(x) { seen.push(`add ${x}`); return super.add(x); } }
for (let i = 0; i < 200; i++) assert.strictEqual(new Counting(gen(3)).size, 3);
assert.strictEqual(took().split(',').slice(0, 4).join(), 'add 0,add 1,add 2,end');
const { add } = Set.prototype;
Set.prototype.add = function (x) { seen.push(x); return add.call(this, x); };
new Set(gen(2));
Set.prototype.add = add;
assert.strictEqual(took(), '0,1,end');
// arrays, sets, maps and iterators of the engine whose steps a program has changed, once these are gone through so often
for (const [make, proto, key] of [[() => [5], Array.prototype, Symbol.iterator], [() => new Set([5]), Set.prototype, Symbol.iterator], [() => new Map([[5, 6]]), Map.prototype, Symbol.iterator], [() => [5].values(), Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]())), Symbol.iterator]]) {
  const x = make(), y = make(), z = make(), was = Object.getOwnPropertyDescriptor(proto, key);
  let got;
  Object.defineProperty(proto, key, { value: function* () { yield 'mine'; }, configurable: true, writable: true });
  try { got = [Array.from(x), Array.from(y, (v) => `${v}!`), new Set(z).has('mine')]; } finally { Object.defineProperty(proto, key, was); }
  assert.strictEqual(JSON.stringify(got), '[["mine"],["mine!"],true]');
}
console.log('ok');
