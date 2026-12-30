'use strict';
// BroadcastChannel between threads: messages go straight to all who listen, also while the main thread, or any other, does something else.
const assert = require('node:assert');
const { once } = require('node:events');
const { Worker, isMainThread, workerData, parentPort, receiveMessageOnPort } = require('node:worker_threads');

const roles = {
  /** Says something as long as nobody has heard it. */
  speaker({ heard }) {
    const c = new BroadcastChannel('straight');
    const timer = setInterval(() => { c.postMessage('hello'); if (Atomics.load(heard, 0) === 1) { clearInterval(timer); c.close(); } }, 5);
  },
  listener({ heard }) {
    const c = new BroadcastChannel('straight');
    c.onmessage = () => { Atomics.store(heard, 0, 1); Atomics.notify(heard, 0); c.close(); };
  },
  /** Counts what comes, in its order, and says at the end how much it was. */
  counter() {
    const c = new BroadcastChannel('many');
    let next = 0;
    c.onmessage = ({ data }) => {
      if (data !== null) { assert.strictEqual(data.i, next++); return; }
      parentPort.postMessage(next);
      c.close();
    };
    parentPort.postMessage('ready');
  },
  /** Gets things that are no plain data. */
  things() {
    const c = new BroadcastChannel('things');
    c.onmessage = async ({ data }) => {
      const words = new Int32Array(data.shared);
      parentPort.postMessage([data.big.length, data.big[99999], data.map.get('a'), data.key.export().toString(), await data.blob.text(), Atomics.add(words, 0, 1)]);
      c.close();
    };
    parentPort.postMessage('ready');
  },
  /** Never looks at what it gets, and ends. */
  deaf() {
    const c = new BroadcastChannel('things');
    parentPort.postMessage('ready');
    parentPort.once('message', () => process.exit(0));
    c.unref();
  },
  /** Speaks and ends at once: what it said still counts. */
  last({ heard }) { new BroadcastChannel('last').postMessage({ from: 'last' }); Atomics.store(heard, 0, 1); Atomics.notify(heard, 0); process.exit(0); },
};
if (!isMainThread) { roles[workerData.role](workerData); return; }

const start = (role, more = {}) => new Worker(__filename, { workerData: { role, ...more } });
const ready = async (w) => { assert.strictEqual((await once(w, 'message'))[0], 'ready'); return w; };
(async () => {
  // two threads hear each other while this one stands still
  const heard = new Int32Array(new SharedArrayBuffer(4));
  start('listener', { heard }); start('speaker', { heard });
  assert.notStrictEqual(Atomics.wait(heard, 0, 0, 60000), 'timed-out');

  // nothing from before the channel was made, everything after that, in its order
  const many = new BroadcastChannel('many'), count = /^(?:always|dead)/.test(process.env.BODE_GC ?? '') ? 1000 : 20000;
  many.postMessage({ i: -1 });
  const counters = await Promise.all([1, 2, 3].map(() => ready(start('counter'))));
  const from = performance.now(), told = counters.map((w) => once(w, 'message'));
  for (let i = 0; i < count; i++) many.postMessage({ i });
  many.postMessage(null);
  assert.deepStrictEqual((await Promise.all(told)).map(([n]) => n), [count, count, count]);
  assert.ok(performance.now() - from < 20000);
  many.close();
  assert.throws(() => many.postMessage(1), { name: 'InvalidStateError' });

  // things with descriptors and without, and somebody who never reads them
  // (Node sends keys and blobs only where a single other channel listens)
  const things = await ready(start('things')), c = new BroadcastChannel('things'), shared = new SharedArrayBuffer(8), key = require('node:crypto').createSecretKey(Buffer.from('secret'));
  c.postMessage({ big: new Uint8Array(100000).fill(7), map: new Map([['a', 1n]]), key, blob: new Blob(['text']), shared });
  assert.deepStrictEqual((await once(things, 'message'))[0], [100000, 7, 1n, 'secret', 'text', 0]);
  assert.strictEqual(new Int32Array(shared)[0], 1);
  assert.throws(() => c.postMessage(() => {}), { name: 'DataCloneError' });
  const deaf = await Promise.all([1, 2].map(() => ready(start('deaf'))));
  for (let i = 0; i < 300; i++) c.postMessage({ shared, i });
  for (const w of deaf) w.postMessage('end');
  await Promise.all(deaf.map((w) => once(w, 'exit')));
  c.postMessage({ shared }); // nobody is there
  c.close();

  // without the event loop
  const last = new BroadcastChannel('last'), said = new Int32Array(new SharedArrayBuffer(4));
  start('last', { heard: said });
  assert.notStrictEqual(Atomics.wait(said, 0, 0, 60000), 'timed-out');
  assert.deepStrictEqual(receiveMessageOnPort(last), { message: { from: 'last' } });
  assert.strictEqual(receiveMessageOnPort(last), undefined);
  last.close();

  // names are texts of any kind, and channels come and go
  for (const name of ['', '\0', 'a\0b', 'ä€😀', undefined]) {
    const a = new BroadcastChannel(name), b = new BroadcastChannel(name), other = new BroadcastChannel(`${name}!`);
    a.postMessage(name);
    assert.deepStrictEqual(receiveMessageOnPort(b), { message: name });
    assert.strictEqual(receiveMessageOnPort(a), undefined);
    assert.strictEqual(receiveMessageOnPort(other), undefined);
    for (const x of [a, b, other]) x.close();
  }
  for (let i = 0; i < 3000; i++) new BroadcastChannel(`n${i % 7}`).close();
  console.log('ok');
})();
