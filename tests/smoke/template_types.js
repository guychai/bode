// What templates take changes its type once they are hot, or is not known when machine code is made for them.
'use strict';
const assert = require('node:assert');

const url = { toString() { return 'url'; }, valueOf() { return 'no'; } };
const key = { [Symbol.toPrimitive](hint) { return hint; } };
const all = ['text', 7, -0, 1.5, 1e21, NaN, true, false, null, undefined, 12n, url, key, [1, [2, 3]], new Date(NaN)];
const words = ['text', '7', '0', '1.5', '1e+21', 'NaN', 'true', 'false', 'null', 'undefined', '12', 'url', 'string', '1,2,3', 'Invalid Date'];

const one = (x) => `<${x}>`;
const four = (x, i) => `<${x}|${i}>`;
const sum = (x, i) => '<' + x + '|' + i + '>';
// (the object is new each time, so that nobody knows what its properties hold)
const made = (x, i) => { const row = { id: x, name: 'n' + i, n: i * 2 }; return `<${row.id}|${row.name}|${row.n}>`; };

function run(rounds, pick) {
  for (let i = 0; i < rounds; i++) {
    const k = pick(i);
    const x = all[k];
    const w = words[k];
    assert.strictEqual(one(x), '<' + w + '>');
    assert.strictEqual(four(x, i), ['<', w, '|', String(i), '>'].join(''));
    assert.strictEqual(made(x, i), ['<', w, '|', 'n', String(i), '|', String(i * 2), '>'].join(''));
    if (x !== key && x !== url) assert.strictEqual(sum(x, i), ['<', w, '|', String(i), '>'].join(''));
  }
}
for (let k = 0; k < all.length; k++) run(300, () => k);
run(6000, (i) => i % all.length);
run(3000, (i) => (i * 7 + (i >> 3)) % all.length);
run(3000, () => 1);

// each kind with functions of its own, which saw two kinds only
for (let a = 0; a < all.length; a++) {
  const b = (a * 4 + 3) % all.length;
  const f = new Function('x', 'i', 'const row = { id: x, i }; return `${row.id}-${row.i}-${row.id}`;');
  for (let i = 0; i < 1500; i++) {
    const k = i < 700 || i % 3 ? a : b;
    assert.strictEqual(f(all[k], i), [words[k], i, words[k]].join('-'));
  }
}

// symbols have no text, also at a place that is hot
for (let i = 0; i < 300; i++) {
  assert.throws(() => one(Symbol('s')), TypeError);
  assert.throws(() => four(Symbol('s'), i), TypeError);
  assert.throws(() => sum(Symbol('s'), i), TypeError);
}

// the order of what runs: each text is made before the next value is asked for
const order = [];
const tell = (n) => ({ toString() { order.push('text ' + n); return n; } });
const ask = (n) => { order.push('ask ' + n); return tell(n); };
for (let i = 0; i < 400; i++) {
  order.length = 0;
  assert.strictEqual(`${ask('a')}:${ask('b')}:${ask('c')}`, 'a:b:c');
  assert.deepStrictEqual(order, ['ask a', 'text a', 'ask b', 'text b', 'ask c', 'text c']);
}

// short texts of three to eight parts are remembered by their parts: the same ones, others, and the same ones in another order
const parts = ['a', 'b', 'ab', 'ba', '', 'c', 'é', '漢', '12', '1', '2'];
const g4 = (a, b, c, d) => `${a}${b}${c}${d}`;
const g5 = (a, b, c, d, e) => `${a}${b}${c}${d}${e}`;
const g6 = (a, b, c, d, e, f) => `${a}${b}${c}${d}${e}${f}`;
const g8 = (a, b, c, d, e, f, g, h) => `${a}${b}${c}${d}${e}${f}${g}${h}`;
const seen = new Map();
let held = [];
for (let i = 0; i < 20000; i++) {
  const p = (n) => parts[((i * 2654435761 >>> 0) >>> n * 3) % parts.length];
  const a = [p(0), p(1), p(2), p(3), p(4), p(5), p(6), p(7)];
  for (const [n, t] of [[4, g4(...a)], [5, g5(...a)], [6, g6(...a)], [8, g8(...a)]]) {
    const right = a.slice(0, n).join('');
    if (t !== right) assert.fail(`${n} parts: ${JSON.stringify(t)} for ${JSON.stringify(a)}`);
    seen.set(t, (seen.get(t) ?? 0) + 1);
    // what is added to one of them does not change it for the others
    if (i % 5 === 0) { let more = t; more += '!'; more += i; held.push(more, right + '!' + i); }
  }
  if (held.length > 3000) { for (let k = 0; k < held.length; k += 2) assert.strictEqual(held[k], held[k + 1]); held = []; }
}
let count = 0;
for (const n of seen.values()) count += n;
assert.strictEqual(count, 80000);
const o = {};
for (let i = 0; i < 20000; i++) { const k = `${i % 40}:${i % 7}:k`; o[k] = (o[k] ?? 0) + 1; }
assert.strictEqual(Object.keys(o).length, 280);
assert.strictEqual(Object.values(o).reduce((a, b) => a + b), 20000);
