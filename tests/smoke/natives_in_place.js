// Array.prototype.includes, indexOf, pop, shift and isArray, String.prototype.repeat, and calls of functions about which nothing is known when machine code is made.
'use strict';
const assert = require('assert');
const hot = (f, n = 3000) => { for (let i = 0; i < n; i++) f(i); };

// what is looked for, and where: the answers of a plain search
const o = {}, p = {}, s = Symbol('s'), long = 'x'.repeat(40), text = ['a', 'b'].join('') + 'c';
const keys = [1, 0, -0, NaN, 2.5, 1e300, 'abc', text, 'x'.repeat(40), '', 'é', 'z'.repeat(9), o, p, s, null, undefined, true, false, 3n, -1];
const lists = [
  [], [1, 2, 3], [0], [-0], [NaN], [1.5, 2.5], ['a', 'abc', 'b'], [long, 'y'], ['', 'e'], [o, p], [p, 1, 'abc', o], [s], [null, undefined], [undefined], [true, false],
  [3n], [, 1], [1, , 'abc'], ['zzz', 'z'.repeat(8) + 'z'], Array(3), Object.assign([1], { length: 5 }), Array.from({ length: 50 }, (_, i) => i), Array.from({ length: 50 }, (_, i) => 'k' + i), ['k3', 'k' + 3],
];
const same = (a, b, zero) => a === b || (zero && a !== a && b !== b);
const plain = (l, k, includes) => { for (let i = 0; i < l.length; i++) if ((includes || i in l) && same(l[i], k, includes)) return i; return -1; };
const find = (l, k) => l.indexOf(k), has = (l, k) => l.includes(k);
for (let round = 0; round < 40; round++)
  for (const l of lists) for (const k of keys) {
    assert.strictEqual(find(l, k), plain(l, k, false));
    assert.strictEqual(has(l, k), plain(l, k, true) >= 0);
  }
// places that see one type of key
for (const [l, k, at] of [[[5, 6, 7], 7, 2], [['a', 'bc'], ['b', 'c'].join(''), 1], [[p, o], o, 1], [['a'], 'b', -1]]) {
  const f = Function('l', 'k', 'return [l.indexOf(k), l.includes(k)]');
  hot(() => { const [i, h] = f(l, k); assert.strictEqual(i, at); assert.strictEqual(h, at >= 0); });
  l.push(k); l.length += 2;
  assert.strictEqual(f(l, undefined)[1], true);
  assert.strictEqual(f(l, undefined)[0], -1);
}
// holes are looked up in the prototypes
{
  const f = (l, k) => l.includes(k), g = (l, k) => l.indexOf(k), l = [1, , 3];
  hot(() => { assert(!f(l, 9)); assert.strictEqual(g(l, 9), -1); });
  Array.prototype[1] = 9;
  assert(f(l, 9)); assert.strictEqual(g(l, 9), 1);
  delete Array.prototype[1];
  assert(!f(l, 9));
}
// another function at the same place, a class of its own, and something that is no array
{
  const f = (l, k) => l.includes(k);
  hot((i) => assert.strictEqual(f([1, 2, 3], i & 3), (i & 3) !== 0));
  class L extends Array { includes() { return 'mine'; } }
  assert.strictEqual(f(L.of(1), 1), 'mine');
  assert.strictEqual(f('abc', 'b'), true);
  assert.strictEqual(f(new Uint8Array([1, 2]), 2), true);
  const was = Array.prototype.includes;
  Array.prototype.includes = () => 'new';
  assert.strictEqual(f([1], 1), 'new');
  Array.prototype.includes = was;
  assert.strictEqual(f([1], 1), true);
  assert.throws(() => f(null, 1), TypeError);
}
// pop and shift, compiled while the array is empty
for (const [take, name] of [[(l) => l.pop(), 'pop'], [(l) => l.shift(), 'shift']]) {
  const l = [];
  hot(() => assert.strictEqual(take(l), undefined));
  hot((i) => { l.push(i, 'b'); assert.strictEqual(take(l), name === 'pop' ? 'b' : i); assert.strictEqual(l.length, 1); l.length = 0; assert.strictEqual(take(l), undefined); });
  l.push({ a: 1 });
  assert.strictEqual(take(l).a, 1);
  assert.throws(() => take(Object.freeze([1])), TypeError);
}
// isArray of everything
{
  const is = (x) => Array.isArray(x), all = [[], {}, null, undefined, 1, 'a', s, 1n, 2.5, true, new Proxy([], {}), new Proxy({}, {}), new Uint8Array(1), [1], () => 1, NaN];
  const { proxy, revoke } = Proxy.revocable([], {});
  hot((i) => { const k = i % all.length; assert.strictEqual(is(all[k]), k === 0 || k === 10 || k === 13); });
  assert(is(proxy)); revoke();
  assert.throws(() => is(proxy), TypeError);
}
// repeat
{
  const f = (t, n) => t.repeat(n);
  for (const t of ['', ' ', 'é', '\u{1f600}', 'ab', 'abcdefghijk', long]) for (const n of [0, 1, 2, 3, 7, 8, 16, 31, 32, 33, 100, 1000]) {
    let want = ''; for (let i = 0; i < n; i++) want += t;
    for (let i = 0; i < 20; i++) assert.strictEqual(f(t, n), want);
  }
  assert.strictEqual(f('ab', 2.9), 'abab'); assert.strictEqual(f('ab', '2'), 'abab'); assert.strictEqual(f('ab', undefined), '');
  assert.throws(() => f('ab', -1), RangeError); assert.throws(() => f('ab', Infinity), RangeError);
}
// functions and operands that come from calls, where nothing is known of them at first
{
  const box = { max: Math.max, len: (l) => l.length, test: (r, t) => r.test(t) };
  const get = Function('b', 'k', 'try { return b[k] } finally {}');
  const f = (a, b) => { const m = get(box, 'max'); return m(get(a, 'length'), get(b, 'length')); };
  hot((i) => assert.strictEqual(f('x'.repeat(i & 7), [1, 2, 3]), Math.max(i & 7, 3)));
  assert(Number.isNaN(f({}, [])));
  assert.strictEqual(f({ length: '9' }, []), 9);
  box.max = (a, b) => a + '-' + b;
  assert.strictEqual(f([1], [1, 2]), '1-2');
  box.max = null;
  assert.throws(() => f([], []), { name: 'TypeError', message: /m is not a function/ });
  const g = (t) => /^a+$/.test(get({ t }, 't'));
  hot((i) => assert.strictEqual(g(i & 1 ? 'aaa' : 'aab'), (i & 1) === 1));
  assert.strictEqual(g(undefined), false);
  assert.strictEqual(g({ toString: () => 'aa' }), true);
}
console.log('ok');
