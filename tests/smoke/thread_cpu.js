// The CPU time of a thread is its own, on the main thread too: neither what the pool computes nor what a worker does counts.
'use strict';
const assert = require('node:assert'), { pbkdf2, pbkdf2Sync } = require('node:crypto'), { Worker } = require('node:worker_threads'), { promisify } = require('node:util');
const sum = ({ user, system }) => user + system;
async function shares(work) { const own = process.threadCpuUsage(), all = process.cpuUsage(); await work(); return [sum(process.threadCpuUsage(own)), sum(process.cpuUsage(all))]; }
async function main() {
  let [own, all] = await shares(() => Promise.all([1, 2, 3].map(() => promisify(pbkdf2)('a', 'b', 200000, 32, 'sha512'))));
  assert.ok(own * 4 < all, `pool: ${own} of ${all} µs`);
  const worker = new Worker(`const { parentPort: p } = require('worker_threads'); p.on('message', () => { const c = process.threadCpuUsage(); require('crypto').pbkdf2Sync('a', 'b', 400000, 32, 'sha512'); const { user, system } = process.threadCpuUsage(c); p.postMessage(user + system); });`, { eval: true });
  await new Promise((r) => { worker.once('online', r); });
  let its;
  [own, all] = await shares(() => new Promise((r) => { worker.once('message', (m) => { its = m; r(); }); worker.postMessage(1); }));
  assert.ok(own * 4 < all && its * 2 > all, `worker: ${own} and ${its} of ${all} µs`);
  await worker.terminate();
  [own, all] = await shares(() => pbkdf2Sync('a', 'b', 200000, 32, 'sha512'));
  assert.ok(own * 2 > all, `itself: ${own} of ${all} µs`);
  // (a report has the two as well)
  const { resourceUsage: r, uvthreadResourceUsage: t } = process.report.getReport();
  assert.ok(t.userCpuSeconds < r.userCpuSeconds, `report: ${t.userCpuSeconds} of ${r.userCpuSeconds} s`);
}
main();
