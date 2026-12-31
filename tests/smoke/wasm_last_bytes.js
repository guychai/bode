'use strict';
// The last bytes of a WebAssembly memory of 4 GB, made so and grown to it: from WebAssembly, typed arrays, DataView, Buffer and Atomics. Only the pages that are touched take memory.
const say = (...a) => console.log(...a);
const t = (n, f) => { try { say(n, f()); } catch (e) { say(n, e.name, e.message); } };
// module: memory imported; load8(addr) offset 0, load8 offset 1, store8, load32, store64, fill, copy, grow, size
const leb = (n) => { const o = []; do { let b = n % 128; n = Math.floor(n / 128); if (n) b |= 128; o.push(b); } while (n); return o; };
const sec = (id, b) => [id, ...leb(b.length), ...b], str = (s) => [s.length, ...Buffer.from(s)];
const types = [[0x60, 1, 0x7f, 1, 0x7f], [0x60, 2, 0x7f, 0x7f, 0], [0x60, 3, 0x7f, 0x7f, 0x7f, 0], [0x60, 0, 1, 0x7f]];
const fns = [
  ['load8', 0, [0x20, 0, 0x2d, 0, 0]], ['load8o1', 0, [0x20, 0, 0x2d, 0, 1]], ['load8big', 0, [0x20, 0, 0x2d, 0, ...leb(0xFFFFFFFF)]],
  ['load32', 0, [0x20, 0, 0x28, 0, 0]], ['store8', 1, [0x20, 0, 0x20, 1, 0x3a, 0, 0]], ['store32', 1, [0x20, 0, 0x20, 1, 0x36, 0, 0]],
  ['fill', 2, [0x20, 0, 0x20, 1, 0x20, 2, 0xfc, 11, 0]], ['copy', 2, [0x20, 0, 0x20, 1, 0x20, 2, 0xfc, 10, 0, 0]],
  ['grow', 0, [0x20, 0, 0x40, 0]], ['size', 3, [0x3f, 0]],
];
const bytes = new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, ...sec(1, [types.length, ...types.flat()]), ...sec(2, [1, ...str('m'), ...str('m'), 2, 0, 1]),
  ...sec(3, [fns.length, ...fns.map((f) => f[1])]), ...sec(7, [fns.length, ...fns.flatMap((f, i) => [...str(f[0]), 0, i])]),
  ...sec(10, [fns.length, ...fns.flatMap((f) => { const b = [0, ...f[2], 0x0b]; return [...leb(b.length), ...b]; })])]);
const m = new WebAssembly.Module(bytes);
for (const start of [65536, 65535]) {
  const memory = new WebAssembly.Memory({ initial: start });
  const x = new WebAssembly.Instance(m, { m: { m: memory } }).exports;
  say('--', start, x.size(), memory.buffer.byteLength);
  if (start === 65535) t('grow', () => [x.grow(1), x.size(), x.grow(1), memory.buffer.byteLength]);
  t('grow more', () => memory.grow(1));
  for (let k = 0; k < 3000; k++) { x.store8(-1, k); x.store32(-4, k * 7); x.load8(-1); x.load32(-4); } // hot
  x.store8(-1, 0xAB); x.store8(0, 0x11); x.store8(-2, 0xCD);
  t('last', () => [x.load8(-1), x.load8(0), x.load32(-4) >>> 0]);
  t('o1', () => x.load8o1(-1)); t('o1b', () => x.load8o1(-2)); t('big', () => x.load8big(0)); t('big1', () => x.load8big(1));
  t('l32', () => x.load32(-3)); t('s32', () => x.store32(-1, 5));
  t('fill', () => { x.fill(-16, 7, 16); return x.load8(-1); }); t('fill over', () => x.fill(-16, 7, 17)); t('fill none', () => x.fill(-1, 7, 1));
  t('copy', () => { x.store8(-1, 99); x.copy(100, -8, 8); return x.load8(107); }); t('copy over', () => x.copy(-8, 100, 9));
  const u = new Uint8Array(memory.buffer), L = u.length;
  t('len', () => [L, u.at(-1), u[4294967295], u[4294967294], u[4294967296], u['4294967295'], 4294967295 in u, 4294967296 in u, Object.hasOwn(u, '4294967295')]);
  const w = (i, v) => { u[i] = v; return u[i]; };
  t('write', () => { for (let k = 0; k < 3000; k++) w(4294967295 - (k & 7), k); w(4294967295, 77); w(4294967296, 5); return [x.load8(-1), x.load8(0), u[0], w(4294967294, 3)]; });
  t('desc', () => JSON.stringify(Object.getOwnPropertyDescriptor(u, 4294967295)));
  t('define', () => { Object.defineProperty(u, '4294967295', { value: 12 }); return u[4294967295]; });
  t('reflect', () => [Reflect.set(u, 4294967295, 8), Reflect.get(u, '4294967295'), Reflect.set(u, 4294967296, 8), delete u[4294967296]]);
  const tail = u.subarray(L - 5); t('tail', () => [tail.length, tail.byteOffset, [...tail]]);
  t('set', () => { u.set([1, 2, 3], L - 3); return [...u.slice(-4)]; }); t('set over', () => u.set([1, 2, 3], L - 2));
  t('fill', () => { u.fill(9, L - 2); return [...tail]; }); t('cw', () => { u.copyWithin(L - 4, 0, 1); return [...tail]; });
  t('last idx', () => [u.lastIndexOf(9), u.indexOf(9, L - 2), u.includes(9, -1)]);
  const d = new DataView(memory.buffer); const g = (i) => d.getUint8(i);
  t('dv', () => { for (let k = 0; k < 3000; k++) g(4294967295 - (k & 3)); d.setUint8(4294967295, 201); return [g(4294967295), x.load8(-1), d.getUint32(L - 4), d.byteLength]; });
  t('dv over', () => g(4294967296)); t('dv32', () => d.getUint32(L - 3)); t('dv16', () => { d.setUint16(L - 2, 0x4142); return Buffer.from(memory.buffer, L - 2).toString(); });
  t('f64', () => { const f = new Float64Array(memory.buffer); f[f.length - 1] = 1.5; return [f.length, f[f.length - 1], f.at(-1)]; });
  t('hash', () => require('crypto').createHash('sha256').update(tail).digest('hex').slice(0, 16));
  t('buf', () => { const b = Buffer.from(memory.buffer); b.writeUInt32LE(0xDEADBEEF, L - 4); return [b.length, b.readUInt32LE(L - 4), b.indexOf(0xDE, L - 4), x.load32(-4) >>> 0]; });
  t('atomics', () => [Atomics.add(u, 4294967295, 1), Atomics.load(u, 4294967295)]);
}
