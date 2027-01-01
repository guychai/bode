// What machine code knows of an element that it has just read or written, and of where the elements of a list are: over as soon as the list may be another one, or others may
// have changed it. Each function runs hot first, and is then called with what differs.
'use strict';
const assert = require('assert');

// the same element twice, and the multiply loop of libraries for large numbers
function mul(x, a, w, j, c, n) {
  const xl = x & 0x3fff, xh = x >> 14;
  let i = 0;
  while (--n >= 0) {
    let l = a[i] & 0x3fff;
    const h = a[i++] >> 14;
    const m = xh * l + h * xl;
    l = xl * l + ((m & 0x3fff) << 14) + w[j] + c;
    c = (l >> 28) + (m >> 14) + xh * h;
    w[j++] = l & 0xfffffff;
  }
  return c;
}
function slow(x, a, w, j, c, n) {
  for (let i = 0; i < n; i++) {
    const t = BigInt(x) * BigInt(a[i]) + BigInt(w[j]) + BigInt(c);
    w[j++] = Number(t & 0xfffffffn);
    c = Number(t >> 28n);
  }
  return c;
}
const digits = (n, seed) => Array.from({ length: n }, (_, i) => (i * 7777777 + seed * 99991) & 0xfffffff);
for (let round = 0; round < 400; round++) {
  const a = digits(20, round), w = digits(40, round + 1), v = w.slice();
  assert.strictEqual(mul(123456789 + round, a, w, round % 20, round, 20), slow(123456789 + round, a, v, round % 20, round, 20));
  assert.deepStrictEqual(w, v);
}
// the same list as both, doubles, what is no number, and past the end
{
  const a = digits(20, 5), b = a.slice();
  const c = mul(200000000, a, a, 0, 0, 20);
  let k = 0;
  for (let i = 0; i < 20; i++) { const t = 200000001n * BigInt(b[i]) + BigInt(k); assert.strictEqual(BigInt(a[i]), t & 0xfffffffn); k = Number(t >> 28n); }
  assert.strictEqual(c, k);
}
assert.strictEqual(mul(20000, [1.5, 2.9, 3], [0.5, 0, 0], 0, 0, 3), 0);
{ const w = [1, 2, 3]; mul(20000, [1, 2, 3, 4], w, 0, 0, 4); assert.deepStrictEqual(w, [20001, 40002, 60003, 0]); }
{ const w = [0, 0, 0]; mul(3, ['7', null, { valueOf: () => 9 }], w, 0, 0, 3); assert.deepStrictEqual(w, [21, 0, 27]); }
{ const w = [0, '5', 0]; mul(3, [1, 1, 1], w, 0, 0, 3); assert.deepStrictEqual(w, [3, 350, 3]); }

// something between two looks at one element: a call, a getter, another name of the same list, a list that ends before it
const change = [
  () => {}, (l) => { l.length = 2; }, (l) => { delete l[3]; }, (l) => { l[3] = 'x'; }, (l) => { for (let i = 0; i < 100; i++) l.push(i); },
  (l) => { Object.freeze(l); }, (l) => { Object.defineProperty(l, 3, { get: () => 77, set() {}, configurable: true }); }, (l) => { l[3] = -0; },
];
let now = 0;
function twice(list, k, f) { let s = 0; for (let i = 0; i < 4; i++) { s += list[k] & 255; f(list); s += list[k] >> 1; try { list[k] += 1; } catch (e) { s += e.name; } } return s; }
function plainTwice(list, k, f) { let s = 0; for (let i = 0; i < 4; i++) { s = s + (list.at(k) & 255); f(list); s = s + (Reflect.get(list, k) >> 1); try { Reflect.set(list, k, Reflect.get(list, k) + 1) || (() => { throw new TypeError(); })(); } catch (e) { s += e.name; } } return s; }
for (let i = 0; i < 3000; i++) twice([1, 2, 3, 4, 5], 3, change[0]);
for (const f of change) {
  const a = [1, 2, 3, 4, 5], b = a.slice();
  assert.strictEqual(twice(a, 3, f), plainTwice(b, 3, f), String(f));
  assert.deepStrictEqual(a, b, String(f));
}
function aliased(x, y, n) { let s = 0; for (let i = 0; i < n; i++) { s += x[i] | 0; y.length = n; y[i] = 3; s += x[i] | 0; y.push(1); s += x[i]; x[i] = s & 15; } return s; }
for (let i = 0; i < 2000; i++) { const a = [1, 2, 3, 4], b = [1, 2, 3, 4]; aliased(a, b, 4); }
{ const a = [1, 2, 3, 4]; assert.strictEqual(aliased(a, a, 4), 34); assert.deepStrictEqual(a, [7, 15, 8, 2, 1]); }

// more lists in one loop than there are registers and places beside them, and some of them typed
function many(a, b, c, d, e, f, g, h, k, l, m, n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    a[i] = (b[i] + c[i]) & 1023; d[i] += e[i]; f[i] = g[i] ^ h[i]; k[i] = (k[i] + l[i] * 3) & 255; m[i] = a[i] + d[i];
    s = (s + a[i] + b[i] + c[i] + d[i] + e[i] + f[i] + g[i] + h[i] + k[i] + l[i] + m[i]) | 0;
    if (i % 7 === 6) { b.push(i); e.length = n; }
  }
  return s;
}
function manyPlain(a, b, c, d, e, f, g, h, k, l, m, n) {
  let s = 0n;
  for (let i = 0; i < n; i++) {
    a[i] = Number(BigInt(b[i] + c[i]) & 1023n); d[i] = d[i] + e[i]; f[i] = Number(BigInt(g[i]) ^ BigInt(h[i])); k[i] = (k[i] + l[i] * 3) % 256; m[i] = a[i] + d[i];
    s += BigInt(a[i] + b[i] + c[i] + d[i] + e[i] + f[i] + g[i] + h[i] + k[i] + l[i] + m[i]);
  }
  return Number(BigInt.asIntN(32, s));
}
const lists = (r) => [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((x) => {
  const l = Array.from({ length: 30 }, (_, i) => (i * x + r) % 200);
  return x === 7 ? Int32Array.from(l) : x === 8 ? Uint8Array.from(l) : x === 9 ? Uint16Array.from(l) : l;
});
for (let r = 0; r < 300; r++) assert.strictEqual(many(...lists(r), 30), manyPlain(...lists(r), 30));

// an element that is an index, and one that is no integer any more
function through(t, p, n) { let s = 0; for (let i = 0; i < n; i++) s += t[p[i]]; return s; }
const table = [5, 6, 7, 8], path = [3, 2, 1, 0];
for (let i = 0; i < 3000; i++) assert.strictEqual(through(table, path, 4), 26);
assert.ok(Number.isNaN(through(table, [3, 0.5, 1, 0], 4)));
assert.ok(Number.isNaN(through(table, [3, -1, 1, 0], 4)));
assert.strictEqual(through(table, ['3', -0, 1, 0], 4), 24);
assert.ok(Number.isNaN(through(table, [3, 2 ** 40, NaN, 0], 4)));

// products that are 0: of something negative they are -0
function products(a, b, n) { let s = []; for (let i = 0; i < n; i++) s.push((a[i] & 15) * (b[i] & 15), (a[i] | 0) * (b[i] | 0)); return s; }
for (let i = 0; i < 2000; i++) products([1, 2, 3], [4, 5, 6], 3);
assert.deepStrictEqual(products([0, -1, 0], [-3, 0, 0], 3), [0, -0, 0, -0, 0, 0]);
function signs(a, b, n) { const s = []; for (let i = 0; i < n; i++) { const x = a[i] | 0, y = b[i] | 0; s.push(5 + x * y - 5, (x & 1) + x * y, x * y | 0, x * y >> 1, ~(x * y), 1 / (x * y), (x & 1) - x * y, x * y + x * y); } return s; }
for (let i = 0; i < 2000; i++) signs([1, 2, 3], [4, 5, 6], 3);
assert.deepStrictEqual(signs([0, -2, -3], [-3, 0, 2], 3), [0, 0, 0, 0, -1, -Infinity, 0, -0, 0, 0, 0, 0, -1, -Infinity, 0, -0, -6, -5, -6, -3, 5, -1 / 6, 7, -12]);
console.log('ok');
