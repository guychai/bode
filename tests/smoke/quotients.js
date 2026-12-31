'use strict';
// Whole parts of quotients by constants: Math.floor(x / n), x / n | 0, ~~(x / n) and x / n >>> 0, of integers of all sizes and of what is none.
const xs = [0, -0, 1, -1, 2, -2, 3, -3, 5, 6, 7, -6, -7, 9, 10, -10, 11, 99, 100, 101, -99, -100, -101, 641, 2 ** 30, 2 ** 31 - 1, 2 ** 31 - 2, 2 ** 31, -(2 ** 31), -(2 ** 31) + 1, 2 ** 31 + 1, 2 ** 32 - 1, 2 ** 32, 2 ** 32 + 1, -(2 ** 32), 2 ** 40 + 7, -(2 ** 40) - 7,
  2 ** 52 + 1, 2 ** 53 - 1, -(2 ** 53) + 1, 0.5, -0.5, 2.9, -2.9, NaN, Infinity, -Infinity, '12', null, undefined, true, { valueOf() { return 77; } }];
const by = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 60, 64, 100, 641, 1000, 3600, 65535, 65536, 65537, 1e6, 2 ** 30, 2 ** 31 - 1, 2 ** 31, 2 ** 31 + 1, 2 ** 32 - 1, 2 ** 32, 1e10, 0, -1, -3, 0.5, 2.5];
const told = (v) => (Object.is(v, -0) ? '-0' : String(v));
const sum = (l) => { let h = 0; for (const c of l.join()) h = Math.imul(h, 31) + c.charCodeAt(0) | 0; return h; };
for (const n of by) {
  const f = new Function('x', `return [Math.floor(x / ${n}), x / ${n} | 0, ~~(x / ${n}), x / ${n} >>> 0, Math.trunc(x / ${n}), Math.floor((x + 1) / ${n}), x / ${n} & 255, Math.floor(x / ${n}) * 2, x / ${n} << 1];`);
  const g = new Function('a', `let r = 0; for (let i = 0; i < a.length; i++) { const q = Math.floor(a[i] / ${n}); r = (r * 31 + q) | 0; r ^= a[i] / ${n} | 0; } return r;`);
  const whole = xs.filter((x) => Number.isInteger(x) && Math.abs(x) <= 2 ** 31);
  const first = [], ints = [];
  for (let k = 0; k < 4; k++) for (const x of whole) { const r = f(x).map(told).join(); if (k === 3) first.push(r); }
  for (let k = 0; k < 300; k++) ints.push(g([k, -k, k * 1000003 | 0, 7, -7]));
  const all = []; for (let k = 0; k < 6; k++) for (const x of xs) { const r = f(x).map(told).join(); if (k === 5) all.push(r); }
  // the function gets them in another order
  const f2 = new Function('x', `return Math.floor(x / ${n});`); for (const x of [...xs].reverse()) for (let k = 0; k < 40; k++) f2(x);
  console.log(n, sum(first), sum(all), ints.slice(-5).join(), xs.map(f2).map(told).join());
}
// all numbers near multiples, against a remainder
let bad = 0;
const near = (n) => { const q = new Function('x', `return Math.floor(x / ${n});`), t = new Function('x', `return x / ${n} | 0;`); for (let m = -300; m < 300; m++) for (let e = -1; e < 2; e++) { const x = m * n + e; if (Math.abs(x) > 2 ** 31) continue; const w = ((x % n) + n) % n; if (q(x) !== (x - w) / n) bad++; if (t(x) !== ((x - x % n) / n | 0)) bad++; } };
for (const n of [3, 5, 7, 10, 24, 60, 97, 1000, 12345, 7654321, 2 ** 31 - 1]) near(n);
// the binary search that most programs have, and floor that is another function
const search = (a, x) => { let l = 0, r = a.length; while (l < r) { const m = Math.floor((l + r) / 2); if (a[m] < x) l = m + 1; else r = m; } return l; };
const a = Array.from({ length: 1000 }, (_, i) => i * 3); let s = 0; for (let i = 0; i < 2000; i++) s += search(a, i);
const mine = { floor: (x) => x * 2 }, pick = (o, x) => o.floor(x / 3); let p = 0; for (let i = 0; i < 900; i++) p += pick(i % 9 === 8 ? mine : Math, i);
console.log(bad, s, Math.round(p));
