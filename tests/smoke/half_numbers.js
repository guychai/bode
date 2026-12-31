// Half-precision numbers: all 65,536 of them as values and back, and the rounding of others, near the middle between two and at both ends above all.
'use strict';
let h = 0; const add = (n) => { h = Math.imul(h ^ n, 16777619) >>> 0; }, view = new DataView(new ArrayBuffer(8)), bits = (x) => { view.setFloat64(0, x === x ? x : -1.5); /* (which bits NaN has is not said) */ add(view.getUint32(0)); add(view.getUint32(4)); };
const u = new Uint16Array(65536).map((_, i) => i), f = new Float16Array(u.buffer), back = new Uint16Array(1), into = new Float16Array(back.buffer);
let same = 0;
for (let i = 0; i < 65536; i++) { bits(f[i]); into[0] = f[i]; if (back[0] === i || (f[i] !== f[i] && back[0] === 0x7e00)) same++; view.setUint16(0, i); if (Object.is(view.getFloat16(0), f[i])) same++; }
console.log('all', h, same);
h = 0;
for (let i = 0; i < 0x7c00; i++) {
  const a = f[i], b = i === 0x7bff ? 65536 : f[i + 1], middle = (a + b) / 2;
  for (const x of [middle, middle * (1 + 2 ** -52), middle * (1 - 2 ** -53), a * (1 + 2 ** -52), a + (b - a) * 0.3, a + (b - a) * 0.7]) { bits(Math.f16round(x)); bits(Math.f16round(-x)); into[0] = x; add(back[0]); view.setFloat16(2, -x); add(view.getUint16(2)); }
}
console.log('between', h);
console.log([0, -0, NaN, Infinity, -Infinity, 65504, 65519.99, 65520, 65536, 1e300, 2 ** -24, 2 ** -25, 2 ** -25 * 1.0000001, 2 ** -26, 5e-324, 6.1e-5, 0.1, -1 / 3].map((x) => Object.is(Math.f16round(x), -0) ? '-0' : Math.f16round(x)).join(' '));
