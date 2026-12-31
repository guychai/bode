// Who sees an atomic word of shared memory sees all that was written before it, also where machine code reads and the processor does writes in
// another order (arm64). The source of the module is wasm_shared_order.wat.
const { Worker, isMainThread, parentPort } = require('node:worker_threads');
const code = new WebAssembly.Module(Buffer.from('AGFzbQEAAAABCgJgAX8AYAF/AX8CCQEBYQFtAgMCAgMDAgABBxACBXdyaXRlAAAEcmVhZAABCm4CJwEBfwNAIAEgADYCACABIAD+FwKAgAQgAUGAAWoiAUGAgARJDQALC0QBA38DQEEAIQEDQCAB/hACgIAEIQIgASgCACACSQRAIANBAWohAwsgAUGAAWoiAUGAgARJDQALIABBAWsiAA0ACyADCw==', 'base64'));
const begin = (memory) => ({ ...new WebAssembly.Instance(code, { a: { m: memory } }).exports, stop: new Int32Array(memory.buffer, 4, 1) });

if (isMainThread) {
  const memory = new WebAssembly.Memory({ initial: 2, maximum: 2, shared: true }), { read, stop } = begin(memory);
  const worker = new Worker(__filename);
  worker.postMessage(memory);
  worker.on('message', () => {
    let bad = 0;
    for (const end = Date.now() + 1000; Date.now() < end;) bad += read(20);
    Atomics.store(stop, 0, 1);
    console.log('seen too early:', bad);
  }).on('exit', (c) => console.log('ends with', c));
} else {
  parentPort.once('message', (memory) => {
    const { write, stop } = begin(memory);
    write(1);
    parentPort.postMessage('begun');
    let n = 2;
    while (Atomics.load(stop, 0) === 0) write(n++);
    // it was at work all the time
    if (n < 100) console.log('only', n);
  });
}
