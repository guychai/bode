// Replacements with `$` in them, which machine code puts together itself: what stands for a capture, what for itself, and where the text is short, long or empty.
'use strict';
const RES = [/(b)(c)?/, /(b)(c)?/g, /(a)|(b)|(c)/g, /(?<n>b)(.)/g, /b*/g, /(x)?/g, /^(.)(.)(.)(.)(.)(.)(.)(.)(.)(.)/, 'b', ''];
const BY = ['$1', '<$1>', '$1$2', '$2-$1', '$&', '[$&$&]', '$$', '$$1', '$$$1', 'x$', '$', '$0', '$3', '$9', '$10', '$1a', '$11', '$01', '$`', "$'", '$<n>', '$<n', '$<', 'é$1é', '$&'.repeat(20), '$1'.repeat(30) + 'ende', '$ $1', '$1$', ''];
const TEXTS = ['', 'b', 'bc', 'abc', 'abcabcabcabcabc', 'xbx', 'ébcé', '😀b😀c', 'abcdefghijklmnop'.repeat(3), 'b'.repeat(300), 'b'.repeat(2500), 'nothing here'];
const put = (s, re, by) => s.replace(re, by);
let h = 0, n = 0;
for (let round = 0; round < 70; round++) for (const re of RES) for (const s of TEXTS.slice(0, round < 68 ? 9 : 12)) for (const by of BY) {
  const r = put(s, re, by), last = `${RegExp.$1}|${RegExp.lastMatch.length}`;
  for (let i = 0; i < r.length; i++) h = (Math.imul(h, 31) + r.charCodeAt(i)) | 0;
  h = (h + r.length + last.length) | 0; n++;
  if (round === 69 && s === 'abcabcabcabcabc') console.log(`${re} ${JSON.stringify(by.slice(0, 12))} ${r.slice(0, 60)} ${last}`);
}
// what is left when a match at the beginning or the end is taken away is a part of the text, or all of it, or nothing
for (const re of [/^-+/, /-+$/, /^-*/, /-*$/, /^-+$/, /^-+/g, /-/, /^/, /$/, /^(?:-)|x$/]) for (const s of ['', '-', '--', '-a', 'a-', 'ab', '--ab--', '-é', 'x', `--${'long '.repeat(20)}--`, `${'q'.repeat(3000)}-`, '-😀']) {
  let r = '';
  for (let i = 0; i < 100; i++) r = put(s, re, '');
  for (let i = 0; i < r.length; i++) h = (Math.imul(h, 31) + r.charCodeAt(i)) | 0;
  h = (h + r.length + RegExp.lastMatch.length + RegExp.leftContext.length) | 0; n++;
}
console.log(n, h);
