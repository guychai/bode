'use strict';
// Typed arrays and Buffers made in machine code: the same as those of the interpreter, whatever the arguments are and however much there is of them.
const assert = require('node:assert');
const kinds = [Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, BigInt64Array, BigUint64Array, Float16Array, Float32Array, Float64Array];
const out = [];
const tell = (a) => [a.constructor.name, a.length, a.byteOffset, a.byteLength, a.buffer.byteLength, a.buffer.constructor.name, a.buffer.resizable, Object.keys(a).length, a.join().slice(0, 60), Object.isExtensible(a)].join(' ');
const attempt = (f, ...a) => { try { return tell(f(...a)); } catch (e) { return e.name; } };

const makers = kinds.map((K) => new Function('K', 'return (n) => new K(n)')(K));
const sizes = [0, 1, 3, 8, 15, 16, 17, 63, 64, 65, 100, 128, 129, 1000, 1024, 1025, 5000, -1, 1.5, NaN, '7', undefined, null, 2 ** 40];
for (let round = 0; round < 60; round++) for (const [k, make] of makers.entries()) {
  // whole numbers most of the time, so that the machine code for them stays
  const n = round < 50 ? sizes[round % 17] : sizes[(round + k) % sizes.length];
  const line = attempt(make, n);
  if (round >= 34) out.push(line);
  // what one had must not show in the next
  if (typeof n === 'number' && n >= 0 && n <= 5000 && Number.isInteger(n)) { const a = make(n); a.fill(k === 7 || k === 8 ? 5n : 5); assert(make(n).every((x) => x == 0), `${kinds[k].name} ${n}`); }
}

const parts = kinds.map((K) => new Function('K', 'return [(a, b, e) => a.subarray(b, e), (a, b) => a.subarray(b), (a) => a.subarray()]')(K));
const ends = [0, 1, 2, 5, 9, 10, 11, 100, -1, -3, -10, -11, -2147483648, 2147483647, undefined, 1.7, NaN, '3', -0];
for (const [k, K] of kinds.entries()) {
  const buffer = new ArrayBuffer(96), whole = new K(buffer, 8, 10);
  for (let i = 0; i < 10; i++) whole[i] = k === 7 || k === 8 ? BigInt(i) : i;
  for (let round = 0; round < 40; round++) for (const b of ends) for (const e of round > 37 ? ends : [ends[(round * 7) % 14]]) {
    const line = [attempt(parts[k][0], whole, b, e), attempt(parts[k][1], whole, b), attempt(parts[k][2], whole)].join('|');
    if (round > 37 && (k + round) % 3 === 0) out.push(line);
  }
  const some = parts[k][0](whole, 2, 5);
  some[0] = k === 7 || k === 8 ? 77n : 77;
  assert(some.buffer === buffer && whole[2] == 77 && some.length === 3);
}
// what is no ordinary one
{
  const part = (a, b, e) => a.subarray(b, e);
  const u = new Uint8Array(16).map((_, i) => i);
  for (let i = 0; i < 300; i++) part(u, i % 16, 12);
  class Mine extends Uint8Array {}
  const more = new Uint8Array(8); more.name = 'x';
  const wide = new ArrayBuffer(8, { maxByteLength: 32 }), follows = new Uint8Array(wide), fixed = new Uint8Array(wide, 2, 4);
  const gone = new Uint8Array(8);
  const shared = new Uint8Array(new SharedArrayBuffer(8));
  structuredClone(gone.buffer, { transfer: [gone.buffer] });
  const show = () => { for (const a of [new Mine(9), more, follows, fixed, gone, shared, Buffer.alloc(10, 'some bytes'), new Uint8ClampedArray(4), [1, 2]]) out.push(attempt(part, a, 1, 4) + ' ' + attempt(part, a, -2)); };
  show();
  wide.resize(3); show();
  wide.resize(20); show();
  Uint8Array.prototype.constructor = Mine; show(); out.push(tell(part(u, 1, 3)));
  Uint8Array.prototype.constructor = Uint8Array; show(); out.push(tell(part(u, 1, 3)));
  Object.defineProperty(Uint8Array, Symbol.species, { value: Mine, configurable: true }); out.push(tell(part(u, 1, 3)));
  delete Uint8Array[Symbol.species]; out.push(tell(part(u, 1, 3)));
}
// Buffers
const show = (b) => `${b.constructor.name} ${b.length} ${b.toString('hex').slice(0, 40)} ${b instanceof Uint8Array}`;
for (let i = 0; i < 400; i++) {
  const n = (i * 13) % 1100, a = Buffer.alloc(n), u = Buffer.allocUnsafe(n % 90), f = Buffer.from('text ' + i), s = f.subarray(1, -1), t = f.slice(i % 5);
  assert(a.every((x) => x === 0) && u.length === n % 90 && s.buffer === f.buffer && t.length === f.length - i % 5);
  a.fill(1); u.fill(2);
  assert.strictEqual(f.toString(), 'text ' + i);
  assert.strictEqual(s.toString(), ('text ' + i).slice(1, -1));
  if (i % 40 === 0) out.push(show(a), show(s), show(t), show(Buffer.alloc(3, 'ab')));
}
for (const n of [-1, 1.5, '3', undefined, 2 ** 53]) for (const f of [Buffer.alloc, Buffer.allocUnsafe]) { try { out.push(f(n).length); } catch (e) { out.push(e.code); } }
// many at once, and again and again
{
  const kept = [];
  let sum = 0;
  for (let i = 0; i < 60000; i++) { const a = new Uint8Array(24); a[i % 24] = i; if (i % 20 === 0) kept.push(a.subarray(i % 24)); sum += a[i % 24]; }
  for (const [k, a] of kept.entries()) assert.strictEqual(a[0], (k * 20) & 255);
  out.push(sum);
}
// (made with Node: it prints the same)
const hash = require('node:crypto').createHash('sha256').update(out.join('\n')).digest('hex').slice(0, 16);
if (hash !== '48887ae91353e254') { console.log(out.join('\n')); throw new Error(`other results: ${hash}`); }
console.log('ok');
