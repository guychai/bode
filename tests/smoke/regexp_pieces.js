'use strict';
// The texts that patterns cut out, of all lengths around those that have a way of their own: short, long, whole, empty, absent, with large units and halves of pairs.
const crypto = require('node:crypto');
const sum = (x) => crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 16);
const base = 'The quick brown fox jumps over the lazy dog, 0123456789 times and again;', large = [...base].map((c, i) => i % 7 === 3 ? '\u0416' : i % 11 === 5 ? '\ud83d' : c).join('');
const patterns = [];
for (let n = 0; n <= 40; n++) patterns.push([n, new RegExp(`^([^]{${n}})([^]{0,${n >> 1}})(\u0416)?([^]*)$`), new RegExp(`[^]{${n}}(.)`), new RegExp(`([^]{${n + 1}})(q)?`, 'g'), new RegExp(`[^]{${n + 1}}`, 'g')]);

function round(text, n, whole, some, parts, all) {
  const out = [];
  const a = whole.exec(text);
  out.push(a && [...a], a?.index, RegExp.$1, RegExp.$4);
  const b = text.match(some);
  out.push(b && [...b], b?.index);
  out.push(text.match(all), text.split(parts), text.split(all), text.replace(parts, (m, x, q, at) => `${x.length}${q}${at}`), text.replace(some, ''));
  let m;
  parts.lastIndex = 0;
  while ((m = parts.exec(text)) !== null) out.push(m[0], m[1], m[2] === undefined, m.index);
  return out;
}

const kept = [];
for (let turn = 0; turn < 12; turn++) {
  for (const [n, ...of] of patterns) {
    for (const source of [base, large]) {
      // texts of all lengths; the pieces of a text live on when it is gone
      const text = source.slice(turn, turn + 1 + (n * 7 + turn * 5) % 71);
      const got = round(text, n, ...of);
      if (turn % 4 === 3) kept.push(got);
    }
  }
}
for (let i = 0; i < kept.length; i += 41) console.log(i, sum(kept.slice(i, i + 41)));

// a piece may be the text itself, and the same text again
const text = ['some', 'words'].join(' ');
for (let i = 0; i < 300; i++) { const [a, b] = /^(.*)$/.exec(text); if (a !== text || b !== text) throw new Error('not the text'); }
// pieces are texts like others: joined, as names, compared
const names = {};
for (let i = 0; i < 2000; i++) { const [, k, v] = /(\w+)=(\w+)/.exec(`key${i % 50}=value${i}`); names[k] = v + k; }
console.log(sum(names), Object.keys(names).length);

// Searches that would never end: the text has nothing that fits a part that every match needs. There the answer comes at once, also in the middle of others.
const many = 'a'.repeat(60);
const hopeless = [/(\p{L}{2,})+\u{1f600}/yu, /(a+)+\u0100/, /(a|aa)+\u0416$/, /(?:(a+)+[\u0100-\u0200]){2}/, /(?=(a+)+\u2028)a/, /^(([a-z])+.)+\u0410([a-z])+$/i, /(a*)*(\u0100|\u0101+)/g, /(a+)+(?:x\u0100|y\u0101)/];
for (const r of hopeless) {
  const got = [];
  for (let i = 0; i < 3; i++) { r.lastIndex = 0; got.push(r.test(many), r.exec(many), many.match(r), many.replace(r, '-') === many, many.split(r).length, many.search(r)); }
  console.log(String(r), JSON.stringify(got.slice(0, 6)), sum(got));
}
// and nothing is given up that is there
const long = 'ab'.repeat(20000);
console.log(/(?:a|b|ab)*?c/.test(long.slice(0, 300) + 'c'), /[^]\u0416/.exec(long + '\u0416').index, (long + 'c').match(/b(?=c)|x/g), /(?:b|a)+(?!a)c?$/.exec(long).index, (long + 'x').replace(/bx|by/g, '').length);
