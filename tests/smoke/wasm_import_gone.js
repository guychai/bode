// What an imported function gives back is read by the type that it was called with, also if the instance that it belongs to is gone by then, and
// other functions have its number. Likewise for the function that JavaScript called.
'use strict';
require('node:v8').setFlagsFromString('--expose-gc');
const gc = require('node:vm').runInNewContext('gc');
const I32 = 0x7f, EXTERNREF = 0x6f, FUNCREF = 0x70, get0 = [0x20, 0], table = [1, FUNCREF, 0, 1];
const vec = (a) => [a.length, ...a.flat()], text = (s) => [s.length, ...Buffer.from(s)], section = (id, b) => [id, b.length, ...b];
/** One type; what is imported as `e.x`; the body of the only function, if there is one; the exported function `f`. */
const make = (results, x, body, f) => new WebAssembly.Module(new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, ...section(1, vec([[0x60, 1, I32, ...vec(results)]])),
  ...section(2, vec([[...text('e'), ...text('x'), ...x]])), ...section(3, vec(body ? [[0]] : [])), ...section(7, vec([[...text('f'), 0, f]])), ...section(10, vec(body ? [[body.length + 2, 0, ...body, 0x0b]] : []))]));
const start = (module, x) => new WebAssembly.Instance(module, { e: { x } }).exports;

const pass = make([I32], [0, 0], null, 0);
const callIndirect = make([I32], table, [...get0, 0x41, 0, 0x11, 0, 0, 0x41, 1, 0x6a], 0);
const tailIndirect = make([I32], table, [...get0, 0x41, 0, 0x13, 0, 0], 0);
const addOne = make([I32], [0, 0], [...get0, 0x10, 0, 0x41, 1, 0x6a], 1);
const others = [make([], [0, 0], null, 0), make([EXTERNREF], [0, 0], null, 0), make([I32, I32, I32], [0, 0], null, 0)];

const kept = [];
/** Collects what nothing holds, and has the numbers of its functions used again. */
function replace(other) {
  gc();
  gc();
  for (let i = 0; i < 50; i++) kept.push(start(other, () => {}));
}
const pause = () => new Promise((resolve) => setTimeout(resolve, 1));
const newTable = () => new WebAssembly.Table({ element: 'anyfunc', initial: 1 });

function direct(caller, other) {
  const t = newTable(), { f } = start(caller, t), out = [];
  for (let i = 0; i < 5; i++) {
    (() => t.set(0, start(pass, (n) => { t.set(0, null); replace(other); return n * 3; }).f))();
    out.push(f(i + 5));
  }
  return out.join(' ');
}

async function waiting(caller, other) {
  const t = newTable();
  const wait = async (n) => { t.set(0, null); await pause(); replace(other); await pause(); replace(other); return n * 3 + 0.75; };
  (() => t.set(0, start(pass, new WebAssembly.Suspending(wait)).f))();
  return WebAssembly.promising(start(caller, t).f)(7);
}

/** The function called leaves by a tail call to another instance, which waits. */
async function left(other) {
  const t = newTable();
  t.set(0, start(addOne, new WebAssembly.Suspending(async (n) => { await pause(); replace(other); await pause(); replace(other); return n * 3; })).f);
  return (() => WebAssembly.promising(start(tailIndirect, t).f)(7))();
}

(async () => {
  for (const [i, other] of others.entries()) {
    console.log(i, 'called', direct(callIndirect, other), 'tail call', direct(tailIndirect, other));
    console.log(i, 'waited for', String(await waiting(callIndirect, other)), String(await waiting(tailIndirect, other)), 'left', String(await left(other)));
  }
})();
