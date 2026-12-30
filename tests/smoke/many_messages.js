'use strict';
// Many messages at once, between threads and between processes: both sides write and read at the same time, and neither waits for the other.
const assert = require('node:assert');
const { once } = require('node:events');
const { fork } = require('node:child_process');
const { Worker } = require('node:worker_threads');

if (process.argv[2] === 'child') {
  process.on('message', (m) => { process.send(m, () => { if (m === 'end') process.disconnect(); }); });
  return;
}
// Whether time grows with the square of what waits is told by the usual run: what did so took more than 80 s there, and this takes 4. A mode that collects after every
// few objects goes through all that waits each time, which is such a square itself, and one that checks machine code takes several times as long: less waits for them.
const share = /^(?:always|dead)/.test(process.env.BODE_GC ?? '') ? 0.1 : /check/.test(process.env.BODE_JIT ?? '') ? 0.2 : 1;
const echo = "const { parentPort: p } = require('worker_threads'); p.on('message', (m) => { if (m === null) p.close(); else p.postMessage(m); });";
async function flood(count) {
  const w = new Worker(echo, { eval: true });
  let next = 0;
  for (let i = 0; i < count; i++) w.postMessage({ i, list: [1, 2] });
  await new Promise((resolve) => w.on('message', (m) => { assert.strictEqual(m.i, next++); if (next === count) resolve(); }));
  w.postMessage(null);
  await once(w, 'exit');
}
/** The worker sends more than fits at once and then computes: the loop here goes on. */
async function busy() {
  const w = new Worker("const { parentPort: p } = require('worker_threads'); for (let i = 0; i < 100; i++) p.postMessage('x'.repeat(20000)); const end = Date.now() + 1500; while (Date.now() < end); p.postMessage('done');", { eval: true });
  let ticks = 0, count = 0, longest = 0, last = performance.now();
  const timer = setInterval(() => { ticks++; longest = Math.max(longest, performance.now() - last); last = performance.now(); }, 10);
  await new Promise((resolve) => w.on('message', (m) => { count++; if (m === 'done') resolve(); }));
  clearInterval(timer);
  assert.strictEqual(count, 101);
  assert.ok(longest < 1000 && ticks > 10, `${longest} ms without a timer, ${ticks} in all`);
}
async function processes(serialization) {
  const child = fork(__filename, ['child'], { serialization }), count = 20000 * share, large = 'q'.repeat(5e6);
  let next = 0;
  for (let i = 0; i < count; i++) child.send({ i });
  child.send(large);
  child.send('end');
  child.on('message', (m) => { if (next < count) assert.strictEqual(m.i, next); else assert.ok(m === (next === count ? large : 'end')); next++; });
  await once(child, 'exit');
  assert.strictEqual(next, count + 2);
}
/** What waits in line costs nothing more the longer the line is. */
async function lines(count) {
  let n = 0;
  for await (const line of require('node:readline').createInterface({ input: require('node:stream').Readable.from(['ab\n'.repeat(count)]) })) n += line.length;
  assert.strictEqual(n, count * 2);
  const { port1, port2 } = new MessageChannel();
  n = 0;
  const all = new Promise((resolve) => port2.on('message', (i) => { assert.strictEqual(i, n++); if (n === count) resolve(); }));
  for (let i = 0; i < count; i++) port1.postMessage(i);
  await all;
  port1.close();
}
(async () => {
  await flood(30000 * share);
  await flood(30000 * share);
  await busy();
  const start = performance.now();
  await lines(300000 * share);
  await Promise.all([processes('json'), processes('advanced')]);
  assert.ok(performance.now() - start < 60000);
  console.log('ok');
})();
