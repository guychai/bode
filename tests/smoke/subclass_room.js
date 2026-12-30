// Flags: --expose-gc
// Objects of derived classes begin with room for the fields that earlier ones got, as those of other classes do: nothing is left behind while they grow.
const assert = require('node:assert');
const names = Array.from({ length: 24 }, (_, i) => `f${i}`), own = (from, to) => names.slice(from, to).map((n) => `this.${n} = i;`).join(' ');
const make = (text) => new Function(`${text}; return Last;`)();
const kinds = {
  one: make(`class Last { constructor(i) { ${own(0, 24)} } }`),
  derived: make(`class A { constructor(i) { ${own(0, 12)} } } class Last extends A { constructor(i) { super(i); ${own(12, 24)} } }`),
  silent: make(`class A { constructor(i) { ${own(0, 24)} } } class Last extends A {}`),
  other: make(`class A { constructor(i) { ${own(0, 24)} } } class Last extends A { constructor(i) { super(i); return this; } }`),
};
const taken = {};
for (const [name, C] of Object.entries(kinds)) {
  for (let i = 0; i < 2000; i++) new C(i);
  gc();
  const kept = new Array(1000), before = process.memoryUsage().heapUsed;
  for (let i = 0; i < kept.length; i++) kept[i] = new C(i);
  taken[name] = (process.memoryUsage().heapUsed - before) / kept.length;
  for (const i of [0, 1, 777, 999]) assert.deepStrictEqual(Object.entries(kept[i]), names.map((n) => [n, i]), `${name} ${i}`);
}
for (const [name, bytes] of Object.entries(taken)) assert.ok(bytes < taken.one * 1.2, `${name}: ${bytes} bytes for an object, ${taken.one} without a base class`);
console.log('ok');
