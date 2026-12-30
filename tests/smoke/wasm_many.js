// Modules of WebAssembly with very many tables, operands and locals: calls go through the right table, and checking takes no longer than their size allows.
const uns = (n) => { const o = []; do { let b = n % 128; n = Math.floor(n / 128); if (n) b |= 128; o.push(b); } while (n); return o; };
const section = (id, b) => [id, ...uns(b.length), ...b];
const N = 65537;
const tables = uns(N); for (let i = 0; i < N; i++) { if (i === 0) tables.push(0x6f, 0, 4); else if (i === N - 1) tables.push(0x70, 0, 4); else tables.push(0x70, 0, 0); }
const body = (b) => [...uns(b.length + 1), 0, ...b];
const bytes = Uint8Array.from([0, 97, 115, 109, 1, 0, 0, 0,
  ...section(1, [2, 0x60, 0, 1, 0x7f, 0x60, 1, 0x7f, 1, 0x7f]),
  ...section(3, [3, 0, 1, 1]),
  ...section(4, tables),
  ...section(7, [3, 1, 97, 1, 0, 1, 98, 0, 1, 1, 99, 0, 2]),
  ...section(9, [1, 2, ...uns(N - 1), 0x41, 1, 0x0b, 0, 1, 0]),
  ...section(10, [3, ...body([0x41, 42, 0x0b]), ...body([0x20, 0, 0x11, 0, ...uns(N - 1), 0x0b]), ...body([0x20, 0, 0x13, 0, ...uns(N - 1), 0x0b])]),
]);
const { a, b, c } = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
for (let i = 0; i < 4; i++) a.set(i, i * 7 + 1);
const tryIt = (f, x) => { try { return f(x); } catch (e) { return e.message; } };
console.log([0, 1, 2, 4].map((i) => [tryIt(b, i), tryIt(c, i)].join()).join(' | '));
let s = 0; for (let i = 0; i < 30000; i++) s += b(1) + c(1); console.log(s, tryIt(b, 0), tryIt(b, 9));
{
  // operands that stand for locals, below many changes of other locals
  const rep = (n, f) => { const o = []; for (let i = 0; i < n; i++) for (const x of f(i)) o.push(x); return o; };
  const module = (locals, code) => { const f = [...uns(locals.length + code.length + 1)]; const b = [0, 97, 115, 109, 1, 0, 0, 0]; for (const s of [section(1, [1, 0x60, 0, 1, 0x7f]), section(3, [1, 0]), section(7, [1, 1, 102, 0, 0]), section(10, [1].concat(f, locals, code, 0x0b))]) for (const x of s) b.push(x); return Uint8Array.from(b); };
  const run = (b) => new WebAssembly.Instance(new WebAssembly.Module(b)).exports.f(), n = 30000, two = [1, 2, 0x7f];
  console.log(run(module(two, [0x41, 1, 0x21, 0, ...rep(n, () => [0x20, 0]), ...rep(n, (i) => [0x41, i & 63, 0x21, 1]), 0x41, 0, 0x21, 0, ...rep(n - 1, () => [0x6a])])));
  console.log(run(module([1, ...uns(n), 0x7f], [...rep(n, (i) => [0x20, ...uns(i)]), ...rep(n, (i) => [0x41, 1, 0x21, ...uns(i)]), ...rep(n - 1, () => [0x6a]), 0x20, 9, 0x6a])));
  // `br_table` with a target for each of many blocks, with a value that some of them find in another place
  const deep = 3000;
  const nest = (index) => module(two, [...rep(deep, (i) => (i % 3 ? [0x02, 0x7f] : [0x02, 0x7f, 0x41, 1])), 0x41, 5, 0x41, ...uns(index).length < 2 ? [index] : [index % 128 | 128, index >> 7], 0x0e, ...uns(deep), ...rep(deep + 1, (i) => uns((i * 7) % deep)), ...rep(deep, (i) => ((deep - 1 - i) % 3 ? [0x0b, 0x41, 1, 0x6a] : [0x6a, 0x0b, 0x41, 1, 0x6a]))]);
  console.log([0, 1, 2, 3, 50, 2999, 3000, 5000].map((i) => { try { return run(nest(i)); } catch (e) { return e.message; } }).join());
}
{
  // the largest maximum of the format, which V8 refuses
  const pages = [128, 128, 128, 128, 128, 128, 64];
  let fine;
  try { const m = new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.from([0, 97, 115, 109, 1, 0, 0, 0, ...section(5, [1, 5, 1, ...pages]), ...section(7, [1, 1, 109, 2, 0])]))).exports.m; fine = m.toResizableBuffer().maxByteLength > 65536; } catch (e) { fine = e instanceof WebAssembly.CompileError; }
  console.log(fine);
}
