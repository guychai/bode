// What JSON.stringify writes: numbers with few and many decimals, and texts with something to escape at any place of a block.
'use strict';
const assert = require('node:assert');

const quoted = (s) => {
  let out = '"';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i), next = s.charCodeAt(i + 1), short = { 8: 'b', 9: 't', 10: 'n', 12: 'f', 13: 'r', 34: '"', 92: '\\' }[c];
    if (short) out += `\\${short}`;
    else if (c >= 0xD800 && c < 0xDC00 && next >= 0xDC00 && next < 0xE000) { out += s[i] + s[i + 1]; i++; }
    else if (c < 32 || (c >= 0xD800 && c < 0xE000)) out += `\\u${c.toString(16).padStart(4, '0')}`;
    else out += s[i];
  }
  return `${out}"`;
};
const odd = ['', '"', '\\', '\n', '\0', '\x1f', '\x7f', ' ', '\u20ac', '\ud83d\ude00', '\ud83d', '\ude00', '\ud7ff', '\ue000', '\uffff', '\ude00\ud83d', '\ud83d"', '"\\\n\t\r\f\b'];
for (let n = 0; n < 70; n += n < 36 ? 1 : 11) {
  for (const x of odd) {
    for (const s of [`${'a'.repeat(n)}${x}`, `${x}${'\u00e9'.repeat(n)}`, `${'b'.repeat(n)}${x}${'c'.repeat(20)}${x}`]) {
      const want = quoted(s);
      assert.strictEqual(JSON.stringify(s), want);
      assert.strictEqual(JSON.stringify({ [s]: s, n: [s, null, true, false] }), `{${want}:${want},"n":[${want},null,true,false]}`);
      assert.strictEqual(JSON.stringify([s], (k, v) => v), `[${want}]`);
      assert.strictEqual(JSON.parse(want), s);
    }
  }
}
// A text with the digits of a number means that number, and none with fewer does.
let seed = 7;
const next = () => { seed = Math.imul(seed, 1103515245) + 12345 >>> 0; return seed / 2 ** 32; };
const numbers = [0, -0, 0.1, 0.5, -0.5, 1e-6, 1e-7, 1.000001, 0.0000015, 0.9999999, 0.999999, 1.0000001, 999999999.999999, 999999999.9999999, 1000000000.5, 123456789.125, 4.35, 0.07, 1.005, 2.675, 5e-324, 1.7976931348623157e308, 1 / 3, 0.1 + 0.2, 100.1, 1e21, 123456789012345680000];
for (let i = 0; i < 20000; i++) numbers.push(Math.round(next() * 10 ** (i % 15)) / 10 ** (i % 7), next() * 10 ** (i % 12), -Math.round(next() * 1e6) / 1e3);
for (const x of numbers) {
  const s = JSON.stringify(x);
  assert.strictEqual(Number(s), x === 0 ? 0 : x);
  assert.strictEqual(s, x === 0 ? '0' : `${x}`);
  const m = /^-?(\d+)\.(\d+)$/.exec(s), digits = m === null ? 0 : (m[1] + m[2]).replace(/^0+/, '').length;
  if (digits > 1) for (const cut of [s.slice(0, -1), x.toPrecision(digits - 1)]) assert.notStrictEqual(Number(cut), x);
}
assert.strictEqual(JSON.stringify([NaN, Infinity, -Infinity, -1.5, undefined]), '[null,null,null,-1.5,null]');
assert.strictEqual(JSON.stringify({ a: 1.25, b: [true, null], c: 'x\n', d: { e: [] } }, null, 2), '{\n  "a": 1.25,\n  "b": [\n    true,\n    null\n  ],\n  "c": "x\\n",\n  "d": {\n    "e": []\n  }\n}');
// a part that is written by itself inside of one that needs more
assert.strictEqual(JSON.stringify({ a: { toJSON() { return { x: ['y', 0.25] }; } }, b: [{ c: 'd"' }] }), '{"a":{"x":["y",0.25]},"b":[{"c":"d\\""}]}');
const long = 'long '.repeat(30000);
assert.strictEqual(JSON.stringify([long, 1]), `["${long}",1]`);
// The token in an error is one unit of the text, also when that is half of a pair.
for (const [text, want] of [['\ud83d  [', "Unexpected token '\ud83d', \"\ud83d  [\" is not valid JSON"], ['[1,\ud83d\ude00]', "Unexpected token '\ud83d', \"[1,\ud83d\ude00]\" is not valid JSON"],
  [`${' '.repeat(20)}\udc00x`, "Unexpected token '\udc00', ...\"          \udc00x\" is not valid JSON"], [`\ud83d\ude00${'1'.repeat(8)}x${' '.repeat(20)}`, `Unexpected token '\ud83d', "\ud83d\ude0011111111"... is not valid JSON`]])
  assert.throws(() => JSON.parse(text), { name: 'SyntaxError', message: want });
