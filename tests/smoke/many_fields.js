// Objects with many fields, up to and beyond what machine code adds one by one and what shares a shape.
const assert = require('node:assert');
const names = (n) => Array.from({ length: n }, (_, k) => `f${k}`);
const forms = {
  assigned: (n) => new Function(`return class { constructor(i) { ${names(n).map((f, k) => `this.${f} = ${k % 3 ? k : 'i'};`).join(' ')} } }`)(),
  fields: (n) => new Function(`return class { ${names(n).map((f, k) => `${f} = ${k % 3 ? k : 'this.f1 ?? 5'};`).join(' ')} }`)(),
  derived: (n) => new Function(`class A { constructor(i) { ${names(n >> 1).map((f) => `this.${f} = i;`).join(' ')} } } return class extends A { constructor(i) { super(i); ${names(n).slice(n >> 1).map((f, k) => `this.${f} = ${k};`).join(' ')} } }`)(),
  literal: (n) => { const f = new Function('i', `return { ${names(n).map((name, k) => `${name}: ${k % 3 ? k : 'i'}`).join(', ')} };`); return function (i) { return f(i); }; },
};
for (const [form, make] of Object.entries(forms)) for (const n of [40, 63, 64, 65, 80, 127, 128, 129, 150]) {
  const C = make(n), first = new C(7), want = names(n);
  assert.deepStrictEqual(Object.keys(first), want, `${form} ${n}`);
  let o, sum = 0;
  for (let i = 0; i < 600; i++) { o = new C(i); sum += o[`f${n - 1}`] === undefined ? 1 : 0; if (i % 200 === 199) { o.more = i; assert.strictEqual(o.more, i); delete o.f2; assert.strictEqual(Object.keys(o).length, n); assert.strictEqual(o[`f${n - 1}`], new C(i)[`f${n - 1}`]); } }
  assert.strictEqual(sum, 0);
  o = new C(599); const again = new C(599);
  assert.deepStrictEqual(Object.entries(o), Object.entries(again));
  if (form !== 'fields') assert.strictEqual(o.f0, 599);
  assert.deepStrictEqual({ ...o }, Object.assign({}, again));
}
// what such objects leave behind does not pile up: 60,000 of them, a few alive
const Big = forms.assigned(200), kept = new Array(32);
const before = process.memoryUsage().rss;
for (let i = 0; i < 60000; i++) kept[i & 31] = new Big(i);
const grown = (process.memoryUsage().rss - before) / 1e6;
assert.ok(grown < 250, `${grown} MB more`);
console.log('ok');
