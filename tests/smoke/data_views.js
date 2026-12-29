// DataView in hot loops, where machine code reads and writes the bytes itself, against a DataView of our own that goes byte by byte.
// Flags that this needs are set by the program itself: see the end.
'use strict';
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');

const KINDS = { Int8: 1, Uint8: 1, Int16: 2, Uint16: 2, Int32: 4, Uint32: 4, Float16: 2, Float32: 4, Float64: 8, BigInt64: 8, BigUint64: 8 };
const TYPED = { Float16: Float16Array, Float32: Float32Array, Float64: Float64Array, BigInt64: BigInt64Array, BigUint64: BigUint64Array, Int8: Int8Array, Uint8: Uint8Array, Int16: Int16Array, Uint16: Uint16Array, Int32: Int32Array, Uint32: Uint32Array };
const N = 1200;
const fail = (f) => { try { return ['fine', f()]; } catch (e) { return [e.name, e.message]; } };
const OUT = 'Offset is outside the bounds of the DataView';

/** What the bytes say, by a typed array over a copy in the CPU's order (which is little on all machines that bode runs on). */
function look(kind, bytes, at, little) {
  const part = Array.from(bytes.subarray(at, at + KINDS[kind]));
  return new TYPED[kind](Uint8Array.from(little ? part : part.reverse()).buffer)[0];
}
function put(kind, bytes, at, value, little) {
  const part = Array.from(new Uint8Array(TYPED[kind].of(value).buffer));
  bytes.set(little ? part : part.reverse(), at);
}
const same = (a, b, what) => { if (!Object.is(a, b)) assert.fail(`${what}: ${String(a)} is not ${String(b)}`); };

let seed = 1;
const random = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 8) % n; };
const VALUES = [0, -0, 1, -1, 127, 128, 255, 256, 32768, 65535, 65536, 2147483647, 2147483648, 4294967295, 4294967296, -2147483649, 0.5, -1.5, 1e10, 2 ** 53, 1e300, 5e-324, Infinity, -Infinity, NaN, 3.4028235677973366e38];

for (const kind of Object.keys(KINDS)) {
  const size = KINDS[kind], big = kind.startsWith('Big');
  // code of its own for each kind and way to give the order
  const make = (body) => new Function('v', 'at', 'x', 'order', body);
  const reads = {
    'get, absent': [make(`return v.get${kind}(at)`), () => false],
    'get, true': [make(`return v.get${kind}(at, true)`), () => true],
    'get, false': [make(`return v.get${kind}(at, false)`), () => false],
    'get, asked': [make(`return v.get${kind}(at, order)`), (o) => !!o],
    'get, undefined': [make(`return v.get${kind}(at, undefined)`), () => false],
    'get, 1': [make(`return v.get${kind}(at, 1)`), () => true],
  };
  const writes = {
    'set, absent': [make(`return v.set${kind}(at, x)`), () => false],
    'set, true': [make(`return v.set${kind}(at, x, true)`), () => true],
    'set, asked': [make(`return v.set${kind}(at, x, order)`), (o) => !!o],
  };
  const bytes = new Uint8Array(64), view = new DataView(bytes.buffer, 3, 40), model = new Uint8Array(64);
  for (let i = 0; i < 64; i++) bytes[i] = model[i] = random(256);
  for (const [name, [f, little]] of Object.entries(reads)) {
    for (let i = 0; i < N; i++) {
      const at = i % (41 - size), order = i % 3 === 0;
      if (i % 7 === 0) bytes[3 + at] = model[3 + at] = random(256);
      same(f(view, at, 0, order), look(kind, model, 3 + at, little(order)), `${kind} ${name} at ${at}`);
    }
    // other values for the order, once the code is made
    for (const order of [0, 1, '', 'x', null, undefined, {}, NaN, Symbol.iterator, 0n]) same(f(view, 5, 0, order), look(kind, model, 8, little(order)), `${kind} ${name} ${typeof order}`);
  }
  for (const [name, [f, little]] of Object.entries(writes)) {
    for (let i = 0; i < N; i++) {
      const at = i % (41 - size), order = i % 3 === 0, x = big ? BigInt(random(1000) - 500) * 0x123456789n : VALUES[random(VALUES.length)];
      same(f(view, at, x, order), undefined, `${kind} ${name}`);
      put(kind, model, 3 + at, x, little(order));
      // (which NaN is written is nobody's business)
      if (x !== x) { const s = new Uint8Array(bytes.buffer, 3 + at, size); same(look(kind, bytes, 3 + at, little(order)), kind.startsWith('Float') ? NaN : 0, 'NaN'); model.set(s, 3 + at); }
      if (i % 50 === 0 || i > N - 40) assert.deepStrictEqual(bytes, model, `${kind} ${name} ${x} at ${at}`);
    }
    if (!big) { f(view, 4, '7.5', true); put(kind, model, 7, 7.5, little(true)); f(view, 4 + size, true, true); put(kind, model, 7 + size, 1, little(true)); }
    f(view, 0, big ? 1n : null, 'yes'); put(kind, model, 3, big ? 1n : 0, little('yes'));
    assert.deepStrictEqual(bytes, model, `${kind} ${name}, other values`);
  }

  // offsets, in code that has only seen good ones, and then again and again
  const get = make(`return v.get${kind}(at, true)`), set = make(`return v.set${kind}(at, x, true)`), one = big ? 1n : 1;
  for (let i = 0; i < N; i++) { get(view, i % 8); set(view, i % 8, one); }
  bytes.fill(0);
  set(view, 40 - size, one);
  for (let round = 0; round < 6; round++) {
    same(get(view, 40 - size), one, `${kind}, the last one`);
    const kept = bytes.slice();
    for (const at of [41 - size, 40, 41, 1000, -1, -size, -0.99999 - 1, 2 ** 31 - 1, 2 ** 31, 2 ** 32 - 1, 2 ** 32, 2 ** 53 - 1, -(2 ** 31), -(2 ** 32), 2 ** 53, Infinity, -Infinity]) {
      if (at >= 0 && at + size <= 40) continue;
      assert.deepStrictEqual(fail(() => get(view, at)), ['RangeError', OUT], `get${kind} at ${at}`);
      assert.deepStrictEqual(fail(() => set(view, at, one)), ['RangeError', OUT], `set${kind} at ${at}`);
    }
    assert.deepStrictEqual(bytes, kept);
    set(view, 0, one); set(view, 1 * size, big ? 2n : 2);
    for (const at of [undefined, NaN, null, 0.9, -0.9, -0, '0', false, [], ' ']) same(get(view, at), one, `get${kind} at ${String(at)}`);
    for (const at of [size, size + 0.7, String(size), { valueOf: () => size }]) same(get(view, at), big ? 2n : 2, `get${kind} at ${String(at)}`);
    for (const at of [undefined, NaN, null, 0.9, -0.9, '0']) { set(view, at, big ? 9n : 9); same(get(view, 0), big ? 9n : 9, `set${kind} at ${String(at)}`); set(view, 0, one); }
    same(view[`get${kind}`](), look(kind, bytes, 3, false), 'no offset');
    assert.strictEqual(fail(() => get(view, Symbol('s')))[0], 'TypeError');
    assert.strictEqual(fail(() => get(view, 1n))[0], 'TypeError');
    set(view, size, big ? 0n : 0); set(view, 40 - size, one);
  }
  for (const wrong of [bytes, {}, null, new Uint8Array(8), bytes.buffer]) assert.strictEqual(fail(() => DataView.prototype[`get${kind}`].call(wrong, 0))[0], 'TypeError');
}

// constant offsets, and one view after another in the same code
const header = (v) => [v.getUint8(0), v.getUint16(1), v.getUint32(3, true), v.getInt8(7), v.getFloat64(8)];
const views = [0, 1, 5].map((at) => { const v = new DataView(new ArrayBuffer(30), at, 16); v.setUint32(3, 4000000000 + at, true); v.setInt8(7, -at); v.setFloat64(8, at / 3); v.setUint16(1, 513); return v; });
for (let i = 0; i < N; i++) { const at = [0, 1, 5][i % 3]; assert.deepStrictEqual(header(views[i % 3]), [0, 513, 4000000000 + at, at ? -at : 0, at / 3]); }
for (let i = 0; i < 5; i++) for (const n of [0, 1, 2, 7, 8, 15]) assert.deepStrictEqual(fail(() => header(new DataView(new ArrayBuffer(n)))), ['RangeError', OUT]);

// NaNs of all kinds are read as the one: some of them look like references in the engine
const nans = new DataView(new ArrayBuffer(8));
const nan64 = (hi, lo, le) => { nans.setUint32(le ? 4 : 0, hi, le); nans.setUint32(le ? 0 : 4, lo, le); const x = nans.getFloat64(0, le), list = [x, { x }]; return [typeof x, x !== x, list[1].x !== list[0]].join(); };
for (let i = 0; i < 65536; i++) { const hi = 0x7ff00000 + (i & 15) * 0x10000 + (i >>> 4) + (i & 1 ? 0x80000000 : 0); same(nan64(hi, i | 1, i % 3 === 0), 'number,true,true', hi.toString(16)); }
const nan32 = (bits, le) => { nans.setUint32(0, bits, le); const x = nans.getFloat32(0, le); return typeof x + (x !== x) + [x].length; };
for (let i = 1; i < 4000; i++) same(nan32((i & 1 ? 0xff800000 : 0x7f800000) + i * 7, i % 3 === 0), 'numbertrue1', 'single');

// a buffer that changes its length, between two reads of the same loop too
function sum(v, n, change) { let r = 0; for (let i = 0; i < n; i++) { r += v.getUint8(i & 7) + v.getInt32(4, true); if (i === n >> 1) change?.(); r += v.getUint8(0); } return r; }
for (const tracks of [true, false]) {
  for (let round = 0; round < 8; round++) {
    const b = new ArrayBuffer(16, { maxByteLength: 4096 }), v = tracks ? new DataView(b, 4) : new DataView(b, 4, 12);
    new Uint8Array(b).fill(1);
    const good = 2 * N + N * 0x01010101;
    assert.strictEqual(sum(v, N), good);
    assert.strictEqual(sum(v, N, () => b.resize(4096)), good);
    assert.strictEqual(v.byteLength, tracks ? 4092 : 12);
    if (tracks) { v.setUint8(4091, 7); assert.strictEqual(v.getUint8(4091), 7); }
    assert.deepStrictEqual(fail(() => v.getUint8(4092)), ['RangeError', OUT]);
    b.resize(16);
    assert.deepStrictEqual(fail(() => v.getUint8(12)), ['RangeError', OUT]);
    assert.deepStrictEqual(fail(() => sum(v, N, () => b.resize(10))), tracks ? ['RangeError', OUT] : ['TypeError', fail(() => v.getUint8(0))[1]]);
    b.resize(3);
    assert.strictEqual(fail(() => v.getUint8(0))[0], 'TypeError');
    assert.strictEqual(fail(() => v.setUint8(0, 1))[0], 'TypeError');
    b.resize(16);
    new Uint8Array(b).fill(1);
    assert.strictEqual(sum(v, N), good);
  }
}

// a buffer that goes away
for (let round = 0; round < 8; round++) {
  const b = new ArrayBuffer(16), v = new DataView(b);
  assert.strictEqual(sum(v, N), 0);
  const said = fail(() => sum(v, N, () => structuredClone(b, { transfer: [b] })));
  assert.deepStrictEqual(said, ['TypeError', 'Cannot perform DataView.prototype.getUint8 on a detached ArrayBuffer'].map((x, i) => (i ? said[1] : x)));
  assert.match(said[1], /^Cannot perform DataView\.prototype\.getUint8 on a detached/);
  const c = new ArrayBuffer(16), w = new DataView(c), set = (x) => w.setUint32(0, x);
  for (let i = 0; i < N; i++) set(i);
  assert.strictEqual(fail(() => set({ valueOf() { c.transfer(); return 1; } }))[0], 'TypeError');
  assert.strictEqual(fail(() => set(1))[0], 'TypeError');
}

// what is converted, and when
const order = [];
const told = (name, x) => ({ valueOf() { order.push(name); return x; } });
const at = new DataView(new ArrayBuffer(8)), write = (a, x, le) => at.setInt16(a, x, le), read = (a, le) => at.getInt16(a, le);
for (let i = 0; i < N; i++) { write(i % 7, i, i % 2 === 0); same(read(i % 7, i % 2 === 0), i, 'order'); }
write(told('offset', 2), told('value', -300), told('little', false));
assert.strictEqual(read(told('offset again', 2), told('little', false)), -300);
assert.strictEqual(fail(() => write(told('far', 7), told('value first', 1)))[0], 'RangeError');
assert.strictEqual(fail(() => write(told('negative', -1), told('never', 1)))[0], 'RangeError');
assert.deepStrictEqual(order, ['offset', 'value', 'offset again', 'far', 'value first', 'negative']);

// shared memory, also when it grows
const shared = new SharedArrayBuffer(16, { maxByteLength: 64 });
for (const v of [new DataView(new SharedArrayBuffer(16)), new DataView(shared), new DataView(shared, 8, 8)]) {
  const f = (a, x) => { v.setInt32(a, x); return v.getInt32(a); };
  for (let i = 0; i < N; i++) same(f(i % 5, i - 600), i - 600, 'shared');
  assert.deepStrictEqual(fail(() => f(v.byteLength - 3, 1)), ['RangeError', OUT]);
  if (v.byteLength === 16 && v.buffer === shared) { shared.grow(64); same(f(60, 5), 5, 'grown'); }
}

// a method that is somebody else's now, and what a view says of itself
const plain = new DataView(new ArrayBuffer(24), 4, 12), says = (v) => v.byteOffset + v.byteLength + v.buffer.byteLength;
for (let i = 0; i < N; i++) same(says(plain), 40, 'says');
same(says({ byteOffset: 1, byteLength: 2, buffer: { byteLength: 3 } }), 6, 'says');
const first = (v) => v.getUint8(0);
for (let i = 0; i < N; i++) same(first(plain), 0, 'first');
const was = DataView.prototype.getUint8;
DataView.prototype.getUint8 = () => 'mine';
same(first(plain), 'mine', 'mine');
DataView.prototype.getUint8 = was;
same(first(plain), 0, 'first');
class Odd extends DataView { getUint8(i) { return super.getUint8(i) + 1; } }
same(first(new Odd(plain.buffer)), 1, 'odd');

// +x of what is no number
const plus = (x) => +x;
const turned = [[true, 1], [false, 0], [undefined, NaN], [null, 0], ['12', 12], [3, 3], [new Date(5), 5]];
for (const [x, y] of turned) { const f = new Function('x', 'return +x'); for (let i = 0; i < N; i++) same(f(x), y, 'plus'); for (const [a, b] of turned) same(f(a), b, 'plus, another'); for (const odd of [1n, Symbol('s')]) assert.strictEqual(fail(() => f(odd))[0], 'TypeError'); }
for (let i = 0; i < N; i++) { const [x, y] = turned[i % turned.length]; same(plus(x), y, 'plus, all'); }
let carries = 0;
for (let i = 0; i < 100000; i++) carries += +((i >>> 0) < (50000 >>> 0)) + +(i === 7);
assert.strictEqual(carries, 50001);
let asked = 0;
const thing = { valueOf() { asked++; return 2; } };
for (let i = 0; i < N; i++) same(+thing, 2, 'object');
assert.strictEqual(asked, N);

// immutable buffers need a flag
if (ArrayBuffer.prototype.transferToImmutable === undefined && !process.env.DATA_VIEWS_INNER) {
  const r = spawnSync(process.execPath, ['--js-immutable-arraybuffer', __filename], { env: { ...process.env, DATA_VIEWS_INNER: '1' }, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
} else if (ArrayBuffer.prototype.transferToImmutable) {
  const b = new ArrayBuffer(8);
  new DataView(b).setInt16(2, 77);
  const v = new DataView(b.transferToImmutable()), other = new DataView(new ArrayBuffer(8));
  const get = (x) => x.getInt16(2), set = (x) => x.setInt16(2, 5);
  for (let i = 0; i < N; i++) { same(get(other), i ? 5 : 0, 'other'); set(other); }
  for (let i = 0; i < N; i++) same(get(v), 77, 'immutable');
  let never = 0;
  for (let i = 0; i < 20; i++) { assert.strictEqual(fail(() => set(v))[0], 'TypeError'); assert.strictEqual(fail(() => v.setInt16({ valueOf() { never++; } }, 1))[0], 'TypeError'); }
  same(never, 0, 'the buffer is looked at first'); same(get(v), 77, 'immutable');
}
console.log('ok');

// BigInts of all sizes, there and back, in loops of their own
{
  const view = new DataView(new ArrayBuffer(24), 3), most = 2n ** 64n;
  const kept = [0n, 1n, -1n, 255n, 2n ** 31n, 2n ** 32n - 1n, 2n ** 62n, 2n ** 63n - 1n, -(2n ** 63n), 2n ** 63n, 2n ** 64n - 1n, 2n ** 64n + 5n, -(2n ** 70n) - 3n, 0x0102030405060708n];
  const there = (v, i, x, le) => { v.setBigInt64(i, x, le); return v.getBigInt64(i, le); };
  const plain = (v, i, x) => { v.setBigUint64(i, x); return v.getBigUint64(i); };
  const small = (v, i, x) => { v.setBigUint64(i, x, true); return v.getBigUint64(i, true); };
  for (let i = 0; i < 6000; i++) {
    const x = i < 3000 ? BigInt(i * 1234567) - 99n : kept[i % kept.length], at = i % 14;
    assert.strictEqual(there(view, at, x, i % 3 === 0), BigInt.asIntN(64, x));
    assert.strictEqual(view.getUint8(at + (i % 3 === 0 ? 0 : 7)), Number(BigInt.asUintN(8, x)));
    assert.strictEqual(plain(view, at, x), BigInt.asUintN(64, x));
    assert.strictEqual(small(view, at, x), ((x % most) + most) % most);
  }
  for (const f of [() => there(view, 14, 1n), () => plain(view, -1, 1n), () => small(view, 2 ** 31, 1n)]) assert.throws(f, RangeError);
  for (const x of [1, undefined, null, 1.5, Symbol()]) assert.throws(() => there(view, 0, x), TypeError);
  assert.strictEqual(there(view, 0, true), 1n);
  assert.strictEqual(plain(view, 0, '77'), 77n);
}
