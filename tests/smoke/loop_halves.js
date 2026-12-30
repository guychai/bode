// Sums of 32 bits that go round a loop, and what is made of them in there and behind it.
const u = Int32Array.from({ length: 64 }, (_, i) => Math.imul(i + 1, 0x9E3779B1)), a = Array.from(u);
const F = {
  sum(n) { let s = 0; for (let i = 0; i < n; i++) s = (s + u[i & 63]) | 0; return s; },
  negative(n) { let s = -5; for (let i = 0; i < n; i++) s = (s - u[i & 63]) | 0; return s / 2; },
  index(n) { let s = 7; for (let i = 0; i < n; i++) s = (s + u[s & 63]) | 0; return s; },
  real(n) { let s = 1, d = 0; for (let i = 0; i < n; i++) { s = (s + a[i & 63]) | 0; d += s; } return d; },
  swap(n) { let x = 1, y = 2, z = 3; for (let i = 0; i < n; i++) { const t = (x + u[i & 63]) | 0; x = y; y = z ^ i; z = t; } return [x, y, z]; },
  circle(n) { let p = 1, q = -2, r = 3, s = -4; for (let i = 0; i < n; i++) { const t = (p ^ (q + i)) | 0; p = q; q = r; r = s; s = t; if (i % 5 === 0) q = (q + r) | 0; } return [p, q, r, s]; },
  joins(n) { let h = 5; for (let i = 0; i < n; i++) { if (i & 1) h = (h * 33) | 0; else if (i & 2) h = h ^ i; h = (h + 1) | 0; } return h; },
  pick(n) { const f = (g, x, y) => g === 0 ? x ^ y : g === 1 ? (x + y) | 0 : x & ~y; let h = 9; for (let i = 0; i < n; i++) h = (f(i % 3, h, u[i & 63]) + i) | 0; return h; },
  shifts(n) { let h = -1; for (let i = 0; i < n; i++) h = (h >>> 1) ^ (u[i & 63] & -(h & 1)); return [h, h >>> 0]; },
  compares(n) { let h = -9, c = 0; for (let i = 0; i < n; i++) { h = (h + u[i & 63]) | 0; if (h < 0) c++; if (h === i) c += 100; if (h > 1e9) c += 0.5; } return c; },
  texts(n) { let h = 0, t = ''; for (let i = 0; i < n; i++) { h = (h - 77777777) | 0; if (i % 9 === 0) t += h + ';'; } return t.slice(0, 90); },
  keeps(n) { let h = 0; const o = { v: 0 }; for (let i = 0; i < n; i++) { h = (h + u[i & 63]) | 0; o.v = h; } return o.v === h && Object.is(o.v, h) ? h : 'differs'; },
  passes(n) { const g = (x) => x > 0 ? x : -x; let h = 0, c = 0; for (let i = 0; i < n; i++) { h = (h + u[i & 63]) | 0; c += g(h) % 10; } return c; },
  nested(n) { let h = 0; for (let i = 0; i < n; i++) { for (let k = 0; k < 5; k++) h = (h ^ (k + i)) + 3 | 0; h = (h << 1) | (h >>> 31); } return h; },
  late(n) { let h = 0; for (let i = 0; i < n; i++) { h = (h + u[i & 63]) | 0; if (i === 400) h = h + 0.5; } return h; },
  wide(n) { let h = 0; for (let i = 0; i < n; i++) h = (h + u[i & 63]) >>> 0; return h; },
  lines(n) { let a1 = 1, b1 = 0; for (let i = 0; i < n; i++) { a1 = (a1 + (u[i & 63] & 255)) % 65521; b1 = (b1 + a1) % 65521; } return ((b1 << 16) | a1) >>> 0; },
};
for (const [name, f] of Object.entries(F)) {
  for (let r = 0; r < 300; r++) f(20 + r % 7);
  console.log(name, String(f(0)), String(f(1)), String(f(50)), String(f(1000)));
}
