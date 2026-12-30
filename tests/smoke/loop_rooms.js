// Counters near the ends of 32 bits, in loops with branches that do or do not change them.
const MAX = 2147483647, MIN = -2147483648;
const F = {
  skip(from, n, a) { let c = 0; for (let i = from; i < n; i++) { if (a[i & 7] > 2) i++; c += i & 1; } return c; },
  most(from, n, a) { let m = 0; for (let i = from; i < n; i++) if (a[i & 7] > m) m = a[i & 7]; return m; },
  jumps(from, n, a) { let c = 0; for (let i = from; i < n; i++) { if (a[i & 7] === 5) i = i + a[7]; c++; } return c; },
  down(from, n, a) { let c = 0; for (let i = n; i > from; i--) { if (a[i & 7] > 3) i -= 2; c += i & 3; } return c; },
  twice(from, n, a) { let c = 0, k = from; for (let i = from; i < n; i++) { if (a[i & 7] > 1) k = i; else k++; c += k & 7; } return c + ',' + k; },
  other(from, n, a) { let c = 0, i = from; while (i < n) { if (a[i & 7] & 1) { i++; c++; } else if (a[i & 7] & 2) i += 2; else i++; } return c + ',' + i; },
};
const A = [[0, 1, 2, 3, 4, 5, 6, 7], [1, 1, 1, 1, 1, 1, 1, 1], [5, 0, 0, 0, 0, 0, 0, MAX], [3, 3, 5, 3, 3, 3, 3, 2]];
for (const [name, f] of Object.entries(F)) {
  for (let r = 0; r < 200; r++) for (const a of A) f(r & 7, 40, a);
  const out = [];
  for (const a of A) out.push(f(0, 100, a), f(MAX - 40, MAX, a), f(MAX - 40, MAX - 1, a), f(MIN, MIN + 30, a), f(MAX - 5, MAX + 9, a), f(MIN - 7, MIN + 5, a));
  for (let r = 0; r < 100; r++) for (const a of A) f(MAX - 30, MAX, a);
  for (const a of A) out.push(f(MAX - 40, MAX, a), f(MAX - 5, MAX + 9, a), f(0, 50, a));
  console.log(name, out.join(' '));
}
