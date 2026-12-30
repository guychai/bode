// Many strings that live long, others that die among them, and what may happen to their texts and their places meanwhile.
'use strict';
const assert = require('node:assert');
const v8 = require('node:v8');
v8.setFlagsFromString('--expose-gc');
const gc = require('node:vm').runInNewContext('gc');
const N = 40000, text = (i) => 'live string number ' + i;
const live = Array.from({ length: N }, (_, i) => text(i));
const right = (from = 0) => { for (let i = from; i < N; i++) if (live[i] !== undefined && live[i] !== text(i)) assert.fail(`string ${i} is ${JSON.stringify(live[i])}`); };
const churn = (n) => { let s = 0; for (let i = 0; i < n; i++) s += ('t' + i).length + text(i).slice(3, 19).length; return s; };
gc(); gc(); right();
churn(300000); right();

// Old strings that are appended to: their text goes to a buffer, which others share, and they are all that shows that it is in use.
const grown = [];
for (let round = 0; round < 6; round++) {
  for (let i = round; i < N; i += 997) { let s = live[i]; for (let k = 0; k < 40; k++) s += 'more text to append ' + k; if (round & 1) grown.push([i, s]); }
  churn(60000); gc(); churn(60000); right();
}
for (const [i, s] of grown) { let want = text(i); for (let k = 0; k < 40; k++) want += 'more text to append ' + k; assert.strictEqual(s, want); }

// Some of them die, their places are taken, and those that take them live or die
for (let round = 0; round < 8; round++) {
  for (let i = round; i < N; i += 64 >> (round % 4)) live[i] = undefined;
  churn(50000); gc();
  for (let i = 0; i < N; i++) if (live[i] === undefined && i % 3 !== round % 3) live[i] = text(i);
  churn(50000); right();
}

// Parts of old strings, joined ones read late, names, and keys of weak maps' values
const long = live.slice(0, 2000).join('/'), parts = [], links = [], byName = {}, weak = new WeakMap(), keys = [];
for (let i = 0; i < 3000; i++) {
  parts.push([i, long.slice(i * 5, i * 5 + 300)]);
  links.push([i, text(i) + ' and ' + text(i + 1) + ' and a third that is long enough']);
  byName['name ' + i] = i; const k = {}; keys.push(k); weak.set(k, 'kept by its key ' + i);
}
churn(200000); gc(); churn(100000); gc();
for (const [i, p] of parts) assert.strictEqual(p, long.slice(i * 5, i * 5 + 300));
for (const [i, l] of links) assert.strictEqual(l, `${text(i)} and ${text(i + 1)} and a third that is long enough`);
for (let i = 0; i < 3000; i++) { assert.strictEqual(byName['name ' + i], i); assert.strictEqual(weak.get(keys[i]), 'kept by its key ' + i); }
assert.strictEqual(Object.keys(byName).length, 3000);

// Strings of all lengths and kinds come where others died: each has the text that it was made with, whatever the one before left there
{
  const abc = 'abcdefghijklmnopqrstuvwxyz0123456789'.repeat(30), kept = new Array(5000), want = new Array(5000);
  const kinds = [
    (i, n) => [abc.slice(i % 36, i % 36 + n), i % 36, n],                              // a copy, or a part if it is long
    (i, n) => [abc.slice(i % 36, i % 36 + (n >> 1)) + abc.slice(i % 36 + (n >> 1), i % 36 + n), i % 36, n],
    (i, n) => [abc.slice(i % 36, i % 36 + n).toUpperCase().toLowerCase(), i % 36, n],
    (i, n) => [Array.from(abc.slice(i % 36, i % 36 + n)).join(''), i % 36, n],
    (i, n) => [JSON.parse('"' + abc.slice(i % 36, i % 36 + n) + '"'), i % 36, n],
  ];
  for (let round = 0; round < 12; round++) {
    for (let i = 0; i < 30000; i++) {
      const n = round % 3 === 0 ? 1 + i % 32 : round % 3 === 1 ? 20 + i % 25 : [3, 31, 32, 33, 64, 65, 200, 700][i % 8], [s, from, len] = kinds[(i + round) % (i % 50 ? 3 : 5)](i, n);
      if (i % 6 === round % 6) { const at = (i * 7 + round) % 5000; kept[at] = s; want[at] = [from, len]; }
    }
    if (round % 4 === 3) gc();
    for (let i = 0; i < 5000; i++) if (kept[i] !== undefined && (kept[i].length !== want[i][1] || !abc.startsWith(kept[i], want[i][0]))) assert.fail(`round ${round}, string ${i} is ${JSON.stringify(kept[i])}, not ${want[i][1]} units from ${want[i][0]}`);
  }
}

// Few but large strings that die are gone soon, also among many that live
if (!process.env.BODE_GC && !process.env.BODE_JIT) {
  const before = process.memoryUsage.rss(); let most = 0, keep;
  for (let i = 0; i < 1500; i++) { keep = 'x'.repeat(400000 + i) + i; keep = keep.replace('x', 'y'); if (i % 50 === 0) most = Math.max(most, process.memoryUsage.rss()); }
  assert(most - before < 250e6, `memory grew by ${((most - before) / 1e6).toFixed()} MB with ${keep.length} units`);
}
right();

console.log('ok');
