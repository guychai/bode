// Sums of texts with an empty one in them give the other text, and never change one that somebody else has.
'use strict';
const text = (n, c) => c.repeat(n), sizes = [0, 1, 7, 20, 40, 70, 200, 600];
const sums = [
  (a, b, c) => '' + a, (a, b, c) => a + '', (a, b, c) => '' + a + b, (a, b, c) => a + '' + b, (a, b, c) => a + b + '', (a, b, c) => '' + a + '' + b + '' + c, (a, b, c) => '' + (a + b) + c,
  (a, b, c) => a + ('' + b) + c, (a, b, c) => `${a}${''}${b}`, (a, b, c) => `${''}${a}${c}`, (a, b, c) => { let r = ''; r += a; r += b; r += ''; r += c; return r; }, (a, b, c) => a + b + c,
];
let bad = 0, n = 0;
for (let round = 0; round < 60; round++) {
  for (const x of sizes) for (const y of sizes) {
    const a = text(x, 'a') + (x && round % 10), b = text(y, 'b'), c = 'c' + round % 7, kept = [];
    for (const [i, f] of sums.entries()) {
      // a text that was put together, so that there is room behind it, and that goes on in several ways
      const t = a + b + c, u = f(t, b, c), v = f(t, c, b), w = f(b, t, ''), z = f('', '', '');
      kept.push([i, t, u, v, w, z]);
    }
    for (const [i, t, u, v, w, z] of kept) {
      n++;
      const flat = [a, b, c].join(''), plain = [([p]) => [p], ([p]) => [p], ([p, q]) => [p, q], ([p, q]) => [p, q], ([p, q]) => [p, q], (l) => l, (l) => l, (l) => l, ([p, q]) => [p, q], ([p, , r]) => [p, r], (l) => l, (l) => l][i];
      const of = (...l) => plain(l).join('');
      if (t !== flat || u !== of(flat, b, c) || v !== of(flat, c, b) || w !== of(b, flat, '') || z !== '') { if (bad++ < 5) console.log('wrong', i, x, y, round, JSON.stringify([t, u, v, w, z]).slice(0, 200)); }
    }
  }
}
console.log(n, 'sums,', bad, 'wrong');
for (const v of [0, -0, 1.5, 'x', true, null, undefined, 10n, [1, 2], { toString() { return 'o'; }, valueOf() { return 'v'; } }]) console.log('' + v, v + '', typeof ('' + v), `${v}`);
try { '' + Symbol('s'); } catch (e) { console.log(e.message); }
