// Typed arrays read behind branches within loops: what one path knows of them must be true on the others that arrive there.
const assert = require('assert');
const N = 3000;
const table = Uint32Array.from({ length: 64 }, (_, i) => (i * 2654435761) >>> 0), schedule = new Int32Array(16);
const plain = (i) => (i * 2654435761) >>> 0;

// both paths know the table, one writes to another array
function rolling(seed) {
  let a = seed | 0;
  for (let i = 0; i < 16; i++) schedule[i] = seed + i;
  for (let i = 0; i < 64; i++) {
    let w = schedule[i & 15];
    if (i >= 16) { w = (w + schedule[(i + 1) & 15] + schedule[(i + 9) & 15]) | 0; schedule[i & 15] = w; }
    a = (Math.imul(a, 31) + table[i] + w) | 0;
  }
  return a;
}
function rollingPlain(seed) {
  let a = seed | 0; const s = [];
  for (let i = 0; i < 16; i++) s[i] = seed + i;
  for (let i = 0; i < 64; i++) {
    let w = s[i & 15];
    if (i >= 16) { w = (w + s[(i + 1) & 15] + s[(i + 9) & 15]) | 0; s[i & 15] = w; }
    a = (Math.imul(a, 31) + plain(i) + w) | 0;
  }
  return a;
}
for (let k = 0; k < N; k++) assert.strictEqual(rolling(k), rollingPlain(k));

// one path changes the array: gives it away, makes it shorter, puts another in its place, or calls who does
const ways = {
  given: (s) => { s.v.buffer.transfer(); },
  shorter: (s) => { s.r.resize(8); },
  other: (s) => { s.v = new Uint8Array([9, 9, 9, 9]); },
  nothing: () => {},
};
let shared = new Uint8Array(32).fill(3);
for (const [name, change] of Object.entries(ways)) {
  const run = function (s, at) {
    let sum = 0;
    for (let i = 0; i < 32; i++) {
      const before = s.v[i & 3];
      if (i === at) change(s); else if (i & 1) sum += 1;
      const x = s.v[i & 15];
      sum += x === undefined ? 1000 : x + before * 0;
    }
    return sum;
  };
  const make = () => { const r = new ArrayBuffer(32, { maxByteLength: 64 }), v = name === 'shorter' ? new Uint8Array(r) : new Uint8Array(32); v.fill(2); return { r, v }; };
  const expected = (at) => {
    let sum = 0, state = 0;
    for (let i = 0; i < 32; i++) {
      if (i === at) state = 1; else if (i & 1) sum += 1;
      const k = i & 15;
      const x = !state || name === 'nothing' ? 2 : name === 'given' ? undefined : name === 'shorter' ? (k < 8 ? 2 : undefined) : k < 4 ? 9 : undefined;
      // (`before` is undefined once the array is gone, and NaN stays)
      sum += x === undefined ? 1000 : x;
    }
    return sum;
  };
  for (let k = 0; k < N; k++) { const at = k % 97 === 96 ? k % 32 : -1; assert.strictEqual(run(make(), at), expected(at), `${name} ${k} ${at}`); }
}

// a variable of the module that gets another array on one path
function swapped(at) {
  let sum = 0;
  for (let i = 0; i < 20; i++) {
    sum += shared[i];
    if (i === at) shared = i & 1 ? new Uint8Array(32).fill(5) : new Uint16Array(4).fill(700); else sum += 1;
    sum += shared[i] ?? 0.5;
  }
  return sum;
}
for (let k = 0; k < N; k++) {
  const at = k % 50 === 49 ? k % 20 : -1;
  shared = new Uint8Array(32).fill(3);
  let sum = 0, now = (i) => 3;
  for (let i = 0; i < 20; i++) { sum += now(i); if (i === at) now = i & 1 ? () => 5 : (j) => (j < 4 ? 700 : undefined); else sum += 1; sum += now(i) ?? 0.5; }
  const got = swapped(at);
  if (Number.isNaN(sum)) assert(Number.isNaN(got)); else assert.strictEqual(got, sum, String(at));
}

// four paths that know different things, many numbers alive at once, and an index out of range on one of them
const A = Float64Array.from({ length: 16 }, (_, i) => i / 2), B = Int8Array.from({ length: 16 }, (_, i) => i - 8), C = new Uint16Array(16).fill(65535);
function four(n, most) {
  let a = 1, b = 2, c = 3, d = 4, e = 5, f = 6, g = 7, h = 8, p = 9, q = 10, r = 11, z = 0;
  for (let i = 0; i < n; i++) {
    const k = i & 15;
    switch (i % 4) { case 0: z += A[k]; a = (a + B[k]) | 0; break; case 1: z += C[k]; break; case 2: b ^= B[k]; break; default: z += i === most ? (A[k + 20] ?? 0.25) : 1; }
    c = (c + a) | 0; d ^= b; e = (e + c) | 0; f ^= d; g = (g + e) | 0; h ^= f; p = (p + g) | 0; q ^= h; r = (r + p) | 0;
    z += A[k] + B[k];
  }
  return [a, b, c, d, e, f, g, h, p, q, r, z].join();
}
function fourPlain(n, most) {
  const A = (i) => i / 2, B = (i) => i - 8, C = () => 65535;
  let a = 1, b = 2, c = 3, d = 4, e = 5, f = 6, g = 7, h = 8, p = 9, q = 10, r = 11, z = 0;
  for (let i = 0; i < n; i++) {
    const k = i & 15;
    switch (i % 4) { case 0: z += A(k); a = (a + B(k)) | 0; break; case 1: z += C(k); break; case 2: b ^= B(k); break; default: z += i === most ? 0.25 : 1; }
    c = (c + a) | 0; d ^= b; e = (e + c) | 0; f ^= d; g = (g + e) | 0; h ^= f; p = (p + g) | 0; q ^= h; r = (r + p) | 0;
    z += A(k) + B(k);
  }
  return [a, b, c, d, e, f, g, h, p, q, r, z].join();
}
for (let k = 0; k < N; k++) { const most = k % 40 === 39 ? 7 : -1; assert.strictEqual(four(40, most), fourPlain(40, most)); }
