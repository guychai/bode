// Maps and sets whose first entries go while others come, as in a cache that drops its oldest one, and iterators that nobody goes on with.
'use strict';
const { strictEqual, deepStrictEqual, ok } = require('node:assert');
const start = process.hrtime.bigint(), rss = process.memoryUsage().rss;
{
  const m = new Map();
  for (let i = 0; i < 1000; i++) m.set(i, i);
  for (let i = 1000; i < 401000; i++) { m.set(i, i); m.delete(m.keys().next().value); }
  strictEqual(m.size, 1000);
  strictEqual(m.keys().next().value, 400000);
}
{
  // an iterator stays where it is while the table is packed behind its back
  const m = new Map([[0, 0], [1, 1]]), it = m.keys();
  it.next();
  for (let i = 0; i < 400000; i++) { m.set(i + 5, i); m.delete(i + 5); }
  m.set(-1, 0);
  deepStrictEqual([...it], [1, -1]);
}
{
  const m = new Map();
  for (let i = 0; i < 100; i++) m.set(i, i);
  const its = [];
  for (let i = 0; i < 100; i += 9) { const it = m.keys(); for (let j = 0; j <= i; j++) it.next(); its.push([i, it]); }
  for (let i = 0; i < 100; i++) if (i % 10 !== 3) m.delete(i);
  for (let i = 1000; i < 3000; i++) { m.set(i, i); m.delete(i); }
  m.set('end', 0);
  for (const [i, it] of its) deepStrictEqual([...it], [...[3, 13, 23, 33, 43, 53, 63, 73, 83, 93].filter((x) => x > i), 'end']);
  const it = m.entries(); it.next(); m.clear(); m.set(5, 5);
  deepStrictEqual([...it], [[5, 5]]);
}
{
  const s = new Set([1, 2, 3]), seen = [];
  s.forEach((x) => { if (x === 1) { s.clear(); s.add(9); } seen.push(x); });
  deepStrictEqual(seen, [1, 9]);
}
// a copy of a collection by a class of its own that adds something first
{
  class M extends Map { get set() { Map.prototype.set.call(this, 'x', 1); return Map.prototype.set; } }
  class S extends Set { get add() { Set.prototype.add.call(this, 'x'); return Set.prototype.add; } }
  deepStrictEqual([...new M(new Map([[1, 2]]))], [['x', 1], [1, 2]]);
  deepStrictEqual([...new S(new Set([1, 2]))], ['x', 1, 2]);
  strictEqual(new S(new Set([1, 2])).size, 3);
}
// both loops took time and memory for every entry that ever was
ok(process.hrtime.bigint() - start < 20_000_000_000n);
ok(process.memoryUsage().rss - rss < 200e6);
