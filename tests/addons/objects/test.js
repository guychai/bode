'use strict';
// The C++ API in many threads at once. Memory of buffers is written to by threads that outlive the engine that it is from, and at the end all objects
// that have to be freed have been, on the thread where they were made.
const { Worker, isMainThread, workerData, parentPort } = require('worker_threads');
const addon = require('./build/binding.node');
const [rounds = 6, many = 8] = process.argv.slice(2).map(Number);

const held = (n) => { const b = new Uint8Array(n).fill(7); addon.hold(b.buffer, 1 + n % 13); return b; };
const ways = {
  use(done) {
    const all = Array.from({ length: 200 }, (_, i) => new addon.Wrapped(i)), sum = all.reduce((n, w) => n + w.get(), 0);
    let list;
    for (let i = 0; i < 50; i++) list = new addon.Managed(list);
    const buffers = Array.from({ length: 20 }, (_, i) => addon.buffer(i)), texts = Array.from({ length: 20 }, (_, i) => addon.text(i));
    for (let i = 0; i < 20; i++) addon.store();
    held(100); held(5000);
    const shared = new SharedArrayBuffer(300);
    new Uint8Array(shared).fill(7);
    addon.hold(shared, 5);
    let calls = 0;
    addon.listen((n) => { calls += n; });
    done([sum, addon.length(list), buffers.every((b, i) => b.every((x) => x === i)), texts.every((t, i) => t === 'x'.repeat(50 + i)), addon.call(100), calls]);
  },
  busy() { addon.interrupts(); addon.listen((n) => { new addon.Managed(new addon.Managed()); addon.text(n % 9); if (n % 100 === 0) held(200); }); addon.call(1e9); },
  spin() { addon.interrupts(); addon.listen(() => { for (;;) { new addon.Wrapped(1); addon.store(); } }); addon.call(1); },
  exits() { held(3000); addon.buffer(1); addon.listen(() => { process.exit(4); }); addon.call(5); },
  memory() { setInterval(() => { for (let i = 0; i < 5; i++) held(1 + i * 1000); addon.buffer(3); }, 0); },
  collects() { for (;;) { let m; for (let i = 0; i < 100; i++) { m = new addon.Managed(m); addon.buffer(i); } } },
};
const ends = { use: 0, exits: 4 };

let mistakes = 0;
const wrong = (...what) => { mistakes++; console.log(...what); };
const wanted = '39800,50,true,true,100,4950';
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
/** Whether all has been freed that workers made; `used` is how often the main thread did all of ways.use(). */
async function even(used = 0) {
  for (let i = 0; i < 200 && addon.state().held[1] < addon.state().held[0]; i++) await new Promise((resolve) => setTimeout(resolve, 10));
  const { wrong: bad, interrupted, ...counts } = addon.state();
  if (bad !== 0) wrong('wrong', bad);
  const most = { engines: 1, managed: 50 * used, buffers: 20 * used, stores: 20 * used, texts: 20 * used, hooks: 1, held: 0 };
  for (const [name, [made, gone]] of Object.entries(counts)) if (made - gone > most[name] || made < gone) wrong(name, made, gone);
  return mistakes === 0;
}

if (!isMainThread) {
  ways[workerData.way]?.((result) => { parentPort.postMessage(result); });
} else if (require.main !== module) module.exports = { one, even };
else {
  let x = 1;
  const random = () => ((x = (Math.imul(x, 1103515245) + 12345) >>> 0) >>> 8) / 0x1000000;
  (async () => {
    for (let r = 0; r < rounds; r++) {
      await Promise.all(Array.from({ length: many }, (_, i) => one(r * many + i, random)));
      ways.use((got) => { if (String(got) !== wanted) wrong('main', got); });
    }
    console.log(await even(rounds) ? 'even' : 'NOT EVEN');
  })();
}
