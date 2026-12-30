// Buffers that grow: by more than the system has, while an argument is converted, and shared ones in the eyes of another thread.
'use strict';
const { strictEqual, deepStrictEqual, throws } = require('node:assert');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
if (isMainThread) {
  // more than any machine has: refused or only promised, never the end of the process
  const huge = (f) => { try { f(); } catch (e) { strictEqual(e.name, 'RangeError'); } };
  huge(() => { const b = new ArrayBuffer(0, { maxByteLength: 2 ** 43 }); b.resize(2 ** 42); strictEqual(b.byteLength, 2 ** 42); });
  huge(() => new ArrayBuffer(8).transfer(2 ** 42));
  huge(() => { const b = new SharedArrayBuffer(0, { maxByteLength: 2 ** 43 }); b.grow(2 ** 42); strictEqual(b.byteLength, 2 ** 42); });
  // what an argument does while it is converted counts
  const s = new SharedArrayBuffer(8, { maxByteLength: 64 });
  throws(() => s.grow({ valueOf() { s.grow(32); return 16; } }), RangeError);
  strictEqual(s.byteLength, 32);
  const shared = new SharedArrayBuffer(16, { maxByteLength: 65536 }), flag = new SharedArrayBuffer(8), f = new Int32Array(flag);
  const w = new Worker(__filename, { workerData: { shared, flag } });
  let told = false;
  w.on('online', () => { shared.grow(1024); new Uint8Array(shared)[100] = 7; Atomics.store(f, 0, 1); Atomics.notify(f, 0); });
  w.on('message', (m) => {
    told = true;
    deepStrictEqual(m, [1024, 1024, 7, 8192, 7]);
    strictEqual(shared.byteLength, 8192);
    strictEqual(new Uint8Array(shared)[100], 7);
    strictEqual(new Uint8Array(shared)[5000], 9);
    throws(() => shared.grow(200), RangeError);
  });
  w.on('exit', () => strictEqual(told, true));
} else {
  const { shared, flag } = workerData, u = new Uint8Array(shared);
  Atomics.wait(new Int32Array(flag), 0, 0, 20000);
  const r = [shared.byteLength, u.length, u[100]];
  shared.grow(8192);
  u[5000] = 9;
  parentPort.postMessage([...r, shared.byteLength, u[100]]);
}
