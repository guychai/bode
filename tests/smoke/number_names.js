'use strict';
// Properties of ordinary objects whose names are constant numbers: machine code finds them by the shape of the object, which has to say all that matters.
const assert = require('node:assert');
const many = (f, n = 3000) => { for (let i = 0; i < n; i++) f(i); };
const get = (o) => o[1], put = (o, v) => { o[1] = v; }, last = (o) => o[4294967294], beyond = (o) => o[4294967295], less = (o) => o[-1], half = (o) => o[1.5], zero = (o) => o[-0];

const names = { 0: 'z', 1: 'a', 2: 'b', x: 'c', 4294967294: 'end', 4294967295: 'text', '-1': 'less', 1.5: 'half' };
many((i) => { assert.strictEqual(get(names), 'a'); assert.strictEqual(last(names), 'end'); assert.strictEqual(beyond(names), 'text'); assert.strictEqual(less(names), 'less'); assert.strictEqual(half(names), 'half'); assert.strictEqual(zero(names), 'z'); });
many((i) => { put(names, i); assert.strictEqual(get(names), i); });
// more than fit in the object itself, in every order
const wide = (n, down) => { const o = { p: 1 }; for (let q = 0; q < n; q++) o[down ? n - q : q] = q; return o; };
for (const n of [3, 5, 9, 30]) for (const down of [false, true]) { const o = wide(n, down); many((i) => { assert.strictEqual(o[1], down ? n - 1 : 1); o[2] = i; assert.strictEqual(o[2], i); o[2] = down ? n - 2 : 2; }); }

// what changes a property under hot code: an accessor, one that is read only, none at all, one of the prototype
{
  const o = { 1: 5, 2: 6 }, g = (o) => o[1], s = (o, v) => { o[1] = v; };
  many((i) => { s(o, i); assert.strictEqual(g(o), i); });
  let got = 0;
  Object.defineProperty(o, 1, { get: () => 'got', set: (v) => { got = v; }, configurable: true });
  many((i) => { s(o, i); assert.strictEqual(g(o), 'got'); assert.strictEqual(got, i); }, 50);
  Object.defineProperty(o, 1, { value: 7, writable: false, configurable: true });
  many((i) => { assert.throws(() => s(o, i), TypeError); assert.strictEqual(g(o), 7); }, 50);
  delete o[1];
  assert.strictEqual(g(o), undefined);
  Object.setPrototypeOf(o, { 1: 'up' });
  assert.strictEqual(g(o), 'up');
  s(o, 3);
  assert.deepStrictEqual(Object.keys(o), ['1', '2']);
}
{
  const o = { 1: 5 }, s = (o, v) => { o[1] = v; };
  many((i) => s(o, i));
  Object.freeze(o);
  assert.throws(() => s(o, 1), TypeError);
  assert.strictEqual(o[1], 2999);
}
// objects made here, and of other kinds at the same place
many((i) => { const o = { 1: i, y: 2 }; o[1] += 1; o[7] = o; assert.strictEqual(o[1], i + 1); assert.strictEqual(o[7], o); });
const kinds = [{ 1: 0 }, { 2: 1, 1: 1 }, [9, 2], new Uint8Array([0, 3]), 'x4', { a: 1, 1: 5 }, (function () { return arguments; })(0, 6), Object.create({ 1: 7 }), new Map(), null];
const any = (o) => { try { return o[1]; } catch (e) { return e.name; } };
many((i) => assert.strictEqual(any(kinds[i > 1500 ? i % 10 : 0]), i > 1500 ? [0, 1, 2, 3, '4', 5, 6, 7, undefined, 'TypeError'][i % 10] : 0));
// a value of the old generation gets a new one, with collections between
const held = { 1: null, 2: null };
many((i) => { held[1] = { i, l: [i] }; held[2] = held[1]; if (i % 1000 === 0) globalThis.gc?.(); assert.strictEqual(held[2].l[0], i); });
console.log('ok');
