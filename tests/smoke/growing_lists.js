// Lists that grow by `[...list, x]` in a loop. Machine code that is made later goes on in the loop of an earlier piece, and has to have a list of
// the same length then: it once took one list for the other, so that elements were missing, or came from beyond the end.
'use strict';
const assert = require('assert');

const starts = ['[]', '[x]', '[x, y]', '[x, y, x]', 'm > 3 ? [x, y, x] : []', 'm > 2 ? [x, y] : [y]', 'm & 1 ? [x] : [x, y, x]', 'given'];
const steps = ['[...l, i]', '[...l, arguments[i]]', '[i, ...l]', '[...l, i, y]'];
const given = [[], [7], [7, 8], [7, 8, 9]];
// how the lengths change from call to call
const turns = [(n) => (n < 60 ? 2 : 5), (n) => (n < 60 ? 5 : n % 5), (n) => (n < 100 ? n % 3 : 6), (n) => n % 7, (n) => (n < 80 ? 4 : n < 160 ? 6 : 1)];
for (const start of starts) for (const step of steps) for (const first of [0, 1, 2]) for (const turn of turns) {
  const f = new Function('m', 'x', 'y', 'given', `let l = ${start}; for (let i = ${first}; i < m; i++) l = ${step}; return l;`);
  const begin = new Function('m', 'x', 'y', 'given', `return ${start};`);
  const add = { '[...l, i]': (l, i) => l.push(i), '[...l, arguments[i]]': (l, i, all) => l.push(all[i]), '[i, ...l]': (l, i) => l.unshift(i), '[...l, i, y]': (l, i, all) => l.push(i, all[2]) }[step];
  for (let n = 0; n < 220; n++) {
    const all = [turn(n), 'x', n, given[n & 3]], want = Array.from(begin(...all));
    for (let i = first; i < all[0]; i++) add(want, i, all);
    const got = f(...all);
    if (got.length !== want.length || got.some((v, i) => v !== want[i])) assert.deepStrictEqual(got, want, `${start}, ${step} from ${first}, call ${n}`);
  }
}
