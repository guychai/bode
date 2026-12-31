// Texts of ASCII characters are compared without looking up the order of all characters. The answers have to be those of the long way, which the same texts take behind a letter that is none of them.
const assert = require('node:assert');
const all = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i));
const order = ' _-,;:!?.\'"()[]{}@*/\\&#%`^+<=>|~$0123456789aAbBcCdDeEfFgGhHiIjJkKlLmMnNoOpPqQrRsStTuUvVwWxXyYzZ';
assert.strictEqual(all.toSorted((a, b) => a.localeCompare(b)).join(''), order);
let seed = 11;
const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
const pick = (chars, n) => Array.from({ length: random(n) }, () => chars[random(chars.length)]).join('');
const sets = [all, [...'aAbB'], [...'aA -.'], [...'aAe\u0301\u00e9 '], [...'ab\n\t\0\u00ad'], [...'a1 2-']];
const options = [{}, { sensitivity: 'base' }, { sensitivity: 'accent' }, { sensitivity: 'case' }, { caseFirst: 'upper' }, { caseFirst: 'lower', sensitivity: 'case' }, { ignorePunctuation: true }, { numeric: true }];
const collators = options.map((o) => new Intl.Collator('en', o).compare);
for (let i = 0; i < 3000; i++) {
  const set = sets[i % sets.length], a = pick(set, 8), b = i % 3 ? a.slice(0, random(8)) + pick(set, 5) : pick(set, 8);
  for (const [k, compare] of collators.entries()) {
    const way = compare(a, b);
    assert.strictEqual(way, compare(`\u00e9${a}`, `\u00e9${b}`), JSON.stringify([a, b, options[k]]));
    assert.strictEqual(way + compare(b, a), 0, JSON.stringify([a, b, options[k]]));
  }
}
assert.strictEqual('a'.localeCompare('b\u0301'), -1);
assert.strictEqual('n'.localeCompare('n\u0303', 'es'), -1);
assert.strictEqual('nz'.localeCompare('\u00f1a', 'es'), -1);
assert.strictEqual('Item 10'.localeCompare('item 9', undefined, { numeric: true }), 1);
console.log('ok');
