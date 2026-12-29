// Flags: --expose-gc
// What an addon needs that nobody has, functions for V8's fast calls, and terminate() while C++ runs: no
// JavaScript comes after it. And one that uses Node-API and V8's C++ API together.
'use strict';
const { Worker, isMainThread, workerData } = require('node:worker_threads');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const addon = require('./build/binding.node'), plain = require('./build/plain.node'), both = require('./build/both.node');

if (!isMainThread) {
  const { way, shared } = workerData;
  if (way === 'bump') { fs.writeSync(1, `worker ${plain.bump(shared)} ${Atomics.load(shared, 1)}\n`); return; }
  const { busy } = way.startsWith('plain') ? plain : addon;
  if (way.endsWith('throws')) busy(shared, true); else busy(shared);
  fs.writeSync(1, 'WENT ON\n');
} else if (process.argv[2] === 'call') {
  addon.missing(process.argv[3] === 'c', process.argv[3] === 'c++');
  console.log('CAME BACK');
} else {
  console.log(addon.described().join());
  let sum = 0;
  for (let i = 0; i < 200000; i++) sum = addon.sum(sum, 0.5);
  console.log(sum, addon.missing(false, false));
  const o = {}, twice = both.put(o);
  console.log(twice === o.twice, twice(21), o.twice('4'));
  console.log(both.look(undefined, null, true, false, '', 'text', 1, 1.5, -0, 2 ** 40, 5n, o, twice, Symbol.iterator));
  for (let i = 0; i < 50; i++) { both.many(100); if (i % 10 === 0) globalThis.gc?.(); }
  console.log(both.many(20000), both.many(0));
  console.log(both.call((x) => { globalThis.gc?.(); return [x, both.look(x)]; }, o), both.call((x) => both.call((y) => y + 1, x), 1));
  try { both.call((x) => { throw x; }, 'thrown'); } catch (e) { console.log(e); }
  for (const kind of ['c', 'c++']) {
    const r = spawnSync(process.execPath, [__filename, 'call', kind], { encoding: 'utf8' });
    console.log(kind, r.status, r.stdout, /undefined symbol: \S+/.exec(r.stderr)?.[0]);
  }
  // the address of shared memory stays the same when a worker gets it, and takes no descriptor before that
  const open = () => fs.readdirSync('/proc/self/fd').length, before = open(), many = [];
  for (let i = 0; i < 50; i++) { many.push(new Int32Array(new SharedArrayBuffer(8 + i * 1000))); plain.bump(many[i]); }
  console.log(open() - before, many.every((a) => a[0] === 1));
  (async () => {
    const shared = many[49];
    shared[1] = 7;
    plain.bump(shared);
    await new Promise((resolve) => new Worker(__filename, { workerData: { way: 'bump', shared } }).on('exit', resolve));
    console.log(shared[0], plain.bump(), shared[0]);
    for (const way of ['plain', 'v8', 'plain throws', 'v8 throws']) {
      const shared = new Int32Array(new SharedArrayBuffer(4));
      const w = new Worker(__filename, { workerData: { way, shared } });
      w.on('error', (e) => console.log('ERROR', e));
      const end = new Promise((resolve) => w.on('exit', resolve));
      while (Atomics.load(shared, 0) !== 1) await new Promise((resolve) => setTimeout(resolve, 5));
      const over = w.terminate();
      Atomics.store(shared, 0, 2);
      console.log(way, await over, await end);
    }
  })();
}
