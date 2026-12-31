// `Array(n)`, `Array(n).fill(x)` and `[...Array(n).keys()]` in hot code, and with every hook of theirs changed.
const assert = require('assert');
const make = (n) => Array(n), full = (n, x) => Array(n).fill(x), count = (n) => [...Array(n).keys()], from = (n) => Array.from(Array(n).keys()), args = (...a) => Math.max(...a), spread = (a) => args(-1, ...a.keys());
const check = () => {
  for (let i = 0; i < 9000; i++) {
    const n = i % 40, a = make(n);
    if (a.length !== n || 0 in a || Object.keys(a).length !== 0 || Object.getPrototypeOf(a) !== Array.prototype) assert.fail(`make ${n}`);
    a[1] = 'x'; if (a.length !== Math.max(n, 2) || a[1] !== 'x' || 0 in a) assert.fail(`make and set ${n}`);
    const f = full(n, i); if (f.length !== n || (n > 0 && (f[0] !== i || f[n - 1] !== i))) assert.fail(`fill ${n}`);
    const c = count(n), d = from(n); if (c.length !== n || d.length !== n || (n > 0 && (c[n - 1] !== n - 1 || d[n >> 1] !== n >> 1))) assert.fail(`count ${n}`);
    if (spread(c) !== n - 1) assert.fail(`spread ${n}`);
  }
};
check();
assert.deepStrictEqual([make('3'), make(null), make(undefined), Array(2, 3), Array()], [['3'], [null], [undefined], [2, 3], []]);
for (const wrong of [-1, 1.5, 2 ** 32]) assert.throws(() => make(wrong), RangeError);
assert.strictEqual(make(2 ** 32 - 1).length, 2 ** 32 - 1);
// an iterator that has begun, one that is at its end, and one of an array that changes
const a = ['a', 'b', 'c'], it = a.keys();
it.next(); assert.deepStrictEqual([...it], [1, 2]); assert.deepStrictEqual([...it], []); assert.deepStrictEqual(it.next(), { value: undefined, done: true });
a.push('d'); assert.deepStrictEqual([...it], []);
const later = a.keys(); a.length = 2; assert.deepStrictEqual([...later], [0, 1]);
const behind = a.keys(); behind.next(); behind.next(); a.length = 1; assert.deepStrictEqual([...behind], []);
assert.deepStrictEqual([...a.entries()], [[0, 'a']]); assert.deepStrictEqual([...new Uint8Array(3).keys()], [0, 1, 2]);
// a length that is calculated: how many arguments there are, and what else a sum gives
const given = function () { const n = arguments.length, a = Array(n); for (let i = 0; i < n; i++) a[i] = arguments[i]; return a; }, less = (x, y) => Array(x - y), sum = (l) => { let n = 0; for (const x of l) n += x; return Array(n); };
for (let i = 0; i < 3000; i++) {
  const l = [1, 'b', null].slice(0, i & 3); assert.deepStrictEqual(given(...l), l); assert.strictEqual(given(...l).length, i % 4);
  const e = less(i % 300, 0); assert.strictEqual(e.length, i % 300); assert.strictEqual(0 in e, false); assert.strictEqual(sum([1, i % 5]).length, 1 + i % 5);
}
for (let i = 0; i < 50; i++) { assert.throws(() => less(1, 2), RangeError); assert.throws(() => less(1.5, 1), RangeError); assert.throws(() => less(2 ** 32, 0), RangeError); assert.strictEqual(less(2 ** 32, 1).length, 2 ** 32 - 1); assert.deepStrictEqual(sum(['5']), ['05']); }
assert.deepStrictEqual([...new Set(Array(3).keys())], [0, 1, 2]);
// the hooks
const steps = Object.getPrototypeOf([].keys()), root = Object.getPrototypeOf(steps), seen = [];
function change(o, key, d) { const was = Object.getOwnPropertyDescriptor(o, key); Object.defineProperty(o, key, { configurable: true, ...d }); return () => (was ? Object.defineProperty(o, key, was) : delete o[key]); }
const next = steps.next;
let back = change(steps, 'next', { value() { seen.push('next'); return next.call(this); } });
assert.deepStrictEqual(count(2), [0, 1]); assert.strictEqual(seen.length, 3); back();
back = change(root, Symbol.iterator, { value() { seen.push('root'); return [7][Symbol.iterator](); } });
assert.deepStrictEqual(count(2), [7]); assert.deepStrictEqual(from(2), [7]); back();
back = change(steps, Symbol.iterator, { value() { return [8].values(); } });
assert.deepStrictEqual(count(2), [8]); back();
back = change(Array.prototype, 'keys', { value() { return ['mine']; } });
assert.deepStrictEqual(count(2), ['mine']); back();
back = change(Array.prototype, 'fill', { value() { return 'filled'; } });
assert.strictEqual(full(2, 0), 'filled'); back();
const own = a.keys(); own[Symbol.iterator] = () => [9].values(); assert.deepStrictEqual([...own], [9]);
const old = Array; globalThis.Array = function(n) { return { n }; }; assert.deepStrictEqual(make(4), { n: 4 }); globalThis.Array = old;
check();
console.log('counted_arrays: ok');
