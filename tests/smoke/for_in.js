// `for…in` in hot loops, over objects of many shapes and of other kinds, and while they, or what is above them, change.
'use strict';
const { deepStrictEqual, strictEqual, throws } = require('assert');
const N = 1500;
const names = (o) => { const all = []; for (const k in o) all.push(k); return all; };
const hot = (o, wanted, what) => { for (let i = 0; i < 40; i++) deepStrictEqual(names(o), wanted, what); };

// what each kind gives; the same function meets all of them, first each often and then in turns
class Up { constructor() { this.a = 1; this.b = 2; } method() {} get got() { return 1; } }
const shown = { shown: 1, a: 9 }, below = Object.create(shown, { b: { value: 1, enumerable: true }, a: { value: 1, enumerable: false }, c: { value: 1, enumerable: true } });
const many = {}; for (let i = 0; i < 40; i++) many['k' + i] = i;
const huge = {}; for (let i = 0; i < 3000; i++) huge['h' + i] = i;
const gone = { a: 1, b: 2, c: 3 }; delete gone.b;
const kinds = [
  [{}, []], [{ a: 1 }, ['a']], [{ b: 1, a: 2 }, ['b', 'a']], [{ z: 1, 2: 1, 1: 1, y: 1, '-1': 1, 4294967295: 1 }, ['1', '2', 'z', 'y', '-1', '4294967295']], [[5, , 7], ['0', '2']], [Object.assign([1], { x: 1 }), ['0', 'x']],
  ['ab', ['0', '1']], [new String('ab'), ['0', '1']], [5, []], [null, []], [undefined, []], [true, []], [Symbol(), []], [10n, []], [new Uint8Array(3), ['0', '1', '2']], [new Up(), ['a', 'b']], [Up, []], [Up.prototype, []], [below, ['b', 'c', 'shown']],
  [Object.create(null), []], [Object.assign(Object.create(null), { q: 1 }), ['q']], [Object.defineProperty({ a: 1, b: 2 }, 'a', { enumerable: false }), ['b']], [{ [Symbol()]: 1, s: 1 }, ['s']], [{ get g() { throw new Error(); }, h: 1 }, ['g', 'h']],
  [many, Object.keys(many)], [huge, Object.keys(huge)], [gone, ['a', 'c']], [new Proxy({ p: 1, q: 2 }, {}), ['p', 'q']], [Object.create(new Proxy({ p: 1 }, {}), { o: { value: 1, enumerable: true } }), ['o', 'p']], [Object.freeze({ f: 1 }), ['f']], [(function () { return arguments; })(1, 2), ['0', '1']],
  [Object.assign(() => 1, { own: 1 }), ['own']], [new Map([[1, 2]]), []], [/x/, []], [new Error('x'), []], [Object.assign(new Date(0), { d: 1 }), ['d']], [globalThis.process.versions && { v: 1, __proto__: { w: 1 } }, ['v', 'w']],
];
kinds.forEach(([o, wanted], i) => hot(o, wanted, `kind ${i}`));
for (let i = 0; i < 60; i++) kinds.forEach(([o, wanted], k) => { if (k !== 25 || i < 3) deepStrictEqual(names(o), wanted, `kind ${k} again`); });

// hundreds of shapes at one place
const shapes = Array.from({ length: 700 }, (_, i) => { const o = {}; for (let j = 0; j < i % 6; j++) o[`p${(i * 7 + j * 13) % 97}`] = j; o['own' + i] = i; return o; });
for (let round = 0; round < 12; round++) for (const o of shapes) { let n = 0, last; for (const k in o) { n += o[k]; last = k; } strictEqual(last, Object.keys(o).at(-1)); strictEqual(n, Object.values(o).reduce((a, b) => a + b, 0)); if (round === 5) global.gc?.(); }

// what goes and comes during the loop
const during = (make, f) => { let first; for (let i = 0; i < N; i++) { const o = make(i), all = []; for (const k in o) { all.push(k); f(o, k); } if (first === undefined) first = all.join(); strictEqual(all.join(), first); } return first; };
strictEqual(during(() => ({ a: 1, b: 2, c: 3 }), (o, k) => { if (k === 'a') delete o.b; }), 'a,c');
strictEqual(during(() => ({ a: 1, b: 2, c: 3 }), (o, k) => { delete o[k]; }), 'a,b,c');
strictEqual(during(() => ({ a: 1, b: 2, c: 3 }), (o, k) => { if (k === 'a') { delete o.c; o.c = 1; } }), 'a,b,c');
strictEqual(during(() => ({ a: 1, b: 2 }), (o, k) => { o['new' + k] = 1; }), 'a,b');
strictEqual(during(() => ({ a: 1, b: 2 }), (o, k) => { o[k] = {}; }), 'a,b');
strictEqual(during(() => ({ a: 1, b: 2, c: 3 }), (o, k) => { if (k === 'a') { delete o.b; Object.setPrototypeOf(o, { b: 5 }); } }), 'a,b,c');
strictEqual(during(() => [1, 2, 3], (o) => { o.length = 2; }), '0,1');
// two loops over one object, and one in the other
strictEqual(during(() => ({ a: 1, b: 2 }), (o, k) => { const all = []; for (const q in o) { all.push(q); for (const r in o) if (r === 'b') break; } strictEqual(all.join(), 'a,b'); }), 'a,b');
for (let i = 0; i < N; i++) { const o = { x: 1, y: 2, z: 3 }; let s = ''; for (const a in o) { if (a === 'y') continue; for (const b in o) { if (b === 'z') break; s += a + b; } } strictEqual(s, 'xxxyzxzy'); }

// something above shows up, and goes again
{
  const o = { a: 1, b: 2 }, made = new Up();
  for (let round = 0; round < 6; round++) {
    hot(o, ['a', 'b'], 'before'); hot(made, ['a', 'b'], 'before, made');
    Object.prototype.surprise = 1; hot(o, ['a', 'b', 'surprise'], 'with one above'); hot({}, ['surprise'], 'with one above, empty');
    delete Object.prototype.surprise; hot(o, ['a', 'b'], 'after');
    Up.prototype.late = 1; hot(made, ['a', 'b', 'late'], 'a class'); delete Up.prototype.late; hot(made, ['a', 'b'], 'a class, after');
    Object.defineProperty(Up.prototype, 'method', { enumerable: true }); hot(made, ['a', 'b', 'method'], 'turned on'); Object.defineProperty(Up.prototype, 'method', { enumerable: false }); hot(made, ['a', 'b'], 'turned off');
    Array.prototype.odd = 1; hot([1], ['0', 'odd'], 'arrays'); delete Array.prototype.odd;
  }
}
// one of the names stops being shown
{ const o = { a: 1, b: 2, c: 3 }; hot(o, ['a', 'b', 'c']); Object.defineProperty(o, 'b', { enumerable: false }); hot(o, ['a', 'c']); Object.defineProperty(o, 'b', { enumerable: true }); hot(o, ['a', 'b', 'c']); }

// loops that wait in generators while others go on and memory is collected; names made anew each time
{
  function* slowly(o) { for (const k in o) yield k; }
  for (let i = 0; i < 300; i++) {
    const key = 'made' + i, o = { [key]: 1, two: 2, three: 3 }, g = slowly(o);
    strictEqual(g.next().value, key); names({ ['other' + i]: 1 }); if (i % 60 === 0) global.gc?.();
    strictEqual(g.next().value, 'two'); delete o.three; strictEqual(g.next().done, true);
  }
}
// copies as libraries make them
{
  const own = Function.prototype.call.bind(Object.prototype.hasOwnProperty), clone = (x) => { if (typeof x !== 'object' || x === null) return x; if (Array.isArray(x)) return x.map(clone); const to = {}; for (const k in x) if (k !== 'parent' && own(x, k)) to[k] = clone(x[k]); return to; };
  const tree = (d) => d === 0 ? { leaf: true, parent: 1 } : { type: 'T' + d, ['n' + d % 5]: [tree(d - 1), tree(d - 1)], loc: { start: d, end: null }, parent: null };
  const t = tree(8), wanted = JSON.stringify(t, (k, v) => k === 'parent' ? undefined : v);
  for (let i = 0; i < 10; i++) strictEqual(JSON.stringify(clone(t)), wanted);
}
// a proxy says which, in this order
{ const seen = []; for (const k in new Proxy({ a: 1, b: 2 }, { ownKeys() { seen.push('keys'); return ['b', 'a']; }, getOwnPropertyDescriptor(t, k) { seen.push(k); return Reflect.getOwnPropertyDescriptor(t, k); } })) seen.push('got ' + k); strictEqual(seen[0], 'keys'); strictEqual(seen.filter((x) => x.startsWith('got')).join(), 'got b,got a'); }
throws(() => { for (const k in new Proxy({}, { ownKeys() { throw new RangeError('no'); } })); }, RangeError);
