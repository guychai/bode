'use strict';
// isDeepStrictEqual of plain objects with few and with many properties, and what is nearly plain
const { isDeepStrictEqual: eq } = require('node:util'), assert = require('node:assert');
const make = (n, last) => { const o = {}; for (let i = 0; i < n; i++) o['k' + i] = i === n - 1 ? last : { v: [i, 'text ' + i] }; return o; };
const out = [];
for (const n of [1, 3, 4, 5, 9, 24, 25, 40, 200]) {
  const a = make(n, 'x');
  out.push([n, eq(a, make(n, 'x')), eq(a, make(n, 'y')), eq(a, make(n + 1, 'x')), eq(a, structuredClone(a)), eq(a, { ...make(n, 'x') })].join(' '));
}
const base = () => ({ a: 1, b: 2, c: 3, d: 4, e: { f: 0 } }), hidden = base(), getter = base(), symbol = base(), index = base(), order = { e: { f: 0 }, d: 4, c: 3, b: 2, a: 1 };
Object.defineProperty(hidden, 'e', { value: { f: 0 }, enumerable: false });
Object.defineProperty(getter, 'e', { get() { return { f: 0 }; }, enumerable: true });
symbol[Symbol.for('s')] = 1; index[7] = 1;
const other = Object.assign(Object.create({}), base()), bare = Object.assign(Object.create(null), base()), tagged = base(); tagged[Symbol.toStringTag] = 'T';
class C { constructor() { Object.assign(this, base()); } }
const cycle = base(); cycle.e = cycle; const cycle2 = base(); cycle2.e = cycle2;
const all = { base: base(), hidden, getter, symbol, index, order, other, bare, tagged, C: new C(), minus: { ...base(), e: { f: -0 } }, nan: { ...base(), a: NaN }, cycle, cycle2, less: { a: 1, b: 2, c: 3, d: 4 }, undef: { ...base(), e: undefined } };
for (const [k, x] of Object.entries(all)) out.push(`${k}: ${Object.entries(all).filter(([, y]) => eq(x, y)).map(([n]) => n)}`);
const gone = base(); delete gone.e; gone.e = { f: 0 }; const cut = base(); delete cut.e;
out.push(eq(gone, base()), eq(cut, all.less), eq(base(), gone), eq(Object.freeze(base()), base()));
try { assert.deepStrictEqual(base(), all.minus); } catch (e) { out.push(e.code, e.message); }
console.log(out.join('\n'));
