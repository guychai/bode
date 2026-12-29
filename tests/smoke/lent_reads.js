// Reads of files go straight into the program's buffer: at offsets and near the end of the file, several at a time into one buffer, while the buffer is
// transferred, detached, resized or dropped, and into shared memory.
'use strict';
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { Worker, isMainThread } = require('worker_threads');
const size = 200000, data = Buffer.alloc(size, (() => { let t = ''; for (let i = 0; t.length < 4001; i++) t += `${i},`; return t; })());
const name = path.join(os.tmpdir(), `bode-lent-${process.pid}`);
const same = (a, b) => assert(Buffer.compare(a, b) === 0);
const plain = (n) => Buffer.from(new ArrayBuffer(n));

async function run() {
  const h = await fs.promises.open(name, 'r');
  const read = async (b, at, n, from, got = n) => { const r = await h.read(b, at, n, from); assert.strictEqual(r.bytesRead, got); };
  // around the size from which memory is lent
  for (const n of [1, 16383, 16384, 16385, 65536, size]) {
    const b = plain(n + 20).fill(7);
    await read(b, 10, n, size - n);
    same(b.subarray(10, 10 + n), data.subarray(size - n));
    assert(b.subarray(0, 10).every((x) => x === 7) && b.subarray(10 + n).every((x) => x === 7));
  }
  // past the end: less, or nothing, and the rest of the buffer stays
  const end = plain(65536).fill(9);
  await read(end, 0, 65536, size - 100, 100);
  same(end.subarray(0, 100), data.subarray(size - 100));
  assert(end.subarray(100).every((x) => x === 9));
  await read(end, 0, 65536, size, 0);
  // many at a time into one buffer, through views of several kinds
  const all = plain(size), views = [Buffer.from(all.buffer), new Uint8Array(all.buffer), new DataView(all.buffer)];
  await Promise.all(Array.from({ length: 10 }, (_, i) => read(views[i % 3], i * 20000, 20000, i * 20000)));
  same(all, data);
  all[5] = 1; all.fill(3, 0, 10); // it is the program's again
  assert.strictEqual(all[5], 3);
  same(Buffer.from(all.buffer.slice(10)), data.subarray(10));
  // the buffer goes elsewhere while it is read into (Node reads into its memory even if it was freed meanwhile, and crashes)
  const daring = process.versions.bode !== undefined;
  for (let i = daring ? 0 : 4; i < 40; i += daring ? 1 : 5) {
    let b = plain(65536), moved;
    const reading = h.read(b, 0, 65536, 0);
    if (i % 5 === 0) moved = b.buffer.transfer(); else if (i % 5 === 1) moved = structuredClone(b.buffer, { transfer: [b.buffer] });
    else if (i % 5 === 2) b.buffer.transfer(100000); else if (i % 5 === 3) b.buffer.transfer(10);
    b = null;
    if (i % 8 === 0) globalThis.gc?.();
    const r = await reading;
    assert.strictEqual(r.bytesRead, 65536);
    if (moved) { new Uint8Array(moved)[0] = 1; assert.strictEqual(moved.byteLength, 65536); }
    if (i % 5 === 4) same(r.buffer, data.subarray(0, 65536)); else assert.strictEqual(r.buffer.length, 0);
  }
  // memory that is never lent
  const shared = Buffer.from(new SharedArrayBuffer(50000)), growing = Buffer.from(new ArrayBuffer(50000, { maxByteLength: 60000 }));
  await read(shared, 0, 50000, 5); same(shared, data.subarray(5, 50005));
  await read(growing, 0, 50000, 5); same(growing, data.subarray(5, 50005));
  // a write whose buffer is changed and given away once it is done
  const out = await fs.promises.open(`${name}.out`, 'w+'), piece = Buffer.from(data.subarray(0, 70000));
  for (let i = 0; i < 5; i++) { piece[0] = i; await out.write(piece, 0, 70000, i * 70000); }
  piece.buffer.transfer?.();
  const back = await fs.promises.readFile(`${name}.out`);
  for (let i = 0; i < 5; i++) { assert.strictEqual(back[i * 70000], i); same(back.subarray(i * 70000 + 1, (i + 1) * 70000), data.subarray(1, 70000)); }
  await out.close();
  // whole streams
  let n = 0;
  for await (const chunk of fs.createReadStream(name)) { same(chunk, data.subarray(n, n + chunk.length)); n += chunk.length; }
  assert.strictEqual(n, size);
  await assert.rejects(h.read(plain(65536), 0, 65536, 2 ** 53), (e) => e.code !== undefined);
  await h.close();
  await assert.rejects(fs.promises.open(os.tmpdir(), 'r').then(async (d) => { try { await d.read(plain(65536), 0, 65536, 0); } finally { await d.close(); } }), { code: 'EISDIR' });
}

if (isMainThread) {
  fs.writeFileSync(name, data);
  run().then(() => { fs.unlinkSync(name); fs.unlinkSync(`${name}.out`); });
  // a thread that ends with a read under way
  const worker = new Worker(`const fs = require('fs'); const fd = fs.openSync(process.execPath); for (let i = 0; i < 8; i++) fs.read(fd, Buffer.alloc(1 << 20), 0, 1 << 20, 0, () => process.exit(3));`, { eval: true });
  worker.on('exit', (code) => assert.strictEqual(code, 3));
  // the same with input that is lent
  new Worker(`const z = require('zlib'); const b = Buffer.alloc(1 << 22, 'ab'); for (let i = 0; i < 4; i++) z.deflate(b, () => {}); setImmediate(() => process.exit(4));`, { eval: true })
    .on('exit', (code) => assert.strictEqual(code, 4));
}
