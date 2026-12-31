// ns per call. node buf.js [names] [sizes]
const only = process.argv[2] && process.argv[2] !== 'all' ? process.argv[2].split(',') : null, sizes = (process.argv[3] || '8,32,100,1000').split(',').map(Number);
const ops = {
  alloc: (n) => () => Buffer.alloc(n), allocFill: (n) => () => Buffer.alloc(n, 1), allocUnsafe: (n) => () => Buffer.allocUnsafe(n), slow: (n) => () => Buffer.allocUnsafeSlow(n),
  fromStr: (n) => { const s = 'x'.repeat(n); return () => Buffer.from(s); }, fromLatin: (n) => { const s = 'x'.repeat(n); return () => Buffer.from(s, 'latin1'); },
  fromHex: (n) => { const s = 'ab'.repeat(n); return () => Buffer.from(s, 'hex'); }, fromB64: (n) => { const s = Buffer.alloc(n, 7).toString('base64'); return () => Buffer.from(s, 'base64'); },
  fromBuf: (n) => { const b = Buffer.alloc(n, 1); return () => Buffer.from(b); }, fromArr: (n) => { const b = [...Buffer.alloc(n, 1)]; return () => Buffer.from(b); }, fromAB: (n) => { const b = new ArrayBuffer(n); return () => Buffer.from(b); },
  concat: (n) => { const l = [Buffer.alloc(n), Buffer.alloc(n), Buffer.alloc(n)]; return () => Buffer.concat(l); },
  subarray: (n) => { const b = Buffer.alloc(n); return () => b.subarray(1, n - 1); }, slice: (n) => { const b = Buffer.alloc(n); return () => b.slice(2); },
  equals: (n) => { const a = Buffer.alloc(n), b = Buffer.alloc(n); return () => a.equals(b); }, compare: (n) => { const a = Buffer.alloc(n), b = Buffer.alloc(n); return () => Buffer.compare(a, b); }, compareM: (n) => { const a = Buffer.alloc(n), b = Buffer.alloc(n); return () => a.compare(b); },
  utf8: (n) => { const a = Buffer.alloc(n, 'abc'); return () => a.toString(); }, utf8wide: (n) => { const a = Buffer.alloc(n & ~1, 'é'); return () => a.toString(); }, latin1: (n) => { const a = Buffer.alloc(n, 'abc'); return () => a.toString('latin1'); }, ascii: (n) => { const a = Buffer.alloc(n, 'abc'); return () => a.toString('ascii'); },
  hex: (n) => { const a = Buffer.alloc(n, 'abc'); return () => a.toString('hex'); }, base64: (n) => { const a = Buffer.alloc(n, 'abc'); return () => a.toString('base64'); }, base64url: (n) => { const a = Buffer.alloc(n, 'abc'); return () => a.toString('base64url'); }, utf16: (n) => { const a = Buffer.alloc(n & ~1, 'abc'); return () => a.toString('utf16le'); },
  utf8part: (n) => { const a = Buffer.alloc(n, 'abc'); return () => a.toString('utf8', 1, n - 1); },
  write: (n) => { const a = Buffer.alloc(n), s = 'x'.repeat(n); return () => a.write(s); }, writeAt: (n) => { const a = Buffer.alloc(n + 4), s = 'x'.repeat(n); return () => a.write(s, 2, 'latin1'); }, writeHex: (n) => { const a = Buffer.alloc(n), s = 'ab'.repeat(n); return () => a.write(s, 'hex'); }, writeB64: (n) => { const a = Buffer.alloc(n), s = Buffer.alloc(n, 9).toString('base64'); return () => a.write(s, 'base64'); },
  byteLen: (n) => { const s = 'x'.repeat(n); return () => Buffer.byteLength(s); }, copy: (n) => { const a = Buffer.alloc(n), b = Buffer.alloc(n); return () => a.copy(b); }, fill: (n) => { const a = Buffer.alloc(n); return () => a.fill(0); }, indexOf: (n) => { const a = Buffer.alloc(n); return () => a.indexOf(10); }, isBuffer: (n) => { const a = Buffer.alloc(n); return () => Buffer.isBuffer(a); },
  u8: (n) => () => new Uint8Array(n), set: (n) => { const a = new Uint8Array(n), b = new Uint8Array(n); return () => a.set(b); },
};
const out = {}; let keep;
const run = (f, n) => { let x; for (let i = 0; i < n; i++) x = f(); keep = x; };
for (const [name, make] of Object.entries(ops)) {
  if (only && !only.includes(name)) continue;
  for (const size of sizes) {
    const f = make(size), body = new Function('f', 'n', 'let x; for (let i = 0; i < n; i++) x = f(); return x;'), t = process.hrtime.bigint;
    let n = 200, d;
    for (;;) { const from = t(); body(f, n); d = Number(t() - from); if (d > 3e6) break; n *= d > 3e5 ? Math.ceil(3.5e6 / d) : 4; }
    let best = Infinity;
    for (let k = 0; k < 6; k++) { const from = t(); keep = body(f, n); best = Math.min(best, Number(t() - from) / n); }
    (out[name] ??= {})[size] = best;
  }
}
console.log(JSON.stringify(out));
