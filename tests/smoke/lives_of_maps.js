'use strict';
// maps and sets that live for different times, change their size, and are cleared or gone through when they die; compared with a plain model
const assert = require('node:assert'); let seed = 7; const rnd = (n) => (seed = (seed * 1103515245 + 12345) >>> 0) % 65536 % n;
const live = []; let made = 0;
for (let i = 0; i < 60000; i++) {
  const k = rnd(12), n = [0, 1, 3, 5, 8, 9, 17, 31, 32, 33, 40, 70][k]; let c, want;
  if (rnd(8)) { c = rnd(2) ? new Set() : new Map(); want = []; for (let j = 0; j < n; j++) { const v = rnd(3) ? j * 7 + i : `s${j}`; if (c instanceof Set) { if (!want.includes(v)) want.push(v); c.add(v); } else { if (!want.includes(v)) want.push(v); c.set(v, i); } if (n > 20) j += 2; } }
  else { const l = []; for (let j = 0; j < n; j++) l.push(i + (j >> 1)); c = new Set(l); want = l.filter((v, j) => l.indexOf(v) === j); if (rnd(2)) c = new Set(c); }
  const what = rnd(20);
  if (what === 0) { c.clear(); want = []; } else if (what === 1) { const it = c.keys(); it.next(); c.clear(); want = []; if (rnd(2)) { c instanceof Set ? c.add('x') : c.set('x', i); want = ['x']; } } else if (what === 2 && want.length) { c.delete(want[0]); want.shift(); } else if (what === 3) c.own = [i, i, i, i, i], c.b = 1, c.d = 2, c.e = i;
  assert.strictEqual(c.size, want.length); made++;
  if (rnd(50) === 0) live[rnd(500)] = [c, want, i];
  if (i % 5000 === 4999) for (const e of live) if (e) { assert.deepStrictEqual([...e[0].keys()], e[1]); for (const v of e[1]) { assert(e[0].has(v)); if (e[0] instanceof Map && v !== 'x') assert.strictEqual(e[0].get(v), e[2]); } if (e[0].own) assert.strictEqual(e[0].e, e[2]); assert(!e[0].has(-1)); }
}
console.log('ok', made);
