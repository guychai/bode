// Texts of the first 256 characters are compared without looking up the order of all characters. The answers have to be those of the long way, which the same texts take behind a letter that is none of them.
const assert = require('node:assert');
const all = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i));
const order = ' _-,;:!?.\'"()[]{}@*/\\&#%`^+<=>|~$0123456789aAbBcCdDeEfFgGhHiIjJkKlLmMnNoOpPqQrRsStTuUvVwWxXyYzZ';
assert.strictEqual(all.toSorted((a, b) => a.localeCompare(b)).join(''), order);
let seed = 11;
const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
const pick = (chars, n) => Array.from({ length: random(n) }, () => chars[random(chars.length)]).join('');
const sets = [all, [...'aAbB'], [...'aA -.'], [...'aAe\u0301\u00e9 '], [...'ab\n\t\0\u00ad'], [...'a1 2-'], [...'a0129.\u00b2 \u00bd'], Array.from({ length: 96 }, (_, i) => String.fromCharCode(160 + i)), [...'aAoOzZnN\u00e4\u00c4\u00e5\u00e6\u00f6\u00d6\u00f1\u00e0\u00df\u00fc\u0301']];
const options = [{}, { sensitivity: 'base' }, { sensitivity: 'accent' }, { sensitivity: 'case' }, { caseFirst: 'upper' }, { caseFirst: 'lower', sensitivity: 'case' }, { ignorePunctuation: true }, { numeric: true }, { numeric: true, sensitivity: 'base' }, { numeric: true, sensitivity: 'case', caseFirst: 'upper' }, { numeric: true, ignorePunctuation: true }];
const collators = options.map((o) => new Intl.Collator('en', o).compare);
for (const l of ['sv', 'de', 'de-u-co-phonebk', 'es', 'da', 'fr-CA', 'cs', 'th']) { options.push(l); collators.push(new Intl.Collator(l).compare); }
for (let i = 0; i < 6000; i++) {
  const set = sets[i % sets.length], a = pick(set, 8), b = i % 3 ? a.slice(0, random(8)) + pick(set, 5) : pick(set, 8);
  for (const [k, compare] of collators.entries()) {
    const way = compare(a, b);
    assert.strictEqual(way, compare(`\u0436${a}`, `\u0436${b}`), JSON.stringify([a, b, options[k]]));
    assert.strictEqual(way + compare(b, a), 0, JSON.stringify([a, b, options[k]]));
  }
}
assert.strictEqual('a'.localeCompare('b\u0301'), -1);
assert.strictEqual('n'.localeCompare('n\u0303', 'es'), -1);
assert.strictEqual('nz'.localeCompare('\u00f1a', 'es'), -1);
assert.strictEqual('Item 10'.localeCompare('item 9', undefined, { numeric: true }), 1);
for (const [l, sorted] of [['sv', 'abcz\u00e5\u00e4\u00f6'], ['de', 'a\u00e4bco\u00f6z\u00e5'], ['es', 'n\u00f1o']]) if (l !== 'de') assert.strictEqual([...sorted].reverse().sort((a, b) => a.localeCompare(b, l)).join(''), sorted, l);
assert.deepStrictEqual(['file 10', 'File 9', 'file 009', 'file 11', 'file', 'file x'].sort(new Intl.Collator('en', { numeric: true }).compare), ['file', 'file 009', 'File 9', 'file 10', 'file 11', 'file x']);
// the last language is kept, and others are asked for in between
for (let i = 0; i < 300; i++) { assert.strictEqual('\u00e4'.localeCompare('z', i % 3 ? 'de' : 'sv'), i % 3 ? -1 : 1); assert.strictEqual('a'.localeCompare('\u00e4'), -1); }
assert.throws(() => 'a'.localeCompare('b', 'x'), RangeError);
assert.throws(() => 'a'.localeCompare('b', 'x'), RangeError);
console.log('ok');
