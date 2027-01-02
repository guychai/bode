// A text keeps its hash once it was a key of a map or set. What it was made of, what becomes of it afterwards and whether it is a name, too, must not be seen: each
// collection is compared with a plain list. Lengths around 4, 8, 32 and 64 units are hashed or kept in different ways.
'use strict';
const assert = require('node:assert');
const fresh = (s) => Buffer.from(s, 'utf16le').toString('utf16le');
const base = 'abcdefghijklmnopqrstuvwxyz0123456789-_ABCDEFGHIJKLMNOPQRSTUVWXYZ+/éü€\u{1F600}'.repeat(12);
const makers = [
  (n, at) => base.slice(at, at + n),
  (n, at) => base.slice(at, at + (n >> 1)) + base.slice(at + (n >> 1), at + n),
  (n, at) => fresh(base.slice(at, at + n)),
  (n, at) => base.slice(at, at + n).split('').join(''),
  (n, at) => { let s = ''; for (let i = 0; i < n; i++) s += base[at + i]; return s; },
  (n, at) => { const s = base.slice(at, at + n); return Object.keys({ [s]: 1 })[0]; },
  (n, at) => JSON.parse(JSON.stringify(base.slice(at, at + n))),
];
const LENGTHS = [0, 1, 2, 3, 4, 5, 7, 8, 9, 12, 15, 16, 17, 24, 31, 33, 62, 63, 64, 65, 100, 255, 257, 511, 513, 700];
const bag = { abcd: 1, abcdefgh: 2 };
/** The same by going through a list. */
class List {
  keys = []; vals = [];
  at(k) { for (let i = 0; i < this.keys.length; i++) if (this.keys[i] === k) return i; return -1; }
  get(k) { const i = this.at(k); return i < 0 ? undefined : this.vals[i]; }
  set(k, v) { const i = this.at(k); if (i < 0) { this.keys.push(k); this.vals.push(v); } else this.vals[i] = v; }
  delete(k) { const i = this.at(k); if (i < 0) return false; this.keys.splice(i, 1); this.vals.splice(i, 1); return true; }
}
function get(m, k) { return m.get(k); }
function has(m, k) { return m.has(k); }
function put(m, k, v) { m.set(k, v); }
function add(s, k) { s.add(k); }
function take(m, k) { return m.delete(k); }
function name(o, k) { return o[k]; }
function longer(s, t) { return s + t; }
let n = 0;
function round(turn) {
  const m = new Map(), s = new Set(), l = new List(), held = [];
  for (let i = 0; i < LENGTHS.length; i++) for (let w = 0; w < makers.length; w++) {
    const at = (turn * 3 + w % 2) % 40, k = makers[w](LENGTHS[i], at);
    // (as a name before, after or never)
    if ((w + turn) % 3 === 0) name(bag, k);
    assert.strictEqual(get(m, k), l.get(k));
    assert.strictEqual(has(s, k), l.at(k) >= 0);
    if ((w + turn) % 3 === 1) name(bag, k);
    if ((i + w + turn) % 4 !== 0) { put(m, k, n); add(s, k); l.set(k, n); }
    assert.strictEqual(get(m, k), l.get(k));
    // what is made of it has a hash of its own
    const more = longer(k, 'x'), twice = longer(k, k);
    assert.strictEqual(get(m, more), l.get(more));
    assert.strictEqual(has(m, twice), l.at(twice) >= 0);
    assert.strictEqual(more.length, LENGTHS[i] + 1);
    if ((i * 7 + w + turn) % 11 === 0) { const gone = l.delete(k); assert.strictEqual(take(m, k), gone); assert.strictEqual(take(s, k), gone); }
    held.push(more);
    n++;
  }
  assert.deepStrictEqual([...m.keys()], l.keys);
  assert.deepStrictEqual([...m.values()], l.vals);
  assert.deepStrictEqual([...s], l.keys);
  // what was made by the engine itself finds what machine code put there, and the other way round
  const again = new Map(JSON.parse(JSON.stringify([...m]).replaceAll('\\u', '\\u')));
  for (const k of l.keys) { assert.strictEqual(get(again, fresh(k)), l.get(k)); assert.ok(new Set([fresh(k)]).isSubsetOf(s)); }
  for (const k of held) assert.strictEqual(has(again, k), l.at(k) >= 0);
  assert.strictEqual(Map.groupBy(l.keys, (k) => fresh(k)).size, l.keys.length);
}
for (let turn = 0; turn < 60; turn++) { round(turn); if (turn % 9 === 0) globalThis.gc?.(); }

// a key that goes on growing
{
  const m = new Map(); let s = '';
  for (let i = 0; i < 3000; i++) { s += String.fromCharCode(97 + i % 26); assert.strictEqual(get(m, s), undefined); if (i % 100 === 0) put(m, s, i); if (i % 100 === 0) assert.strictEqual(get(m, fresh(s)), i); }
  assert.strictEqual(m.size, 30);
  assert.strictEqual(s, 'abcdefghijklmnopqrstuvwxyz'.repeat(116).slice(0, 3000));
}
// collections of another kind, and what is no text, in the same code
{
  const all = [new Map([['abcd', 1]]), new Set(['abcd']), new WeakMap(), new WeakSet(), new Map()];
  const ask = (c, k) => { try { return c.has(k); } catch (e) { return e.name; } }, read = (c, k) => { try { return Map.prototype.get.call(c, k); } catch (e) { return e.name; } };
  const keys = ['abcd', 'abcde', 1, 0, -0, NaN, null, undefined, true, 7n, {}, Symbol.iterator, ''];
  for (let i = 0; i < 400; i++) for (let c = 0; c < all.length; c++) for (let k = 0; k < keys.length; k++) {
    assert.strictEqual(ask(all[c], keys[k]), c < 2 && k === 0);
    assert.strictEqual(read(all[c], keys[k]), c === 0 && k === 0 ? 1 : c === 0 || c === 4 ? undefined : 'TypeError');
  }
}
console.log('ok', n);
