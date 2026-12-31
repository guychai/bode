// Texts that begin with the same text, `x + 'a'` and `x + 'b'` and what is made of these in turn: each is what it has to be, in whatever way they are kept,
// also where one of them is added to another, and where it is read in between.
'use strict';
const assert = require('node:assert');

/** The text with number `n`: what it is made of is known, so that it can be made once more unit by unit. */
const parts = [];
const make = (text, from, units) => { parts.push([text, from, units]); return parts.length - 1; };
const whole = (n) => { const all = []; for (; n >= 0; n = parts[n][1]) all.push(parts[n][2]); return all.reverse().join(''); };
const right = (n) => { const w = whole(n), t = parts[n][0]; assert.strictEqual(t.length, w.length); assert.strictEqual(Buffer.compare(Buffer.from(t, 'utf16le'), Buffer.from(w, 'utf16le')), 0, `text ${n}`); };

function branch(text, end) { return text + end; }
function ends(text, one, two) { return [text + one, text + two, text + two + one, text + one + two + one]; }

for (const [first, rounds, wide] of [[1, 90, false], [57, 70, true], [120, 40, false], [380, 60, true], [500, 30, false]]) {
  parts.length = 0;
  const start = (wide ? 'ж' : '').padEnd(first, 'xyz0123');
  let last = [make(start, -1, start)];
  for (let i = 0; i < rounds; i++) {
    const next = [];
    for (const n of last) {
      for (const end of ['a', 'b', i % 7 === 0 ? 'é…' : 'cd']) next.push(make(branch(parts[n][0], end), n, end));
      // (some are read, which puts them together)
      if (i % 5 === n % 5) assert.strictEqual(parts[n][0].charCodeAt(0), start.charCodeAt(0));
    }
    // not more than a few go on, and never the same place among the three
    last = next.filter((_, k) => (k + i) % 4 === 0).slice(-20);
    if (last.length === 0) last = next.slice(0, 2);
  }
  for (let n = 0; n < parts.length; n += rounds > 50 ? 3 : 1) right(n);
}

// a short text that is such a branch comes behind another one: behind the text that it begins with itself, in the same buffer, too
for (let round = 0; round < 400; round++) {
  const n = (round % 2 ? 64 : 250) + round % 60;
  let x = 'q'.repeat(n - 8) + String(round).padStart(6, '0'), kept = [];
  for (let i = 0; i < 5; i++) { kept.push(x + '!'); x += '.'; }
  const text = [...x].join(''), p = x + 'A', q = x + 'B', r = x + 'C';
  assert.strictEqual(x + q, [text, text, 'B'].join(''));
  assert.strictEqual(p + r, [text, 'A', text, 'C'].join(''));
  const s = p + 'z', u = p + q + r;
  assert.strictEqual(u, [text, 'A', text, 'B', text, 'C'].join(''));
  assert.strictEqual(s, [text, 'Az'].join(''));
  assert.strictEqual(`${x}<${x + 'D'}>${q + 'E'}`, [text, '<', text, 'D>', text, 'BE'].join(''));
  assert.deepStrictEqual(ends(x, 'm', q), [[text, 'm'].join(''), [text, text, 'B'].join(''), [text, text, 'Bm'].join(''), [text, 'm', text, 'Bm'].join('')]);
  // (not read before, behind texts that are always copied, and behind those that begin a buffer)
  for (const first of ['f', 'f'.repeat(63), 'f'.repeat(64), 'f'.repeat(200)]) {
    const again = x + (round & 7), behind = first + again;
    assert.strictEqual(behind + '.', [first, text, round & 7, '.'].join(''));
  }
  for (let i = 0; i < 5; i++) assert.strictEqual(kept[i], ['q'.repeat(n - 8), String(round).padStart(6, '0'), '.'.repeat(i), '!'].join(''));
  // as names, in comparisons and as numbers
  const o = { [p]: 1, [q]: 2 }; o[x + 'A']++; assert.deepStrictEqual(Object.values(o), [2, 2]);
  assert(p < q && q > p && p !== q && x + 'A' === p && new Map([[p, 1]]).get([text, 'A'].join('')) === 1);
}

// texts that are in no buffer: what is added again and again, short and long, in sums and alone, while it is a name as well
for (const n of [40, 63, 64, 65, 200, 505, 511, 512, 600]) {
  const x = ['n'.repeat(n - 3), 'abc'].join(''), names = { [x]: 0 }, all = [];
  for (let i = 0; i < 300; i++) { all.push(x + i); if (i % 3 === 0) all.push(x + '/' + i + '.js'); if (i % 50 === 0) all.push(x + x, x + 'y'.repeat(200)); names[x]++; if (i % 7 === 0) assert.strictEqual(all.at(-1).slice(0, n), x); }
  let k = 0;
  for (let i = 0; i < 300; i++) {
    assert.strictEqual(all[k++], [x, i].join(''));
    if (i % 3 === 0) assert.strictEqual(all[k++], [x, '/', i, '.js'].join(''));
    if (i % 50 === 0) { assert.strictEqual(all[k++], [x, x].join('')); assert.strictEqual(all[k++], [x, 'y'.repeat(200)].join('')); }
  }
  assert.strictEqual(names[x], 300);
}

// it takes no copy of the beginning for each: a million units of beginnings, 40,000 times, would be more memory than there is time for
function chain(rounds, most) { let acc = ['']; for (let i = 0; i < rounds; i++) { const out = []; let n = 0; for (const x of acc) { if ((n += 2 * x.length) > most) break; out.push(x + 'a', x + 'b'); } acc = out; } return acc; }
const made = chain(700, 400000);
assert(made.length > 500 && made.every((t) => t.length === 700));
assert(/^[ab]+$/.test(made.join('')) && new Set(made).size === made.length);
console.log('ok');
