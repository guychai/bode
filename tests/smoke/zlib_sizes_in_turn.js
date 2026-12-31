// Synchronous calls one after the other, with inputs of sizes that go up and down: tables are kept from one call to the next, and what comes out is as if they were new.
const zlib = require('zlib'), { createHash } = require('crypto');
const sizes = [0, 1, 100, 1000, 1024, 1025, 6000, 6104, 8191, 8192, 8193, 12000, 16376, 16384, 16385, 20000, 32767, 32768, 32769, 40000, 65535, 65536, 70000, 200000];
const text = (n, seed) => { const b = Buffer.alloc(n); for (let i = 0, x = seed; i < n; i++) { x = (Math.imul(x, 1103515245) + 12345) >>> 0; b[i] = 97 + ((x >>> 16) % (i % 50 < 40 ? 4 : 26)); } return b; };
const inputs = sizes.map((n) => text(n, n + 1));
for (const [name, there, back, options] of [
  ['gzip', zlib.gzipSync, zlib.gunzipSync], ['deflate, level 1', zlib.deflateSync, zlib.inflateSync, { level: 1 }], ['raw, level 9', zlib.deflateRawSync, zlib.inflateRawSync, { level: 9 }],
  ['small window', zlib.deflateSync, zlib.inflateSync, { windowBits: 9, memLevel: 1 }], ['stored', zlib.deflateSync, zlib.inflateSync, { level: 0 }],
]) {
  const all = createHash('sha256'), first = inputs.map((b) => there(b, options));
  for (const big of [100, 6104, 16384, 16385, 20000, 40000].map((n) => inputs[sizes.indexOf(n)])) for (const [i, small] of inputs.entries()) {
    if (small.length > 40000) continue;
    there(big, options);
    const out = there(small, options);
    if (!out.equals(first[i])) throw new Error(`${name}: ${small.length} after ${big.length} gives something else`);
    all.update(out);
  }
  for (const [i, b] of inputs.entries()) if (!back(first[i]).equals(b)) throw new Error(`${name}: ${b.length} does not come back`);
  console.log(name, all.digest('hex'));
}
