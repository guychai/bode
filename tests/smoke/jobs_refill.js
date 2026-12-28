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

// batches that get shorter and longer again, with jobs that the interpreter has to finish: none is lost
{
  let done = 0, wanted = 0;
  const odd = [() => JSON.parse('[1]'), () => 'aXb'.replace(/x/i, 'y'), () => [3, 1, 2].sort(), () => new Map([[1, 2]]).get(1)];
  const job = (depth, k) => { done++; if (k % 3 === 0) odd[k % 4](); if (depth > 0) for (let i = 0; i < [1, 1, 3, 0, 2, 1][(depth + k) % 6]; i++) { wanted++; if (i & 1) Promise.resolve().then(() => job(depth - 1, k + i)); else queueMicrotask(() => job(depth - 1, k + i)); } };
  const waits = async (n, k) => { for (let i = 0; i < n; i++) { await (i % 5 === k ? Promise.resolve(i).then((v) => { odd[i % 4](); return v; }) : i); done++; } };
  for (let r = 0; r < 60; r++) setImmediate(() => { for (let k = 0; k < 6; k++) { wanted++; Promise.resolve(k).then((v) => job(14, v)); wanted += 8; waits(8, k); } });
  process.on('exit', () => { require('node:assert').strictEqual(done, wanted); require('node:assert').ok(done > 10000); });
}

// coroutines that begin to wait in the interpreter and end in machine code: the next one in the same record holds nothing of theirs
{
  const odd = (n) => { if (n > 0) JSON.parse('[1]'); return n; };
  const first = async (p) => { const v = await p; return v + 1; };
  const second = async (n) => { let s = 0; for (let i = 0; i < n; i++) s += await i; return s; };
  let sum = 0;
  const round = async (r) => {
    const ones = [];
    for (let k = 0; k < 30; k++) ones.push(first(k & 1 ? new Promise((f) => { setImmediate(f, k); }) : Promise.resolve(odd(k))));
    for (const p of ones) sum += await p;
    ones.length = 0;
    const twos = [];
    for (let k = 0; k < 30; k++) twos.push(second(40));
    for (let k = 0; k < 400; k++) twos.push({ k });
    await null;
    for (let k = 0; k < 400; k++) twos.push({ k });
    for (let k = 0; k < 30; k++) sum += await twos[k];
    if (r > 0) setImmediate(round, r - 1);
  };
  round(100);
  process.on('exit', () => { require('node:assert').strictEqual(sum, 101 * (30 * 780 + 465)); });
}
