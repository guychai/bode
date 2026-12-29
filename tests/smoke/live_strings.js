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

// Few but large strings that die are gone soon, also among many that live
if (!process.env.BODE_GC && !process.env.BODE_JIT) {
  const before = process.memoryUsage.rss(); let most = 0, keep;
  for (let i = 0; i < 1500; i++) { keep = 'x'.repeat(400000 + i) + i; keep = keep.replace('x', 'y'); if (i % 50 === 0) most = Math.max(most, process.memoryUsage.rss()); }
  assert(most - before < 250e6, `memory grew by ${((most - before) / 1e6).toFixed()} MB with ${keep.length} units`);
}
right();

// Memory does not grow with the strings that were made beside many that live: they take the places of those that have died
if (!process.env.BODE_GC && !process.env.BODE_JIT) {
  const start = process.memoryUsage.rss(), more = []; for (let i = 0; i < 1e6; i++) more.push(text(i));
  let keep; const make = (n) => { for (let i = 0; i < n; i++) keep = long.slice(i % 1000, i % 1000 + 20); };
  make(1e6); const before = process.memoryUsage.rss(); make(2e7);
  const grown = (process.memoryUsage.rss() - before) / 1e6;
  assert(grown < 20, `memory grew by ${grown.toFixed()} MB beside ${more.length} live strings, ${keep}`);
  const all = (process.memoryUsage.rss() - start) / 1e6;
  assert(all < 100, `${more.length} live strings and the places of dead ones take ${all.toFixed()} MB`);
}
console.log('ok');
