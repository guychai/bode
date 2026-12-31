// Objects that have many indexes as names, in one order or another: machine code finds them by their shape.
const check = (ok, what) => { if (!ok) throw new Error(what); };
const orders = {
  up: (n) => Array.from({ length: n }, (_, i) => i),
  down: (n) => Array.from({ length: n }, (_, i) => n - 1 - i),
  'down, then up': (n) => [...orders.down(n >> 1), ...Array.from({ length: n - (n >> 1) }, (_, i) => (n >> 1) + i)],
  'from 100': (n) => Array.from({ length: n }, (_, i) => 100 + i),
  'every second': (n) => Array.from({ length: n }, (_, i) => 2 * i),
  mixed: (n) => Array.from({ length: n }, (_, i) => (i * 37) % 127),
};
const read = (o, i) => o[i], write = (o, i, v) => { o[i] = v; }, has = (o, i) => i in o;
class Digits { sum(n) { let s = 0; for (let i = 0; i < n; i++) s += this[i] ?? 1000; return s; } }
for (const [name, order] of Object.entries(orders)) for (const [n, end] of [[3, 260], [8, 260], [11, 260], [40, 260], [100, 260], [127, 260], [140, 260], [300, 610], [1030, 1140]]) for (const names of n > 200 ? [2] : [0, 1, 5]) {
  const make = () => { const o = new Digits(); for (let i = 0; i < names; i++) o['n' + i] = -i; for (const i of order(n)) o[i] = i + 0.5; return o; };
  const a = make(), b = make(), there = new Set(order(n).filter((i) => i < end));
  for (let round = 0; round < 30; round++) for (let i = -1; i < end; i += 1 + (round % 3)) {
    const want = there.has(i) ? i + 0.5 : undefined;
    check(read(a, i) === want && read(b, i) === want, `${name} ${n} ${names}: ${i} is ${read(a, i)}`);
    check(has(a, i) === there.has(i), `${name} ${n}: ${i} in`);
  }
  let sum = 0;
  for (let i = 0; i < end; i++) sum += there.has(i) ? i + 0.5 : 1000;
  for (let i = 0; i < 20; i++) check(a.sum(end) === sum, `${name} ${n}: sum`);
  // written: only that one, in only that object
  for (let round = 0; round < 10; round++) for (const i of there) { write(a, i, `${i}/${round}`); check(read(a, i) === `${i}/${round}` && read(b, i) === i + 0.5, `${name} ${n}: written ${i}`); }
  for (const [i, v] of order(n).entries()) if (i < names) check(a['n' + i] === -i, 'names');
  // read-only, deleted, a getter: other objects of the same shape stay as they are
  const mid = order(n)[n >> 1];
  Object.defineProperty(a, mid, { writable: false });
  for (let i = 0; i < 20; i++) { write(a, mid, 'no'); write(b, mid, 'yes'); }
  check(read(a, mid) === `${mid}/9` && read(b, mid) === 'yes', `${name} ${n}: read-only`);
  Object.defineProperty(b, mid, { get() { return `got ${this.n1}`; }, configurable: true });
  for (let i = 0; i < 20; i++) check(read(b, mid) === `got ${names > 1 ? -1 : undefined}`, `${name} ${n}: a getter`);
  delete b[mid];
  for (let i = 0; i < 20; i++) check(read(b, mid) === undefined && !has(b, mid), `${name} ${n}: deleted`);
  Digits.prototype[mid] = 'above';
  check(read(b, mid) === 'above', `${name} ${n}: from the prototype`);
  delete Digits.prototype[mid];
  check(read(b, mid) === undefined, `${name} ${n}: gone from the prototype`);
  Object.freeze(b);
  for (const i of there) { write(b, i, 1); if (i !== mid) check(read(b, i) === i + 0.5, `${name} ${n}: frozen ${i}`); }
}
{ // multiplied as jsbn does it, compared with BigInts
  const digit = 28n, mask = (1 << 28) - 1;
  class Big {
    static of(v) { const b = new Big(); b.t = 0; b.s = 0; while (v > 0n) { b[b.t++] = Number(v & BigInt(mask)); v >>= digit; } return b; }
    value() { let v = 0n; for (let i = this.t - 1; i >= 0; i--) v = (v << digit) | BigInt(this[i]); return v; }
    am(i, x, w, j, c, n) { const xl = x & 0x3fff, xh = x >> 14; while (--n >= 0) { let l = this[i] & 0x3fff; const h = this[i++] >> 14, m = xh * l + h * xl; l = xl * l + ((m & 0x3fff) << 14) + w[j] + c; c = (l >> 28) + (m >> 14) + xh * h; w[j++] = l & 0xfffffff; } return c; }
    times(a) { const r = new Big(); r.s = 0; let i = this.t; r.t = i + a.t; while (--i >= 0) r[i] = 0; for (i = 0; i < a.t; i++) r[i + this.t] = this.am(0, a[i], r, i, 0, this.t); return r; }
  }
  let x = 0x123456789abcdefn, y = 0xfedcba987654321n;
  for (let i = 0; i < 180; i++) { x = x * 1000003n + 7n; if (i > 60) x <<= 29n; y = y * 999983n + 11n; check(Big.of(x).times(Big.of(y)).value() === x * y, `product ${i}`); }
}
console.log('ok');
