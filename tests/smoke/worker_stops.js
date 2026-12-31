// terminate() and the time limit of node:vm work right after a call of a long function of the runtime, and not only dozens of such calls later.
'use strict';
const { Worker, isMainThread, workerData } = require('node:worker_threads');
const assert = require('node:assert');
const { pbkdf2Sync } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const work = {
  crypto: () => () => pbkdf2Sync('a', 'b', 60000, 32, 'sha256'),
  sqlite() {
    const db = new (require('node:sqlite').DatabaseSync)(':memory:');
    return () => db.exec('WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 30000) SELECT sum(i) FROM n');
  },
  sort() {
    const list = Array.from({ length: 60000 }, (_, i) => String(i * 7919 % 60000));
    return () => list.toSorted();
  },
  zlib() {
    const data = Buffer.alloc(3000000, 'some text');
    return () => require('node:zlib').deflateSync(data);
  },
};

async function main() {
  process.emitWarning = () => {};
  await Promise.all(Object.keys(work).map(async (kind) => {
    const calls = new Int32Array(new SharedArrayBuffer(4));
    const worker = new Worker(__filename, { workerData: { kind, calls } });
    while (Atomics.load(calls, 0) < 3) await new Promise((done) => setTimeout(done, 5));
    const before = Atomics.load(calls, 0);
    assert.strictEqual(await worker.terminate(), 1);
    const more = Atomics.load(calls, 0) - before;
    assert.ok(more < 9, `${kind}: ${more} more calls`);
  }));
  // files that are read piece by piece at that moment are closed
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'worker-stops-')), file = path.join(fs.realpathSync(folder), 'large');
  fs.writeFileSync(file, '');
  fs.truncateSync(file, 2e7);
  const target = (fd) => { try { return fs.readlinkSync(`/proc/self/fd/${fd}`); } catch { return ''; } };
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let i = 0; i < 4; i++) {
      const calls = new Int32Array(new SharedArrayBuffer(4)), worker = new Worker(__filename, { workerData: { kind: 'files', calls, file } });
      while (Atomics.load(calls, 0) < 1) await new Promise((done) => setTimeout(done, 1));
      await worker.terminate();
    }
  }));
  const left = fs.readdirSync('/proc/self/fd').filter((fd) => target(fd) === file).length;
  fs.rmSync(folder, { recursive: true });
  assert.ok(left < 5, `${left} files are left open`);
  let calls = 0;
  const slow = () => { calls++; pbkdf2Sync('a', 'b', 60000, 32, 'sha256'); };
  assert.throws(() => vm.runInNewContext('for (;;) slow();', { slow }, { timeout: 5 }), { code: 'ERR_SCRIPT_EXECUTION_TIMEOUT' });
  assert.ok(calls < 9, `${calls} calls under a time limit`);
}

if (isMainThread) main();
else {
  const { kind, calls, file } = workerData;
  if (kind === 'files') {
    const again = () => fs.readFile(file, () => { Atomics.add(calls, 0, 1); again(); });
    for (let i = 0; i < 3; i++) again();
  } else {
    const f = work[kind]();
    for (;;) { f(); Atomics.add(calls, 0, 1); }
  }
}
