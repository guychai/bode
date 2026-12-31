// Native functions that machine code does itself only in the usual case, and goes on after them in the others; and maps and sets that get the memory of others.
'use strict';
const assert = require('assert');

const texts = Array.from({ length: 200 }, (_, i) => `key${i}`);
let thrown = 0;

// Maps and sets that grow, of all sizes, whose memory goes on to the next ones.
function grown(n) {
  const m = new Map();
  const s = new Set();
  for (let i = 0; i < n; i++) { m.set(texts[i], i); s.add(i * 1.5); }
  let sum = 0;
  for (let i = 0; i < n; i++) { if (m.get(texts[i]) !== i || !s.has(i * 1.5) || s.has(i * 1.5 + 0.25)) return -1; sum += m.get(texts[i]); }
  if (m.has(texts[n]) || m.size !== n || s.size !== n) return -2;
  return sum;
}
for (let round = 0; round < 40; round++) {
  for (const n of [0, 1, 3, 4, 5, 16, 17, 32, 33, 64, 65, 100, 128, 129, 199]) assert.strictEqual(grown(n), (n * n - n) / 2);
}

// Places outside of a text, which are numbers that no text has.
function units(text, i) {
  const a = text.charCodeAt(i);
  const b = text.codePointAt(i);
  const c = text.charAt(i);
  return `${a} ${b} ${c}|`;
}
// What is asked for a number runs code, which may throw or change what is at work.
function asked(list, x) {
  let r = 'none';
  try {
    r = Math.max(x, 1) + Math.floor(x) + texts[3].charCodeAt(x);
    r += list.push(x);
  } catch (e) {
    thrown++;
    r = e.message;
  }
  return r;
}
const odd = { valueOf() { return 1; } };
const bad = { valueOf() { throw new Error('no number'); } };
for (let i = 0; i < 3000; i++) {
  assert.strictEqual(units('abc', i % 3), ['97 97 a|', '98 98 b|', '99 99 c|'][i % 3]);
  if (i % 7 === 0) {
    assert.strictEqual(units('abc', 3 + i), 'NaN undefined |');
    assert.strictEqual(units('abc', -1), 'NaN undefined |');
  }
  const list = [];
  assert.strictEqual(asked(list, 2), 2 + 2 + 121 + 1);
  if (i % 5 === 0) {
    assert.strictEqual(asked(list, odd), 1 + 1 + 101 + 2);
    assert.strictEqual(list[1], odd);
    assert.strictEqual(asked(list, bad), 'no number');
    assert.strictEqual(list.length, 2);
    assert.strictEqual(asked(Object.freeze([]), 2), 'Cannot add property 0, object is not extensible');
    assert.strictEqual(asked(list, 1n), 'Cannot convert a BigInt value to a number');
  }
}
assert.strictEqual(thrown, 1800);

// The receiver is another one than usual.
function put(m, k, v) { try { m.set(k, v); return m.size; } catch (e) { return e.name; } }
class Counted extends Map { set(k, v) { this.sets = (this.sets | 0) + 1; return super.set(k, v); } }
const own = new Counted();
const usual = new Map();
for (let i = 0; i < 3000; i++) {
  assert.strictEqual(put(usual, i & 63, i), Math.min(i + 1, 64));
  if (i > 2000 && i % 9 === 0) {
    put(own, i, i);
    assert.strictEqual(put({ set: Map.prototype.set }, 1, 2), 'TypeError');
    assert.strictEqual(put({ set: Set.prototype.add }, 1, 2), 'TypeError');
  }
}
assert.strictEqual(own.sets, own.size);
