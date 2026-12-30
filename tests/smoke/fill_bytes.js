// fill of typed arrays, which machine code does itself: each case many times, and the same as writing the elements one by one.
const assert = require('node:assert');
const KINDS = [Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array];
const at = (x, n, none) => { x = x === undefined ? none : Math.trunc(x) || 0; return x < 0 ? Math.max(n + x, 0) : Math.min(x, n); };
function slow(a, v, from, to) { v = +v; const n = a.length; for (let i = at(from, n, 0), end = at(to, n, n); i < end; i++) a[i] = v; return a; }
let checked = 0;
const same = (a, b, what) => { checked++; assert.deepStrictEqual(new Uint8Array(a.buffer), new Uint8Array(b.buffer), what); };
for (const Kind of KINDS) {
  // functions of their own, so that each sees one kind only
  const one = new Function('a', 'v', 'return a.fill(v)'), two = new Function('a', 'v', 'i', 'return a.fill(v, i)'), three = new Function('a', 'v', 'i', 'j', 'return a.fill(v, i, j)'), zero = new Function('a', 'i', 'a.fill(0); a.fill(7, i); return a.fill(200, 1, i)');
  const size = Kind.BYTES_PER_ELEMENT;
  const make = (n) => { const a = new Kind(new ArrayBuffer((n + 4) * size), 2 * size, n); new Uint8Array(a.buffer).fill(0xA5); return a; };
  for (let round = 0; round < 3; round++) for (let n = 0; n < 40; n++) {
    const v = [1, -1, 0x12345678, -2, 255][n % 5] + round, a = make(n), b = make(n);
    assert.strictEqual(one(a, v), a); same(a, slow(b, v), `${Kind.name} ${n}`);
    for (const i of [0, 1, n >> 1, n, n + 3]) { assert.strictEqual(two(a, v + i, i), a); same(a, slow(b, v + i, i), `${Kind.name} ${n} from ${i}`); }
    for (const [i, j] of [[0, n], [1, n - 1 >>> 0], [3, 2], [2, n + 9], [n >> 1, n >> 1], [undefined, 5], [4, undefined]]) { three(a, v - 1, i, j); same(a, slow(b, v - 1, i, j), `${Kind.name} ${n} from ${i} to ${j}`); }
    zero(a, n >> 1); slow(b, 0); slow(b, 7, n >> 1); slow(b, 200, 1, n >> 1); same(a, b, `${Kind.name} ${n} of constants`);
  }
  // numbers of other kinds, and ends counted from the back
  for (const v of [0.5, -0, 1e10, 2 ** 31, 2 ** 53, -(2 ** 40), NaN, Infinity, '3', true, null, undefined, { valueOf: () => 4 }]) for (const [i, j] of [[undefined, undefined], [-3, undefined], [1, -1], [-1e9, 1e9], [0.9, 5.9], ['2', '4'], [NaN, Infinity]]) {
    const a = make(9), b = make(9);
    three(a, v, i, j); same(a, slow(b, v, i, j), `${Kind.name} ${String(v)} from ${i} to ${j}`);
  }
}
// what is no plain typed array, by code that has seen plain ones
const fill = (a, v, i, j) => a.fill(v, i, j);
for (let i = 0; i < 500; i++) fill(new Uint8Array(8), i, 1, 6);
const tell = (f) => { try { return String(f()); } catch (e) { return e.name; } };
const gone = new Uint8Array(8), growing = new ArrayBuffer(8, { maxByteLength: 16 }), tracking = new Uint8Array(growing), fixed = new Uint8Array(growing, 2, 4);
structuredClone(gone.buffer, { transfer: [gone.buffer] });
for (let i = 0; i < 200; i++) {
  assert.strictEqual(tell(() => fill(gone, 1, 0, 3)), 'TypeError');
  assert.strictEqual(tell(() => fill(new BigInt64Array(2), 1, 0, 1)), 'TypeError');
  assert.strictEqual(tell(() => fill(new BigInt64Array(2), 3n, 0, 1)), '3,0');
  assert.strictEqual(tell(() => fill([1, 2, 3], 9, 1, 2)), '1,9,3');
  assert.strictEqual(tell(() => fill({ fill: () => 'own' }, 9, 1, 2)), 'own');
  growing.resize(8); fill(tracking, 5, 0, 20); growing.resize(12);
  assert.strictEqual(tell(() => fill(tracking, 6, 10, 20)), '5,5,5,5,5,5,5,5,0,0,6,6');
  fill(fixed, 7, 0, 9);
  assert.strictEqual(tracking.join(), '5,5,7,7,7,7,5,5,0,0,6,6');
  growing.resize(4);
  assert.strictEqual(tell(() => fill(fixed, 7, 0, 9)), 'TypeError');
  assert.strictEqual(tracking.join(), '5,5,7,7');
  growing.resize(8);
}
// shared memory, and a Buffer, whose own fill comes first
const shared = new Uint8Array(new SharedArrayBuffer(5));
for (let i = 0; i < 100; i++) { fill(shared, i, 1, 4); assert.strictEqual(shared.join(), `0,${i},${i},${i},0`); assert.strictEqual(fill(Buffer.alloc(3), 'a', 0, 3).toString(), 'aaa'); }
// an object whose valueOf takes the buffer away
for (let i = 0; i < 100; i++) {
  const a = new Uint8Array(6);
  assert.strictEqual(tell(() => fill(a, { valueOf() { structuredClone(a.buffer, { transfer: [a.buffer] }); return 1; } }, 0, 6)), 'TypeError');
}
// one replaced by the program
const own = Object.getPrototypeOf(Uint8Array.prototype).fill;
Object.getPrototypeOf(Uint8Array.prototype).fill = function (v) { return 'replaced ' + v; };
assert.strictEqual(fill(new Uint8Array(3), 8, 0, 1), 'replaced 8');
Object.getPrototypeOf(Uint8Array.prototype).fill = own;
assert.strictEqual(fill(new Uint8Array(3), 8, 0, 1).join(), '8,0,0');
assert.ok(checked > 5000);
console.log('ok');
