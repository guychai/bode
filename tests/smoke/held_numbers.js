// Numbers that machine code keeps in registers beside the properties that hold them, and constants of inner scopes that it knows.
'use strict';
const assert = require('node:assert');
// two properties with the same number on one path, and different ones on the other
function pair(o, p, i, j, same) { if (same) { o.x = i; p.y = i; } else { o.x = i; p.y = j; } return o.x * 1000 + p.y; }
function pairs(o, p, n) { let s = 0; for (let i = 0; i < n; i++) { const k = i & 7, m = i & 3; s += o.x * 3 + p.y; if (i % 3) { o.x = k; p.y = k; } else { o.x = k; p.y = m; } } return s; }
class Body {
  x = 0; #n = 0.5; #calls = 0; static seen = 0;
  move(d) { this.x += d; this.x *= 0.5; this.#n = this.x + this.#n; return this.#n; }
  count() { return ++this.#calls; }
  set(v) { this.#n = v; }
  get n() { return this.#n; }
  static has(o) { return #n in o; }
}
function plainly(n) { let x = 0, m = 0.5; for (let i = 0; i < n; i++) { x += i; x *= 0.5; m = x + m; } return m; }
// somebody else may write to the same object: under another name, in a call, or a getter
function alias(a, b, n) { let s = 0; for (let i = 0; i < n; i++) { a.x += 0.25; b.x += 0.5; s += a.x; } return s; }
function called(o, f, n) { let s = 0; for (let i = 0; i < n; i++) { o.x += 0.5; f(o, i); s += o.x; } return s; }
function kinds(o, n) { let s = ''; for (let i = 0; i < n; i++) { o.x = i % 50 === 49 ? 'a' : i + 0.5; if (i % 25 === 24) s += o.x; } return s; }
// a class and helpers of their own for each call
function factory(k) {
  const add = (v) => v + k, list = [k];
  class Own { #k = k; read() { return add(this.#k) + list[0]; } static is(o) { return #k in o; } }
  return Own;
}
const use = (C, n) => { const o = new C(); let s = 0; for (let i = 0; i < n; i++) s += o.read(); return s; };
const reads = (o, n) => { let s = 0; for (let i = 0; i < n; i++) s += o.read(); return s; };
for (let round = 0; round < 30; round++) {
  const o = { x: 0, y: 0 }, p = { x: 0, y: 0 };
  for (let i = 0; i < 100; i++) { const same = i % 3 === 0; assert.strictEqual(pair(o, p, i & 15, i & 7, same), (i & 15) * 1000 + (same ? i & 15 : i & 7)); }
  o.x = p.y = 0;
  let want = 0, x = 0, y = 0;
  for (let i = 0; i < 500; i++) { want += x * 3 + y; x = i & 7; y = i % 3 ? i & 7 : i & 3; }
  assert.strictEqual(pairs(o, p, 500), want);
  const b = new Body();
  for (let i = 0; i < 200; i++) { b.move(i); assert.strictEqual(b.count(), i + 1); }
  assert.strictEqual(b.n, plainly(200));
  b.set(-0); assert.ok(Object.is(b.n, -0)); b.set(NaN); assert.ok(Number.isNaN(b.n));
  assert.ok(Body.has(b) && !Body.has(o));
  o.x = 0; assert.strictEqual(alias(o, o, 100), 3787.5);
  o.x = 0; p.x = 0; assert.strictEqual(alias(o, p, 100), 1262.5);
  o.x = 0; assert.strictEqual(called(o, round % 2 ? (q) => { q.x += 0.25; } : () => {}, 100), round % 2 ? 3787.5 : 2525);
  assert.strictEqual(kinds(o, 100), '24.5a74.5a');
  const [A, B] = [factory(round), factory(round + 0.5)];
  assert.strictEqual(use(A, 100), round * 300);
  assert.strictEqual(use(B, 100), (round + 0.5) * 300);
  assert.ok(A.is(new A()) && !A.is(new B()));
  assert.strictEqual(reads(new (round % 2 ? A : B)(), 50), (round % 2 ? round : round + 0.5) * 150);
  if (round % 10 === 9) globalThis.gc?.();
}
