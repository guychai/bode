// ns per operation, by sizes. node big.js [ops,..] [sizes,..]
const only = process.argv[2] && process.argv[2] !== 'all' ? process.argv[2].split(',') : null;
const sizes = (process.argv[3] || '64,128,256,384,521,1024,2048,4096,8192,16384').split(',').map(Number);
let s = 12345;
const r32 = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return (t ^ (t >>> 14)) >>> 0; };
const big = (n) => { let x = 0n; for (let i = 0; i < n; i += 32) x = (x << 32n) | BigInt(r32()); x &= (1n << BigInt(n)) - 1n; return x | (1n << BigInt(n - 1)) | 1n; };
const L = 16, M = L - 1;
const ops = {
  mul: (c) => { const { a, b } = c; let x; return (n) => { for (let i = 0; i < n; i++) x = a[i & M] * b[i & M]; return x; }; },
  sqr: (c) => { const { a } = c; let x; return (n) => { for (let i = 0; i < n; i++) x = a[i & M] * a[i & M]; return x; }; },
  add: (c) => { const { a, b } = c; let x; return (n) => { for (let i = 0; i < n; i++) x = a[i & M] + b[i & M]; return x; }; },
  sub: (c) => { const { a, b } = c; let x; return (n) => { for (let i = 0; i < n; i++) x = a[i & M] - b[i & M]; return x; }; },
  add1: (c) => { const { a } = c; let x; return (n) => { for (let i = 0; i < n; i++) x = a[i & M] + 5n; return x; }; },
  sub1: (c) => { const { a } = c; let x; return (n) => { for (let i = 0; i < n; i++) x = a[i & M] - 5n; return x; }; },
  neg: (c) => { const { a } = c; let x; return (n) => { for (let i = 0; i < n; i++) x = -a[i & M]; return x; }; },
  div: (c) => { const { w, b } = c; let x; return (n) => { for (let i = 0; i < n; i++) x = w[i & M] / b[i & M]; return x; }; },
  mod: (c) => { const { w, b } = c; let x; return (n) => { for (let i = 0; i < n; i++) x = w[i & M] % b[i & M]; return x; }; },
  modfit: (c) => { const { a, p } = c; let x; return (n) => { for (let i = 0; i < n; i++) x = a[i & M] % p; return x; }; },
  mulmod: (c) => { const { a, b, p } = c; let x = a[0]; return (n) => { for (let i = 0; i < n; i++) x = (x * b[i & M]) % p; return x; }; },
  and: (c) => { const { a, b } = c; let x; return (n) => { for (let i = 0; i < n; i++) x = a[i & M] & b[i & M]; return x; }; },
  and1: (c) => { const { a } = c; let x; return (n) => { for (let i = 0; i < n; i++) x = a[i & M] & 1n; return x; }; },
  shr1: (c) => { const { a } = c; let x; return (n) => { for (let i = 0; i < n; i++) x = a[i & M] >> 1n; return x; }; },
  shr: (c) => { const { a, half } = c; let x; return (n) => { for (let i = 0; i < n; i++) x = a[i & M] >> half; return x; }; },
  shl: (c) => { const { a, half } = c; let x; return (n) => { for (let i = 0; i < n; i++) x = a[i & M] << half; return x; }; },
  lt: (c) => { const { a, b } = c; let x = 0; return (n) => { for (let i = 0; i < n; i++) if (a[i & M] < b[i & M]) x++; return x; }; },
  gez: (c) => { const { a } = c; let x = 0; return (n) => { for (let i = 0; i < n; i++) if (a[i & M] >= 0n) x++; return x; }; },
  eq: (c) => { const { a, e } = c; let x = 0; return (n) => { for (let i = 0; i < n; i++) if (a[i & M] === e[i & M]) x++; return x; }; },
  tohex: (c) => { const { a } = c; let x; return (n) => { for (let i = 0; i < n; i++) x = a[i & M].toString(16); return x; }; },
  todec: (c) => { const { a } = c; let x; return (n) => { for (let i = 0; i < n; i++) x = a[i & M].toString(); return x; }; },
  ofhex: (c) => { const { hex } = c; let x; return (n) => { for (let i = 0; i < n; i++) x = BigInt(hex[i & M]); return x; }; },
  ofdec: (c) => { const { dec } = c; let x; return (n) => { for (let i = 0; i < n; i++) x = BigInt(dec[i & M]); return x; }; },
  asuint: (c) => { const { w, bits } = c; let x; return (n) => { for (let i = 0; i < n; i++) x = BigInt.asUintN(bits, w[i & M]); return x; }; },
  modpow: (c) => { const { a, p } = c; const e = c.a[1] & ((1n << 64n) - 1n) | (1n << 63n); return (n) => { let r; for (let i = 0; i < n; i++) { let b = a[0], k = e; r = 1n; while (k > 0n) { if (k & 1n) r = (r * b) % p; b = (b * b) % p; k >>= 1n; } } return r; }; },
};
const t = () => Number(process.hrtime.bigint());
const out = {};
for (const bits of sizes) {
  const list = (f) => Array.from({ length: L }, f);
  const a = list(() => big(bits)), b = list(() => big(bits));
  const c = { a, b, bits, half: BigInt(bits >> 1) + 3n, w: list((_, i) => a[i] * b[(i + 1) & M] - 7n), p: big(bits), e: a.map((x) => x + 1n - 1n), hex: a.map((x) => '0x' + x.toString(16)), dec: a.map(String) };
  for (const [name, make] of Object.entries(ops)) {
    if (only && !only.includes(name)) continue;
    const f = make(c);
    let n = 64, d = 0;
    for (;;) { const from = t(); f(n); d = t() - from; if (d > 2e6) break; n *= d > 2e5 ? Math.ceil(2.5e6 / d) : 4; }
    let best = Infinity;
    for (let k = 0; k < 9; k++) { const from = t(); f(n); best = Math.min(best, (t() - from) / n); }
    (out[name] ??= {})[bits] = best;
  }
}
console.log(JSON.stringify(out));
