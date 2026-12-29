// Two shifts that together turn 32 bits, or take 32 out of 64: machine code does them as one, for all numbers and amounts, and for nothing that only looks like it.
const assert = require('node:assert');
const NUMBERS = [0, -0, 1, -1, 2, 77, 0x7fffffff, -0x80000000, 0x80000000, 0xffffffff, 0x12345678, 0xdeadbeef, 2 ** 40 + 5, -(2 ** 33) - 1, 0.5, -1.9, 1e300, NaN, Infinity];
const ODD = [undefined, null, true, '7', '0x1F', {}, [3], { valueOf: () => -5 }];
const shl = (x, n) => Number(BigInt.asIntN(32, BigInt(x | 0) << BigInt(n & 31))), shr = (x, n) => Number(BigInt.asUintN(32, BigInt(x | 0)) >> BigInt(n & 31));
const rotl = (x, n) => (x << n) | (x >>> (32 - n)), rotr = (x, n) => (x >>> n) | (x << (32 - n)), high = (h, l, n) => (h >>> n) | (l << (32 - n)), low = (h, l, n) => (h << n) | (l >>> (32 - n)), right = (x, n) => (x << (32 - n)) | (x >>> n), either = (x, n, m) => (x >>> m) ^ (x << n);
const forms = [];
for (const n of [0, 1, 2, 7, 13, 16, 24, 31, 32]) {
  const m = 32 - n;
  const add = (text, want) => forms.push([text, new Function('rotl', 'rotr', 'high', 'low', 'right', 'either', `return function (x, y) { let z = 1; ${text}; return z; }`)(rotl, rotr, high, low, right, either), want]);
  add(`z = (x << ${n}) | (x >>> ${m})`, (x) => shl(x, n) | shr(x, m));
  add(`z = (x >>> ${n}) | (x << ${m})`, (x) => shr(x, n) | shl(x, m));
  add(`z = (x << ${n}) ^ (x >>> ${m})`, (x) => shl(x, n) ^ shr(x, m));
  add(`z = y ^ ((x >>> ${n}) ^ (x << ${m}))`, (x, y) => y ^ shr(x, n) ^ shl(x, m));
  add(`z = (x << ${n}) | (y >>> ${m})`, (x, y) => shl(x, n) | shr(y, m));
  add(`z = (y >>> ${n}) | (x << ${m})`, (x, y) => shr(y, n) | shl(x, m));
  add(`z = rotl(x, ${n}) + rotr(x ^ y, ${n})`, (x, y) => (shl(x, n) | shr(x, m)) + (shr(x ^ y, n) | shl(x ^ y, m)));
  add(`z = high(x, y, ${n}) - low(y, x, ${n})`, (x, y) => (shr(x, n) | shl(y, m)) - (shl(y, n) | shr(x, m)));
  add(`const t = (x + 1) | 0; z = (t << ${n}) | (t >>> ${m}); z ^= t`, (x) => { const t = (x + 1) | 0; return (shl(t, n) | shr(t, m)) ^ t; });
  add(`x = (x << ${n}) | (x >>> ${m}); x = (x << ${n}) | (x >>> ${m}); z = x`, (x) => { x = shl(x, n) | shr(x, m); return shl(x, n) | shr(x, m); });
  add(`z = right(x, ${n}) - right(x ^ y, ${m})`, (x, y) => (shl(x, m) | shr(x, n)) - (shl(x ^ y, n) | shr(x ^ y, m)));
  add(`z = either(y, ${n}, ${m}) - either(x, ${n}, 5)`, (x, y) => (shl(y, n) ^ shr(y, m)) - (shl(x, n) ^ shr(x, 5)));
  // these do not turn anything
  add(`z = (x << ${n}) + (x >>> ${m})`, (x) => shl(x, n) + shr(x, m));
  add(`z = (x << ${n}) & (x >>> ${m})`, (x) => shl(x, n) & shr(x, m));
  add(`z = (x << ${n}) | (x >> ${m})`, (x) => shl(x, n) | ((x | 0) >> (m & 31)));
  add(`z = (x << ${n}) | (x << ${m})`, (x) => shl(x, n) | shl(x, m));
  add(`z = (x << ${n}) | (x >>> ${31 - (n & 15)})`, (x) => shl(x, n) | shr(x, 31 - (n & 15)));
  add(`z = (x << ${n}) | (y ? x >>> ${m} : 5)`, (x, y) => shl(x, n) | (y ? shr(x, m) : 5));
}
for (const [text, f, want] of forms) {
  for (let i = 0; i < 400; i++) assert.strictEqual(f(i * 0x1234567 | 0, i), want(i * 0x1234567 | 0, i), text);
  for (const x of NUMBERS) for (const y of NUMBERS) assert.strictEqual(f(x, y), want(x, y), `${text}: ${x}, ${y}`);
  for (const x of ODD) for (const y of [1, ...ODD]) { const [a, b] = [f(x, y), want(x, y)]; if (typeof b === 'number') assert.strictEqual(a, b, `${text}: ${String(x)}, ${String(y)}`); }
}
// a variable that has no value yet
const early = new Function('x', 'k', 'const f = () => (x << 3) | (late >>> 29); if (k) f(); let late = x; return f();');
for (let i = 0; i < 1000; i++) assert.strictEqual(early(i - 500, 0), rotl(i - 500, 3));
assert.throws(() => early(1, 1), ReferenceError);
const inside = new Function('x', 'k', 'for (let i = 0; i < 2; i++) { if (k === i) x = (x << 3) | (late >>> 29); let late = x; x = (late << 3) | (late >>> 29); } return x;');
for (let i = 0; i < 1000; i++) assert.strictEqual(inside(i - 500, 5), rotl(i - 500, 6));
assert.throws(() => inside(1, 1), ReferenceError);
// how often and in which order valueOf is asked
let asked = '';
const tell = (name, v) => ({ valueOf() { asked += name; return v; } });
const both = (x, y) => (x << 5) | (y >>> 27), one = (x) => (x << 5) | (x >>> 27);
for (let i = 0; i < 2000; i++) { both(i, -i); one(i); }
for (let i = 0; i < 50; i++) { asked = ''; assert.strictEqual(both(tell('a', 3), tell('b', -1)), 127); assert.strictEqual(one(tell('c', -7)), rotl(-7, 5)); assert.strictEqual(asked, 'abcc'); }
assert.throws(() => both(1n, 2), TypeError);
assert.throws(() => one(1n), TypeError);
console.log('ok');
