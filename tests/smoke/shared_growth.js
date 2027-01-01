'use strict';
// A loop that does nothing but look at a view as long as its buffer sees that another thread has made that buffer longer. The other thread does so only while the loop is running.
const { Worker, isMainThread, workerData, parentPort } = require('node:worker_threads');

const STEP = 8, forms = {
  length: (v, n) => v.length > n,
  byteLength: (v, n) => v.byteLength > n,
  element: (v, n) => v[n] !== undefined,
  has: (v, n) => n in v,
  'the last': (v, n) => v.at(n) !== undefined,
  'for of': (v, n) => { let k = 0; for (const x of v) k += 1 + x; return k > n; },
  'for in': (v, n) => { let k = 0; for (const i in v) k++; return k > n; },
  loop: (v, n) => { let k = 0; for (let i = 0; i < v.length; i++) k += 1 + v[i]; return k > n; },
  spread: (v, n) => [...v].length > n,
  keys: (v, n) => Object.keys(v).length > n,
  'the buffer': (v, n) => v.buffer.byteLength > n,
  'a new view': (v, n) => new Uint8Array(v.buffer).length > n,
  'a DataView': (v, n, d) => d.byteLength > n,
  'numbers of four bytes': (v, n, d, w) => w.length > n >> 2,
  'number of four bytes': (v, n, d, w) => w[n >> 2] !== undefined,
  written: (v, n) => { v[n] = 0; return v[n] === 0; },
  '`in` a constant place': (v, n, d, w) => { const { length } = w; return length * 4 > n; },
};
const names = Object.keys(forms), room = STEP * (names.length * 2 + 2);

if (!isMainThread) {
  const { buffer, flag } = workerData;
  for (let k = 1; k <= names.length * 2; k++) {
    for (let now; (now = Atomics.load(flag, 0)) < k;) Atomics.wait(flag, 0, now);
    // (time enough for the loop to be hot)
    Atomics.wait(flag, 1, 0, 40);
    buffer.grow(STEP * (k + 1));
  }
  parentPort.close();
} else {
  const polls = names.map((name) => new Function('f', 'v', 'n', 'd', 'w', 'most', 'for (let k = 0; k < most; k++) if (f(v, n, d, w)) return true; return false;'));
  const views = (b) => [new Uint8Array(b), new DataView(b), new Int32Array(b)];
  // the same functions with buffers of this thread first, so that there is machine code for them
  {
    const b = new ArrayBuffer(STEP, { maxByteLength: room }), [v, d, w] = views(b);
    for (let i = 0; i < names.length; i++) {
      for (let k = 0; k < 40; k++) polls[i](forms[names[i]], v, v.length, d, w, 50);
      b.resize(b.byteLength + STEP);
      console.log(names[i], polls[i](forms[names[i]], v, v.length - STEP, d, w, 50), polls[i](forms[names[i]], v, v.length, d, w, 50));
    }
  }
  const buffer = new SharedArrayBuffer(STEP, { maxByteLength: room }), flag = new Int32Array(new SharedArrayBuffer(8));
  const [v, d, w] = views(buffer);
  const worker = new Worker(__filename, { workerData: { buffer, flag } });
  worker.on('online', () => {
    for (let k = 1; k <= names.length * 2; k++) {
      const i = (k - 1) % names.length, n = STEP * k;
      Atomics.store(flag, 0, k);
      Atomics.notify(flag, 0);
      const seen = polls[i](forms[names[i]], v, n, d, w, 1e9);
      console.log(names[i], seen);
      if (!seen) process.exit(1);
    }
  });
  worker.on('exit', () => console.log('done', v.length, d.byteLength, w.length));
}
