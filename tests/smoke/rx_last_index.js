// `lastIndex` is made a number by each search that the standard asks for it, also where the expression has neither `g` nor `y` and the number is not used,
// in functions that got hot too.
'use strict';
const assert = require('assert');
let hits = 0;
const h = { valueOf() { hits++; return 0; } };
const uses = {
  exec: (re, s) => re.exec(s)?.index, test: (re, s) => re.test(s), replace: (re, s) => s.replace(re, 'x'), call: (re, s) => s.replace(re, () => 'x'),
  match: (re, s) => s.match(re), all: (re, s) => re.exec(s)[0], search: (re, s) => s.search(re), split: (re, s) => s.split(re),
};
const kinds = { plain: () => /c/, global: () => /c/g, sticky: () => /a/y, groups: () => /b(c)/ };
for (const [name, use] of Object.entries(uses)) {
  for (const [kind, make] of Object.entries(kinds)) {
    const re = make(), work = new Function('use', 're', 's', 'h', `re.lastIndex = h; return (${use})(re, s);`);
    hits = 0;
    for (let i = 0; i < 300; i++) work(use, re, 'abcd', h);
    const never = name === 'search' || name === 'split' || (kind === 'global' && ['replace', 'call', 'match'].includes(name));
    assert.strictEqual(hits, never ? 0 : 300, `${name} ${kind}`);
  }
}
{
  const re = /b(c)/g, find = (text) => { re.lastIndex = h; return re.exec(text)?.index; };
  hits = 0;
  for (let i = 0; i < 300; i++) find('abcd');
  re.compile('c');
  for (let i = 0; i < 300; i++) find('abcd');
  assert.strictEqual(hits, 600);
}
{
  const re = /c/, bad = { valueOf() { throw new RangeError('no'); } }, find = (last) => { re.lastIndex = last; return re.test('abc'); };
  for (let i = 0; i < 300; i++) assert.strictEqual(find(i % 2 ? i : '1'), true);
  assert.throws(() => find(bad), RangeError);
  assert.throws(() => find(Symbol()), TypeError);
}
console.log('ok');
