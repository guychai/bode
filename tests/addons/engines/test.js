'use strict';
// One addon in many threads at once and in the main thread. Threads end by themselves, by process.exit(), by an error, or are stopped from
// outside while a function of the addon runs, a callback is on its way or a finalizer waits. At the end everything that the addon made has been
// freed, once and on the thread where it was made.
const { Worker, isMainThread, workerData, parentPort } = require('worker_threads');
const own = workerData?.n ?? 0, addon = require('./build/binding.node');
const [rounds = 6, many = 8, seed = 1] = process.argv.slice(2).map(Number);

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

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
  /** Several works are done at once, and the first of them ends the thread: the others are told all the same. */
  exitsInWork() { for (let i = 0; i < 4; i++) addon.work(0, () => { process.exit(4); }); addon.hooks(); sleep(20); },
  throwsInWork() { for (let i = 0; i < 4; i++) addon.work(0, () => { throw new Error('wanted'); }); sleep(20); },
  /** So are those that were taken back. */
  exitsAfterCancel() { addon.cancels(12); process.exit(4); },
  cancels() { if (addon.cancels(12) < 8) throw new Error('none was taken back'); setTimeout(ways.cancels, 10); },
  throws() { addon.work(2, () => {}); addon.hooks(); addon.busy(() => { throw new Error('wanted'); }, 10); },
  throwsLater() { addon.hooks(); addon.calls(() => { throw new Error('wanted'); }, 2, 0, 1); },
};
const ends = { use: 0, exits: 4, exitsInWork: 4, exitsAfterCancel: 4, throwsInWork: 1, throws: 1, throwsLater: 1 }; // the others are stopped

let mistakes = 0;
const wrong = (...what) => { mistakes++; console.log(...what); };
/** Starts worker number `n`, and resolves when it has ended. */
const one = (n, random) => new Promise((resolve) => {
  const names = process.env.WAYS?.split(',') ?? Object.keys(ways), way = names[n % names.length], w = new Worker(__filename, { workerData: { way, n } });
  let got;
  w.on('message', (m) => { got = m; });
  w.on('error', (err) => { if (err.message !== 'wanted') wrong(way, err); });
  if (ends[way] === undefined) w.on('online', () => setTimeout(() => w.terminate(), random() * 40));
  w.on('exit', (code) => {
    if (code !== (ends[way] ?? 1)) wrong(way, 'ended with', code);
    if (way === 'use' && String(got) !== '19099000,true,true,true,60,1') wrong(way, got);
    resolve();
  });
});
/** Whether all has been freed that workers made; `used` is how often the main thread did all of ways.use(). */
async function even(used = 0) {
  // threads that nobody waits for take a moment to see that their function is closed
  for (let i = 0; i < 100 && addon.state().threads[1] < addon.state().threads[0]; i++) await new Promise((resolve) => setTimeout(resolve, 20));
  const { wrong: bad, ...counts } = addon.state();
  if (bad !== 0) wrong('wrong', bad);
  const most = { instances: 1, hooks: used, asyncHooks: used, wraps: 300 * used, finalizers: 200 * used, buffers: 20 * used };
  for (const [name, [made, gone]] of Object.entries(counts)) if (made - gone > (most[name] ?? 0) || made < gone) wrong(name, made, gone);
  return mistakes === 0;
}

if (!isMainThread) {
  ways[workerData.way]?.((result) => { parentPort.postMessage(result); });
} else if (require.main !== module) module.exports = { one, even };
else {
  let x = seed;
  const random = () => ((x = (Math.imul(x, 1103515245) + 12345) >>> 0) >>> 8) / 0x1000000;
  (async () => {
    for (let r = 0; r < rounds; r++) {
      await Promise.all([...Array.from({ length: many }, (_, i) => one(r * many + i, random)), new Promise((resolve) => ways.use((got) => {
        if (String(got.slice(0, 5)) !== '19099000,true,true,true,60') wrong('main', got);
        resolve();
      }))]);
    }
    console.log(await even(rounds) ? 'even' : 'NOT EVEN');
  })();
}
