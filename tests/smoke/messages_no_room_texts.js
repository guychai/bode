// Many large texts that do not fit into a message: an error for who sends them, wherever the memory ends: at the message, or at one of
// the texts, which are only put together for it. (Node's process ends for some of these limits.)
'use strict';
const assert = require('node:assert'), { MessageChannel } = require('node:worker_threads'), { spawnSync } = require('node:child_process'), fs = require('node:fs'), v8 = require('node:v8');
v8.setFlagsFromString('--expose-gc');
const gc = require('node:vm').runInNewContext('gc'), MB = 1 << 20;
const texts = () => Array(200).fill('x'.repeat(MB)).map((s, i) => s + i);
const ways = [(v) => { const { port1 } = new MessageChannel(); try { port1.postMessage(v); } finally { port1.close(); } }, v8.serialize];
// all threads are to be there before the limit, as each takes 40 MB of addresses
for (const send of ways) { send(texts()); gc(); }
for (let more = 90; more < 200; more += 10) {
  spawnSync('true'); // the first child makes room for machine code, which is not to be counted
  gc();
  const now = Number(/^VmSize:\s*(\d+)/m.exec(fs.readFileSync('/proc/self/status', 'latin1'))[1]) * 1024;
  const r = spawnSync('prlimit', ['--pid', `${process.pid}`, `--as=${now + more * MB}:unlimited`]);
  assert.strictEqual(r.status, 0, String(r.error ?? r.stderr));
  for (const send of ways) { assert.throws(() => send(texts()), { message: 'Data cannot be cloned, out of memory.' }); gc(); }
}
console.log('ok');
