// Texts that were joined do not hold much more memory than they are long: not after something short came to their end, not when a longer one that began with them is dead,
// and not once they stop growing.
'use strict';
const assert = require('node:assert');
const v8 = require('node:v8');
v8.setFlagsFromString('--expose-gc');
const gc = require('node:vm').runInNewContext('gc');
// (lengths over a whole octave: room that doubles suits some lengths better than others)
const COUNT = 100, length = (i) => 2 * Math.round(66000 * 2 ** (i % COUNT / COUNT)), mb = () => process.memoryUsage.rss() / 1e6;
const half = (i, n) => { let t = 'text ' + i + ' '; while (t.length < n) t = t + t; return [t.slice(0, n)].join(''); };
const whole = (i) => { const n = length(i) / 2, t = half(i, n) + half(i + 1, n); assert.strictEqual(t.charCodeAt(n), 116); return t; };
const ways = {
  'a short end': (i) => whole(i) + '2',
  'ends, one after the other': (i) => { let t = whole(i); for (const end of [i, '-', i + 1]) t += end; return t; },
  'the front of a longer text that is dead': (i) => { const t = whole(i) + 'x', long = t + half(i, length(i)); assert.strictEqual(long.charCodeAt(t.length), 116); return t; },
  'a loop that is over': (i) => { let t = ''; for (let k = 0; t.length < length(i); k++) t += i % 2 ? 'abcdefghij' : 'klmnopqrst'; assert.strictEqual(t.charCodeAt(t.length - 1), i % 2 ? 106 : 116); return t; },
};
// (all of them stay: what one way gave back would hide what the next one takes)
const all = [];
let memory = 0, characters = 0;
for (const name in ways) {
  gc(); gc();
  const before = mb(), kept = [];
  for (let i = 0; i < COUNT; i++) kept.push(ways[name](i));
  all.push(kept);
  gc(); gc();
  const grown = mb() - before, text = kept.reduce((sum, t) => sum + t.length, 0) / 1e6;
  if (process.argv[2]) console.log(`${name}: ${text.toFixed(1)} million characters, ${grown.toFixed()} MB`);
  memory += grown; characters += text;
  // and they can go on where they were
  for (let i = 0; i < COUNT; i++) { const t = kept[i], more = t + 'and more' + i; assert.strictEqual(more.length, t.length + ('and more' + i).length); assert(more.startsWith(t.slice(0, 50)) && more.endsWith('and more' + i) && more.slice(t.length - 3, t.length) === t.slice(-3)); }
}
assert.strictEqual(all.length, 4);
// two bytes for each character (Node needs one), and what comes free meanwhile
if (!process.env.BODE_GC && !process.env.BODE_JIT) assert(memory < characters * 3.5, `${memory.toFixed()} MB for ${characters.toFixed()} million characters`);
console.log('ok');
