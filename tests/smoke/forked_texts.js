// Many texts that grow from the same beginnings, as those of a search that tries several ways: the beginnings are shared, and not copied for each of them
'use strict';
const assert = require('node:assert');
const rss = () => process.memoryUsage.rss() / 1e6;

/** All texts of `steps` letters that a search goes on with which keeps `most` of them: both letters are tried behind each. */
function search(steps, most, letters) {
  let all = [''];
  for (let step = 0; step < steps; step++) {
    const next = [];
    for (const text of all) { if (next.length >= most) break; next.push(text + letters[0], text + letters[1]); }
    all = next;
  }
  return all;
}
const before = rss(), found = search(2000, 600, ['a', 'b']), grown = rss() - before;
if (process.argv[2]) console.log(grown);
// nobody has read them yet, for which a text has to be in one piece. With a beginning of its own for each, this takes some 600 MB
assert(grown < 200, `${found.length} texts of ${found[0].length} units take ${grown} MB`);

// each is what it would be if it had been made alone: the one with number n ends with the digits of n
const ends = (n, width, letters) => Array.from({ length: width }, (_, i) => letters[(n >> (width - 1 - i)) & 1]).join('');
assert.strictEqual(found.length, 600);
for (let n = 0; n < 600; n += 7) assert.strictEqual(found[n], one(2000, n, ['a', 'b']));
function one(steps, n, letters) { return letters[0].repeat(steps - 12) + ends(n, 12, letters); }

// letters of two bytes behind ones of one, pairs, and texts that are read and compared on the way
for (const letters of [['a', 'é'], ['\u4e00', 'b'], ['\u{1f600}', '-'], ['one ', 'or another ']]) {
  const some = search(300, 90, letters);
  for (let n = 0; n < some.length; n++) assert.strictEqual(some[n], one(300, n, letters));
}
let kept = ['begin '], plain = ['begin '];
for (let k = 0; k < 400; k++) {
  const at = k % kept.length, end = `${k},`;
  if (k % 3 === 0) assert.strictEqual(kept[at].charCodeAt(kept[at].length - 1), plain[at].charCodeAt(plain[at].length - 1));
  kept.push(kept[at] + end, kept[at] + '-');
  plain.push([...plain[at], ...end].join(''), [...plain[at], '-'].join(''));
  assert(kept.at(-1) === plain.at(-1) && kept.at(-1) !== kept.at(-2) && kept[at] < kept.at(-1));
}
assert.deepStrictEqual(kept, plain);
