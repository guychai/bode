'use strict';
// Products of which only the lower 32 bits are taken in the end, mostly after a sum: integers in hot code, until a factor or the product says otherwise.
const ways = {
  sum: (l) => { let s = 0; for (let i = 0; i < l.length; i++) s = (s + l[i] * 7) | 0; return s; },
  turned: (l) => { let s = 0; for (let i = 0; i < l.length; i++) s = (s + -3 * l[i]) | 0; return s; },
  less: (l) => { let s = 9; for (let i = 0; i < l.length; i++) s = (s - l[i] * 1000003) | 0; return s; },
  mixed: (l) => { let s = 0; for (let i = 0; i < l.length; i++) s = s ^ l[i] * 65599; return s; },
  masked: (l) => { let s = 0; for (let i = 0; i < l.length; i++) s += l[i] * 31 & 255; return s; },
  open: (l) => { let s = 0; for (let i = 0; i < l.length; i++) s += l[i] * 7; return s; },
  signs: (l) => { let s = -0; for (let i = 0; i < l.length; i++) s = l[i] * -5; return Object.is(s, -0) ? '-0' : s; },
  kept: (l) => { let s = 0, t = 0; for (let i = 0; i < l.length; i++) { const p = l[i] * 7; t = p; s = (s + p) | 0; } return `${s} ${Object.is(t, -0) ? '-0' : t}`; },
  most: (l) => { let s = 0; for (let i = 0; i < l.length; i++) s = (s + l[i] * 0x7fffffff) | 0; return s; },
  square: (l) => { let s = 0; for (let i = 0; i < l.length; i++) s = (s + l[i] * l[i]) | 0; return s; },
  more: (l) => { let s = 0, c = 11; for (let i = 0; i < l.length; i++) s ^= (l[i] * l[1] + c) | 0; return s; },
  bits: (l) => { let s = 0, m = 1023; for (let i = 0; i < l.length; i++) s += l[i] * l[2] & m; return s; },
  modulo: (l) => { let s = 0, m = 65535; for (let i = 0; i < l.length; i++) s = (s + l[i] * 7) & m; return s; },
  whole: (l) => { let s = 0; for (let i = 0; i < l.length; i++) s = (s + l[i] * 7) >>> 0; return s; },
  hashed: (l) => { let s = 7; for (let i = 0; i < l.length; i++) s = (s * 31 + l[i]) >>> 0; return s; },
  grey: (l) => { let s = 0; for (let i = 0; i < l.length; i++) s += (l[i] * 77 + l[1] * 150 - l[2] * 29 + 128) >> 8; return s; },
  other: (l) => { let s = 0; for (let i = 0; i < l.length; i++) s += ~(l[i] * l[3]) ^ 3 ^ l[i] * l[1]; return s; },
  text: (l) => { let s = 0; for (let i = 0; i < l.length; i++) s = (s + (l[i] * l[i] + '1' | 0)) | 0; return s; },
  noted: (l) => { let s = 0, t = 0, n = 0; for (let i = 0; i < l.length; i++) { s = ((t = l[i] * -5) + s) | 0; if (Object.is(t, -0)) n++; } return `${s} ${n}`; },
  turn: (l) => { let s = 0; for (let i = 0; i < l.length; i++) s += 1 / (l[i] * l[1] + -0) > 0 ? 1 : 2; return s; },
  two: (l) => { let s = 0; for (let i = 0; i < l.length; i++) s = (s + l[i] * l[l.length - 1 - i]) | 0; return s; },
  first: (l) => { let s = 0; for (let i = 0; i < l.length; i++) s = (l[i] * 7 + s) | 0; return s; },
  taken: (l) => { let s = 0; for (let i = 0; i < l.length; i++) s = (l[i] * l[1] - s) | 0; return s; },
  pairs: (l) => { const all = []; for (let i = 0; i < l.length; i++) all.push({ a: l[i], b: l[l.length - 1 - i] }); let s = 0; for (const o of all) s = (s + o.a * o.b) | 0; for (const o of all) s ^= (o.a * o.b + 5) >> 2; return s; },
  field: (l) => { const o = { n: 0 }; let s = 0; for (let i = 0; i < l.length; i++) { o.n = l[i]; s = (s + o.n * 7) | 0; } return s; },
};
const small = Array.from({ length: 300 }, (_, i) => i * 3 & 255), lists = {
  small, signed: small.map((v) => v - 128), large: small.map((v, i) => (v * 0x1234567 + i) | 0), edges: small.map((_, i) => [2147483647, -2147483648, 0, -1, 1][i % 5]), zeros: small.map((v, i) => (i % 3 ? 0 : -0)),
  halves: small.map((v, i) => (i === 250 ? 0.5 : v)), over: small.map((v, i) => (i > 200 ? v * 2 ** 31 : v)), huge: small.map((v, i) => (i > 280 ? 1e300 : v)), nothing: small.map((v, i) => (i === 222 ? undefined : v)),
  texts: small.map((v, i) => (i === 111 ? '12' : v)), holes: Object.assign(small.slice(), { length: 310 }), none: small.map((v, i) => (i === 199 ? NaN : i === 198 ? Infinity : v)), typed: Int32Array.from(small, (v) => v * -9999999), doubles: Float64Array.from(small, (v) => v / 4),
};
for (const name in ways) {
  // each way with code of its own for small ones first, which then meets the others, and once more in the other order
  for (const order of [Object.keys(lists), Object.keys(lists).reverse()]) {
    const f = Function(`return ${ways[name]}`)(), out = [];
    for (const l of order) { let r; for (let k = 0; k < 40; k++) r = f(lists[l]); out.push(`${l} ${r}`); }
    console.log(name, out.join(', '));
  }
}
