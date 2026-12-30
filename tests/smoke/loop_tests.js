// The jump back to a loop does its test at once: all kinds of tests, and loops that end in every way.
const F = {
  less(n) { let c = 0; for (let i = 0; i < n; i++) c += i & 3; return c; },
  upTo(n) { let c = 0; for (let i = 1; i <= n; i++) c ^= i; return c; },
  above(n) { let c = 0; for (let i = n; i > 0; i--) c = c * 3 + i | 0; return c; },
  least(n) { let c = 0, i = n; for (; i >= 0; i -= 3) c++; return c * 1000 + i; },
  not(n) { let c = 0; for (let i = 0; i !== n; i++) c++; return c; },
  loose(n) { let c = 0; for (let i = n; i != 0; i--) c++; return c; },
  counts(n) { let c = 0; while (n--) c++; return c + ',' + n; },
  bits(n) { let c = 0; for (let b = n; b & 0xff; b >>= 1) c++; return c; },
  halves(n) { let c = 0; for (let x = 0.5; x < n; x += 1.5) c++; return c; },
  back(n) { let c = 0; for (let x = n + 0.25; x > 1; x /= 1.5) c++; return c; },
  equal(n) { let c = 0, x = 0.5; do { x += 0.5; c++; } while (x !== n); return c; },
  bigs(n) { let c = 0n; for (let i = 0n; i < BigInt(n); i++) c += i; return String(c); },
  texts(n) { let s = ''; while (s < 'b' && s.length < n) s += 'a'; return s.length; },
  bool(n) { let go = true, c = 0; while (go) { c++; go = c < n; } return c; },
  neither(n) { let done = false, c = 0; while (!done) { c++; done = c >= n; } return c; },
  shrinks(n) { const a = Array.from({ length: n }, (_, i) => i); let c = 0; for (let i = 0; i < a.length; i++) { c += a[i]; if (i % 5 === 4) a.pop(); } return c; },
  grows(n) { const a = [1, 2]; for (let i = 0; i < a.length; i++) if (a.length < n) a.push(i); return a.length; },
  nested(n) { let c = 0; for (let i = 0; i < n; i++) for (let k = i; k < n; k++) { if (k === 7) break; c += k ^ i; } return c; },
  outer(n) { let c = 0; o: for (let i = 0; i < n; i++) { for (let k = 0; k < i; k++) { if ((k * i) % 11 === 10) continue o; c++; } } return c; },
  both(n) { let i = 0, k = n; while (i < k) { i += 2; k--; } return i * 1000 + k; },
  typed(n) { const u = new Uint32Array(n).fill(4294967295); let c = 0; for (let i = 0; i < u.length; i++) c = (c + u[i]) >>> 0; return c; },
  calls(n) { const f = (x) => x < n; let c = 0; for (let i = 0; f(i); i++) c++; return c; },
  closes(n) { const fs = []; for (let i = 0; i < n; i++) fs.push(() => i); let c = 0; for (let i = 0; i < fs.length; i++) c += fs[i](); return c; },
  limit(n) { const o = { n, get m() { return this.n; } }; let c = 0; for (let i = 0; i < o.m; i++) { c++; if (i % 4 === 3) o.n--; } return c; },
};
const NAN = { less: 1, upTo: 1, above: 1, least: 1, halves: 1, back: 1, both: 1 };
for (const [name, f] of Object.entries(F)) {
  const out = [];
  for (let r = 0; r < 500; r++) for (const n of [1, 2, 9, 30]) f(n);
  for (const n of [1, 2, 3, 8, 9, 30, 100]) out.push(f(n));
  if (NAN[name]) for (const n of [0, -3, NaN, 2.5, '7', undefined, null]) out.push(f(n));
  if (name === 'less') out.push(f({ valueOf() { return 6; } }));
  for (const n of [1, 9, 30]) out.push(f(n));
  console.log(name, out.join());
}
// from one test to another, in the middle of it an exception
let seen = 0;
const throws = (a) => { let c = 0; for (let i = 0; i < a.n; i++) { if (i === a.at) throw new Error('at ' + i); c++; } return c; };
for (let r = 0; r < 3000; r++) try { seen += throws({ n: 8, at: r % 50 === 49 ? 5 : -1 }); } catch (e) { seen += e.message.length; }
console.log(seen);
