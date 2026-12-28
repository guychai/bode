'use strict';
// jobs that queue the next ones, so that the batch is refilled in its place, with those between that machine code leaves
{
  const seen = [];
  const chain = async (name, n, odd) => { for (let i = 0; i < n; i++) { await null; if (i % odd === odd - 1) { seen.push(name + i); JSON.parse('[1]'); try { await Promise.reject(i); } catch (e) { if (e !== i) throw new Error('mixed up'); } } } return name; };
  let p = Promise.resolve(0);
  const add = (x) => { if (x % 1000 === 999) { seen.push(`t${x}`); return Promise.resolve(x + 1); } if (x % 777 === 5) return { then(r) { r(x + 1); } }; return x + 1; };
  for (let i = 0; i < 6000; i++) p = i % 100 === 50 ? p.then(add).catch(() => -1e9) : i % 100 === 70 ? p.finally(() => {}) : p.then(add);
  let ticks = 0;
  const spread = (n) => { if (n > 0) { queueMicrotask(() => { ticks++; spread(n - 1); }); if (n % 9 === 0) queueMicrotask(() => { ticks++; }); } };
  spread(3000);
  process.nextTick(() => seen.push('tick'));
  module.exports = Promise.all([p, chain('a', 4000, 900), chain('b', 3500, 1300)]).then((r) => {
    require('node:assert').deepStrictEqual([r, ticks, seen.length, seen.slice(0, 6), seen.at(-1)], [[5940, 'a', 'b'], 3333, 12, ['tick', 'a899', 't999', 'b1299', 'a1799', 't1999'], 't4999']);
  });
}
