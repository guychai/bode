// Many `try` blocks in each other, of the older kind of exceptions, without any operands: each keeps what it caught in a hidden slot, which has to belong to the
// frame of the function. The innermost throws, and each catch_all throws it again after a collection.
require('node:v8').setFlagsFromString('--expose-gc'); globalThis.gc ??= require('node:vm').runInNewContext('gc');
const leb = (n) => { const o = []; do { let b = n & 127; n >>>= 7; if (n) b |= 128; o.push(b); } while (n); return o; };
const str = (s) => [s.length, ...Buffer.from(s)], sec = (id, b) => [id, ...leb(b.length), ...b], vec = (l) => [...leb(l.length), ...l.flat()];
const make = (n) => {
  let body = [0x10, 0];
  for (let i = 0; i < n; i++) body = [0x06, 0x40, ...body, 0x19, 0x10, 1, 0x09, 0, 0x0b];
  body = [0, ...body, 0x0b];
  return new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, ...sec(1, vec([[0x60, 0, 0]])), ...sec(2, vec([[...str('e'), ...str('t'), 0, 0], [...str('e'), ...str('g'), 0, 0]])), ...sec(3, vec([[0]])), ...sec(7, vec([[...str('f'), 0, 2]])), ...sec(10, vec([[...leb(body.length), ...body]]))]);
};
for (const n of [1, 3, 8, 20, 100, 1000]) {
  const e = { n, a: [n] }; let k = 0;
  const i = new WebAssembly.Instance(new WebAssembly.Module(make(n)), { e: { t() { throw { n, a: [n + 1] }; }, g() { k++; globalThis.gc?.(); const l = []; for (let q = 0; q < 50; q++) l.push({ q, a: [q] }); } } });
  try { i.exports.f(); } catch (x) { console.log(n, k, JSON.stringify(x), e.n); }
  // deep in the stack too
  let d = 0; const j = new WebAssembly.Instance(new WebAssembly.Module(make(n)), { e: { t() { d++; j.exports.f(); }, g() {} } });
  try { j.exports.f(); } catch (x) { console.log(n, x.constructor.name, d > 100); }
}
