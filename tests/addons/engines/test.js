'use strict';
// One addon in many threads at once and in the main thread. Threads end by themselves, by process.exit(), by an error, or are stopped from
// outside while a function of the addon runs, a callback is on its way or a finalizer waits. At the end everything that the addon made has been
// freed, once and on the thread where it was made.
const { Worker, isMainThread, workerData, parentPort } = require('worker_threads');
const own = workerData?.n ?? 0, file = process.env.ENGINES, addon = require(file);
const [rounds = 6, many = 8, seed = 1] = process.argv.slice(2).map(Number);

const ways = {
  /** Everything a little, and the results are right. */
  use(done) {
    const objects = Array.from({ length: 300 }, (_, i) => addon.wrap({ i }));
    for (let i = 0; i < 200; i++) addon.finalizer({ i });
    let sum = 0;
    for (let i = 0; i < 20; i++) sum += addon.handles(100, i * 1000 + own);
    const text = `mine ${own}`, kept = addon.keep({ text });
    const bytes = Array.from({ length: 20 }, (_, i) => new Uint8Array(addon.buffer(i)));
    addon.hooks();
    let calls = 0, left = 3;
    const over = () => { if (--left === 0) done([sum - 20 * 100 * own, objects.every((o) => addon.unwrap(o) === 1), addon.kept(kept).text === text, bytes.every((b, i) => b.length === 4096 && b.every((x) => x === i)), calls, addon.count()]); };
    addon.work(1, (n) => { if (n === 2) over(); });
    addon.work(3, (n) => { if (n === 6) over(); });
    addon.calls(() => { if (++calls === 60) over(); }, 3, 20, 1);
  },
  works() { for (let i = 0; i < 12; i++) addon.work(i, () => { ways.works(); }); addon.hooks(); },
  calls() { addon.calls(() => {}, 4, 0, 1); addon.calls(() => {}, 2, 0, 0); addon.hooks(); setInterval(() => { addon.wrap({}); }, 1); },
  busy() { addon.hooks(); addon.wrap({}); let n = 0; addon.busy(() => { n++; addon.wrap({ n }); if (n % 50 === 0) [...Array(2000)].map(() => ({})); }, 1e6); },
  spin() { addon.hooks(); addon.work(5, () => {}); addon.busy(() => { for (;;); }, 10); },
  finalizers() { for (;;) { addon.finalizer({}); addon.wrap([]); addon.buffer(1); } },
  exits() { addon.work(2, () => {}); addon.calls(() => {}, 2, 0, 1); addon.hooks(); addon.busy(() => { process.exit(4); }, 10); },
  throws() { addon.work(2, () => {}); addon.hooks(); addon.busy(() => { throw new Error('wanted'); }, 10); },
  throwsLater() { addon.hooks(); addon.calls(() => { throw new Error('wanted'); }, 2, 0, 1); },
};
const ends = { use: 0, exits: 4, throws: 1, throwsLater: 1 }; // the others are stopped

if (!isMainThread) {
  ways[workerData.way]((result) => { parentPort.postMessage(result); });
} else {
  let x = seed;
  const random = () => ((x = (Math.imul(x, 1103515245) + 12345) >>> 0) >>> 8) / 0x1000000;
  const names = process.env.WAYS?.split(',') ?? Object.keys(ways);
  const one = (n) => new Promise((resolve) => {
    const way = names[n % names.length], w = new Worker(__filename, { workerData: { way, n } });
    let got;
    w.on('message', (m) => { got = m; });
    w.on('error', (err) => { if (err.message !== 'wanted') console.log(way, err); });
    if (ends[way] === undefined) w.on('online', () => setTimeout(() => w.terminate(), random() * 40));
    w.on('exit', (code) => {
      if (code !== (ends[way] ?? 1)) console.log(way, 'ended with', code);
      if (way === 'use' && String(got) !== '19099000,true,true,true,60,1') console.log(way, got);
      resolve();
    });
  });
  (async () => {
    for (let r = 0; r < rounds; r++) {
      await Promise.all([...Array.from({ length: many }, (_, i) => one(r * many + i)), new Promise((resolve) => ways.use((got) => {
        if (String([...got.slice(0, 5)]) !== '19099000,true,true,true,60') console.log('main', got);
        resolve();
      }))]);
    }
    // threads that nobody waits for take a moment to see that their function is closed
    for (let i = 0; i < 100 && addon.state().threads[1] < addon.state().threads[0]; i++) await new Promise((resolve) => setTimeout(resolve, 20));
    const { wrong, ...counts } = addon.state();
    console.log('wrong', wrong);
    // the main thread has things of its own
    for (const name of ['works', 'functions', 'threads']) if (counts[name][0] !== counts[name][1]) console.log(name, counts[name]);
    if (counts.instances[1] !== counts.instances[0] - 1) console.log('instances', counts.instances);
    if (counts.asyncHooks[1] !== counts.asyncHooks[0] - rounds || counts.hooks[1] !== counts.hooks[0] - rounds) console.log('hooks', counts.hooks, counts.asyncHooks);
    for (const [name, most] of [['wraps', 300], ['finalizers', 200], ['buffers', 20]]) if (counts[name][0] - counts[name][1] > most * rounds) console.log(name, counts[name]);
    console.log('done');
  })();
}
