'use strict';
// Properties and classes of strings: the longest one first, forwards and backwards, in both cases of letters, and what is left when more follows.
const out = (name, re, texts) => {
  const parts = [];
  for (let round = 0; round < 300; round++) {
    parts.length = 0;
    for (const text of texts) {
      re.lastIndex = 0;
      const all = [];
      if (re.global) { for (const m of text.matchAll(re)) all.push(`${m.index}+${m[0].length}`); } else { const m = re.exec(text); all.push(m ? `${m.index}:${m[0]}` : '-'); }
      parts.push(all.join(','));
    }
  }
  console.log(name, parts.join(' | '));
};
const emoji = ['a', '1', '1\uFE0F\u20E3', '#\uFE0F', '\u{1F600}', '\u{1F468}', '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}', '\u{1F468}\u200D\u{1F469}\u200D', '\u{1F468}\u{1F3FD}', '\u{1F1E9}\u{1F1EA}', '\u{1F1E9}',
  '\u{1F1E9}\u{1F1E9}\u{1F1EA}', '\u4E2D', '\uD83D', '\uDE00', '\uD83D\uD83D\uDE00', '', '\u2764\uFE0F\u200D\u{1F525}', '\u2764', '\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}', 'x\u{1F600}y\u{1F1E9}\u{1F1EA}z\u{1F468}\u200D\u{1F469}\u200D\u{1F467}'];
out('whole', /^\p{RGI_Emoji}$/v, emoji);
out('all', /\p{RGI_Emoji}/gv, emoji);
out('any number', /\p{RGI_Emoji}*/gv, emoji);
out('lazy', /^\p{RGI_Emoji}+?$/v, emoji);
out('behind', /(?<=\p{RGI_Emoji})./gsv, emoji);
out('not behind', /(?<!\p{RGI_Emoji})$/v, emoji);
out('keycaps', /^[\p{Emoji_Keycap_Sequence}\p{RGI_Emoji_Flag_Sequence}]/v, emoji);
out('without', /[\p{RGI_Emoji}--\q{\u{1F600}|\u{1F1E9}\u{1F1EA}}]/gv, emoji);
const words = ['abc', 'abcd', 'ab', 'a', 'b', 'xabcdx', 'ABCD', 'aBx', 'STRASSE', 'stra\u00DFe', '\u212A', 'kelvin', '', 'zzz', 'abcabcd'];
out('nested', /[\q{abcd|abc|ab|a|xyz|xy|zz}]/gv, words);
out('nested, more follows', /^[\q{abcd|abc|ab|a|abcabcd}](?=c)/v, words);
out('until', /^[\q{abcd|abc|ab|a}]+$/v, words);
out('with an empty one', /[\q{abcd|bc||ab}b]/gv, words);
out('only strings', /[\q{abcd|bcd|cd}]/v, words);
out('both cases', /[\q{ABCD|abc|aB|kELVIN|ke|\u017Ftrass|zZ}k]/giv, words);
out('backwards', /(?<=^[\q{ABCD|abc|bc|ab|d}]+)(.?)/giv, words);
out('captured', /([\q{abcd|abc|ab}])(\1)?/v, words);
const many = Array.from({ length: 500 }, (_, i) => i.toString(26).replace(/\d/g, (d) => 'qrstuvwxyz'[d]) + (i % 3 ? '_' : ''));
const re = new RegExp(`^[\\q{${many.join('|')}}]`, 'v');
let sum = 0;
for (let i = 0; i < 700; i++) { const m = re.exec(i.toString(26).replace(/\d/g, (d) => 'qrstuvwxyz'[d]) + (i % 2 ? '_' : 'k')); sum = sum * 31 + (m ? m[0].length : 9) | 0; }
console.log('many', sum);
console.log('long', new RegExp(`^[\\q{${'ab'.repeat(3000)}|${'ab'.repeat(2999)}ac}]$`, 'v').test('ab'.repeat(2999) + 'ac'));
console.log('prefixes', new RegExp(`^[\\q{${Array.from({ length: 200 }, (_, i) => 'a'.repeat(i + 1)).join('|')}}]b`, 'v').exec('a'.repeat(150) + 'b')[0].length);
