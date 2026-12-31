// true, false, null and undefined joined to texts, in templates and by String(): machine code takes the word that is there already. Where the text turns out to be a number, they are added
'use strict';
const assert = require('node:assert');
const same = (a, b, why) => { if (!Object.is(a, b)) assert.fail(`${why}: ${String(a)}, not ${String(b)}`); };

const make = () => ({ before: (a, b) => a + b, behind: (a, b) => b + a, text: (a) => String(a), template: (a, b) => `${a}|${b}`, grown: (a, b) => { let s = 'x'; for (let i = 0; i < 3; i++) s += a; s += b; return s; } });
const words = [true, false, null, undefined], others = [1, 1.5, 'z', '', {}, [1, 2], 3n, NaN, -0];
const slowly = { // the same without operators that are compiled here: by lists
  text: (a) => (a === null ? 'null' : a === undefined ? 'undefined' : [a].join('')),
};
for (const w of words) for (const next of [...words, ...others]) {
  const f = make();
  const check = (a, b) => {
    const [x, y] = [a, b].map(slowly.text);
    if (typeof a === 'string' || typeof b === 'string') { same(f.before(a, b), x + y, 'before'); same(f.behind(a, b), y + x, 'behind'); }
    same(f.text(a), x, 'String'); same(f.template(a, b), [x, y].join('|'), 'template'); same(f.grown(a, b), ['x', x, x, x, y].join(''), 'grown');
  };
  for (let i = 0; i < 400; i++) check(w, 'text');
  for (let i = 0; i < 400; i++) check(next, 'text');
  for (let i = 0; i < 100; i++) { check(i & 1 ? w : next, 'text'); check('text', i & 2 ? w : next); }
}

// a sum, where code was made for texts
for (const [w, sum] of [[true, 6], [false, 5], [null, 5], [undefined, NaN]]) {
  const f = make();
  for (let i = 0; i < 2000; i++) { f.before('a', w); f.behind(w, 'a'); f.before(w, 'a'); f.behind('a', w); }
  same(f.before(5, w), sum, `5 + ${w}`); same(f.before(w, 5), sum, `${w} + 5`); same(f.behind(5, w), sum, `${w} + 5`);
  same(f.before(w, 'a'), `${w}`.concat('a'), 'and texts again');
  same(f.before({ valueOf: () => 5 }, w), sum, `an object + ${w}`);
  assert.throws(() => f.before(5n, w), TypeError);
}
