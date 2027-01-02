// JSON.stringify of texts in hot code: each unit that has to be escaped at each place of a text, found among many texts without one.
'use strict';
const assert = require('node:assert');

const slowly = (s) => JSON.stringify([s], (k, v) => v).slice(1, -1);
const fresh = () => new Function('list', 'out', 'for (let i = 0; i < list.length; i++) out[i] = JSON.stringify(list[i]);');
const check = (list) => {
  const write = fresh(), out = [], want = list.map(slowly);
  // (warm with what needs nothing)
  for (let k = 0; k < 60; k++) write(['warm', 'a', '', 'some words, and more: 12.5%', 'b'.repeat(k)], out);
  for (let k = 0; k < 3; k++) { out.length = 0; write(list, out); assert.deepStrictEqual(out, want); }
};

const units = [0, 7, 8, 9, 10, 31, 32, 33, 34, 35, 91, 92, 93, 126, 127, 128, 160, 0x2022, 0x225C, 0x2222, 0x5C5C, 0x7FFF, 0x8000, 0x8022, 0xD7FF, 0xD800, 0xDBFF, 0xDC00, 0xDFFF, 0xE000, 0xFF5C, 0xFFFF];
for (const u of units) {
  const c = String.fromCharCode(u);
  // one call each, so that no place gives up before its turn comes
  for (const n of [1, 2, 3, 4, 5, 7, 8, 9, 13, 16, 27]) {
    for (let at = 0; at < n; at += n < 10 ? 1 : 3) check(['x'.repeat(at) + c + 'y'.repeat(n - at - 1)]);
  }
  check([`\u4e2d\u6587 ${c}`, `${c}\u00e9\u00e9\u00e9\u00e9\u00e9`, c + c + c + c, `${c}\udc00`, `\ud83d${c}`]);
}
// lengths around those that are made otherwise
const lengths = [];
for (let n = 0; n < 70; n++) lengths.push('q'.repeat(n));
for (const n of [255, 256, 510, 511, 512, 1020, 1021, 1022, 1023, 1024, 1025, 5000]) lengths.push('abcdefgh'.repeat(n).slice(0, n));
check(lengths);
// sums that were not put together yet, and parts of other texts
const join = new Function('a', 'b', 'return JSON.stringify(a + b);'), part = new Function('a', 'i', 'j', 'return JSON.stringify(a.slice(i, j));');
const long = 'The quick brown fox jumps over the lazy dog. '.repeat(60);
for (let i = 0; i < 300; i++) {
  const a = long.slice(0, i), b = `<${i}>`;
  assert.strictEqual(join(a, b), `"${a}<${i}>"`);
  assert.strictEqual(part(long, i, i + 20 + i * 2), `"${long.slice(i, i + 20 + i * 2)}"`);
  assert.strictEqual(part(long, i, i + 600), `"${long.slice(i, i + 600)}"`);
}
// what is not a text at a place that saw only texts, and another function instead
const any = new Function('x', 'return JSON.stringify(x);');
for (let i = 0; i < 200; i++) assert.strictEqual(any(`t${i}`), `"t${i}"`);
assert.deepStrictEqual([undefined, null, true, 1.5, -0, NaN, { a: 'b' }, ['c'], new String('d'), () => 1, Symbol('e'), 'f'].map(any), [undefined, 'null', 'true', '1.5', '0', 'null', '{"a":"b"}', '["c"]', '"d"', undefined, undefined, '"f"']);
assert.throws(() => any(1n), TypeError);
String.prototype.toJSON = () => 'never asked for a text';
assert.strictEqual(any('g'), '"g"');
delete String.prototype.toJSON;
const other = new Function('x', 'return JSON.stringify(x);');
for (let i = 0; i < 200; i++) assert.strictEqual(other(`t${i}`), `"t${i}"`);
const real = JSON.stringify;
JSON.stringify = (x) => `mine ${x}`;
assert.strictEqual(other('h'), 'mine h');
JSON.stringify = real;
assert.strictEqual(other('h'), '"h"');
// what was made stays as it is when more is made, and can be looked up
const held = new Map();
for (let i = 0; i < 5000; i++) held.set(other(`key ${i % 1000}`), i);
assert.strictEqual(held.size, 1000);
assert.strictEqual(held.get('"key 7"'), 4007);
