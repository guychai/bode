// Flags: --experimental-ffi --no-warnings
'use strict';
// node:ffi in many threads at once: calls, callbacks that call again, and threads that are stopped in the middle of one.
const { Worker, isMainThread, workerData, parentPort } = require('worker_threads');
const ffi = require('node:ffi'), path = require('path');
const [rounds = 6, many = 8] = process.argv.slice(2).map(Number);
const callback = { arguments: ['i32'], return: 'i32' };
const open = () => ffi.dlopen(path.join(__dirname, 'build/library.node'), {
  each: { arguments: ['pointer', 'i32', 'i32'], return: 'i64' },
  mix: { arguments: ['f64', 'i32', 'f32', 'i64', 'pointer'], return: 'f64' },
  inner: { arguments: ['pointer', 'pointer', 'i32'], return: 'i32' },
});

const ways = {
  use(done) {
    const { lib, functions: { each, mix, inner } } = open(), results = [];
    const twice = lib.registerCallback(callback, (n) => n * 2);
    results.push(each(twice, 1000, 0));
    // one for each of many numbers: none may reach the callback of another thread
    let good = 0;
    for (let i = 0; i < 300; i++) { const own = lib.registerCallback(callback, (n) => n + i); if (each(own, 3, 0) === BigInt(3 + 3 * i)) good++; if (i % 3 !== 0) lib.unregisterCallback(own); }
    results.push(good);
    results.push(mix(1.5, 7, 2, 10n, lib.registerCallback({ arguments: ['f64', 'i32'], return: 'f64' }, (a, b) => a * b)));
    results.push(inner(lib.registerCallback(callback, (n) => Number(each(twice, n, 0))), twice, 5));
    lib.close();
    done(results);
  },
  stopped() { const { lib, functions: { each } } = open(); each(lib.registerCallback(callback, (n) => [n].length), 3000, 10); setInterval(() => {}, 1000); }, // (C goes on to its end, and a stop that comes later still finds the thread)
  spins() { const { lib, functions: { each } } = open(); each(lib.registerCallback(callback, () => { for (;;); }), 1, 0); },
  registers() { const { lib } = open(); for (;;) lib.unregisterCallback(lib.registerCallback(callback, (n) => n)); },
  exits() { const { lib, functions: { each } } = open(); each(lib.registerCallback(callback, (n) => { if (n === 3) process.exit(4); return n; }), 10, 0); },
};
const ends = { use: 0, exits: 4 }, wanted = '999000,300,31,190';

let mistakes = 0;
const wrong = (...what) => { mistakes++; console.log(...what); };
/** Starts worker number `n`, and resolves when it has ended. */
const one = (n, random) => new Promise((resolve) => {
  const names = process.env.WAYS?.split(',') ?? Object.keys(ways), way = names[n % names.length], w = new Worker(__filename, { workerData: { way } });
  let got;
  w.on('message', (m) => { got = m; });
  w.on('error', (err) => { wrong(way, err); });
  if (ends[way] === undefined) w.on('online', () => setTimeout(() => w.terminate(), random() * 40));
  w.on('exit', (code) => {
    if (code !== (ends[way] ?? 1)) wrong(way, 'ended with', code);
    if (way === 'use' && String(got) !== wanted) wrong(way, got);
    resolve();
  });
});
const even = () => mistakes === 0;

if (!isMainThread) ways[workerData.way]?.((result) => { parentPort.postMessage(result); });
else if (require.main !== module) module.exports = { one, even };
else {
  let x = 1;
  const random = () => ((x = (Math.imul(x, 1103515245) + 12345) >>> 0) >>> 8) / 0x1000000;
  (async () => {
    for (let r = 0; r < rounds; r++) {
      const all = Promise.all(Array.from({ length: many }, (_, i) => one(r * many + i, random)));
      for (let i = 0; i < 5; i++) { ways.use((got) => { if (String(got) !== wanted) wrong('main', got); }); await new Promise((resolve) => setTimeout(resolve, 5)); }
      await all;
    }
    console.log(even() ? 'done' : 'WRONG');
  })();
}
