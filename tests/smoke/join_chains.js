// `a + b + c` and templates: the text in between is written on in place, and that shows nowhere: whoever has a text keeps it as it is.
'use strict';
const assert = require('node:assert');
require('node:v8').setFlagsFromString('--expose-gc');
const gc = require('node:vm').runInNewContext('gc');
const plain = (list) => { const units = []; for (const t of list) for (let i = 0; i < t.length; i++) units.push(t.charCodeAt(i)); return String.fromCharCode(...units); };
const text = (n, k) => plain(Array.from({ length: n }, (_, i) => 'abcdefghijklmnopqrstuvwxyz\u00e9\u4e00'[(i * 5 + k) % 28]));
const T = [0, 1, 2, 5, 9, 16, 31, 33, 40, 63, 64, 90, 127, 128, 200, 500, 700].map(text);
const same = (t, ...list) => { const want = plain(list); assert.strictEqual(t.length, want.length); assert.ok(t === want, `${t.length} units`); };

// what goes between is kept by somebody after all
const empty = (a, b, c, e) => { const u = a + b, v = (u + e) + c, w = (e + u) + c + b, x = `${u}${e}${c}`; return [u, v, w, x]; };
const given = (a, b, c) => { let u; const v = (u = a + b) + c, w = u + c + c; return [u, v, w]; };
const held = { t: '', get piece() { return this.t + '!'; }, toString() { return this.t; } };
const objects = (a, b, c) => { held.t = a + b; const u = held.t, v = held + '' + c, w = `${held}${c}${held}`, x = '' + held + c + b; return [u, v, w, x, held.t]; };
const either = (a, b, c, k) => { let u; const v = (k & 1 ? u = a + b : a + c) + c + b; return [u, v]; };
const both = (a, b) => { const u = a + b, v = u + u + u, w = (u + a) + (u + b) + u; return [u, v, w]; };
const again = (a, b, c) => { const u = a + b + c, v = a + b + b, w = a + b + c + c; return [u, v, w]; };
const back = (a, b, c, e) => { const u = a + b + '', v = u + '' + c, w = (u + e) + c, x = a + b + c, y = `${x}${e}${b}`, z = x + '' + a; return [u, v, w, x, y, z]; };
const caught = (a, b, c, k) => { let v = 'none'; try { v = a + b + (k % 5 === 0 ? (() => { throw c; })() : c) + a; } catch (e) { v = e + '?'; } return v; };
const inner = (a, b, c) => a + b + (a + c + (b + c + a) + b) + c;
const rec = (d, a, b) => d === 0 ? a : rec(d - 1, a, b) + '/' + b;
for (let i = 0; i < 6000; i++) {
  const a = T[i % 17], b = T[(i * 7 + 3) % 15], c = T[(i * 11 + 5) % 13], look = i < 40 || i % 5 === 0;
  const p = empty(a, b, c, ''), q = given(a, b, c), r = objects(a, b, c), s = either(a, b, c, i), t = both(a, b), u = again(a, b, c), v = caught(a, b, c, i), w = inner(a, b, c), y = back(a, b, c, ''), x = rec(i % 9, a, b);
  if (i % 1500 === 700) gc();
  if (!look) continue;
  same(p[0], a, b); same(p[1], a, b, c); same(p[2], a, b, c, b); same(p[3], a, b, c);
  same(y[0], a, b); same(y[1], a, b, c); same(y[2], a, b, c); same(y[3], a, b, c); same(y[4], a, b, c, b); same(y[5], a, b, c, a);
  same(q[0], a, b); same(q[1], a, b, c); same(q[2], a, b, c, c);
  same(r[0], a, b); same(r[1], a, b, c); same(r[2], a, b, c, a, b); same(r[3], a, b, c, b); same(r[4], a, b);
  if (i & 1) { same(s[0], a, b); same(s[1], a, b, c, b); } else same(s[1], a, c, c, b);
  same(t[0], a, b); same(t[1], a, b, a, b, a, b); same(t[2], a, b, a, a, b, b, a, b);
  same(u[0], a, b, c); same(u[1], a, b, b); same(u[2], a, b, c, c);
  same(v, ...(i % 5 === 0 ? [c, '?'] : [a, b, c, a])); same(w, a, b, a, c, b, c, a, b, c);
  same(x, a, ...Array.from({ length: i % 9 }, () => ['/', b]).flat());
}
// generators and async functions stop in the middle, and others join meanwhile
const gen = function* (a, b, c) { const u = a + b + (yield 1) + c; const v = `${a}${b}${yield 2}${c}`; return [u, v]; };
const wait = async (a, b, c) => a + b + (await c) + a;
const run = (a, b, c) => { const g = gen(a, b, c), h = gen(b, a, c); g.next(); h.next(); g.next(c); h.next(a); const u = g.next(b).value, v = h.next(b).value; return [u, v]; };
(async () => {
  for (let i = 0; i < 900; i++) {
    const a = T[4 + i % 11], b = T[(i * 7) % 12], c = T[(i * 3) % 10], [u, v] = run(a, b, c), [x, y] = await Promise.all([wait(a, b, c), wait(b, a, c)]);
    same(u[0], a, b, c, c); same(u[1], a, b, b, c); same(v[0], b, a, a, c); same(v[1], b, a, b, c); same(x, a, b, c, a); same(y, b, a, c, b);
  }
  // numbers, and what is no text at first
  const mixed = (x, y, z) => [x + y + z, x + (y + z), `${x}${y}${z}`];
  for (let i = 0; i < 2000; i++) for (const [x, y, z] of [[1, 2, 'c'], ['a', 1, 2], [i, 'b', i], [1.5, null, 'c'], [T[9], i, T[4]], [T[8], null, 'y']]) {
    const [p, q, r] = mixed(x, y, z);
    if (i % 50 === 0) { same(r, String(x), String(y), String(z)); assert.strictEqual(p, typeof x === 'number' && typeof y !== 'string' ? String(x + (y ?? 0)) + z : r); assert.strictEqual(q, typeof y === 'number' && typeof z === 'number' ? String(x) + (y + z) : r); }
  }
  console.log('ok');
})();
