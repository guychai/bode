'use strict';
// Sums of integers and elements of arrays in hot loops: integers at first, then what does not fit them, in the middle of a loop.
const show = (name, ...values) => console.log(name, ...values.map((v) => (Object.is(v, -0) ? '-0' : String(v))));
const make = (body, ...names) => new Function(...names, body);
const loops = {
  or: make('let s = 0; for (let i = 0; i < a.length; i++) s = (s + a[i]) | 0; return s;', 'a'),
  plain: make('let s = 0; for (let i = 0; i < a.length; i++) s = s + a[i]; return s;', 'a'),
  left: make('let s = -0; for (let i = 0; i < a.length; i++) s = a[i] + s; return s;', 'a'),
  minus: make('let s = 0; for (let i = 0; i < a.length; i++) s = (s - a[i]) >> 0; return s;', 'a'),
  carry: make('let c = 0; for (let i = 0; i < a.length; i++) { const w = (a[i] | 0) + (b[i] | 0) + c; a[i] = w & 0x3ffffff; c = w >>> 26; } return c;', 'a', 'b'),
  wide: make('let c = 0; for (let i = 0; i < a.length; i++) { const w = a[i] * 5 + c; a[i] = w & 0x3ffffff; c = (w / 0x4000000 | 0) + (a[i] >>> 26); } return c;', 'a'),
  digits: make(`const xl = x & 0x3fff, xh = x >> 14; let i = 0, j = 0, c = 0, n = a.length;
    while (--n >= 0) { let l = a[i] & 0x3fff; const h = a[i++] >> 14, m = xh * l + h * xl; l = xl * l + ((m & 0x3fff) << 14) + w[j] + c; c = (l >> 28) + (m >> 14) + xh * h; w[j++] = l & 0xfffffff; } return c;`, 'a', 'x', 'w'),
  shifts: make('const mask = (1 << r) - 1; let carry = 0; for (let i = a.length - 1; i >= 0 && (carry !== 0 || i >= 0); i--) { const word = a[i] | 0; a[i] = (carry << (26 - r)) | (word >>> r); carry = word & mask; } return carry;', 'a', 'r'),
};
const words = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const small = () => words(40, (i) => (i * 7654321 + 99) & 0x3ffffff);
for (let i = 0; i < 400; i++) {
  loops.or(small()); loops.plain(small()); loops.left(small()); loops.minus(small()); loops.carry(small(), small()); loops.wide(small()); loops.digits(small(), i * 4711, small()); loops.shifts(small(), i % 25 + 1);
}
const lists = {
  small: small(), large: words(40, () => 0x7fffffff), larger: words(40, (i) => 0xffffffff - i), fractions: words(40, (i) => i + 0.5), zeros: words(3, () => -0), late: [...small(), 1.5, 2 ** 31, NaN, 3],
  end: [1, 2, 3, Infinity], text: [1, 2, '3', 4], hole: [1, , 3], none: [], big: [2 ** 52, 1, 2 ** 53, 1], nulls: [1, null, undefined, true, 4], negative: words(40, (i) => -(2 ** 25) * i),
};
for (const [name, list] of Object.entries(lists)) {
  for (let round = 0; round < 3; round++) {
    const at = (f, ...rest) => { const a = list.slice(); const r = f(a, ...rest); return `${r}/${a.reduce((s, v) => (s * 31 + (v >>> 0)) % 1000003, 7)}`; };
    const line = [loops.or(list), loops.plain(list), loops.left(list), loops.minus(list), at(loops.carry, small()), at(loops.wide), at(loops.digits, 0x7abcdef, small()), at(loops.digits, 0x7abcdef, words(40, () => 1e10)), at(loops.shifts, 7)];
    if (round === 2) show(name, ...line);
  }
}
// what changes in a loop while it runs: the list gets shorter, or other elements
const cut = make('let s = 0; for (let i = 0; i < n; i++) { s = (s + a[i]) | 0; if (i === at) f(a, i); a[i] = s & 255; } return s;', 'a', 'n', 'at', 'f');
for (let i = 0; i < 300; i++) cut(small(), 40, 50, null);
const what = { nothing() {}, cut(a) { a.length = 5; }, texts(a) { a.fill('7'); }, fractions(a, i) { a[i + 3] = 0.25; }, getter(a, i) { Object.defineProperty(a, i + 2, { get: () => 1000, configurable: true }); }, frozen(a) { try { Object.freeze(a); } catch {} } };
for (const [name, f] of Object.entries(what)) { const a = small(); let r; try { r = cut(a, 40, 12, f); } catch (e) { r = e.constructor.name; } show(name, r, a.length, a.slice(10, 18).join()); }
