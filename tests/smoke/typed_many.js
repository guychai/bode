// What typed arrays and Buffer do with many elements at once, against the same thing done one element at a time.
// (Node 26 does not find all numbers in a Float16Array, so it fails here.)
const assert = require('assert');
const kinds = [Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float16Array, Float32Array, Float64Array];
const values = [0, -0, 1, -1, 2.5, 127, 128, -129, 255, 256, 65535, 65536, 2 ** 31, 2 ** 32, 1e300, Infinity, NaN];
const lengths = [0, 1, 2, 3, 15, 16, 31, 32, 33, 63, 64, 65, 200];
const same = (a, b, what) => { assert.strictEqual(a.length, b.length, what); for (let i = 0; i < a.length; i++) assert(Object.is(a[i], b[i]), `${what} at ${i}: ${a[i]}, not ${b[i]}`); };
let seed = 7;
const random = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
const make = (K, n) => { const a = new K(new ArrayBuffer(n * K.BYTES_PER_ELEMENT + 16), 8, n); for (let i = 0; i < n; i++) a[i] = random(3) ? random(5) : values[random(values.length)]; return a; };

for (const K of kinds) for (const n of lengths) {
  const a = make(K, n), list = Array.from(a), what = `${K.name} ${n}`;
  same(a.toReversed(), list.toReversed(), what + ' toReversed');
  same(a.slice().reverse(), list.toReversed(), what + ' reverse');
  for (const v of [...values, list[n >> 1], '1', undefined, null, 1n]) {
    for (const at of [0, 1, n >> 1, -3]) {
      assert.strictEqual(a.includes(v, at), list.includes(v, at), `${what} includes ${String(v)}`);
      assert.strictEqual(a.indexOf(v, at), list.indexOf(v, at), `${what} indexOf ${String(v)}`);
      assert.strictEqual(a.lastIndexOf(v, at), list.lastIndexOf(v, at), `${what} lastIndexOf ${String(v)}`);
    }
    if (typeof v === 'bigint') continue;
    const one = new K(1); one[0] = v;
    const f = a.slice().fill(v, 1, n - 1);
    same(f, list.map((x, i) => i >= 1 && i < n - 1 ? one[0] : x), `${what} fill ${String(v)}`);
  }
  for (const L of kinds) {
    const slow = new L(n); for (let i = 0; i < n; i++) slow[i] = list[i];
    same(new L(a), slow, `${what} as ${L.name}`);
    // the two lie over each other
    const both = new ArrayBuffer(n * 8 + 8), from = new K(both, 0, n), to = new L(both, 8, n); from.set(a); to.set(from);
    same(to, slow, `${what} to ${L.name} over itself`);
  }
}
for (const K of [BigInt64Array, BigUint64Array]) for (const n of lengths) {
  const a = new K(n); for (let i = 0; i < n; i++) a[i] = BigInt(random(9)) - 4n;
  const list = Array.from(a);
  for (const v of [0n, -1n, 3n, 2n ** 64n - 1n, 2n ** 64n, 1, list[n - 1]]) { assert.strictEqual(a.indexOf(v), list.indexOf(v)); assert.strictEqual(a.includes(v), list.includes(v)); }
  same(a.toReversed(), list.toReversed(), K.name);
}
for (const n of [0, 8, 64, 72, 200, 1000]) {
  const a = Buffer.from(Array.from({ length: n }, () => random(4)));
  for (const size of [2, 4, 8]) {
    const slow = Buffer.from(a); for (let i = 0; i < n; i += size) slow.subarray(i, i + size).reverse();
    same(Buffer.from(a)[`swap${size * 8}`](), slow, `swap${size * 8}`);
  }
  for (let i = 0; i < n; i += 7) {
    const b = Buffer.from(a); b[i] ^= 128;
    assert.strictEqual(Buffer.compare(a, b), -1); assert.strictEqual(Buffer.compare(b, a), 1); assert(!a.equals(b));
    assert.strictEqual(b.indexOf(b[i], i), i); assert.strictEqual(b.indexOf(b.subarray(i)), i); assert.strictEqual(b.indexOf(b.subarray(i, i + 3)), i);
  }
  assert(a.equals(Buffer.from(a)));
  assert.strictEqual(a.indexOf(9), -1);
}
// the array shrinks while the arguments are looked at
const room = new ArrayBuffer(64, { maxByteLength: 128 }), u = new Uint8Array(room);
const shrink = (n) => ({ valueOf() { room.resize(n); return 0; } });
assert.deepStrictEqual([u.includes(undefined, shrink(32)), u.includes(0, shrink(16)), u.indexOf(undefined, shrink(8)), u.indexOf(0, shrink(0))], [true, true, -1, -1]);
room.resize(64); u.fill(1, shrink(10));
assert.strictEqual(u.join(''), '1111111111');
console.log('ok');
