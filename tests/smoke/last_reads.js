// Variables that are read for the last time as an operand which has to live on: over what the interpreter does, and while registers are short.
'use strict';
class A { constructor(n) { this.n = n; } g(f, o) { return this.n - f(1) - (o ? o.k : 0); } }
// a getter gives the method: looking for it leaves machine code
Object.setPrototypeOf(A.prototype, { get f() { return function (g, o) { return this.n + g(1) + (o ? o.k : 0); }; } });
const early = (C, value, i) => { const x = new C([i].length + i); const r = x.f(function () { return value; }); return r + value; };
function two(x, y, value) { const a = x; return a.f(() => value, { k: value }) + y.f(() => value + 1, { k: 2 }); }
function many(x, a, b, c, d) { return x.f((z) => a + b + z, { k: a, l: b, m: c, n: d, o: a + b, p: c + d }); }
function nested(x, y, z, i) { return x.f(() => y.f(() => z.g(() => i, { k: i }), { k: 1 }), { k: i, l: [i, i], m: { i } }) + i; }
function either(x, i) { return (i & 1 ? x.f : x.g).call(x, () => i, { k: i, l: i + 1, m: [i] }); }
let sum = 0;
for (let i = 0; i < 3000; i++) sum = (sum + early(A, i, 3) + two(new A(i), new A(2), 5) + many(new A(7), i, i + 1, i + 2, i + 3) + nested(new A(i), new A(1), new A(2), i) + either(new A(i), i)) | 0;
console.log(sum);
// typed arrays, whose `map` makes another one by what the constructor says
for (const T of [Int8Array, Float64Array, Uint8ClampedArray, Uint32Array]) {
  let all = 0;
  const each = (C, value, first) => { const sample = new C([first]); const result = sample.map(function () { return value; }); return result[0]; };
  for (let i = 0; i < 1500; i++) all += each(T, i, 1);
  console.log(T.name, all);
}
