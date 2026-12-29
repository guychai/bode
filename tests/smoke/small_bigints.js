// BigInts around the 64 bits that machine code calculates with, in every operation: the same as with large ones, which it leaves alone.
'use strict';
const assert = require('node:assert');

const K = 1n << 200n, M = 1n << 300n, edges = [];
/** Two's complement of 300 bits, with one more above them. */
const wide = (a) => ((a % M) + M) % M + M, back = (a) => { const r = a % M; return r >= M / 2n ? r - M : r; };
for (const e of [0n, 1n, 2n, 31n, 32n, 53n, 62n, 63n, 64n, 65n, 100n]) for (const d of [-2n, -1n, 0n, 1n]) { const v = (1n << e) + d; edges.push(v, -v); }
edges.push(3037000500n, 3037000499n, -3037000500n, 0x5555555555555555n, 0x7ffffffffffffffen);

// each with a way that goes through large numbers
const twos = {
  add: [(a, b) => a + b, (a, b) => (a + K + b) - K],
  sub: [(a, b) => a - b, (a, b) => (a + K - b) - K],
  mul: [(a, b) => a * b, (a, b) => (a + K) * b - K * b],
  and: [(a, b) => a & b, (a, b) => back(wide(a) & wide(b))],
  or: [(a, b) => a | b, (a, b) => back(wide(a) | wide(b))],
  xor: [(a, b) => a ^ b, (a, b) => back(wide(a) ^ (wide(b) - M))],
  shl: [(a, b) => a << (b & 127n), (a, b) => (a + K) * 2n ** (b & 127n) - K * 2n ** (b & 127n)],
  back: [(a, b) => a << -(b & 127n), (a, b) => ((a + K) >> (b & 127n)) - (K >> (b & 127n))],
  sar: [(a, b) => a >> (b & 127n), (a, b) => ((a + K) >> (b & 127n)) - (K >> (b & 127n))],
  forth: [(a, b) => a >> -(b & 127n), (a, b) => (a + K) * 2n ** (b & 127n) - K * 2n ** (b & 127n)],
  less: [(a, b) => a < b, (a, b) => a + K < b + K],
  most: [(a, b) => a <= b, (a, b) => a + K <= b + K],
  more: [(a, b) => a > b, (a, b) => a + K > b + K],
  least: [(a, b) => a >= b, (a, b) => a + K >= b + K],
  same: [(a, b) => a === b, (a, b) => String(a) === String(b)],
  equal: [(a, b) => a == b, (a, b) => String(a) === String(b)],
  other: [(a, b) => a !== b, (a, b) => String(a) !== String(b)],
};
const ones = {
  neg: [(a) => -a, (a) => K - (a + K)],
  not: [(a) => ~a, (a) => K - (a + K) - 1n],
  inc: [(a) => { a++; return a; }, (a) => a + K + 1n - K],
  dec: [(a) => { let b = a--; return b - a + a; }, (a) => a],
  before: [(a) => --a, (a) => a + K - 1n - K],
  truth: [(a) => (a ? 1 : 2), (a) => (String(a) === '0' ? 2 : 1)],
  not2: [(a) => !a, (a) => String(a) === '0'],
  type: [(a) => typeof a, () => 'bigint'],
  int64: [(a) => BigInt.asIntN(64, a), (a) => { const r = ((a % 2n ** 64n) + 2n ** 64n) % 2n ** 64n; return r >= 2n ** 63n ? r - 2n ** 64n : r; }],
  uint64: [(a) => BigInt.asUintN(64, a), (a) => ((a % 2n ** 64n) + 2n ** 64n) % 2n ** 64n],
  int63: [(a) => BigInt.asIntN(63, a), (a) => { const r = ((a % 2n ** 63n) + 2n ** 63n) % 2n ** 63n; return r >= 2n ** 62n ? r - 2n ** 63n : r; }],
  uint63: [(a) => BigInt.asUintN(63, a), (a) => ((a % 2n ** 63n) + 2n ** 63n) % 2n ** 63n],
  int1: [(a) => BigInt.asIntN(1, a), (a) => ((a & 1n) === 1n ? -1n : 0n)],
  uint7: [(a) => BigInt.asUintN(7, a), (a) => ((a % 128n) + 128n) % 128n],
  int0: [(a) => BigInt.asIntN(0, a), () => 0n],
};
for (const warm of [[1n, 2n], [5n, -3n]]) for (const f of [...Object.values(twos), ...Object.values(ones)]) for (let i = 0; i < 3000; i++) f[0](warm[0] + BigInt(i & 7), warm[1]);
for (const [name, [f, g]] of Object.entries(twos)) for (const a of edges) for (const b of edges) if (f(a, b) !== g(a, b)) assert.fail(`${name} ${a} ${b}: ${f(a, b)}, not ${g(a, b)}`);
for (const [name, [f, g]] of Object.entries(ones)) for (const a of edges) if (f(a) !== g(a)) assert.fail(`${name} ${a}: ${f(a)}, not ${g(a)}`);

// with other types: the same functions, after they were compiled for BigInts
const all = { ...twos, ...ones };
const told = (f, ...a) => { try { const r = f(...a); return typeof r === 'bigint' ? `${r}n` : r; } catch (e) { return e.name + ': ' + e.message; } };
const mix = 'TypeError: Cannot mix BigInt and other types, use explicit conversions';
for (const name of ['add', 'sub', 'mul']) for (const [a, b] of [[1n, 2], [2, 1n], [1n, undefined]]) assert.strictEqual(told(all[name][0], a, b), mix);
assert.strictEqual(told(all.add[0], 1n, 'x'), '1x');
assert.strictEqual(told((a, b) => a >>> b, 1n, 1n), 'TypeError: BigInts have no unsigned right shift, use >> instead');
assert.strictEqual(told((a) => +a, 1n), 'TypeError: Cannot convert a BigInt value to a number');
for (const [a, b, r] of [[1n, 1.5, true], [2n, 1.5, false], [1n, '2', true], [1n, NaN, false], [-1n, -0.5, true], [2n ** 63n - 1n, 2 ** 63, true]]) assert.strictEqual(all.less[0](a, b), r);
for (const [a, b, r] of [[1n, 1, true], [1n, '1', true], [0n, '', true], [1n, true, true], [0n, null, false], [2n ** 63n, 2 ** 63, true]]) { assert.strictEqual(all.equal[0](a, b), r); assert.strictEqual(all.same[0](a, b), false); }
assert.ok(Object.is(all.neg[0](0n), 0n));

// a loop that makes many: they are collected, and literals of machine code are not
function sum(n) { let s = 0n, k = 77n; for (let i = 0; i < n; i++) { s = (s * 3n + k) & 0xffffffffffffn; if (s === 5n) k++; } return s; }
function slow(n) { let s = 0; for (let i = 0; i < n; i++) s = Number((BigInt(s) * 3n + 77n) % 2n ** 48n); return BigInt(s); }
const before = process.memoryUsage().rss;
assert.strictEqual(sum(100000), slow(100000));
// (with a collection every few thousand it would take very long, and show nothing)
const times = process.env.BODE_GC ? 100000 : 5000000, long = sum(times);
assert.strictEqual(long, sum(times));
assert.ok(process.memoryUsage().rss - before < 80e6, 'memory');
