// Patterns with many groups, as tools that highlight sources make them: the result of each match, with those that took no part, up to and beyond what machine code makes itself.
'use strict';
let h = 0;
const add = (n) => { h = (Math.imul(h, 31) + n) | 0; };
for (const count of [15, 16, 17, 40, 63, 64, 100, 126, 127, 128, 129, 200]) for (const names of [false, true]) {
  const words = Array.from({ length: count }, (_, i) => `k${i.toString(36)}x`);
  const re = new RegExp(words.map((w, i) => (names && i % 9 === 0 ? `(?<n${i}>${w})` : `(${w})`)).join('|'), 'g'), text = words.map((w, i) => w + ' '.repeat(i % 5)).join('') + 'the end';
  const step = (at) => { re.lastIndex = at; return re.exec(text); };
  let last;
  for (let round = 0; round < 3; round++) for (let at = 0, m; (m = step(at)) !== null; at = re.lastIndex) {
    last = m;
    add(m.length); add(m.index); add(m.findIndex((x, i) => i > 0 && x !== undefined)); add(m.filter((x) => x === undefined).length); add(m[0].length); add(m.input === text ? 1 : 2);
    if (names) add(Object.values(m.groups).filter((x) => x !== undefined).length + Object.keys(m.groups).length);
    if (RegExp['$+'] !== (m[count] ?? '') || RegExp.lastMatch !== m[0] || RegExp.$9 !== (m[9] ?? '')) throw new Error(`${count}: ${RegExp['$+']} ${RegExp.lastMatch}`);
  }
  console.log(count, names, last.index, last.length, last.at(-1), text.replace(re, '<$1$9>').length, text.split(re).length, text.match(re).length, h);
}
