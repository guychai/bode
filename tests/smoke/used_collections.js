'use strict';
// Maps and Sets that live for a moment, one after another in the memory of the last one: whatever that had, the next one begins empty.
const assert = require('assert');
let seed = 5;
const random = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
const texts = Array.from({ length: 60 }, (_, i) => 'key' + i + '/'.repeat(i));
function once(round) {
  const kind = random(4), n = [0, 1, 2, 3, 7, 8, 9, 16, 17, 40][random(10)], first = Array.from({ length: n }, () => texts[random(60)]);
  const model = [];
  const put = (k, v) => { const e = model.find((x) => x[0] === k); if (e) e[1] = v; else model.push([k, v]); };
  let c;
  if (kind === 0) { c = new Set(first); first.forEach((k) => put(k, k)); }
  else if (kind === 1) { c = new Map(first.map((k, i) => [k, i])); first.forEach((k, i) => put(k, i)); }
  else if (kind === 2) { c = new Set(); first.forEach((k) => { c.add(k); put(k, k); }); }
  else { c = new Map(); first.forEach((k, i) => { c.set(k, i); put(k, i); }); }
  const held = random(3) === 0 ? c.keys() : null;
  if (held) held.next();
  for (let i = random(12); i > 0; i--) {
    const k = texts[random(60)], at = model.findIndex((x) => x[0] === k);
    assert.strictEqual(c.delete(k), at >= 0);
    if (at >= 0) model.splice(at, 1);
    if (random(3) === 0) { if (c instanceof Set) { c.add(k); put(k, k); } else { c.set(k, i); put(k, i); } }
  }
  if (random(8) === 0) { c.clear(); model.length = 0; if (random(2)) { if (c instanceof Set) c.add('x'); else c.set('x', 'x'); put('x', 'x'); } }
  assert.strictEqual(c.size, model.length);
  let i = 0;
  c.forEach((v, k) => { if (k !== model[i][0] || v !== model[i][1]) assert.fail(`${round} ${k}`); i++; });
  for (const k of texts) if (c.has(k) !== model.some((x) => x[0] === k)) assert.fail(`${round} has ${k}`);
}
for (let r = 0; r < 20000; r++) once(r);
let n = 0;
for (let i = 0; i < 200000; i++) { n += new Set([i, i + 1]).size + new Map([[i, 1]]).size; const w = new WeakMap(); if (i & 1) w.set({}, 1); const s = new Set(); if (s.has(i - 1)) assert.fail(); s.add(i); n += s.size; }
assert.strictEqual(n, 800000);
console.log('ok');
