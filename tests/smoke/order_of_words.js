'use strict';
// Languages with letters of two characters (Serbian lj, nj and dž, Croatian, Danish aa, Welsh, Czech ch) sort words without marks in their own way, too, whatever
// says that it is this language: "sr-ME" and "sh" are written in Latin letters without saying so. The digests are of all pairs of letters. Compared with Node.
const assert = require('node:assert');
const { createHash } = require('node:crypto');
const letters = [...'abcdeghjklmnrstuvyzACDHJLNZ09 -'], pairs = letters.flatMap((a) => letters.map((b) => a + b));
const words = ['ljubav', 'lopta', 'luk', 'lz', 'njegov', 'noga', 'nz', 'dzak', 'dz', 'duh', 'chata', 'cz', 'hrad', 'ddd', 'llama', 'aab', 'aa', 'az', 'yoga', 'iz', 'LJ', 'Lz', 'NJ', 'NN'];
for (const l of ['en', 'sr', 'sr-Latn', 'sr-Latn-RS', 'sr-Latn-BA', 'sr-ME', 'sr-Cyrl-ME', 'sr-BA', 'sr-XK', 'sh', 'hr', 'bs', 'bs-Cyrl', 'sl', 'da', 'nb', 'cs', 'sk', 'cy', 'es', 'es-u-co-trad', 'lt', 'et', 'hu', 'tr', 'az', 'uz', 'uz-Cyrl', 'ha', 'ig', 'vi', 'de-AT', 'mk']) {
  const { compare } = new Intl.Collator(l), sorted = [...pairs, ...words].sort(compare), h = createHash('sha256');
  for (let i = 1; i < sorted.length; i++) h.update(`${sorted[i - 1]}${compare(sorted[i - 1], sorted[i])}`);
  for (const w of words) assert.strictEqual(w.localeCompare('m', l), compare(w, 'm'));
  console.log(l, h.digest('hex').slice(0, 12), [...words].sort((a, b) => a.localeCompare(b, l)).join(' '));
}
// the same with marks, characters that count nothing and digits of others in between
const texts = [['lq', 'lj'], ['ljlj\u0f72', 'lj\u0663j\u0f72'], ['ljlj\u0f72', 'llLj\u0f72'], ['lj\u0663j\u0f72', 'llLj\u0f72'], ['\u0361Lqj\u0361E', '\u0361Lj'], ['jN\u034fjNNFj', 'jN\u034fjNjj'], ['l\u034fj', 'lz'], ['l\u0301j', 'lz'], ['nj\u0301', 'nz'], ['d\u017e', 'dz'], ['\u01c9', 'lj'], ['\u01c9', 'lz'], ['NJ', 'NN'], ['\u10f2NJ', '\u10f2NN']];
for (const l of ['sr-Latn', 'hr', 'bs', 'sr', 'en']) for (const sensitivity of ['variant', 'case', 'base']) {
  const { compare } = new Intl.Collator(l, { sensitivity });
  console.log(l, sensitivity, texts.map(([a, b]) => { assert.strictEqual(compare(b, a) + compare(a, b), 0); assert.strictEqual(a.localeCompare(b, l, { sensitivity }), compare(a, b)); return compare(a, b); }).join(' '));
}
