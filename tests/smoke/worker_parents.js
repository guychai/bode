// A worker ends its own workers before it ends itself, on whichever way that is: stopped at any moment, also while it starts or joins one, or out of memory. Otherwise
// they would run on for ever, and tell of their end through a descriptor that is another one's by then. Prints "ok".
//   bode tests/smoke/worker_parents.js [seconds]
'use strict';
const assert = require('assert'), fs = require('fs'), { Worker, isMainThread, workerData, parentPort } = require('worker_threads');

const kinds = {
  /** Always starts new ones. */
  starts() {
    const one = () => { const w = new Worker(Math.random() < 0.5 ? '0' : 'for (;;);', { eval: true }); w.on('exit', one); if (Math.random() < 0.7) setTimeout(() => w.terminate(), 2); };
    one(); one();
  },
  /** Is stopped before the other one has read all that it was given. */
  gives() { for (;;) new Worker('0', { eval: true, workerData: new Uint8Array(3e6) }); },
  /** Runs out of memory while the other one has no time to listen. */
  fills() { new Worker('for (;;);', { eval: true }).on('online', () => { const all = []; for (;;) all.push({ n: all.length, list: [1, 2, 3] }); }); },
  /** The same with one that waits, and one of its own below that. */
  below() {
    new Worker(`const { Worker, parentPort } = require('worker_threads'); new Worker('for (;;);', { eval: true }).on('online', () => parentPort.postMessage(0)); setInterval(() => {}, 1000);`, { eval: true })
      .on('message', () => { const all = []; for (;;) all.push({ n: all.length, list: [1, 2, 3] }); });
  },
  /** Ends by itself. */
  exits() { new Worker('for (;;);', { eval: true }).on('online', () => process.exit(4)); },
};
if (!isMainThread) kinds[workerData](); else main();

async function main() {
  const threads = () => Number(/^Threads:\s*(\d+)/m.exec(fs.readFileSync('/proc/self/status', 'latin1'))[1]), files = () => fs.readdirSync('/proc/self/fd').length;
  const run = (kind, stopAfter) => new Promise((resolve) => {
    const w = new Worker(__filename, { workerData: kind, resourceLimits: { maxOldGenerationSizeMb: 32 } });
    let error;
    w.on('error', (e) => { error = e.code ?? e; });
    w.on('exit', (code) => resolve([code, error]));
    if (stopAfter !== undefined) setTimeout(() => w.terminate(), stopAfter);
  });
  // (several at once: the event loop makes an epoll descriptor when it has much to watch, and keeps it)
  await Promise.all(Array.from({ length: 12 }, () => run('exits')));
  const before = [threads(), files()];
  for (let i = 0; i < 3; i++) {
    assert.deepStrictEqual(await run('exits'), [4, undefined]);
    for (const kind of ['fills', 'below']) assert.deepStrictEqual(await run(kind), [1, 'ERR_WORKER_OUT_OF_MEMORY'], kind);
  }
  const end = Date.now() + 1000 * (process.argv[2] ?? 5);
  await Promise.all(['starts', 'starts', 'gives'].map(async (kind) => { while (Date.now() < end) {
    const [code, error] = await run(kind, 5 + Math.random() * 40);
    // (Node says 0 for one that was stopped before it began)
    assert.ok(code <= 1 && error === undefined, `${kind}: ${code} ${error}`);
  } }));
  // a thread is gone a moment after its worker
  for (let i = 0; i < 200 && (threads() > before[0] || files() > before[1]); i++) await new Promise((r) => setTimeout(r, 20));
  assert.ok(threads() <= before[0] && files() <= before[1], `threads and descriptors: ${before} before, ${[threads(), files()]} after`);
  console.log('ok');
}
