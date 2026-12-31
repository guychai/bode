'use strict';
// signs and carries at all sizes: adding and taking away small and large things
let bad = 0, n = 0; const M = 0xFFFFFFFFFFFFFFFFn;
const slow = (a, b) => { let s = 0n, c = 0n, sh = 0n; while (a || b || c) { const t = (a & M) + (b & M) + c; s |= (t & M) << sh; c = t >> 64n; a >>= 64n; b >>= 64n; sh += 64n; } return s; };
for (let w = 1n; w < 70n; w++) for (const a of [(1n << (64n * w)) - 1n, 1n << (64n * w), (1n << (64n * w)) + M, ((1n << (64n * w)) / 3n), (M << (64n * w)) | 5n]) for (const b of [0n, 1n, M, M + 1n, 1n << 200n, (1n << (32n * w)) - 1n]) {
  for (let k = 0; k < 3; k++) { n++; const s = a + b; if (s !== slow(a, b) || s - b !== a || -a + s !== b || -(-a) !== a || BigInt('0x' + a.toString(16)) !== a || (-a).toString(16) !== '-' + a.toString(16) || a - s !== -b) bad++; } }
console.log(n, 'wrong:', bad);
