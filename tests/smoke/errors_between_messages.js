'use strict';
// An error in a listener of a port: the ticks and microtasks that wait are done before the next message comes, and that does come.
const assert = require('node:assert');
const { MessageChannel, Worker } = require('node:worker_threads');
const seen = [];
process.on('uncaughtException', (e) => seen.push(`error ${e.message}`));
const listen = (port) => port.on('message', (i) => {
  seen.push(`message ${i}`);
  Promise.resolve().then(() => seen.push(`job ${i}`));
  if (i !== 1) throw new Error(i);
});
const want = [0, 1, 2].flatMap((i) => [`message ${i}`, ...(i !== 1 ? [`error ${i}`] : []), `job ${i}`]);
const { port1, port2 } = new MessageChannel();
listen(port2);
for (let i = 0; i < 3; i++) port1.postMessage(i);
port1.close();
port2.on('close', () => {
  assert.deepStrictEqual(seen, want);
  seen.length = 0;
  listen(new Worker('for (let i = 0; i < 3; i++) require("worker_threads").parentPort.postMessage(i);', { eval: true }).on('exit', () => {
    assert.deepStrictEqual(seen, want);
    // an error of a port says its code in the stack, too
    assert.throws(() => require('node:net').connect(70000), { code: 'ERR_SOCKET_BAD_PORT', stack: /^RangeError \[ERR_SOCKET_BAD_PORT\]: Port should be >= 0 and < 65536\. Received type number \(70000\)\.\n/ });
    console.log('ok');
  }));
});
