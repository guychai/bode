// Functions bound in loops, whose name, length, prototype and arguments are not always what machine code saw first.
'use strict';
const assert = require('node:assert');
const of = (b) => { const d = Object.getOwnPropertyDescriptors(b); return [b.name, b.length, d.name.writable, d.name.enumerable, d.name.configurable, Object.getOwnPropertyNames(b).join(), Object.getPrototypeOf(b) === Function.prototype].join(' '); };
const hot = (f, n = 3000) => { let r; for (let i = 0; i < n; i++) r = f(i); return r; };
function two(a, b) { return [this?.x, a, b, arguments.length].join(); }
const box = { x: 7, two };

assert.strictEqual(of(hot(() => two.bind(box))), 'bound two 2 false false true length,name true');
assert.strictEqual(of(hot(() => two.bind(box, 1))), 'bound two 1 false false true length,name true');
assert.strictEqual(of(hot(() => two.bind(box, 1, 2, 3))), 'bound two 0 false false true length,name true');
assert.strictEqual(of(hot(() => two.bind())), 'bound two 2 false false true length,name true');
assert.strictEqual(of(hot(() => Math.max.bind(null, 1))), 'bound max 1 false false true length,name true');
assert.strictEqual(of(hot(() => two.bind(box).bind(1, 2))), 'bound bound two 1 false false true length,name true');

// every kind of value as `this` and as arguments, and what is beside them
const values = [undefined, null, true, false, 0, -0, 1.5, NaN, 2 ** 40, 'text', 'x'.repeat(50), Symbol.iterator, 10n, {}, [1], two];
function given(...all) { return [this, ...all]; }
hot((i) => {
  const v = values[i % values.length], w = values[(i * 7 + 3) % values.length], half = i / 2;
  for (const [got, want] of [[given.bind(v)(w), [v, w]], [given.bind(v, w)(half), [v, w, half]], [given.bind(half, i, w, 's' + i)(), [half, i, w, 's' + i]], [given.bind({ i }, v, w, i, half)(i)[4], half]]) {
    if (Array.isArray(want)) { assert.strictEqual(got.length, want.length); want.forEach((x, k) => assert(Object.is(got[k], x))); } else assert(Object.is(got, want));
  }
}, 2000);

// bound in a constructor, as programs do it most
class Part { constructor(x) { this.x = x; this.get = this.get.bind(this); this.sum = this.sum.bind(this, x); } get() { return this.x; } sum(a, b) { return this.x + a + b; } }
const parts = []; hot((i) => { const p = new Part(i); if (i % 100 === 0) parts.push(p); });
parts.forEach((p, i) => { const { get, sum } = p; assert.strictEqual(get(), i * 100); assert.strictEqual(sum(1), i * 200 + 1); assert.strictEqual(sum.length, 1); assert(Object.hasOwn(p, 'get')); });

// what is bound changes on the way
const names = new Set();
hot((i) => {
  const f = i % 5 === 4 ? class { static m(a) {} }.m : function f(a, b, c) {};
  if (i === 2000) Object.defineProperty(f, 'name', { value: 'other' });
  if (i === 2100) Object.defineProperty(f, 'length', { value: 9.7 });
  if (i === 2200) Object.defineProperty(f, 'length', { value: 'no number' });
  if (i === 2300) Object.defineProperty(f, 'length', { value: -Infinity });
  if (i === 2400) Object.defineProperty(f, 'name', { get: () => 'asked' });
  if (i === 2500) delete f.name;
  if (i === 2600) Object.setPrototypeOf(f, null);
  if (i === 2700) Object.setPrototypeOf(f, { own: 1 });
  if (i === 2800) f.more = 1;
  const b = Function.prototype.bind.call(f, null, i);
  names.add(`${Object.getPrototypeOf(b) === null ? 'null' : b.own ?? ''}/${b.name}/${b.length}/${Object.keys(b)}`);
});
assert.deepStrictEqual([...names], ['/bound f/2/', '/bound m/0/', '/bound other/2/', '/bound f/8/', '/bound f/0/', '/bound asked/2/', '/bound /2/', 'null/bound f/2/', '1/bound f/2/']);
// (the function at 2800 is like the others: what else it has is not taken over)

// names that nothing but bound functions has, when names are looked through
const made = [];
hot((i) => { const f = { ['name' + i % 40]() {} }['name' + i % 40]; const b = f.bind(null); if (i % 97 === 0) made.push([b, 'bound name' + i % 40]); if (i % 1000 === 999) globalThis.gc?.(); });
for (const [b, name] of made) assert.strictEqual(b.name, name);

// they can be constructors, get properties, be frozen, and are no constructors when the function is none
function Made(a, b) { this.all = [a, b]; this.new = new.target === Made; }
assert.deepStrictEqual({ ...hot((i) => new (Made.bind(null, i))(2)) }, { all: [2999, 2], new: true });
const late = hot((i) => { const b = two.bind(box); b.a = i; b.b = i; b.c = 1; b.d = 2; b.name2 = b.name; return b; });
assert.strictEqual(Object.keys(late).join(), 'a,b,c,d,name2');
assert.strictEqual(late(1, 2), '7,1,2,2');
assert.throws(() => hot((i) => { const b = two.bind(box); Object.freeze(b); if (i > 2000) b.x = 1; }), TypeError);
assert.throws(() => hot(() => new (((a) => a).bind(null))()), TypeError);
assert.throws(() => hot((i) => (i < 2000 ? two : i < 2001 ? { __proto__: Function.prototype } : two).bind(null)), /Bind must be called on a function/);

// the method itself is replaced
const { bind } = Function.prototype;
const seen = new Set(); hot((i) => { if (i === 2000) Function.prototype.bind = function () { return 'mine'; }; seen.add(typeof two.bind(1)); });
Function.prototype.bind = bind;
assert.deepStrictEqual([...seen], ['function', 'string']);
console.log('ok');
