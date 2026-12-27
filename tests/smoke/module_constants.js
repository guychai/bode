// What a module declares with `const`, and functions that nobody assigns to, are constants in machine code. Not so what does change,
// in whichever way, and what belongs to another run of the same code.
const assert = require('node:assert');
function a() { return 1; } function b() { return 1; } function c() { return 1; } function d() { return 1; } function e() { return 1; } function f() { return 1; } function g() { return 1; }
const all = () => [a(), b(), c(), d(), e(), f(), g()].join();
const warm = (fn) => { let r; for (let i = 0; i < 2000; i++) r = fn(i); return r; };
assert.strictEqual(warm(all), '1,1,1,1,1,1,1');
const two = () => 2;
(a) = two; [b] = [two]; ({ c } = { c: two }); for (d of [two]); ({ x: [e = two] } = { x: [] }); g &&= two;
assert.strictEqual(warm(all), '2,2,2,2,2,1,2');

const soon = () => { try { return later; } catch (err) { return err.name; } };
assert.strictEqual(warm(soon), 'ReferenceError');
const later = 5;
assert.strictEqual(warm(soon), 5);

// scopes without another one around them, made by the same code
const make = (0, eval)('(function (n) { const k = n; const o = { v: n }; function add(x) { return x + k; } return { add: (x) => add(x) + o.v, k: () => k }; })');
const made = [1, 2, 3, 'x'].map(make);
warm((i) => made[1].add(i));
for (let i = 0; i < 4000; i++) assert.strictEqual(made[i % 4].add(1), i % 4 === 3 ? '1xx' : 1 + 2 * (i % 4 + 1));
if (globalThis.gc) for (let i = 0; i < 300; i++) { const m = make(i); warm((j) => m.add(j)); if (i % 10 === 0) gc(); assert.strictEqual(m.k(), i); }
console.log('ok');
