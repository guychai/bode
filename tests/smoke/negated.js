// The negative of -2147483648 is an integer of 31 bits as machine code counts them, but no 32-bit integer: operators have to wrap it. The first calls are done by the interpreter.
'use strict';
const assert = require('assert');
const M = -2147483648, bad = new Set();
const T = {
  neg: (x) => (-(x | 0)) | 0, neg2: (x) => { const y = -(x | 0); return [y, y | 0, y >> 1, y >>> 0, ~y, y & -1, y ^ 0, y << 0]; },
  abs: (x) => Math.abs(x | 0) | 0, abs2: (x) => { const y = Math.abs(x | 0); return [y, y | 0, y >> 1, y >>> 1]; },
  mul: (x) => ((x | 0) * -1) | 0, sub: (x) => (0 - (x | 0)) | 0, div: (x) => ((x | 0) / -1) | 0, imul: (x) => Math.imul(-(x | 0), 3),
  prop: (x) => { const o = { p: 0 }; o.p = -(x | 0); return [o.p | 0, o.p, o.p + 1]; },
  arr: (x) => { const a = new Int32Array(2); a[0] = -(x | 0); const b = [1, 2, 3]; return [a[0], b[-(x | 0)], b.at(0)]; },
  loop: (x) => { let y = x | 0, s = 0; for (let i = 0; i < 3; i++) { y = -y; s = s + (y | 0) | 0; } return [y, s]; },
  mod: (x) => [(-(x | 0)) % 7, (-(x | 0) % 7) | 0], cmp: (x) => [-(x | 0) > 0, -(x | 0) === 2147483648], sh: (x) => (-(x | 0)) >> 31, max: (x) => Math.max(-(x | 0), 5) | 0,
  dec: (x) => { let y = -(x | 0); y--; return y; }, inc: (x) => { let y = -(x | 0); y++; return [y, y | 0]; }, sq: (x) => { const y = -(x | 0); return [y * y, (y * y) | 0]; },
  sw: (x) => { switch (-(x | 0)) { case 2147483648: return 1; case M: return 2; default: return 3; } }, str: (x) => String.fromCharCode(-(x | 0)).charCodeAt(0),
};
const want = {}; for (const k in T) want[k] = JSON.stringify([T[k](M), T[k](5), T[k](0)]);
for (let r = 0; r < 3000; r++) for (const k in T) { JSON.stringify([T[k](r > 2000 || r < 500 ? M : r), 0]); }
for (const k in T) { const got = JSON.stringify([T[k](M), T[k](5), T[k](0)]); if (got !== want[k]) bad.add(k + ' ' + got + ' not ' + want[k]); }
assert.deepStrictEqual([...bad], []);
