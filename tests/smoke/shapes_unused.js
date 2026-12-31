'use strict';
// More objects of kinds of their own than the engine keeps (200,000), several times over: functions that were hot before go on with the kinds that they know,
// also with those of which no object was left meanwhile, while new kinds get the numbers of old ones.
const assert = require('assert');

class Point { constructor(x) { this.x = x; this.y = 1; } sum() { return this.x + this.y; } }
const make = (i) => ({ first: i, second: i + 1 });
const grow = (o, i) => { o.third = i; return o; };
const seldom = (i) => { const o = { rare: i }; o.rarer = i + 1; o.rarest = i + 2; return o; };
const read = (o) => o.first + o.second + (o.third === undefined ? 0 : o.third);
const change = (p) => { p.z = p.x; delete p.z; return p; };
const parts = (s) => /(?<a>\d+)-(?<b>\d+)/.exec(s).groups;

function round(n) {
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const p = new Point(i), r = seldom(i), { a, b } = parts(`${i}-${i + 1}`);
    sum += p.sum() + read(make(i)) + read(grow(make(i), i)) + r.rare + r.rarer + r.rarest + (b - a) + change(p).y;
    for (const v of [i]) sum += v;
  }
  return sum;
}

// each has a prototype of its own, and with that a kind of its own, and one more for each property
const others = (n, name) => {
  let sum = 0;
  for (let i = 0; i < n; i++) { const o = Object.create({ up: i }); o[name] = i; o.last = 1; sum += o[name] - o.up + o.last; }
  return sum;
};

const n = 3000, expected = round(n);
for (let turn = 0; turn < 6; turn++) {
  assert.strictEqual(round(n), expected);
  assert.strictEqual(others(60000, `name${turn}`), 60000);
  assert.strictEqual(round(10), round(10));
  const mixed = [new Point(1), make(1), grow(make(1), 5), seldom(1), Object.create({ first: 7 }, { second: { value: 1 } })];
  assert.deepStrictEqual(mixed.map(read), [NaN, 3, 8, NaN, 8]);
  assert.deepStrictEqual(Object.keys(seldom(1)), ['rare', 'rarer', 'rarest']);
}
console.log('ok');
