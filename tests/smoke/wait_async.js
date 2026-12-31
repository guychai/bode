// Atomics.waitAsync, whose waits any thread can end
'use strict';
const { Worker, isMainThread, workerData: state, parentPort } = require('node:worker_threads');
const assert = require('node:assert');
if (!isMainThread) {
  // answers what it sees in word 0, for as long as the main thread wants: odd numbers in word 1, even ones in word 2. The main thread may see an answer before the
  // notification comes that belongs to it, and then waits for the next one in the other word, where that does nothing
  let seen = 0;
  const next = () => {
    const wait = Atomics.waitAsync(state, 0, seen, 30000);
    const answer = () => {
      seen = Atomics.load(state, 0);
      const at = seen % 2 ? 1 : 2;
      Atomics.store(state, at, seen);
      Atomics.notify(state, at);
      if (seen === -1) parentPort.close(); else next();
    };
    if (wait.async) wait.value.then((how) => { assert.strictEqual(how, 'ok'); answer(); }); else setImmediate(answer);
  };
  parentPort.ref();
  parentPort.on('message', () => {});
  next();
  parentPort.postMessage('ready');
} else (async () => {
  const words = new Int32Array(new SharedArrayBuffer(64));
  // of this thread: after the microtasks, before immediates
  const order = [];
  for (const i of [1, 2, 3]) Atomics.waitAsync(words, 5, 0).value.then((how) => order.push(i, how));
  assert.strictEqual(Atomics.notify(words, 5, 2), 2);
  Promise.resolve().then(() => order.push('microtask'));
  await new Promise((done) => { setImmediate(() => { order.push('immediate'); done(); }); });
  assert.deepStrictEqual(order, ['microtask', 1, 'ok', 2, 'ok', 'immediate']);
  // the third began to wait before other threads had the memory
  const worker = new Worker(__filename, { workerData: words });
  const ended = new Promise((done) => { worker.on('exit', done); });
  await new Promise((done) => { worker.once('message', done); });
  const other = new Worker('const { workerData: w, parentPort } = require("worker_threads"); parentPort.postMessage(Atomics.notify(w, 5));', { eval: true, workerData: words });
  assert.strictEqual(await new Promise((done) => { other.once('message', done); }), 1);
  while (order.length < 8) await new Promise(setImmediate);
  assert.deepStrictEqual(order.slice(6), [3, 'ok']);
  // back and forth, waiting here with the loop and without
  for (let i = 1; i <= 300; i++) {
    const at = i % 2 ? 1 : 2, last = Math.max(i - 2, 0), wait = i % 2 ? Atomics.waitAsync(words, at, last, 30000) : undefined;
    Atomics.store(words, 0, i);
    Atomics.notify(words, 0);
    const how = wait ? await wait.value : Atomics.wait(words, at, last, 30000);
    assert.ok(how === 'ok' || (!wait && how === 'not-equal'), `${i}: ${how}`);
    assert.strictEqual(Atomics.load(words, at), i);
  }
  Atomics.store(words, 0, -1);
  Atomics.notify(words, 0);
  assert.strictEqual(await ended, 0);
  assert.strictEqual(Atomics.notify(words, 0), 0);
  const late = Atomics.waitAsync(words, 7, 0, 20);
  await Promise.all([late.value.then((how) => assert.strictEqual(how, 'timed-out')), new Promise((done) => { setTimeout(done, 60); })]);
  assert.strictEqual(Atomics.waitAsync(words, 7, 1).value, 'not-equal');
  // it does not keep the process alive
  Atomics.waitAsync(words, 7, 0, 60000).value.then(() => assert.fail());
})();
