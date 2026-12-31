'use strict';
// Typed arrays that are as long as their buffer, which can get another length: read, written and gone through in hot functions, while calls in between make the buffer
// longer, shorter, too short for the view, or take it away.
const KINDS = [Uint8Array, Int8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array, BigInt64Array];
const say = (...a) => console.log(...a);
const none = () => {};

function make(Kind, n, offset = 0, max = 4096) {
  const b = new ArrayBuffer(n * Kind.BYTES_PER_ELEMENT + offset, { maxByteLength: max });
  const v = new Kind(b, offset);
  for (let i = 0; i < v.length; i++) v[i] = Kind === BigInt64Array ? BigInt(i * 7) : i * 7 - 9;
  return v;
}
const makers = () => {
  // (functions of their own for each kind, and one set that meets all of them)
  const sum = new Function('v', 'let s = 0; for (let i = 0; i < v.length; i++) s += Number(v[i]); return s;');
  const equal = new Function('a', 'b', 'if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true;');
  const put = new Function('v', 'x', 'for (let i = 0; i < v.length; i++) v[i] = x; return v[v.length - 1];');
  const over = new Function('v', 'let s = 0; for (const x of v) s += Number(x); return s;');
  const names = new Function('v', 'let s = ""; for (const k in v) if (Object.prototype.hasOwnProperty.call(v, k)) s += k; return s.length;');
  const outside = new Function('v', 'n', 'let s = 0; for (let i = 0; i < n; i++) { if (v[i] === undefined) s++; if (i in v) s += 10; if (Object.hasOwn(v, i)) s += 1000; } return s;');
  const during = new Function('v', 'at', 'f', 'const zero = typeof v[0] === "bigint" ? 0n : 0; let s = 0; for (let i = 0; i < 40; i++) { if (i === at) f(v); const x = v[i]; s = s * 3 % 65521 + (x === undefined ? 1 : Number(x) + 2); v[i] = x ?? zero; s += v.length + v.byteLength; } return s;');
  return { sum, equal, put, over, names, outside, during };
};
const all = makers();
for (const Kind of KINDS) {
  const big = Kind === BigInt64Array, z = big ? (x) => BigInt(x) : (x) => x;
  for (const f of [makers(), all]) {
    const v = make(Kind, 24), fixed = new Kind(24).map((_, i) => z(i * 7 - (big ? 0 : 9))), w = make(Kind, 20, 8);
    let r = [];
    for (let k = 0; k < 400; k++) r = [f.sum(v), f.sum(w), f.equal(v, fixed), f.equal(fixed, v), f.over(v), f.names(w), f.outside(v, 30), f.during(w, 99, none)];
    r.push(f.put(v, z(5)), f.sum(v));
    v.buffer.resize(30 * Kind.BYTES_PER_ELEMENT);
    r.push(v.length, f.sum(v), f.equal(v, fixed), f.names(v), f.outside(v, 40), f.over(v));
    v.buffer.resize(3 * Kind.BYTES_PER_ELEMENT + 1 % Kind.BYTES_PER_ELEMENT);
    r.push(v.length, f.sum(v), f.put(v, z(2)), f.names(v), f.outside(v, 8), f.over(v));
    // in the middle of a loop: longer, shorter, nothing, and back again
    for (const n of [35, 7, 0]) { const u = make(Kind, 24); r.push(f.during(u, 9, (x) => x.buffer.resize(n * Kind.BYTES_PER_ELEMENT))); }
    { const u = make(Kind, 24, 16); r.push(f.during(u, 5, (x) => x.buffer.resize(8)), u.length, u.byteOffset); u.buffer.resize(64); r.push(u.length, u.byteOffset, f.sum(u)); }
    { const u = make(Kind, 24); r.push(f.during(u, 5, (x) => { x.buffer.transfer(); }), u.length, f.sum(u), f.outside(u, 3)); }
    // a view with a length of its own over such a buffer is all there or not at all
    { const u = make(Kind, 24), own = new Kind(u.buffer, 8, 4); r.push(f.sum(own)); u.buffer.resize(16); r.push(own.length, f.sum(own), f.outside(own, 5)); u.buffer.resize(200); r.push(own.length, f.sum(own)); }
    say(Kind.name, f === all, r.join(' '));
  }
}
// shared memory only gets longer
{
  const b = new SharedArrayBuffer(16, { maxByteLength: 64 }), v = new Uint8Array(b).fill(3), f = makers();
  const r = [];
  for (let k = 0; k < 400; k++) r[0] = f.sum(v) + f.during(v, 99, none);
  v.buffer.grow(40);
  r.push(v.length, f.sum(v), f.during(v, 4, (x) => x.buffer.grow(60)), v.length);
  say('shared', r.join(' '));
}
// buffers as they come out of streams, against a Buffer
{
  const equal = makers().equal, bytes = Buffer.from('0123456789abcdef'.repeat(40)), b = new ArrayBuffer(0, { maxByteLength: 1000 });
  const v = new Uint8Array(b);
  let n = 0;
  for (let i = 0; i < bytes.length; i += 16) { b.resize(i + 16); v.set(bytes.subarray(i, i + 16), i); if (equal(bytes.subarray(0, i + 16), v)) n++; if (equal(v, bytes)) n += 100; }
  say('grown', n, v.length);
}
