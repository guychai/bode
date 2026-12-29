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
// variables that closures share, read and written in one function while others have them too
function scanner(text) {
  let pos = 0, line = 1, weight = 0.5;
  const peek = () => (pos < text.length ? text.charCodeAt(pos) : -1);
  const skip = (n) => { pos += n; };
  return {
    words() { let n = 0; while (pos < text.length) { while (peek() === 32 || text.charCodeAt(pos) === 10) { if (peek() === 10) line++; pos++; } const start = pos; while (pos < text.length && peek() !== 32 && peek() !== 10) { pos++; weight += 0.25; } if (pos > start) n++; if (n % 5 === 4) skip(1); } return n; },
    state: () => [pos, line, weight],
  };
}
function counts(n) { let count = 0, half = 0; const inc = () => { count++; half += 0.5; }; for (let i = 0; i < n; i++) { inc(); if (i % 3 === 0) count++; } return [count, half]; }
function rounds(n) { const all = []; for (let i = 0, j = 0.5; i < n; i++, j += i) { if (i % 4 === 0) all.push(() => { i += 10; return i + j; }); if (i % 8 === 1) i++; } let s = 0; for (const f of all) s += f() + f(); return s; }
// (not strict, so that `arguments` are the parameters)
const mapped = new Function('a', 'b', `const read = () => a + b; let s = 0; for (let i = 0; i < 50; i++) { a += 1; arguments[0] = a * 2 % 1000; b = 0.5; s += a + read(); } return s;`);
function early(k) { let s = 0; const f = () => { for (let i = 0; i < 3; i++) s += late; return s; }; if (k) { try { f(); } catch (e) { s = e.name; } } let late = 2; late += 0.5; return k ? s : f(); }
for (let round = 0; round < 40; round++) {
  const t = scanner('some words of a text\nthat go on and on '.repeat(20)), n = t.words();
  assert.deepStrictEqual([n, ...t.state()], [200, 780, 21, 145.5]);
  assert.deepStrictEqual(counts(300), [400, 150]);
  assert.strictEqual(rounds(64), 19280); assert.strictEqual(rounds(8), 86);
  assert.strictEqual(mapped(1, 2), 49301);
  assert.strictEqual(early(false), 7.5); assert.strictEqual(early(true), 'ReferenceError');
}
// a variable that held a number is `this` of a function that is not strict: undefined becomes the global object there
const caller = new Function('who', 'let n = 3; const f = () => 1; let s = 0; for (let i = 0; i < 300; i++) { n = i % 3 ? i & 7 : undefined; s += who.call(n, f); } return s;');
const who = new Function('f', 'return (this === globalThis ? 100 : +this) + f();');
let sum = 300; for (let i = 0; i < 300; i++) sum += i % 3 ? i & 7 : 100;
for (let i = 0; i < 20; i++) assert.strictEqual(caller(who), sum);
