// What an addon needs that nobody has, functions for V8's fast calls, and terminate() while C++ runs: no JavaScript comes after it.
'use strict';
const { Worker, isMainThread, workerData } = require('node:worker_threads');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const addon = require('./build/binding.node'), plain = require('./build/plain.node');

if (!isMainThread) {
  const { way, shared } = workerData;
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
  for (const kind of ['c', 'c++']) {
    const r = spawnSync(process.execPath, [__filename, 'call', kind], { encoding: 'utf8' });
    console.log(kind, r.status, r.stdout, /undefined symbol: \S+/.exec(r.stderr)?.[0]);
  }
  (async () => {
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
