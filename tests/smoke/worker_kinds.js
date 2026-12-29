'use strict';
// Workers are threads, or processes with BODE_THREADS=0, and those of a worker are what it is itself, whatever environment the program gives it.
const assert = require('node:assert');
const { Worker, parentPort, isMainThread, workerData } = require('node:worker_threads');
const pid = require('node:fs').readlinkSync('/proc/self'); // (`process.pid` is always that of the program)
if (!isMainThread) {
  if (workerData === 0) { parentPort.postMessage([pid]); return; }
  new Worker(__filename, { env: {}, workerData: 0 }).on('message', (pids) => parentPort.postMessage([pid, ...pids]));
  return;
}
if (process.argv[2] === 'child') {
  new Worker(__filename, { env: {}, workerData: 1 }).on('message', (pids) => console.log(new Set([pid, ...pids]).size));
  return;
}
for (const [value, pids] of [[undefined, 1], ['1', 1], ['0', process.versions.bode === undefined ? 1 : 3]]) {
  const env = { ...process.env };
  if (value === undefined) delete env.BODE_THREADS; else env.BODE_THREADS = value;
  const r = require('node:child_process').spawnSync(process.execPath, [__filename, 'child'], { env, encoding: 'utf8' });
  assert.deepStrictEqual([r.stdout, r.stderr, r.status], [`${pids}\n`, '', 0], `BODE_THREADS=${value}`);
}
