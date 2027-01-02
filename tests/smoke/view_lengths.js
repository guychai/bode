// byteLength, byteOffset and buffer of views in hot code, when the first buffer of the program loses its bytes, in each way there is. That happens once in an engine: each way has one of its own.
'use strict';
const { Worker, isMainThread, workerData, parentPort } = require('worker_threads'), vm = require('vm');
const WASM = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 5, 3, 1, 0, 1, 7, 5, 1, 1, 109, 2, 0]);
/** Each makes a buffer and says how it gets shorter. */
const WAYS = {
  transfer: () => { const b = new ArrayBuffer(64); return [b, () => b.transfer()]; },
  fixed: () => { const b = new ArrayBuffer(64); return [b, () => b.transferToFixedLength(128)]; },
  clone: () => { const b = new ArrayBuffer(64); return [b, () => structuredClone(b, { transfer: [b] })]; },
  message: () => { const b = new ArrayBuffer(64), { port1, port2 } = new MessageChannel(); return [b, () => { port1.postMessage(b, [b]); port1.close(); port2.close(); }]; },
  resize: () => { const b = new ArrayBuffer(64, { maxByteLength: 128 }); return [b, () => b.resize(8)]; },
  nothing: () => { const b = new ArrayBuffer(64, { maxByteLength: 128 }); return [b, () => b.resize(0)]; },
  longer: () => { const b = new ArrayBuffer(64, { maxByteLength: 128 }); return [b, () => b.resize(100)]; },
  memory: () => { const m = new WebAssembly.Instance(new WebAssembly.Module(WASM)).exports.m; return [m.buffer, () => m.grow(1)]; },
};
const KINDS = [Uint8Array, Float64Array, Int16Array, Uint32Array];
const show = (l) => JSON.stringify(l);
if (isMainThread) {
  const names = Object.keys(WAYS).flatMap((way) => ['late', 'early', 'between', 'context'].map((when) => [way, when])), lines = new Map();
  let at = 0;
  const next = () => {
    if (at === names.length) { if (lines.size === names.length) for (const [way, when] of names) console.log(way, when, lines.get(`${way} ${when}`)); return; }
    const [way, when] = names[at++];
    const w = new Worker(__filename, { workerData: [way, when] });
    w.on('message', (text) => lines.set(`${way} ${when}`, text));
    w.on('exit', next);
  };
  for (let k = 0; k < 2; k++) next();
  // (nothing of this is tested, and nothing is fast, if the library cuts one itself at the start)
  const { stderr } = require('child_process').spawnSync(process.execPath, ['-e', 'for (let i = 0; i < 1e5; i++);'], { env: { ...process.env, BODE_JIT: 'log' }, encoding: 'utf8' });
  if (stderr.includes('a buffer was cut')) console.log('cut at the start');
} else {
  const [way, when] = workerData, out = [], K = KINDS;
  const look = Function('v', 'return [v.byteLength, v.byteOffset, v.buffer.byteLength, v.length, v.byteLength]');
  const sum = Function('l', 'let n = 0; for (let i = 0; i < l.length; i++) n += l[i].byteLength * 3 + l[i].byteOffset; return n;');
  /** What `f` does comes between two reads. */
  const around = Function('v', 'f', 'const a = v.byteLength + v.byteOffset; return [a, f(), v.byteLength, v.byteOffset, v.buffer === v.buffer];');
  const [buffer, cut] = WAYS[way](), whole = K.map((T) => new T(buffer)), part = K.map((T) => new T(buffer, 16, 2)), others = K.map((T) => new T(5));
  const all = (run) => { for (const v of [...whole, ...part, ...others]) out.push(run(v)); };
  let run = look, add = sum;
  if (when === 'context') {
    // another context has code of its own, which hears of it too
    const c = vm.createContext({});
    run = vm.runInContext(`(${look})`, c);
    add = vm.runInContext(`(${sum})`, c);
  }
  if (when === 'early') cut();
  for (const T of K) { const v = new T(4), l = [v, v]; for (let k = 0; k < 3000; k++) { run(v); add(l); around(v, () => 0); } }
  const lists = [whole.slice(0, 1), part.slice(0, 1), others.slice(0, 1)];
  for (let k = 0; k < 3000; k++) { run(whole[0]); run(part[0]); run(others[0]); for (const l of lists) add(l); }
  if (when !== 'early') all((v) => run(v));
  if (when === 'between') out.push(around(part[0], () => { cut(); return 0; }));
  else if (when !== 'early') cut();
  all((v) => run(v));
  out.push(lists.map(add), around(whole[1], () => 1));
  // and what is made and cut after that
  for (let k = 0; k < 300; k++) { const b = new ArrayBuffer(24), v = new Uint8Array(b, 8); if (run(v)[0] !== 16) out.push(k); b.transfer(); if (run(v)[0] !== 0 || run(v)[1] !== 0) out.push(-k); }
  // a prototype that says something else
  const v = new Uint8Array(7);
  Object.setPrototypeOf(v, Float64Array.prototype);
  out.push(run(v));
  Object.defineProperty(Object.getPrototypeOf(Uint8Array.prototype), 'byteLength', { get() { return 'mine'; }, configurable: true });
  out.push(run(others[0]), add(lists[2]));
  parentPort.postMessage(show(out));
}
