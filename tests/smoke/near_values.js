// The fourth to sixth value of an object, or a scope, lie in the object itself where machine code made it. They have to be found there by all who read, write, add, take away
// and copy them, and after the table of objects moved.
const assert = require('assert');
const say = (...a) => console.log(...a);
const sum = (o) => { let s = 0; for (const k in o) s = (s * 31 + o[k]) | 0; return s; };

const literals = [
  (i) => ({ a: i, b: 1, c: 2, d: i + 3 }), (i) => ({ a: i, b: 1, c: 2, d: 3, e: i + 4 }), (i) => ({ a: i, b: 1, c: 2, d: 3, e: 4, f: i + 5 }),
  (i) => ({ a: i, b: 1, c: 2, d: 3, e: 4, f: 5, g: i + 6 }),
];
const grow = (n, i) => { const o = {}; o.a = i; o.b = 1; o.c = 2; if (n > 3) o.d = i + 3; if (n > 4) o.e = 4; if (n > 5) o.f = i + 5; if (n > 6) o.g = 6; if (n > 7) o.h = 7; return o; };
const named = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm', 'n', 'o', 'p', 'q', 'r', 's', 't'];
const computed = (n, i) => { const o = {}; for (let k = 0; k < n; k++) o[named[k]] = i + k; return o; };
class P { constructor(i) { this.a = i; this.b = 1; this.c = 2; this.d = i + 3; } }
class Q extends P { constructor(i, n) { super(i); this.e = 4; if (n > 5) this.f = i; if (n > 6) { this.g = 6; this.h = i; } } }
class R { a = 1; b = 2; c = 3; d = 4; e = 5; #f = 6; get f() { return this.#f; } set f(v) { this.#f = v; } }
const scope = (i) => { let a = i, b = 1, c = 2, d = 3, e = i + 4, f = 5; return { set: (v) => { d = v; f += v; }, get: () => a + b * 2 + c * 3 + d * 5 + e * 7 + f * 11 }; };
const spread = (o, i) => ({ ...o, z: i }), rest = ({ a, ...o }) => o;

const kept = [];
let all = 0;
const round = (i) => {
  const made = [];
  for (const f of literals) made.push(f(i));
  for (let n = 3; n <= 8; n++) { made.push(grow(n, i)); made.push(computed(n, i)); }
  for (let n = 5; n <= 7; n++) made.push(new Q(i, n));
  made.push(new P(i), new R());
  const few = made.length;
  for (let k = 0; k < few; k++) { made.push(spread(made[k], i)); made.push(rest(made[k])); }
  for (let k = 0; k < few; k++) { const o = made[k]; if (o.d !== undefined) o.d += i; if (k & 1) o.extra = k; if (k % 5 === 0) o.more = o.extra2 = i; }
  for (const o of made) all = (all * 7 + sum(o)) | 0;
  const s = scope(i);
  s.set(i & 7);
  all = (all + s.get()) | 0;
  if (i % 3 === 0) kept.push(made[i % made.length], s);
};
for (let i = 0; i < 3000; i++) round(i);
say('made', all);

// (the table moves while many of them live, also in the middle of one that is being made)
const many = [];
const nested = (i) => ({ a: i, b: { a: 1, b: 2, c: 3, d: i, e: [i] }, c: [i, i + 1], d: { a: i, b: i, c: i, d: { a: 0, b: 0, c: 0, d: i, e: i, f: i } }, e: () => i, f: i });
for (let i = 0; i < 120000; i++) many.push(nested(i));
let wrong = 0;
for (let i = 0; i < many.length; i++) {
  const o = many[i];
  if (o.a !== i || o.b.d !== i || o.b.e[0] !== i || o.c[1] !== i + 1 || o.d.d.d !== i || o.d.d.f !== i || o.e() !== i || o.f !== i) wrong++;
}
say('wrong', wrong);
let held = 0;
for (const x of kept) held = (held * 3 + (x.get ? x.get() : sum(x))) | 0;
say('kept', held);

// what else can happen to them
const some = (i) => { const o = grow(6, i); return o; };
for (let i = 0; i < 3000; i++) {
  const o = some(i);
  delete o.b;
  assert.deepStrictEqual(Object.keys(o), ['a', 'c', 'd', 'e', 'f']);
  o.b = 9; o.g = 10; o.h = 11;
  assert.deepStrictEqual(o, { a: i, c: 2, d: i + 3, e: 4, f: i + 5, b: 9, g: 10, h: 11 });
  const p = some(i);
  Object.defineProperty(p, 'd', { get() { return this.a * 2; }, enumerable: true, configurable: true });
  assert.strictEqual(p.d + p.e + p.f, i * 2 + 4 + i + 5);
  Object.defineProperty(p, 'f', { value: 1, writable: false });
  p.f = 5;
  assert.strictEqual(p.f, 1);
  const q = Object.freeze(some(i));
  q.e = 8; q.g = 1;
  assert.strictEqual(q.e + String(q.g), '4undefined');
  const r = Object.setPrototypeOf(some(i), { g: 7 });
  r.g += 1; r.h = 2;
  assert.strictEqual(r.g + r.h + r.f, 10 + i + 5);
  const s = Object.create(some(i));
  s.d = 1; s.x = 2; s.y = 3; s.e = 4; s.z = s.f;
  assert.strictEqual(s.d + s.x + s.y + s.e + s.z, 10 + i + 5);
  if (i % 50 === 0) {
    assert.deepStrictEqual(structuredClone(some(i)), some(i));
    assert.deepStrictEqual(JSON.parse(JSON.stringify(some(i))), some(i));
    assert.deepStrictEqual(Object.assign({}, some(i), { z: 1 }), { ...some(i), z: 1 });
    assert.deepStrictEqual(Object.fromEntries(Object.entries(some(i))), some(i));
  }
}
// a loop whose variables functions keep: each round has a scope of its own
const loops = [];
for (let i = 0, a = 1, b = 2, c = 3, d = 4; i < 2000; i++, a++, b++, c++, d += 2) loops.push(() => { d++; return i + a + b + c + d; });
let t = 0;
for (const f of loops) t += f() + f();
say('loops', t);
