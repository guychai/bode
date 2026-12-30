// Flags: --experimental-ffi --no-warnings --expose-gc
'use strict';
// Numbers with any bits come from C: other bits of a NaN must not turn into an object, a string or anything else, wherever machine code puts them.
const path = require('path'), ffi = require('node:ffi');
const a = require('./build/binding.node'), v = require('./build/direct.node');
const { functions: f, lib } = ffi.dlopen(path.join(__dirname, 'build/binding.node'), {
  bits: { arguments: ['u32', 'u32'], return: 'f64' }, bits32: { arguments: ['u32'], return: 'f32' }, through: { arguments: ['u32', 'u32', 'pointer'], return: 'f64' },
});
const same = lib.registerCallback({ arguments: ['f64'], return: 'f64' }, (x) => { const o = { x }; kept.push(o); kept.length &= 63; return o.x; });
const kept = [], bad = new Map();
const highs = [0x3ff80000, 0x80000000, 0x7ff80000, 0xfff80000, 0x7ff00000, 0xfff00000, 0x7ff00001, 0xfff00001, 0xffffffff];
for (let t = 0; t <= 16; t++) highs.push((0xfff90000 + t) >>> 0, (0xfffa0000 + t) >>> 0, (0x7ff90000 + t) >>> 0);
const ways = {
  make: (h, l) => a.make(h, l), call: (h, l) => a.call(h, l, (x, y) => { const o = { x, y }; return [o.y, o.x][1]; }), fill: (h, l) => a.fill(h, l, { x: 1 }).x, element: (h, l) => a.fill(h, l, [])[1],
  outside: (h, l) => new Float64Array(a.outside(h, l))[2], view: (h, l) => new DataView(a.outside(h, l)).getFloat64(8, true), single: (h, l) => new Float32Array(a.outside(h, l))[1],
  copied: (h, l) => structuredClone(new Float64Array(a.outside(h, l)))[3], listed: (h, l) => Array.from(new Float64Array(a.outside(h, l)))[1], date: (h, l) => a.date(h, l).getTime(),
  direct: (h, l) => v.make(h, l), plain: (h, l) => v.plain(h, l), ffi: (h, l) => f.bits(h, l), ffi32: (h, l) => f.bits32(h), through: (h, l) => f.through(h, l, same),
};
class Point { constructor(x) { this.x = x; this.list = [x, 1, x]; } }
function hold(x) {
  const p = new Point(x), o = { a: 1, b: x, c: x, d: x, e: x }, l = [];
  for (let i = 0; i < 5; i++) l.push(x);
  p.x = o.d; o.a = l[4]; l[0] = p.list[2]; const inside = () => x; const m = new Map([[1, o.e]]);
  return [p.x, o.a, l[0], inside(), m.get(1), [...l][3], { ...o }.b];
}
let sum = 0;
for (const name in ways) for (const h of highs) for (const l of [0, 1, 7, 100, 0xffffffff]) {
  let last;
  for (let i = 0; i < 12; i++) { for (const y of last = hold(ways[name](h, l))) if (typeof y !== 'number') bad.set(`${name} ${h.toString(16)} ${l}`, typeof y); }
  for (const y of last) sum = (sum * 31 + (y !== y ? 7 : Object.is(y, -0) ? 5 : y === Infinity ? 3 : y === -Infinity ? 2 : Math.trunc(y * 8) % 1000)) | 0;
  if (l === 7) gc();
}
console.log([...bad].slice(0, 20), sum);
// memory that an addon lends is marked, so that nobody transfers it
{ const { isMarkedAsUntransferable } = require('node:worker_threads'), lent = a.outside(1, 2); console.log('lent', isMarkedAsUntransferable(lent), isMarkedAsUntransferable(new Uint8Array(lent)), isMarkedAsUntransferable(new ArrayBuffer(8))); }
