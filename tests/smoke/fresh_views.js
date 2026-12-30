'use strict';
// Typed arrays that machine code has just made and hands on at once, BigInts made of numbers, and the tag of typed arrays: each in a loop that gets hot, with rare cases late in it.
const assert = require('assert');
const KINDS = [Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float16Array, Float32Array, Float64Array, BigInt64Array, BigUint64Array];
const sum = (a) => { let s = a.length; for (const x of a) s = (Math.imul(s, 31) + Number(x)) | 0; return s; };
const plain = (K, list) => { const a = new K(list.length); for (let i = 0; i < list.length; i++) a[i] = list[i]; return a; };

for (const K of KINDS) {
  const of = (n) => K.name.startsWith('Big') ? BigInt(n) : n;
  const src = new K(16), dst = new K(16);
  for (let i = 0; i < 16; i++) src[i] = of(i * 3 + 1);
  // a part of a part, a copy of a part, parts filled and set
  for (let i = 0; i < 600; i++) {
    const a = i % 9, b = a + i % 5;
    const list = Array.from({ length: 16 }, (_, k) => of(k * 3 + 1));
    const part = src.subarray(a).subarray(1, b);
    assert.strictEqual(part.byteOffset, (a + 1) * K.BYTES_PER_ELEMENT);
    assert.strictEqual(sum(part), sum(plain(K, list.slice(a).slice(1, b))));
    const copy = src.subarray(a, b).slice(1);
    assert.strictEqual(sum(copy), sum(plain(K, list.slice(a, b).slice(1))));
    assert.notStrictEqual(copy.buffer, src.buffer);
    dst.fill(of(0));
    dst.set(src.subarray(a, b), 2);
    dst.subarray(12).fill(of(7));
    const want = new Array(16).fill(of(0));
    for (let k = a; k < b; k++) want[2 + k - a] = list[k];
    for (let k = 12; k < 16; k++) want[k] = of(7);
    assert.strictEqual(sum(dst), sum(plain(K, want)));
    assert.strictEqual(new K(4).fill(of(2)).subarray(1).length, 3);
    if (i > 580) assert.throws(() => dst.set(src.subarray(a), 14 - a + 3), { name: 'RangeError', message: 'offset is out of bounds' });
  }
  const other = K.name.startsWith('Big') ? new Uint8Array(4) : new BigInt64Array(4);
  const mix = (s) => dst.set(s.subarray(1));
  for (let i = 0; i < 600; i++) mix(src);
  assert.throws(() => mix(other), TypeError);
}

// views on the buffers of other views, asked for at once
{
  const again = (a) => new DataView(a.buffer, a.byteOffset, a.byteLength);
  const bytes = (v) => new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  const whole = (n) => new DataView(new Uint8Array(n).buffer);
  const a = new Uint8Array([1, 2, 3, 4]), part = new Uint16Array(new ArrayBuffer(16), 4, 3), shared = new Uint8Array(new SharedArrayBuffer(8), 1, 4), tracking = new Uint8Array(new ArrayBuffer(8, { maxByteLength: 16 }), 2);
  for (let i = 0; i < 3000; i++) {
    const x = i < 1500 ? a : [a, part, shared, tracking, Buffer.from('abcdef')][i % 5];
    const v = again(x), b = bytes(v);
    assert.strictEqual(`${v.byteOffset} ${v.byteLength} ${b.length} ${v.buffer === x.buffer} ${b.buffer === x.buffer}`, `${x.byteOffset} ${x.byteLength} ${x.byteLength} true true`);
    if (x === a) assert.strictEqual(v.getUint8(3) + b[0], 5);
    assert.strictEqual(whole(i & 63).byteLength, i & 63);
  }
  tracking.buffer.resize(1);
  assert.strictEqual(tracking.byteLength, 0);
  assert.strictEqual(again(tracking).byteLength, 0);
  const gone = new Uint8Array(4);
  gone.buffer.transfer();
  assert.throws(() => again(gone), { name: 'TypeError' });
}

// BigInt(number)
{
  const make = (x) => BigInt(x);
  let n = 0n;
  for (let i = -3000; i < 3000; i++) n += make(i);
  assert.strictEqual(n, -3000n);
  for (let i = 0; i < 3000; i++) assert.strictEqual(make(i * 2 ** 40), BigInt(i) << 40n);
  const cases = [[-0, 0n], [2 ** 31, 2147483648n], [-(2 ** 31), -2147483648n], [2 ** 32 - 1, 4294967295n], [Number.MAX_SAFE_INTEGER, 9007199254740991n], [2 ** 62, 1n << 62n],
    [2 ** 63, 1n << 63n], [-(2 ** 63), -(1n << 63n)], [2 ** 64, 1n << 64n], [1e30, 1000000000000000019884624838656n], ['12', 12n], [true, 1n], [7n, 7n]];
  for (let k = 0; k < 300; k++) for (const [x, want] of cases) assert.strictEqual(make(x), want);
  for (const x of [0.5, NaN, Infinity, -Infinity, 1.5e-300]) {
    assert.throws(() => make(x), { name: 'RangeError', message: `The number ${x} cannot be converted to a BigInt because it is not an integer` });
  }
  assert.throws(() => make(undefined), TypeError);
}

// the tag
{
  const tag = (a) => a[Symbol.toStringTag];
  const list = KINDS.map((K) => new K(1));
  for (let i = 0; i < 6000; i++) { const K = i < 3000 ? 1 : i % KINDS.length; assert.strictEqual(tag(list[K]), KINDS[K].name); }
  const odd = Object.setPrototypeOf(new Int8Array(1), Uint8Array.prototype);
  for (let i = 0; i < 1000; i++) { assert.strictEqual(tag(odd), 'Int8Array'); assert.strictEqual(tag(list[1]), 'Uint8Array'); }
  assert.strictEqual(tag(Object.create(Uint8Array.prototype)), undefined);
  assert.strictEqual(tag(Buffer.alloc(1)), 'Uint8Array');
  Object.defineProperty(list[1], Symbol.toStringTag, { value: 'own' });
  assert.strictEqual(tag(list[1]), 'own');
  const proto = Object.getPrototypeOf(Uint8Array.prototype);
  const was = Object.getOwnPropertyDescriptor(proto, Symbol.toStringTag);
  Object.defineProperty(proto, Symbol.toStringTag, { get() { return 'changed'; }, configurable: true });
  assert.strictEqual(tag(list[5]), 'changed');
  Object.defineProperty(proto, Symbol.toStringTag, was);
  assert.strictEqual(tag(list[5]), 'Int32Array');
}
console.log('ok');
