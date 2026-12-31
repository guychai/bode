// `repeat`, `padStart` and `padEnd` against texts put together one by one, around all lengths where they are made differently.
const assert = require('assert');
const parts = ['', 'a', ' ', 'ab', 'xyz', '\u20ac', '\ud83d\ude00', '0123456789abcdef', 'q'.repeat(255) + 'r', 'long '.repeat(103), 'u'.repeat(511) + 'v', 'w'.repeat(700) + 'x', 'joined ' + process.argv.length + ' of parts'];
const over = (s, n) => { let r = ''; while (s && r.length < n) r += s; return r.slice(0, n); };
for (const s of parts) {
  for (const n of [0, 1, 2, 3, 7, 31, 32, 33, 255, 256, 257, 511, 512, 513, 1023, 1024, 1025, 3000]) {
    if (s.length * n <= 400000) assert.ok(s.repeat(n) === over(s, s.length * n), `${s.length} ${n}`);
    for (const of of ['', 'b', 'cd ', 'y'.repeat(600)]) {
      const more = over(s, Math.max(0, n - of.length));
      assert.ok(of.padStart(n, s) === more + of && of.padEnd(n, s) === of + more, `${of.length} ${n} ${s.length}`);
    }
    assert.ok('7'.padStart(n) === over(' ', Math.max(0, n - 1)) + '7');
  }
}
for (const n of [70000, 200001, 1 << 20]) for (const s of ['z', 'abc', 'w'.repeat(700)]) { const r = s.repeat(n / s.length | 0); assert.ok(r.length === (n / s.length | 0) * s.length && r.endsWith(s) && r.at(s.length) === s[0]); }
assert.throws(() => 'a'.repeat(-1), RangeError);
assert.throws(() => 'ab'.repeat(2 ** 29), RangeError);
assert.throws(() => 'a'.padEnd(2 ** 30, 'b'), RangeError);
assert.strictEqual('a'.padEnd(2 ** 30, ''), 'a');
