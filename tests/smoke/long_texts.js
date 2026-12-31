'use strict';
// Long texts before any machine code has run and afterwards: joins and parts are not copied then either, and what is put together is right.
const { readFileSync } = require('node:fs');
const assert = require('node:assert');
const peak = () => process.platform === 'linux' ? +readFileSync('/proc/self/status', 'latin1').match(/VmHWM:\s*(\d+)/)[1] / 1024 : 0;
const MB = 2 ** 20;

function look(when) {
  let had = peak();
  const spent = (what, most) => { const now = peak(); assert(now - had < most, `${when}, ${what}: ${Math.round(now - had)} MB`); had = now; };
  // nobody reads it
  const long = 'x'.repeat(64 * MB);
  const longer = long + 1;
  assert.strictEqual(longer.length, 64 * MB + 1);
  spent('repeat and join', 30);
  // somebody does, and then there is more behind it: the text is never there twice
  assert.strictEqual(long.indexOf('y'), -1);
  spent('put together', 160);
  const more = long + 'yes';
  assert.strictEqual(more.indexOf('y'), 64 * MB);
  spent('something behind it', 100);
  // a loop that reads what it makes longer
  let text = 'ab'.repeat(8 * MB) + 'cd';
  assert.strictEqual(text.indexOf('cd'), 16 * MB);
  const before = text;
  for (let i = 0; i < 50; i++) { text += i; assert.strictEqual(text.indexOf('c', 16 * MB), 16 * MB); }
  assert.strictEqual(text.slice(16 * MB - 2), 'abcd' + Array.from({ length: 50 }, (_, i) => i).join(''));
  assert.strictEqual(before.length, 16 * MB + 2);
  assert.strictEqual(before.slice(-4), 'abcd');
  // two that go on from the same text
  const [left, right] = [text + 'left', text + 'right'];
  assert.strictEqual(left.slice(-6), '49left');
  assert.strictEqual(right.slice(-7), '49right');
  // parts of it, and what is added to them
  const part = text.slice(16 * MB - 1000, 16 * MB + 2);
  assert.strictEqual(part.length, 1002);
  assert.strictEqual(part + '!', 'ab'.repeat(500) + 'cd!');
  assert.strictEqual(part.replace('cd', ''), 'ab'.repeat(500));
  // a text that is a name, too
  const name = 'n'.repeat(3000), o = { [name]: 1 };
  assert.strictEqual(o[name + ''], 1);
  assert.strictEqual(o['n'.repeat(1500) + 'n'.repeat(1500)], 1);
  assert.strictEqual((name + 'm').lastIndexOf('n'), 2999);
}
look('cold');
let sum = 0;
for (let i = 0; i < 3e5; i++) sum += (i & 3) + 'abc'.concat(i & 7).length;
assert.strictEqual(sum, 3e5 * 5.5);
look('warm');
console.log('ok');
