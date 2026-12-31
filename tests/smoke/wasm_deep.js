// How deep functions of WebAssembly may call each other: machine code pushes where each call returns to, and that must not go over the end of its stack.
const { Worker, isMainThread, parentPort } = require('node:worker_threads');
const str = (s) => [s.length, ...Buffer.from(s)], section = (id, b) => [id, ...len(b.length), ...b];
const len = (n) => n < 128 ? [n] : [n & 127 | 128, n >> 7];
const body = (...b) => [...len(b.length), ...b];
// local.get 0; if (i32); local.get 0; i32.const 1; i32.sub; call f; i32.const 1; i32.add; else; i32.const 0; end; end
const down = (f) => [0x20, 0, 0x04, 0x7f, 0x20, 0, 0x41, 1, 0x6b, 0x10, f, 0x41, 1, 0x6a, 0x05, 0x41, 0, 0x0b, 0x0b];
const bytes = new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
  ...section(1, [2, 0x60, 1, 0x7f, 1, 0x7f, 0x60, 0, 0]),
  ...section(2, [1, ...str('a'), ...str('b'), 0, 0]),
  ...section(3, [4, 0, 1, 0, 0]),
  ...section(7, [4, ...str('down'), 0, 1, ...str('forever'), 0, 2, ...str('outside'), 0, 3, ...str('wide'), 0, 4]),
  ...section(10, [4,
    ...body(0, ...down(1)),
    ...body(0, 0x10, 2, 0x0b),
    ...body(0, ...down(0)),
    ...body(1, 50, 0x7e, ...down(4))]),
]);
const caught = (f) => { try { f(); return 'nothing'; } catch (e) { return `${e.name}: ${e.message}`; } };

function test(out) {
  const { down, forever, outside, wide } = new WebAssembly.Instance(new WebAssembly.Module(bytes), { a: { b: (n) => outside(n) } }).exports;
  // from cold to hot: the first calls are the interpreter's, and machine code may begin in the middle of them
  let sum = 0;
  for (let i = 0; i < 300; i++) sum += down(i % 50) + wide(i % 40);
  out(sum);
  out(down(5000), wide(500), outside(300));
  for (let i = 0; i < 5; i++) out(caught(forever), caught(() => down(1e9)), caught(() => wide(1e9)), caught(() => outside(1e9)));
  // with much of the stack in use already, and each time with less
  const under = (n) => n === 0 ? caught(forever) : under(n - 1);
  out(under(10), under(500), under(2000));
  // it all still works
  out(down(5000), wide(500), outside(300));
}

if (isMainThread) {
  test((...a) => console.log(...a));
  const worker = new Worker(__filename, { resourceLimits: { stackSizeMb: 1 } });
  worker.on('message', (m) => console.log('worker:', ...m)).on('exit', (code) => console.log('ends with', code));
} else test((...a) => parentPort.postMessage(a));
