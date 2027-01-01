// `switch` and chains of `===` over texts in hot code: names of the program, texts that are made, and variables that change between two comparisons.
'use strict';
const words = ['div', 'span', 'article', 'li', 'ul', 'h1', 'a', 'button', 'x', '', 'constructor', '12', 'é', '😀'];
const made = words.map((w) => `${w}!`.slice(0, -1)), others = ['DIV', 'spam', 'articlE', 'l', 'ull', 'h2', 'b', 'butto', 'y', ' ', 'constructo', '13', 'è', '😁'];
const number = (t) => {
  switch (t) {
    case 'div': return 0; case 'span': return 1; case 'article': return 2; case 'li': return 3; case 'ul': return 4; case 'h1': return 5; case 'a': return 6;
    case 'button': return 7; case 'x': return 8; case '': return 9; case 'constructor': return 10; case '12': return 11; case 'é': return 12; case '😀': return 13;
  }
  return -1;
};
const together = (t) => { switch (t) { case 'div': case 'span': case 'li': case 'ul': return 'box'; case 'a': case 'button': return 'press'; default: return 'none'; } };
// the variable has another value after the second comparison, and another type after the third
const changing = (t, u) => {
  let n = 0;
  if (t === 'div') n += 1;
  if (t === 'span') n += 2;
  t = u;
  if (t === 'li') n += 4;
  if (t === 'div') n += 8;
  if (t === 'ul') n += 16;
  t = t.length;
  if (t === 'li') n += 32;
  if (t === 2) n += 64;
  return n;
};
const loop = (list) => { let n = 0; for (const t of list) { if (t !== 'div' && t !== 'span' && t !== 'li') n++; if (t === 'a' || t === 'b' || t === 'x') n += 100; } return n; };
const both = (t, u) => [t === 'li' && u === 'li', t === 'ul' || u === 'ul', t === u, t !== 'a' && u !== 'a'].map(Number).join('');
/** Types that are no texts come late, in the middle of the chain as well. */
const any = (v) => { let r = ''; if (v === 'li') r += 'a'; if (v === 'ul') r += 'b'; if (typeof v !== 'string') r += typeof v; if (v === 'x') r += 'c'; if (v == '12') r += 'd'; return r; };

const all = () => [
  words.map(number).join(), made.map(number).join(), others.map(number).join(), words.map(together).join(), made.map(together).join(),
  words.map((w, i) => changing(w, made[(i + 3) % made.length])).join(), made.map((w, i) => changing(w, words[(i + 1) % words.length])).join(),
  loop(words), loop(made), loop([...words, ...made, ...others]), words.map((w, i) => both(w, made[i])).join(), made.map((w, i) => both(w, others[i])).join(),
].join('\n');
const first = all();
// (names of the program alone at first, then the others)
for (let i = 0; i < 3000; i++) for (const w of words) { number(w); together(w); changing(w, 'li'); both(w, w); any(w); }
if (all() !== first) console.log('differs when hot', all());
for (let i = 0; i < 3000; i++) for (const w of i % 2 ? made : others) { number(w); together(w); changing(w, w); both(w, 'a'); any(w); }
if (all() !== first) console.log('differs after made texts', all());
// (texts that were never compared before, equal to names of the program: those in `made` are old acquaintances by now)
const ways = [(w) => `${w}!`.slice(0, -1), (w) => [...w].join(''), (w) => w.slice(0, 1) + w.slice(1), (w) => JSON.parse(JSON.stringify(w)), (w) => ` ${w} `.trim(), (w) => Buffer.from(w).toString()];
const wrong = new Set();
for (let i = 0; i < 6000; i++) {
  const k = i % words.length, w = words[k], make = ways[i % ways.length], what = `${make} ${w}`;
  if (number(make(w)) !== k) wrong.add(`number ${what}`);
  if (together(make(w)) !== together(w)) wrong.add(`together ${what}`);
  if (changing(make(w), make('li')) !== changing(w, 'li')) wrong.add(`changing ${what}`);
  if (both(make(w), make('ul')) !== both(w, 'ul')) wrong.add(`both ${what}`);
  if (any(make(w)) !== any(w)) wrong.add(`any ${what}`);
  if (loop([make(w), make('a')]) !== loop([w, 'a'])) wrong.add(`loop ${what}`);
}
console.log([...wrong].sort().join('\n') || 'fresh texts as the others');
console.log(first);
for (let i = 0; i < 2000; i++) any(words[i % 8]);
console.log([12, null, undefined, true, 12n, 'li', made[3], 'x', made[8], '12', made[11], { toString: () => '12' }, Symbol('li')].map(any).join());

// The collector takes texts that were compared, and their places go to others.
let found = 0;
for (let i = 0; i < 60000; i++) { const t = `w${i % 900}`; switch (t) { case 'w1': case 'w2': found++; break; case 'w3': found += 2; break; case 'w899': found += 3; } }
console.log(found);
