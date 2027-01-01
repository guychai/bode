'use strict';
// `clear` of maps and sets in hot code: empty ones, those with few and with many entries, and while somebody goes through them.
const out = [];
const sum = (c) => { let s = 0; for (const x of c.values()) s += typeof x === 'number' ? x : 1; return s; };
function clearMap(m) { return m.clear(); }
function clearSet(s) { return s.clear(); }
function fill(m, s, n, r) { for (let i = 0; i < n; i++) { m.set(i % 3 ? i : `k${i}`, i + r); s.add(i % 2 ? i : `s${i}`); } }

// one pair of collections is used all the time, others for one round
const m = new Map(), s = new Set();
let total = 0, odd = 0;
for (let r = 0; r < 6000; r++) {
  const n = r % 7 === 0 ? 0 : r % 50 === 1 ? 300 : r % 9;
  fill(m, s, n, r);
  total += sum(m) + sum(s) + m.size + s.size;
  if (clearMap(m) !== undefined || clearSet(s) !== undefined || m.size !== 0 || s.size !== 0 || m.has('k0') || m.get(1) !== undefined || s.has(1) || s.delete('s0')) odd++;
  clearMap(m); clearSet(s);
  m.set('again', r); s.add(r);
  if (m.size !== 1 || m.get('again') !== r || [...s][0] !== r || [...m.keys()].join() !== 'again') odd++;
  clearMap(m); clearSet(s);
  const m2 = new Map([[1, r]]), s2 = new Set([r]), e = new Map();
  clearMap(m2); clearSet(s2); clearMap(e);
  if (m2.size + s2.size + e.size !== 0 || m2.has(1) || s2.has(r)) odd++;
}
out.push(`total ${total}, odd ${odd}`);

// iterators that are under way go on with what comes after
function under(r) {
  const c = new Map([[1, 'a'], [2, 'b'], [3, 'c']]), d = new Set([1, 2, 3]);
  const i = c.entries(), j = d.values(), seen = [];
  i.next(); i.next(); j.next();
  clearMap(c); clearSet(d);
  c.set(9, r); d.add(8);
  seen.push(JSON.stringify(i.next()), JSON.stringify(j.next()), i.next().done, j.next().done);
  clearMap(c); clearSet(d);
  return seen.join(' ');
}
function inside(r) {
  const c = new Map([[1, 1], [2, 2], [3, 3]]), d = new Set([5, 6, 7]), seen = [];
  let more = 2;
  for (const [k] of c) { seen.push(k); if (k === 2) { clearMap(c); if (more-- > 0) c.set(2, r).set(4, r); } }
  c.set(1, 1).set(2, 2);
  c.forEach((v, k) => { seen.push(k); clearMap(c); if (k < 5) c.set(k + 1, v); });
  d.forEach((v) => { seen.push(v); clearSet(d); if (v < 9) d.add(v + 1); });
  for (const v of d) { clearSet(d); if (v < 12) d.add(v + 1); seen.push(v); }
  return seen.join();
}
const last = { under: new Set(), inside: new Set() };
for (let r = 0; r < 3000; r++) { last.under.add(under(7)); last.inside.add(inside(r)); }
out.push(...last.under, ...last.inside);

// other receivers
class Counted extends Map { clears = 0; clear() { this.clears++; super.clear(); } }
const counted = new Counted([[1, 1]]);
for (let r = 0; r < 2000; r++) { clearMap(counted); counted.set(r, r); }
out.push(`derived ${counted.clears} ${counted.size}`);
const errors = new Set();
for (const o of [new Set(), new WeakMap(), {}, 1, null, new Proxy(new Map(), {}), Object.create(Map.prototype)]) { try { Map.prototype.clear.call(o); errors.add('none'); } catch (e) { errors.add(`${e.name}: ${e.message}`); } }
try { clearSet.call(null, Object.create(Set.prototype)); } catch (e) { errors.add(`${e.name}: ${e.message}`); }
out.push(...errors);
const other = [new Map([[1, 1]]), new Set([1, 2])];
for (let r = 0; r < 300; r++) for (const o of other) { clearMap(o); o.size === 0 || out.push('not empty'); o instanceof Map ? o.set(r, r) : o.add(r); }

// keys that only the collection held are collected, and the collection is used on
require('node:v8').setFlagsFromString('--expose-gc');
const gc = require('node:vm').runInNewContext('gc');
for (let r = 0; r < 40; r++) { for (let i = 0; i < 100; i++) { m.set({ i }, [i]); if (i % 10 === 9) clearMap(m); } if (r % 4 === 0) gc(); }
m.set('end', 1);
out.push(`${m.size} ${[...m]}`);
console.log(out.join('\n'));
