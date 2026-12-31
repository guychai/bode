// A shared WebAssembly.Memory comes to a worker as what it is: in its `workerData`, alone and within other things, and in messages. It grows on both sides.
'use strict';
const { Worker, isMainThread, workerData, parentPort } = require('node:worker_threads');
const assert = require('node:assert');

const check = (memory, pages) => {
  assert.ok(memory instanceof WebAssembly.Memory);
  assert.ok(memory.buffer instanceof SharedArrayBuffer);
  assert.strictEqual(memory.buffer.byteLength, pages * 65536);
};

if (isMainThread) {
  const memory = new WebAssembly.Memory({ initial: 1, maximum: 4, shared: true });
  const worker = new Worker(__filename, { workerData: { alone: memory, within: [new Map([['m', memory]])] } });
  worker.once('message', (m) => {
    check(m, 2);
    check(memory, 2);
    assert.strictEqual(new Int32Array(memory.buffer)[20000], 7);
    memory.grow(1);
    worker.postMessage(memory);
    worker.once('message', (text) => { assert.strictEqual(text, 'done'); worker.terminate(); });
  });
} else {
  const { alone, within } = workerData;
  check(alone, 1);
  check(within[0].get('m'), 1);
  assert.strictEqual(alone.grow(1), 1);
  check(within[0].get('m'), 2);
  new Int32Array(within[0].get('m').buffer)[20000] = 7;
  parentPort.postMessage(alone);
  parentPort.once('message', (m) => { check(m, 3); check(alone, 3); parentPort.postMessage('done'); });
}
