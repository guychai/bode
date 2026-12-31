'use strict';
// Methods of typed arrays called through `Function.prototype.call`, bytes looked for, and Buffers over ArrayBuffers, in loops that are machine code soon
const { createHash } = require('node:crypto');
const proto = Object.getPrototypeOf(Uint8Array.prototype), { fill, set, slice, subarray, indexOf } = proto;
const say = (name, list) => console.log(name, list.length, createHash('sha1').update(list.join()).digest('hex').slice(0, 16));
const tried = (f) => { try { return f(); } catch (e) { return `${e.name} ${e.code} ${e.message}`; } };

// where a byte is: all sizes and places, with others of it behind, at every alignment
{
  const out = [], room = Buffer.alloc(200, 1);
  for (let round = 0; round < 3; round++) {
    for (let size = 0; size < 70; size++) {
      const b = room.subarray(round * 5 + size % 16, round * 5 + size % 16 + size);
      out.push(b.indexOf(9), b.lastIndexOf(9), b.includes(9));
      for (let at = 0; at < size; at++) {
        b[at] = 200;
        out.push(b.indexOf(200), b.indexOf(-56), b.indexOf(200, 3), b.indexOf(200, -5), b.lastIndexOf(200), b.includes(200, at), b.includes(200, at + 1), b.indexOf(200, 0, at));
        if (at + 2 < size) { b[at + 2] = 200; out.push(b.indexOf(200), b.lastIndexOf(200), b.indexOf(200, at + 1)); b[at + 2] = 1; }
        b[at] = 1;
      }
      // what is around the view is not in it
      room.fill(77, 0, b.byteOffset - room.byteOffset);
      room.fill(77, b.byteOffset - room.byteOffset + size);
      out.push(b.indexOf(77), b.indexOf('M'), b.lastIndexOf('M'), b.includes('M'));
      fill.call(room, 1);
    }
  }
  say('bytes', out);
  const text = Buffer.from('a line\nanother one\nä\n'), found = [];
  for (let i = 0; i < 3000; i++) for (const c of ['\n', 'ä', 'e', '', 'one', '\u0100']) found.push(text.indexOf(c), text.lastIndexOf(c), text.includes(c), text.indexOf(c, 8), text.indexOf(c, 'latin1'));
  say('characters', found);
}
// a length that lies, other kinds of `this`
{
  const lies = Buffer.from([1, 2, 3, 3]);
  Object.defineProperty(lies, 'length', { value: 2 });
  const f = (b, v) => tried(() => [Buffer.prototype.indexOf.call(b, v), Buffer.prototype.lastIndexOf.call(b, v)].join());
  for (let i = 0; i < 2000; i++) { f(lies, 3); f(new Uint8Array([4, 3]), 3); }
  console.log(f(lies, 3), f(lies, 1), f(new Uint8Array([4, 3]), 3), f(Buffer.alloc(0), 0), f(Buffer.from([255, 0]), NaN), f(Buffer.from([255, 0]), -1), f({}, 1), f(Buffer.alloc(2), true));
}
// fill, set, slice and subarray
for (const Kind of [Uint8Array, Int8Array, Uint8ClampedArray, Uint16Array, Int32Array, Float32Array, Float64Array]) {
  const out = [], a = new Kind(40), from = new Kind(7);
  const f = (v, i, j) => { const r = fill.call(a, v, i, j); return r === a ? a.join('') : 'other'; };
  const s = (i, j) => { const p = subarray.call(a, i, j), q = slice.call(a, i, j); return `${p.length} ${p.byteOffset} ${q.length} ${q.join('')} ${p.buffer === a.buffer} ${q.buffer === a.buffer}`; };
  const t = (at) => { from.fill(at % 9); return set.call(from.length > at ? from : a, from, at % 33) === undefined && a.join(''); };
  for (let i = 0; i < 1500; i++) out.push(f(i % 7, i % 45 - 3, i % 50 - 5), f(3), f(i % 3, i % 40), s(i % 43 - 2, i % 47), s(i % 40), s(), tried(() => t(i % 50)));
  say(Kind.name, out);
}
{
  // others than before: values, receivers, what the function is
  const a = Buffer.alloc(20), f = (x, ...rest) => fill.call(x, ...rest), g = (x, v, i, j) => fill.call(x, v, i, j), h = (m, x, v) => m.call(x, v);
  for (let i = 0; i < 3000; i++) { f(a, i, 1, 5); g(a, i, i % 20, 20); h(fill, a, i); }
  const order = [], thing = (name, v) => ({ valueOf() { order.push(name); return v; } });
  g(a, thing('value', 258), thing('from', 2), thing('to', 5));
  const gone = new Uint8Array(8);
  structuredClone(gone.buffer, { transfer: [gone.buffer] });
  console.log(a.toString('hex'), order.join(), tried(() => g(gone, 1, 0, 1)), tried(() => g({}, 1)), tried(() => g(undefined, 1)), tried(() => h(indexOf, a, 99)), tried(() => h(null, a, 99)), tried(() => h(set, a, [7, 8, 9])), a.toString('hex'));
  console.log(tried(() => g(new BigInt64Array(2), 1n, 0, 1).join()), tried(() => g(new BigInt64Array(2), 1, 0, 1)), tried(() => g([0, 0, 0], 1)), f(new Float64Array(3), 1.5, 1).join());
}
// Buffers over ArrayBuffers of all kinds
{
  const fixed = new ArrayBuffer(16), shared = new SharedArrayBuffer(16), grows = new ArrayBuffer(16, { maxByteLength: 32 }), empty = new ArrayBuffer(0);
  const f = (...args) => tried(() => { const b = Buffer.from(...args); return [b.length, b.byteOffset, b.buffer === args[0], Buffer.isBuffer(b), Object.keys(b).length].join(' '); });
  const out = [];
  for (let i = 0; i < 1500; i++) {
    for (const x of [fixed, shared, empty]) out.push(f(x), f(x, i % 18), f(x, i % 18, i % 17), f(x, 1.5, 2.5), f(x, '2', '3'), f(x, -1), f(x, 0, -1), f(x, NaN, NaN), f(x, undefined, 4), f(x, null), f(x, 2 ** 40));
  }
  say('from', out);
  console.log(f(fixed), f(fixed, 3), f(fixed, 3, 20), f(shared, 17), f(empty), f(empty, 1));
  const follows = Buffer.from(grows), stays = Buffer.from(grows, 4, 8);
  grows.resize(24);
  console.log(follows.length, stays.length);
  grows.resize(6);
  console.log(follows.length, stays.length);
  structuredClone(fixed, { transfer: [fixed] });
  console.log(f(fixed), f(fixed, 0, 0));
}
// fill with texts and bytes: all lengths and places, a part of itself, encodings, nothing to fill with
{
  const out = [], b = Buffer.alloc(40);
  const f = (...args) => tried(() => { b.fill(0); b.fill(...args); return b.toString('latin1'); });
  for (let i = 0; i < 45; i++) {
    for (const v of ['abc', 'é', 'x'.repeat(i), Buffer.from('12345'), new Uint16Array([258, 772]), new Uint8Array(0)]) out.push(f(v), f(v, i), f(v, i, 40), f(v, 3, i), f(v, 'latin1'));
    out.push(f('616', 'hex'), f('zz', 'hex'), f('YWJj', 0, i, 'base64'), f('ab', 1, i, 'utf16le'), f('é', 'latin1'), f('a', 'none'), f('ab', -1), f('ab', 0, 41));
  }
  say('fill with texts', out);
  for (let i = 0; i < 40; i++) b[i] = i;
  console.log(b.fill(b.subarray(3, 8), 1).toString('hex'), b.fill(b.subarray(30), 5, 38).toString('hex'));
  const text = Buffer.from('Ein äöü und noch ein äöü'), found = [];
  for (let i = 0; i < 2000; i++) for (const t of ['äöü', 'ein', 'öü', '\ud800', 'ein äöü und']) found.push(text.indexOf(t), text.lastIndexOf(t), text.includes(t, i % 30), text.indexOf(t, -i % 30));
  say('texts', found);
}
// numbers of 64 bits
{
  const out = [], b = Buffer.from('00000000000000000102030405060708ffffffffffffffff7fffffffffffffff8000000000000000', 'hex');
  const f = (x, i) => [tried(() => x.readBigInt64LE(i)), tried(() => x.readBigInt64BE(i)), tried(() => x.readBigUInt64LE(i)), tried(() => x.readBigUInt64BE(i))].join();
  for (let i = 0; i < 3000; i++) out.push(f(b, i % 33));
  for (const i of [33, 40, -1, 1.5, '2', undefined, NaN]) out.push(f(b, i));
  out.push(f(b.subarray(3), 5), f(Buffer.alloc(3), 0));
  say('numbers of 64 bits', out);
}
