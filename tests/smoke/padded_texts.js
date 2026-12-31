// padStart, padEnd and repeat in hot code: constant and changing widths, fillers of several units, halves of pairs, long texts, and what is no constant.
const assert = require('assert');
const texts = ['', '5', 'ab', 'abc', 'abcd', 'é1', '\u{1F600}', 'twelve chars', 'x'.repeat(70), 'q'.repeat(3000) + 'z'];
const plain = (s, n, fill, front) => { if (n <= s.length || fill === '') return s; let p = ''; while (p.length < n - s.length) p += fill; p = p.slice(0, n - s.length); return front ? p + s : s + p; };
const ways = [
  [(s) => s.padStart(2, '0'), 2, '0', true], [(s) => s.padStart(4, '0'), 4, '0', true], [(s) => s.padStart(8), 8, ' ', true], [(s) => s.padStart(1, '-'), 1, '-', true], [(s) => s.padStart(64, 'ab'), 64, 'ab', true],
  [(s) => s.padStart(65, 'ab'), 65, 'ab', true], [(s) => s.padEnd(20), 20, ' ', false], [(s) => s.padEnd(3, 'xyz1'), 3, 'xyz1', false], [(s) => s.padEnd(7, '\u{1F600}'), 7, '\u{1F600}', false], [(s) => s.padEnd(9, ''), 9, '', false],
  [(s) => s.padEnd(5, undefined), 5, ' ', false], [(s) => s.padStart(0, '0'), 0, '0', true], [(s) => s.padStart(-3, '0'), -3, '0', true], [(s) => s.padStart(80, '0123456789'), 80, '0123456789', true],
];
for (const [f, n, fill, front] of ways) {
  const want = texts.map((s) => plain(s, n, fill, front));
  for (let i = 0; i < 12000; i++) { const k = i % texts.length, r = f(texts[k]); if (r !== want[k] || r.length !== want[k].length) assert.fail(`${f} of ${texts[k].slice(0, 20)}: ${r}`); }
}
const pad = (s, n, fill) => s.padStart(n, fill), deep = (n) => '  '.repeat(n), line = (n) => '-'.repeat(n), odd = (n) => 'abcdefg'.repeat(n), any = (s, n) => s.repeat(n), none = (n) => ''.repeat(n);
for (let i = 0; i < 20000; i++) {
  const n = i % 80;
  if (pad('ab', n, 'xy') !== plain('ab', n, 'xy', true) || none(n) !== '') assert.fail(`pad ${n}`);
  if (deep(n).length !== 2 * n || deep(n).trim() !== '' || line(n) !== '-'.padEnd(n, '-').slice(0, n) || odd(n) !== Array(n + 1).join('abcdefg') || any(texts[i % 5], n).length !== texts[i % 5].length * n) assert.fail(`repeat ${n}`);
}
// two texts made of one ready text do not change each other
const a = deep(3) + 'a', b = deep(3) + 'b';
assert.deepStrictEqual([a, b, deep(3)], ['      a', '      b', '      ']);
assert.strictEqual(deep(2.9), '    ');
assert.strictEqual(deep('3'), '      ');
for (const wrong of [-1, Infinity, -0.5]) if (wrong === -0.5) assert.strictEqual(deep(wrong), ''); else assert.throws(() => deep(wrong), RangeError);
assert.throws(() => 'a'.padStart(2 ** 30, 'b'), RangeError);
// changed methods
const own = String.prototype.padStart, times = String.prototype.repeat;
String.prototype.padStart = function() { return 'mine'; }; String.prototype.repeat = function(n) { return `mine ${n}`; };
assert.strictEqual(ways[0][0]('5'), 'mine'); assert.strictEqual(deep(2), 'mine 2');
String.prototype.padStart = own; String.prototype.repeat = times;
assert.strictEqual(ways[0][0]('5'), '05'); assert.strictEqual(deep(2), '    ');
console.log('padded_texts: ok');
