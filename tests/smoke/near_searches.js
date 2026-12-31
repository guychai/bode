// `indexOf`, `includes` and `lastIndexOf` in long and short texts: what is near, far, not there, at the edges, or begins like the text that is looked for many times over.
const assert = require('node:assert');
let seed = 7;
const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
const slowly = (text, part, from) => { for (let i = from; i + part.length <= text.length; i++) if (text.slice(i, i + part.length) === part) return i; return -1; };
const backwards = (text, part, from) => { for (let i = Math.min(from, text.length - part.length); i >= 0; i--) if (text.slice(i, i + part.length) === part) return i; return -1; };
const search = (text, part, from) => [text.indexOf(part, from), text.includes(part, from), text.lastIndexOf(part, from)];
const whole = (text, part) => [text.indexOf(part), text.includes(part), text.lastIndexOf(part)];
const kinds = [0, 1, 7, 8, 9, 15, 16, 17, 40, 63, 64, 65, 255, 256, 257, 300, 1000, 4090, 4097, 4200].map((n) => Array.from({ length: n }, () => 'aaaabé\u0100'[random(7)]).join(''));
const long = 'a'.repeat(5000) + 'b' + 'c'.repeat(9000) + 'd';
for (let round = 0; round < 40; round++) for (const text of kinds) {
  const from = random(text.length + 3), at = random(text.length + 1), length = random(round % 2 ? 4 : 20);
  for (const part of [text.slice(at, at + length), text.slice(at, at + length) + 'x', 'b', 'x']) {
    const a = slowly(text, part, Math.min(from, text.length)), b = backwards(text, part, from), c = slowly(text, part, 0);
    assert.deepStrictEqual(search(text, part, from), [a, a >= 0, b], JSON.stringify([text, part, from]));
    assert.deepStrictEqual(whole(text, part), [c, c >= 0, backwards(text, part, text.length)], JSON.stringify([text, part]));
  }
}
for (let i = 0; i < 300; i++) {
  assert.deepStrictEqual(whole(long, 'b'), [5000, true, 5000]);
  assert.deepStrictEqual(whole(long, 'ab'), [4999, true, 4999]);
  assert.deepStrictEqual(whole(long, 'aac'), [-1, false, -1]);
  assert.deepStrictEqual(whole(long, 'd'), [14000 + 1, true, 14000 + 1]);
  assert.deepStrictEqual(search(long, 'b', i * 20), [i * 20 <= 5000 ? 5000 : -1, i * 20 <= 5000, i * 20 >= 5000 ? 5000 : -1]);
  assert.deepStrictEqual(search(long, 'c', 5000 - 8 + i % 17), [Math.max(5001, 4992 + i % 17), true, 4992 + i % 17 > 5000 ? 4992 + i % 17 : -1]);
}
console.log('ok');
