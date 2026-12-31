// What machine code looks at before it tries a pattern: alternations of many ways, searches that pass over places, and rows of characters. Each pattern is tried with texts of all lengths
// around those where another way of looking begins, with the match at each place, and with units from 128 on in between. The interpreter has to give the same, and Node, which has printed the sums.
'use strict';
const { spawnSync } = require('node:child_process');

const PATTERNS = [
  /while|for|if|else|return|class/, /(while)|(for)|(if)|(else)|(return)/, /\b(?:while|for|if|else|in|int|interface)\b/, /(?:a|ab|abc|abcd|x)(?:d|$)/, /(?:|a|b|c|d)e/, /(?:a|b|c|é|ü|日)+!/, /(?:one|two|three|four|five|$)/m,
  /(['"])(?:\\.|(?!\1).)*\1|`|\/\/|\/\*|#!/, /(?:M|MM|MMM|MMMM|D|DD|YY|YYYY|.)/, /(?:while|for|if|else|return|class)/i, /(?:\d\d|\d|[ab]\d|x|yy)(?=z)/, /(?<!a)(?:b|c|d|e|bc)f/, /(?:.?html`|.?css`|.?gql`|`|')/,
  /[;"=()\/]/, /[^a-z .]/, /[A-Z][a-z]/, /[\x80-\xff]/, /[a-f]\d/, /[&<>"']x/, /\d{4}-\d\d-\d\d/, /content-(?:type|length)/i, /k[a-c]{3}s/i, /(?:é|ü|a|b|c)x/, /\p{Lu}x/u, /(?:😀|a|b|c|d)x/u, /[😀-😎]|q|w|r|t/u, /[\udc00-\udfff]x/u, /(?:[\ud83d]|a|b|c)./,
  /(?:o|css|ab|ile)$/, /[a-z`]?$/, /(?:x|b|(?=9).)(?:#|c)?$/, /\b\w{1,3}(?!$)|.$/, /x$|^a/, /(?:e|日)!$/,
  /(?:a|b|c|d|e|f|g|h|i|j|k|l|m|n|o|p|q|r|s|t|u|v|w|x|y|z|A|B|C|D|E|F|G|H|I|J|K|L|M|N|O|P|Q|R|S|T|U|V|W|X|Y|Z|0|1|2|3|4|5|6|7|8|9|aa|bb|cc|dd|ee|ff)#/,
];
const HITS = ['while', 'for', 'interface', 'abcd', 'abce', 'aé日!', 'four', '"a\\"b"', "'x", '`', 'MMMM', 'YYY', 'WhIle', '12z', 'b1z', 'bcf', 'xhtml`', 'css`', ';', '(', 'Ab', 'ÿ', 'f7', '&x', '2026-12-30', 'Content-Length', 'KabCs', 'ſ', '\u212aabcs', 'éx', 'Éx', '😀x',
  '😎', '\ud83dx', '\ude00x', 'z#', 'ff#', '9#', '\n', '\u2028'];
const FILL = [' ', 'é', '😀', 'i', '.', 'a', 'f'];

function sums() {
  const out = [];
  for (const re of PATTERNS) {
    let h = 0, found = 0;
    const g = new RegExp(re.source, re.flags + 'g'), y = new RegExp(re.source, re.flags + 'y');
    const add = (n) => { h = (Math.imul(h, 31) + n) | 0; };
    const note = (m) => { if (m === null) { add(-1); return; } found++; add(m.index); for (const c of m) add(c === undefined ? -2 : c.length); };
    for (const fill of FILL) for (const hit of HITS) for (const before of [0, 1, 2, 3, 6, 7, 8, 9, 10, 15, 16, 17, 25]) for (const after of [0, 1, 2, 7, 9]) {
      const s = fill.repeat(before) + hit + fill.repeat(after);
      note(re.exec(s));
      if (after > 1) continue;
      g.lastIndex = 1; note(g.exec(s));
      y.lastIndex = before * fill.length; note(y.exec(s));
      add(s.replace(g, '<$&>').length); add(s.split(re).length);
    }
    out.push(`${found} ${h} ${re}`);
  }
  return out;
}
if (process.argv[2] === 'sums') { console.log(sums().join('\n')); process.exit(); }

const mine = sums().join('\n');
console.log(mine);
for (const jit of ['off', 'always', 'always,count']) {
  const r = spawnSync(process.execPath, [__filename, 'sums'], { env: { ...process.env, BODE_JIT: jit }, encoding: 'utf8', maxBuffer: 1 << 26 });
  if (r.stdout.trim() !== mine) throw new Error(`BODE_JIT=${jit} says something else:\n${r.stdout.split('\n').filter((l, i) => l !== mine.split('\n')[i]).join('\n')}\n${r.stderr.slice(0, 500)}`);
}
