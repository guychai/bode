// A message that the thread it goes to has no memory for: an error there, and the next ones come. (With Node such a thread ends, by V8's limit of its heap.)
'use strict';
const assert = require('node:assert'), { MessageChannel, Worker } = require('node:worker_threads'), { spawnSync } = require('node:child_process'), fs = require('node:fs');
const MB = 1 << 20, big = new Uint8Array(200 * MB);
require('node:v8').setFlagsFromString('--expose-gc'); const gc = require('node:vm').runInNewContext('gc');
// Machine code gets its memory when something is hot, and the first child may need some: neither is to be counted.
const same = (x) => x;
for (let i = 0; i < 3e5; i++) same(i);
function limit(more) {
  gc();
  spawnSync('true');
  const now = Number(/^VmSize:\s*(\d+)/m.exec(fs.readFileSync('/proc/self/status', 'latin1'))[1]) * 1024;
  assert.strictEqual(spawnSync('prlimit', ['--pid', `${process.pid}`, `--as=${more === Infinity ? 'unlimited' : now + more}:unlimited`]).status, 0);
}
async function main() {
  const descriptors = () => fs.readdirSync('/proc/self/fd').map((f) => { try { return fs.readlinkSync(`/proc/self/fd/${f}`); } catch { return ''; } }).filter((f) => f.startsWith('socket')).length;
  const wait = new Int32Array(new SharedArrayBuffer(4));
  const worker = new Worker(`const { parentPort: p, workerData: w } = require('worker_threads'); require('v8').setFlagsFromString('--expose-gc'); const collect = require('vm').runInNewContext('gc'); let held; /* (or a collection makes room) */
    p.on('messageerror', (e) => p.postMessage(String(e))); p.on('message', (m) => { if (m === 'wait') { m = held = undefined; setImmediate(() => { collect(); p.postMessage('waits'); Atomics.wait(w, 0, 0); Atomics.store(w, 0, 0); }); } else { held ??= m.buffer && m; p.postMessage(typeof m === 'object' && m.big ? m.big.length : m.length ?? 'port ' + (m.port !== undefined)); } });`, { eval: true, workerData: wait });
  const answers = [], waiting = [];
  worker.on('message', (m) => { if (waiting.length > 0) waiting.shift()(m); else answers.push(m); });
  const answer = () => (answers.length > 0 ? answers.shift() : new Promise((r) => { waiting.push(r); }));
  const go = () => { Atomics.store(wait, 0, 1); Atomics.notify(wait, 0); };
  worker.postMessage('wait'); assert.strictEqual(await answer(), 'waits');
  const before = descriptors();
  for (let round = 0; round < 3; round++) {
    worker.postMessage(big); worker.postMessage('abc');
    // with a port, whose descriptor goes on its own, and one that is lost must not leave it to the next message
    const { port1, port2 } = new MessageChannel(), more = new MessageChannel();
    worker.postMessage({ big, port: port2 }, [port2]); worker.postMessage({ port: more.port2 }, [more.port2]);
    worker.postMessage('wait');
    limit(100 * MB);
    go();
    assert.strictEqual(await answer(), big.length); // (its memory goes along)
    assert.strictEqual(await answer(), 3);
    assert.strictEqual(await answer(), 'Error: Unable to deserialize cloned data.');
    assert.strictEqual(await answer(), 'port true');
    assert.strictEqual(await answer(), 'waits');
    limit(Infinity);
    port1.close(); more.port1.close();
  }
  go();
  worker.postMessage(big); assert.strictEqual(await answer(), big.length);
  await new Promise((r) => { setTimeout(r, 50); });
  assert.ok(descriptors() <= before + 4, `${before} sockets before, ${descriptors()} now`);
  await worker.terminate();
}
main().then(() => process.exit(), (e) => { console.log(e); process.exit(1); });
