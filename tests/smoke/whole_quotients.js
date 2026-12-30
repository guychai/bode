// The whole part of an integer divided by a power of two: `x / 2 | 0` and the like, of numbers of all sizes and signs, and of what is no integer.
const by2 = (x) => x / 2 | 0, by1024 = (x) => ~~(x / 1024), by32 = (x) => x / 2 ** 32 | 0, by32u = (x) => x / 2 ** 32 >>> 0, by8 = (x) => x / 8 & 255, odd = (x) => x / 6 | 0, by33 = (x) => x / 2 ** 33 | 0, less = (x) => (x / 65536) ^ -1, left = (x) => x / 4 << 3, under = (x) => 64 / x | 0, whole = (x) => x / 1 | 0;
const sum = (a, b, c) => { const low = (a >>> 0) + (b >>> 0) + (c >>> 0); return (a - c + (low / 2 ** 32 | 0)) | 0; }, minus = (a, b) => { const d = (a >>> 0) - (b >>> 0); return [d / 2 ** 32 | 0, d / 2 | 0, d / 2 ** 31 >> 0]; };
const all = [by2, by1024, by32, by32u, by8, odd, by33, less, left, under, whole];
let s = 0;
for (let i = -30000; i < 30000; i++) { for (const f of all) s = (s * 31 + f(i)) | 0; s = (s + sum(i, s, i << 9) * 3) | 0; const [a, b, c] = minus(i, s); s = (s ^ a ^ b ^ c) | 0; }
console.log(s);
const edges = [0, -0, 1, -1, 2, -2, 3, -3, 1023, 1024, -1023, -1024, -1025, 2 ** 31 - 1, 2 ** 31, -(2 ** 31), -(2 ** 31) - 1, 2 ** 32 - 1, 2 ** 32, 2 ** 32 + 1, -(2 ** 32), -(2 ** 32) - 1, 3 * 2 ** 32 - 1, 2 ** 52, 2 ** 53, -(2 ** 53), 2 ** 63, 2 ** 64, -(2 ** 70), 1.5, -1.5, 0.1, NaN, Infinity, -Infinity, 1e300, '7', null, undefined, true, [9], {}];
for (const f of all) console.log(edges.map(f).join());
const more = (n) => { const out = []; for (let i = 0; i < 300; i++) { const v = n * i * 1048577; out.push(v / 2 ** 20 | 0, v / 2 ** 32 | 0, -v / 65536 | 0, (v + 0.5) / 2 | 0); } return out.reduce((x, y) => (x * 33 + y) | 0, 7); };
for (const n of [1, -1, 1000, -1000, 4095, -4095, 2 ** 22, 0.25, 2 ** 40]) { let r; for (let k = 0; k < 40; k++) r = more(n); console.log(n, r); }
try { by2(1n); } catch (e) { console.log(e.name); }
console.log(by2({ valueOf: () => 9 }), by32(Symbol.iterator in [] ? 2 ** 34 : 0));
// as fractions, which are exact
const halves = [(x) => x / 2, (x) => x / -4, (x) => x / 0.5, (x) => x / 2 ** 40, (x) => x / 2 ** 1000, (x) => x / 2 ** -1022, (x) => x / 2 ** 1023, (x) => x / 2 ** -1074, (x) => x / 3, (x) => Math.floor(x / 2), (x) => (x / 8) % 1];
for (const f of halves) { let r; for (let k = 0; k < 300; k++) r = edges.map(f); console.log(r.map((x) => Object.is(x, -0) ? '-0' : x).join(), [5e-324, 2.2250738585072014e-308, 1.7976931348623157e308, 3e-308].map(f).join()); }
