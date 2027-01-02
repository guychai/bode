// What looks at many bytes at a time: comparing, searching and hexadecimal digits, with all lengths and places around the sizes of its steps, against the slow way.
const assert = require('node:assert'), bytes = Buffer.from(Array.from({ length: 400 }, (_, i) => i * 7919 % 251));
const digits = (b) => { let s = ''; for (const x of b) s += '0123456789abcdef'[x >> 4] + '0123456789abcdef'[x & 15]; return s; };
for (let n = 0; n < 200; n++) {
  for (const from of [0, 1, 13]) {
    const a = bytes.subarray(from, from + n), b = Buffer.from(a);
    assert.strictEqual(a.toString('hex'), digits(a));
    assert.strictEqual(Buffer.from(a.toString('hex'), 'hex').compare(a), 0);
    assert.strictEqual(a.compare(b), 0);
    assert.ok(a.equals(b));
    for (let i = 0; i < n; i++) {
      b[i] ^= 128;
      assert.strictEqual(a.compare(b), a[i] < b[i] ? -1 : 1);
      assert.ok(!a.equals(b));
      // the byte that is changed is in `one` only there, and once more behind it
      const one = Buffer.alloc(n + 3, 1), text = '\u4e00'.repeat(i) + 'x' + '\u4e00'.repeat(n - i) + 'x';
      one[i] = one[n + 1] = 2;
      assert.strictEqual(one.indexOf(2), i);
      assert.strictEqual(one.indexOf(2, i + 1), n + 1);
      assert.strictEqual(one.lastIndexOf(2, n), i);
      assert.strictEqual(one.indexOf(3), -1);
      assert.strictEqual(text.indexOf('x'), i);
      assert.strictEqual(text.indexOf('x', i + 1), n + 1);
      assert.strictEqual(one.latin1Slice().indexOf('\x02'), i);
      b[i] ^= 128;
    }
  }
}
assert.strictEqual(Buffer.from([255, 0, 9, 10, 15, 16, 159, 160]).toString('hex'), 'ff00090a0f109fa0');
console.log('ok');
