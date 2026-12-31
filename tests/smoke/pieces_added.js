'use strict';
// A long text that gets small pieces at its end goes on in its own room; whoever kept it from before must not see that.
const assert = require('node:assert');
const pieces = ['x', '', 'ab', 'é', '一二三', '12345678', '123456789', '\ud83d\ude00', 'q'.repeat(7), 'long '.repeat(40)];
const grow = (s, n, p) => { for (let i = 0; i < n; i++) s += p; return s; };
const both = (s, a, b) => [s + a, s + b, s];
const kept = (n) => { let s = '-'.repeat(70); const all = []; for (let i = 0; i < n; i++) { s += pieces[i % pieces.length]; if (i % 7 === 3) all.push(s); } all.push(s); return all; };
const chain = (n) => { let s = ''; for (let i = 0; i < n; i++) s = s + 'a' + pieces[i % 7] + 'b'; return s; };
const own = (n) => { const o = { out: '' }; for (let i = 0; i < n; i++) { o.out += pieces[i % 9]; if (o.out.length > 900) o.out = o.out.slice(-80); } return o.out; };
const cut = (n) => { let s = 'begin'.repeat(30); for (let i = 0; i < n; i++) { s += 'xy'; const t = s.slice(0, 100 + i % 9); s = i % 50 === 49 ? t : s; s += t[3]; } return s; };
// the same by lists, which add nothing to a text
const right = {
  kept(n) { const l = ['-'.repeat(70)], all = []; for (let i = 0; i < n; i++) { l.push(pieces[i % pieces.length]); if (i % 7 === 3) all.push(l.join('')); } all.push(l.join('')); return all; },
  chain(n) { const l = []; for (let i = 0; i < n; i++) l.push('a', pieces[i % 7], 'b'); return l.join(''); },
};
for (let round = 0; round < 60; round++) {
  for (const p of pieces) assert.strictEqual(grow('.', 150, p), '.' + p.repeat(150));
  const base = grow('=', 100 + round, 'z'), want = '=' + 'z'.repeat(100 + round);
  for (const a of pieces) for (const b of pieces) {
    const [x, y, s] = both(base, a, b);
    assert.ok(x === want + a && y === want + b && s === want, `${a} ${b}`);
  }
  assert.deepStrictEqual(kept(120), right.kept(120));
  assert.strictEqual(chain(90 + round), right.chain(90 + round));
  // (as names and in comparisons, too)
  const o = {}; let key = 'k'.repeat(80); for (let i = 0; i < 40; i++) { key += 'n'; o[key] = i; } key += 'n';
  assert.strictEqual(Object.keys(o).every((k, i) => k.length === 81 + i && o[k] === i), true); assert.strictEqual(o[key], undefined);
}
let n = 0; for (const t of [own(5000), cut(3000)]) { n = 0; for (let i = 0; i < t.length; i++) n = Math.imul(n, 31) + t.charCodeAt(i) | 0; console.log(t.length, n); }
