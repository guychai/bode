'use strict';
// Prototypes get and lose properties while code that has run often knows what was there.
const assert = require('assert');

const often = (f) => { let r; for (let i = 0; i < 3000; i++) r = f(); return r; };
const chain = () => {
  const top = { t: 1 };
  const mid = Object.create(top);
  return [top, mid, () => Object.create(mid)];
};

// what was not there comes, on each level, and goes
{
  const [top, mid, make] = chain();
  const o = make();
  const read = () => o.absent;
  assert.strictEqual(often(read), undefined);
  top.absent = 'top';
  assert.strictEqual(often(read), 'top');
  mid.absent = 'mid';
  assert.strictEqual(often(read), 'mid');
  delete mid.absent;
  assert.strictEqual(often(read), 'top');
  delete top.absent;
  assert.strictEqual(often(read), undefined);
}

// a name that only was assigned below: a setter that comes, one that a property hid, one that goes
{
  const [top, mid, make] = chain();
  const seen = [];
  const add = () => { const o = make(); o.late = 1; return Object.keys(o).length; };
  assert.strictEqual(often(add), 1);
  mid.late = 0;
  assert.strictEqual(often(add), 1);
  delete mid.late;
  assert.strictEqual(often(add), 1);
  Object.defineProperty(top, 'late', { set(v) { seen.push(v); }, configurable: true });
  assert.strictEqual(often(add), 0);
  assert.strictEqual(seen.length, 3000);
  Object.defineProperty(mid, 'late', { value: 0, writable: true, enumerable: true, configurable: true });
  assert.strictEqual(often(add), 1);
  delete mid.late;
  assert.strictEqual(often(add), 0);
  delete top.late;
  assert.strictEqual(often(add), 1);
  Object.defineProperty(top, 'late', { value: 0, writable: false, configurable: true });
  assert.throws(add, TypeError);
  delete top.late;
  assert.strictEqual(often(add), 1);
}

// a setter that lay behind a property from the beginning
{
  const [top, mid, make] = chain();
  let sets = 0;
  Object.defineProperty(top, 'hidden', { set() { sets++; } });
  Object.defineProperty(mid, 'hidden', { value: 0, writable: true, configurable: true });
  const add = () => { const o = make(); o.hidden = 1; return Object.keys(o).length; };
  assert.strictEqual(often(add), 1);
  delete mid.hidden;
  assert.strictEqual(often(add), 0);
  assert.strictEqual(sets, 3000);
}

// others stay where they are when the last one goes, and move when one before them does
{
  const [top, mid, make] = chain();
  mid.a = 1; mid.b = 2; mid.c = 3;
  const o = make();
  const sum = () => `${o.a}${o.b}${o.c}${o.t}`;
  assert.strictEqual(often(sum), '1231');
  mid.d = 4;
  delete mid.d;
  assert.strictEqual(often(sum), '1231');
  delete mid.a;
  assert.strictEqual(often(sum), 'undefined231');
  delete mid.c;
  assert.strictEqual(often(sum), 'undefined2undefined1');
  for (let i = 0; i < 40; i++) mid[`x${i}`] = i;
  const far = () => o.x39 + o.x20;
  assert.strictEqual(often(far), 59);
  for (let i = 0; i < 30; i++) if (i !== 20) delete mid[`x${i}`];
  assert.strictEqual(often(far), 59);
  delete mid.x39;
  assert.ok(Number.isNaN(often(far)));
}

// for…in and symbols, whose names are not asked for
{
  const [top, mid, make] = chain();
  delete top.t;
  const o = make();
  o.own = 1;
  const names = () => { let s = ''; for (const k in o) s += k + ' '; return s; };
  assert.strictEqual(often(names), 'own ');
  mid.more = 1;
  assert.strictEqual(often(names), 'own more ');
  delete mid.more;
  assert.strictEqual(often(names), 'own ');
  const tag = Symbol('tag');
  const read = () => o[tag];
  assert.strictEqual(often(read), undefined);
  top[tag] = 5;
  assert.strictEqual(often(read), 5);
  delete top[tag];
  assert.strictEqual(often(read), undefined);
}

// primitive values, arrays, and names that are computed
{
  const n = () => (5).ofNumbers;
  const a = () => [1].ofArrays;
  const key = ['of', 'Objects'].join('');
  const c = () => ({ x: 1 })[key];
  assert.strictEqual(often(n), undefined);
  assert.strictEqual(often(a), undefined);
  assert.strictEqual(often(c), undefined);
  Number.prototype.ofNumbers = 1;
  Array.prototype.ofArrays = 2;
  Object.prototype.ofObjects = 3;
  assert.deepStrictEqual([often(n), often(a), often(c)], [1, 2, 3]);
  delete Number.prototype.ofNumbers;
  delete Array.prototype.ofArrays;
  delete Object.prototype.ofObjects;
  assert.deepStrictEqual([often(n), often(a), often(c)], [undefined, undefined, undefined]);
}
