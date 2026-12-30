// Indexes that can only lie within a typed array, as `x & 15`, `x >>> 24` or a byte is one: machine code looks at its length once for all of them. It must notice all the same when
// the array is shorter, gone or another one, and when a value that was such an index no longer is.
const assert = require('assert');
const KINDS = [Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array];
const say = (x) => x === undefined ? 'none' : String(x);

// each of these is right with a table of any length: the slow way is an array that has undefined beyond the end
const READS = {
  and: (t, x, y) => say(t[x & 15]) + say(t[y & 15]) + say(t[x + 3 & 7]),
  shifted: (t, x, y) => say(t[x >>> 28]) + say(t[y >>> 27]) + say(t[x >>> 24 & 31]),
  both: (t, x, y) => { const a = x & 7, b = y & 12; return say(t[a ^ b]) + say(t[a | b]) + say(t[a & y]) + say(t[a & b]); },
  local: (t, x, y) => { let k = x & 15; const r = say(t[k]); k += 8; const s = say(t[k]); k = -k; return r + s + say(t[k]) + say(t[y & 15]); },
  loop: (t, x, y) => { let k = x & 3, r = ''; for (let i = 0; i < 6; i++) { r += say(t[k]); k += 3; } return r; },
  either: (t, x, y) => { let k = x & 7; if (y & 1) k = y; return say(t[k]); },
  negative: (t, x, y) => say(t[x & -16]) + say(t[x | 3]) + say(t[(x & 7) - 4]) + say(t[~(x & 7)]),
};
let seed = 5;
const random = () => { seed = Math.imul(seed, 1103515245) + 12345 | 0; return seed; };
for (const [name, read] of Object.entries(READS)) for (const K of [Uint8Array, Int32Array, Float64Array]) for (const n of [0, 3, 8, 16, 17, 256]) {
  const f = new Function('say', `return ${read}`)(say), t = new K(n), slow = [];
  for (let i = 0; i < n; i++) slow[i] = t[i] = i * 3 & 127;
  for (let i = 0; i < 300; i++) { const x = random(), y = i & 1 ? random() : random() >> 26; assert.strictEqual(f(t, x, y), read(slow, x, y), `${name} ${K.name} ${n}: ${x} ${y}`); }
}

// written, too
for (const K of KINDS) for (const n of [5, 16, 40]) {
  const put = new Function('t', 'x', 'v', 't[x & 15] = v; t[x >>> 28] ^= 1; t[x & 7]++; return t[x & 3] = v + 1;'), t = new K(n), slow = new Array(n).fill(0), one = new K(1);
  const set = (i, v) => { if (i < n) { one[0] = v; slow[i] = one[0]; } };
  for (let i = 0; i < 400; i++) {
    const x = random(), v = i & 63;
    put(t, x, v);
    set(x & 15, v); set(x >>> 28, (slow[x >>> 28] | 0) ^ 1); set(x & 7, (slow[x & 7] ?? 0) + 1); set(x & 3, v + 1);
    for (let j = 0; j < n; j++) assert.strictEqual(t[j], slow[j], `${K.name} ${n} ${i} ${j}`);
  }
}

// bytes as indexes of tables with 256 entries and fewer
{
  const table = Uint8Array.from({ length: 256 }, (_, i) => i * 7), wide = Uint32Array.from({ length: 65536 }, (_, i) => i ^ 0x55), few = table.slice(0, 200);
  const all = (b, h, t, w) => { let s = 0; for (let i = 0; i < b.length; i++) s = Math.imul(s, 31) + (t[b[i]] ?? 1000) + (t[t[b[i]] ?? 0] ?? 2000) + w[h[i]] | 0; return s; };
  const b = Uint8Array.from({ length: 256 }, (_, i) => i * 5), h = Uint16Array.from({ length: 256 }, (_, i) => i * 257);
  const slowly = (t) => { let s = 0; for (let i = 0; i < 256; i++) { const u = i * 5 & 255, a = u < t.length ? u * 7 & 255 : 1000, c = u < t.length ? a : 0; s = Math.imul(s, 31) + a + (c < t.length ? c * 7 & 255 : 2000) + (i * 257 ^ 0x55) | 0; } return s; };
  for (let i = 0; i < 60; i++) assert.strictEqual(all(b, h, table, wide), slowly(table));
  assert.strictEqual(all(b, h, few, wide), slowly(few));
  for (let i = 0; i < 60; i++) assert.strictEqual(all(b, h, i & 1 ? few : table, wide), slowly(i & 1 ? few : table));
}

// a table that gets shorter, or goes, between one round and the next, and within one
{
  const make = () => new Function('t', 'x', 'cut', 'let r = 0; for (let i = 0; i < 20; i++) { if (i === cut) act(); r = r * 2 + (t[x + i & 15] === undefined ? 1 : 0) | 0; } return r;'.replace('act', 'globalThis.act'));
  const want = (from, n, x) => { let r = 0; for (let i = 0; i < 20; i++) r = r * 2 + (i >= from && (x + i & 15) >= n ? 1 : 0) | 0; return r; };
  for (const at of [0, 1, 7, 19]) for (const n of [0, 4, 12]) for (const gone of [false, true]) {
    if (gone && n > 0) continue;
    const f = make(), buffer = new ArrayBuffer(16, { maxByteLength: 64 }), fixed = new ArrayBuffer(16), views = [new Uint8Array(buffer), new Uint8Array(buffer, 0, 16), new Uint8Array(fixed)];
    for (const t of views) {
      if (gone !== (t.buffer === fixed)) continue;
      globalThis.act = () => {};
      for (let i = 0; i < 200; i++) assert.strictEqual(f(t, i, at), 0);
      globalThis.act = () => { if (gone) t.buffer.transfer(); else t.buffer.resize(n); };
      const less = !gone && t.length === 16 && t === views[1];
      assert.strictEqual(f(t, 5, at), want(at, less ? 0 : n, 5), `${at} ${n} ${gone}`);
      assert.strictEqual(f(t, 3, -1), want(0, less ? 0 : n, 3));
      if (!gone) { buffer.resize(16); assert.strictEqual(f(t, 3, -1), 0); }
    }
  }
}

// from one table to another in the middle of a loop
{
  const f = (a, b, n) => { let t = a, s = 0; for (let i = 0; i < n; i++) { s = s * 3 + (t[i & 15] ?? 9) | 0; if (i % 5 === 4) t = t === a ? b : a; } return s; };
  const g = (a, b, n) => { let t = a, s = 0; for (let i = 0; i < n; i++) { const k = i % 16, v = k < t.length ? t.at(k) : 9; s = s * 3 + v | 0; if (i % 5 === 4) t = t === a ? b : a; } return s; };
  const long = Int32Array.from({ length: 16 }, (_, i) => i + 1), short = Int32Array.from({ length: 9 }, (_, i) => i + 40), bytes = Uint8Array.from({ length: 16 }, (_, i) => i + 70);
  for (let i = 0; i < 300; i++) { assert.strictEqual(f(long, long, 50), g(long, long, 50)); }
  for (const [a, b] of [[long, short], [short, long], [long, bytes], [bytes, short]]) for (let i = 0; i < 100; i++) assert.strictEqual(f(a, b, i), g(a, b, i));
}
