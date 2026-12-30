'use strict';
// Private fields of an object that the code has just made, `new` of built-in constructors with arguments, and texts of all
// lengths as keys: each many times, so that machine code does it, and with what does not fit now and then.
const assert = require('assert');
const N = 30000;

class Point {
  #x; #y = 5; name;
  constructor(x, other) { this.#x = x; this.name = 'p'; if (other) this.#y = other.#y + 1; this.#x += 1; }
  static has(o) { return #x in o; }
  static read(o) { return o.#x; }
  get sum() { return this.#x + this.#y; }
  set x(v) { this.#x = v; }
}
class Far extends Point { #x = 100; extra = 1; constructor(x, o) { super(x, o); this.#x += x; } get own() { return this.#x; } }
class Many { #a; #b; #c; #d; #e; #f; #g; #h; #i; #j; constructor(v) { this.#a = v; this.#j = v + 1; this.#e = this.#a + this.#j; } get all() { return [this.#a, this.#b, this.#e, this.#j]; } }
let last = null, sum = 0;
for (let i = 0; i < N; i++) {
  const p = new Point(i, i % 50 ? last : null);
  sum += p.sum;
  if (i % 7 === 0) p.x = 'text' + (i & 3);
  last = p;
  const f = new Far(i, p);
  sum += f.own - f.extra;
  if (i % 1000 === 0) assert.deepStrictEqual(new Many(i).all, [i, undefined, i * 2 + 1, i + 1]);
}
assert.strictEqual(sum, 903855000);
assert.strictEqual(Point.has(last), true);

// one that throws where the field is not there, or cannot be set
class Late {
  #v = 1; #m() { return 1; } get #g() { return 2; }
  static set(o, v) { o.#v = v; return o.#v; }
  static method(o) { o.#m = 1; }
  static getter(o) { o.#g = 1; }
  constructor(how) { if (how === 1) this.#g = 1; if (how === 2) this.#m = 1; this.#v = how; }
}
let failed = 0;
for (let i = 0; i < N; i++) {
  try { Late.set(i % 100 ? new Late(0) : {}, i); } catch (e) { assert(e instanceof TypeError); failed++; }
  try { new Late(i % 200 === 0 ? 1 : i % 200 === 1 ? 2 : 0); } catch (e) { assert(e instanceof TypeError); failed++; }
}
assert.strictEqual(failed, N / 100 + N / 100);
assert.throws(() => Late.method(new Late(0)), TypeError);
assert.throws(() => Late.getter(new Late(0)), TypeError);

// built-in constructors, among them a function that is none, one that throws and one that calls JavaScript
const makers = [() => new Set(['a', 'b', 'a']).size, () => new Map([[1, 2]]).get(1), () => new WeakMap(undefined) instanceof WeakMap, () => new Error('m').message,
  () => new Date(5).getTime(), () => new String('abc').length, () => new Number(4) + 1, () => new RegExp('a+', 'g').flags, () => new Uint8Array([1, 2]).length, () => new Object(1) + 1,
  () => new Proxy({ a: 3 }, {}).a, () => new Set(function* () { yield 1; yield 2; }()).size, () => new DataView(new ArrayBuffer(8), 2).byteLength, () => new Array(1, 2, 3).length,
  () => new Boolean(false) ? 1 : 0, () => new WeakRef(makers).deref() === makers, () => new AggregateError([1], 'x').errors.length, () => typeof new Function('a', 'return a')];
const want = [2, 2, true, 'm', 5, 3, 5, 'g', 2, 2, 3, 2, 6, 3, 1, true, 1, 'function'];
makers.forEach((f, k) => { for (let i = 0; i < (k > 15 ? 500 : 3000); i++) assert.strictEqual(f(), want[k]); });
const make = (C, v) => new C(v);
let bad = 0;
for (let i = 0; i < N; i++) {
  const C = i % 100 === 99 ? Math.max : i % 100 === 98 ? Point : i % 100 === 97 ? class extends Set {} : Set;
  try { const o = make(C, i % 100 === 96 ? 5 : ['a', 'b']); assert(o instanceof C); if (C === Set) assert.strictEqual(o.size, 2); } catch (e) { assert(e instanceof TypeError); bad++; }
}
assert.strictEqual(bad, N / 100 * 2);
for (let i = 0; i < 2000; i++) { try { new Map([1]); assert.fail(); } catch (e) { assert.match(e.stack, /not an entry object\n\s+at new Map/); } }

// texts as keys: made in different ways, of all lengths, told apart by one unit at any place
const map = new Map(), set = new Set();
const base = 'abcdefghijklmnopqrstuvwxyz\u0100\ud83d\ude00\0/'.repeat(3);
const keys = [];
for (let n = 0; n < base.length; n++) {
  const t = base.slice(0, n);
  keys.push(t);
  if (n < 40) for (let k = 0; k < n; k++) keys.push(t.slice(0, k) + '#' + t.slice(k + 1));
}
keys.forEach((k, i) => { map.set(k, i); set.add(k); });
assert.strictEqual(map.size, keys.length);
for (let r = 0; r < 10; r++) keys.forEach((k, i) => {
  const same = r & 1 ? k : (k + '!').slice(0, -1);
  if (map.get(same) !== i || !set.has(same) || map.has(k + '\x07')) assert.fail(`${k} ${i}`);
});
keys.forEach((k, i) => { if (i % 3) assert(map.delete(k.split('').join(''))); });
assert.strictEqual(map.size, Math.ceil(keys.length / 3));
console.log('ok');
