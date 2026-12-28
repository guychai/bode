// The main thread ends at each moment of the end of another one: also when that has closed its connection, but its process has not ended yet.
const { Worker } = require('worker_threads');
if (process.argv[2]) {
  const w = new Worker("require('worker_threads').parentPort.postMessage({})", { eval: true });
  const wait = BigInt(process.argv[2]) * 250000n;
  w.on('message', () => { w.unref(); const end = process.hrtime.bigint() + wait; setImmediate(function f() { if (process.hrtime.bigint() < end) setImmediate(f); }); });
} else {
  const { spawnSync } = require('child_process'); let bad = 0;
  for (let i = 1; i <= 60; i++) { const r = spawnSync(process.execPath, [__filename, i], { encoding: 'utf8' }); if (r.status !== 0) { bad++; console.log(i, r.status, r.signal, r.stderr.slice(0, 200)); } }
  console.log(bad ? `${bad} failed` : 'ok');
}
