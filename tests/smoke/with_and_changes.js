// Names in `with (o) { … }`, as templates use them: what machine code knows of them has to go when `o`, its prototypes or what they say of names change.
const assert = require('assert');
const out = [];
const both = (name, make) => { out.push(name); make(); };

both('own, inherited, outer and global names', () => {
  const f = Function('locals', 'esc', `var r = '', none = 'n'; with (locals || {}) { r += esc(a) + b + none + typeof missing + String(up); for (var i = 0; i < list.length; i++) { r += list[i] + sep; } list.forEach(function (x) { r += esc(x) + a; }); } return r;`);
  const esc = (x) => `<${x}>`;
  class Base { constructor(a) { this.a = a; this.b = 'b'; this.list = [1, 2]; this.sep = ','; } get up() { return `up${this.a}`; } }
  for (let i = 0; i < 3000; i++) {
    assert.strictEqual(f({ a: i, b: 1, list: ['x'], sep: ';', up: undefined }, esc), `<${i}>1nundefinedundefinedx;<x>${i}`);
    if (i % 3 === 0) assert.strictEqual(f(new Base('q'), esc), '<q>bnundefinedupq1,2,<1>q<2>q');
    // the object has what is a variable of the function too
    if (i % 5 === 0) assert.strictEqual(f({ a: 1, b: 2, list: [], sep: '', up: 0, none: 'its', missing: 1 }, () => ''), '2itsnumber0');
    if (i % 7 === 0) assert.strictEqual(f({ __proto__: { a: 1, b: 2 }, list: [], sep: '', up: 0 }, String), '12nundefined0');
  }
  assert.throws(() => f(null, esc), { name: 'ReferenceError', message: 'a is not defined' });
});

both('a name comes and goes', () => {
  const x = 'outer';
  const read = (o) => { with (o) { return x; } };
  const typed = (o) => { with (o) { return typeof y; } };
  const o = { z: 1 }, p = { __proto__: o };
  for (let i = 0; i < 2000; i++) { assert.strictEqual(read(o), 'outer'); assert.strictEqual(read(p), 'outer'); assert.strictEqual(typed(p), 'undefined'); }
  Object.prototype.x = 'all';
  assert.strictEqual(read(o), 'all'); assert.strictEqual(read(p), 'all');
  delete Object.prototype.x;
  assert.strictEqual(read(o), 'outer');
  o.x = 'its';
  assert.strictEqual(read(o), 'its'); assert.strictEqual(read(p), 'its');
  for (let i = 0; i < 2000; i++) { assert.strictEqual(read(o), 'its'); assert.strictEqual(read(p), 'its'); }
  o[Symbol.unscopables] = { x: true };
  assert.strictEqual(read(o), 'outer'); assert.strictEqual(read(p), 'outer');
  o[Symbol.unscopables] = { x: 0 };
  assert.strictEqual(read(p), 'its');
  delete o[Symbol.unscopables];
  Object.prototype[Symbol.unscopables] = { x: 1 };
  assert.strictEqual(read(o), 'outer');
  delete Object.prototype[Symbol.unscopables];
  assert.strictEqual(read(o), 'its');
  Object.defineProperty(o, 'x', { get() { return this === p ? 'got p' : 'got'; }, configurable: true });
  assert.strictEqual(read(o), 'got'); assert.strictEqual(read(p), 'got p');
  delete o.x;
  assert.strictEqual(read(o), 'outer');
});

both('calls have the object as this', () => {
  const who = function () { return this === undefined ? 'nobody' : this.name; };
  const call = (o) => { with (o) { return who() + id(); } };
  const id = function () { 'use strict'; return typeof this; };
  const a = { name: 'a', who }, b = { name: 'b', who, id };
  for (let i = 0; i < 2000; i++) {
    assert.strictEqual(call(a), 'aundefined');
    if (i % 4 === 0) assert.strictEqual(call(b), 'bobject');
    if (i === 1500) { a.who = () => 'other'; assert.strictEqual(call(a), 'otherundefined'); a.who = who; }
  }
  a.who = 1;
  assert.throws(() => call(a), { name: 'TypeError' });
});

both('other kinds of objects', () => {
  const values = 'outer', length = 'long';
  const read = (o) => { with (o) { return `${values} ${length}`; } };
  const log = [];
  const proxy = new Proxy({ values: 1 }, { has(t, k) { log.push(`has ${String(k)}`); return k in t; }, get(t, k) { log.push(`get ${String(k)}`); return t[k]; } });
  for (let i = 0; i < 1500; i++) {
    assert.strictEqual(read({ length: 2 }), 'outer 2');
    assert.strictEqual(read({ values: 2 }), '2 long');
    if (i % 10 === 0) {
      assert.strictEqual(read([1, 2, 3]), 'outer 3');
      assert.strictEqual(read('text'), 'outer 4');
      assert.strictEqual(read(7), 'outer long');
      assert.strictEqual(read(new Map()), 'function values() { [native code] } long');
      assert.strictEqual(read(Object.create(null)), 'outer long');
      log.length = 0;
      assert.strictEqual(read(proxy), '1 long');
      // (the standard asks once more whether it has the name before it reads it, V8 does not)
      assert.deepStrictEqual([...new Set(log)], ['has values', 'get Symbol(Symbol.unscopables)', 'get values', 'has length']);
    }
  }
  const many = {};
  for (let i = 0; i < 300; i++) many[`k${i}`] = i;
  many.values = 'its';
  for (let i = 0; i < 1000; i++) assert.strictEqual(read(many), 'its long');
});

both('one in another, assignments, and variables of loops', () => {
  const f = Function('a', 'b', `var n = 0, t = ''; with (a) { with (b) { for (let k of list) { const add = () => { t += k + (n = n + k) + ';'; }; add(); if (k === 2) { m = k; continue; } v = k; } } t += v; } return t + n;`);
  for (let i = 0; i < 1500; i++) {
    const a = { v: 1, n: 5 }, b = { list: [1, 2, 3], m: 0 };
    assert.strictEqual(f(a, b), '7;10;14;30');
    assert.deepStrictEqual([a, b], [{ v: 3, n: 11 }, { list: [1, 2, 3], m: 2 }]);
    const c = { v: 1 }, d = { list: [4], m: 0, v: 9, n: 1 };
    assert.strictEqual(f(c, d), '9;10');
    assert.deepStrictEqual([c, d], [{ v: 1 }, { list: [4], m: 0, v: 4, n: 5 }]);
  }
});

both('the name goes while its value is made', () => {
  let first;
  const f = Function('o', 'other', `var x = 'mine'; with (o) { x = (other(o), 'new'); } return x;`);
  for (let i = 0; i < 1500; i++) {
    const o = { x: 1 };
    assert.strictEqual(f(o, () => {}), 'mine'); assert.strictEqual(o.x, 'new');
    // (then the standard has the object get it again, and V8 the variable)
    if (i % 9 === 0) { const p = { x: 1 }, r = f(p, (q) => { delete q.x; }); first ??= r; assert.strictEqual(r, first); assert.strictEqual(p.x, r === 'mine' ? 'new' : undefined); }
  }
  const g = Function('o', `with (o) { return [a, (delete o.a, typeof a), typeof b]; }`);
  for (let i = 0; i < 1500; i++) assert.deepStrictEqual(g({ a: 1, b: 2 }), [1, 'undefined', 'number']);
});

both('exceptions, generators and eval', () => {
  const f = Function('o', 'bad', `try { with (o) { if (bad) throw a; return a; } } catch (e) { return typeof a + e; } finally { o.done = (o.done | 0) + 1; }`);
  const gen = Function('o', `return (function* () { with (o) { for (var i = 0; i < n; i++) yield n + i; } })();`);
  const evil = Function('o', 's', `with (o) { eval(s); return a; }`);
  for (let i = 0; i < 1000; i++) {
    const o = { a: i };
    assert.strictEqual(f(o, false), i); assert.strictEqual(f(o, true), `undefined${i}`); assert.strictEqual(o.done, 2);
    assert.deepStrictEqual([...gen({ n: 3 })], [3, 4, 5]);
    assert.strictEqual(evil({ a: 1 }, 'var a = 5'), 5); assert.strictEqual(evil({ b: 1 }, 'var a = 6'), 6);
  }
});
console.log(`${out.length} ok`);
