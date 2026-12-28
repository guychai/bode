// Copies of short arrays, whose elements are in the array object itself, share nothing with them.
//   bode tests/smoke/copies.js
'use strict';
const bad = {};
const t = {
  concat: (i) => { const x = [i, 1]; const r = [].concat(x); x[0] = -1; return r[0] === i; },
  concat2: (i) => { const x = [i, 1]; const r = [].concat(x); r[0] = -1; return x[0] === i; },
  apply: (i) => { const x = [i, 1]; const r = Reflect.construct(Array, x); r[0] = -1; return x[0] === i; },
  slice: (i) => { const x = [i, 1]; const r = x.slice(); r[0] = -1; return x[0] === i; },
  spread: (i) => { const x = [i, 1]; const r = [...x]; r[0] = -1; return x[0] === i; },
  sort: (i) => { const x = [i, 1]; const r = x.toSorted(); r[0] = -1; return x[0] === i; },
  reversed: (i) => { const x = [i, 1]; const r = x.toReversed(); r[1] = -1; return x[0] === i; },
  flat: (i) => { const x = [i, 1]; const r = x.flat(); r[0] = -1; return x[0] === i; },
  from: (i) => { const x = [i, 1]; const r = Array.from(x); r[0] = -1; return x[0] === i; },
  of: (i) => { const x = [i, 1]; const r = Array.of(...x); r[0] = -1; return x[0] === i; },
  rest: (i) => { const x = [i, 1]; const [...r] = x; r[0] = -1; return x[0] === i; },
  args: (i) => { const x = [i, 1]; const r = ((...a) => a)(...x); r[0] = -1; return x[0] === i; },
  applyRest: (i) => { const x = [i, 1]; const r = ((...a) => a).apply(null, x); r[0] = -1; return x[0] === i; },
  bound: (i) => { const x = [i, 1]; const r = ((...a) => a).bind(null, ...x)(); r[0] = -1; return x[0] === i; },
  clone: (i) => { const x = [i, 1]; const r = structuredClone(x); r[0] = -1; return x[0] === i; },
  splice: (i) => { const x = [i, 1]; const r = x.splice(0); r[0] = -1; x.push(5); return x[0] === 5; },
  iter: (i) => { const x = [i, 1]; const r = x.values().toArray(); r[0] = -1; return x[0] === i; },
  map: (i) => { const x = [i, 1]; const r = x.map((v) => v); r[0] = -1; return x[0] === i; },
  filter: (i) => { const x = [i, 1]; const r = x.filter(() => true); r[0] = -1; return x[0] === i; },
  withIt: (i) => { const x = [i, 1]; const r = x.with(1, 3); r[0] = -1; return x[0] === i; },
  all: (i) => { const x = [i, 1]; const r = Object.values(x); r[0] = -1; return x[0] === i; },
};
for (let i = 0; i < 20000; i++) for (const k in t) if (!t[k](i)) bad[k] = (bad[k] ?? 0) + 1;
if (Object.keys(bad).length) { console.log(bad); process.exit(1); }
console.log('ok');
