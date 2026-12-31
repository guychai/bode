// Views of a buffer of shared WebAssembly memory have the size of the buffer, also in hot code, when the memory has more bytes by now: because it has
// grown, or as it comes from a thread that gave it room to grow.
const { Worker } = require('node:worker_threads');
const PAGE = 65536;
const ways = {
  bytes: (b) => new Uint8Array(b).length,
  words: (b) => new Int32Array(b).byteLength,
  data: (b) => new DataView(b).byteLength,
  from: (b) => new Uint8Array(b, PAGE).length + PAGE,
  part: (b) => new Uint8Array(b, PAGE, 5).length,
  last: (b) => new Uint8Array(b).at(-1),
  buffer: (b) => Buffer.from(b).length,
  copy: (b) => Buffer.from(b, 0, new Uint8Array(b).length).length,
  slice: (b) => b.slice(PAGE).byteLength + PAGE,
  tooFar: (b) => { try { return new Uint8Array(b, 0, 2 * PAGE + 1).length; } catch (e) { return e.name; } },
  behind: (b) => { try { return new Uint8Array(b, 2 * PAGE + 8).length; } catch (e) { return e.name; } },
};
const look = (name, buffers) => {
  for (const way in ways) {
    const seen = new Set();
    for (let i = 0; i < 300; i++) for (const b of buffers) seen.add(ways[way](b));
    console.log(name, way, [...seen].join());
  }
};
const shared = (maximum) => new WebAssembly.Memory({ initial: 2, maximum, shared: true });
const grown = [3, 4, 9].map((maximum) => { const m = shared(maximum), { buffer } = m; new Uint8Array(buffer).fill(7); m.grow(1); new Uint8Array(m.buffer).fill(9, 2 * PAGE); return buffer; });
look('grown', grown);
look('mixed', [new ArrayBuffer(2 * PAGE), grown[0], new SharedArrayBuffer(2 * PAGE), new ArrayBuffer(2 * PAGE, { maxByteLength: 5 * PAGE })]);
console.log(grown.map((b) => b.byteLength).join());

const w = new Worker(`const m = new WebAssembly.Memory({ initial: 2, maximum: 5, shared: true });
  new Uint8Array(m.buffer).fill(7); require('node:worker_threads').parentPort.postMessage(m);`, { eval: true });
w.on('message', (m) => { look('from a thread', [m.buffer]); m.grow(1); console.log(new Uint8Array(m.buffer).length); });
