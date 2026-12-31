// JSON.stringify remembers what comes before the values of objects that are alike. Here objects of ever new shapes with ever new names come and go, so that numbers of
// both are given anew, and others change between two calls: each text is compared with that of a writer in JavaScript.
const assert = require('assert');

function write(v) {
  if (v !== null && typeof v === 'object' && typeof v.toJSON === 'function') v = v.toJSON();
  if (v === undefined || typeof v === 'function' || typeof v === 'symbol') return undefined;
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'null';
  if (v === null || typeof v !== 'object') return typeof v === 'string' ? `"${v}"` : String(v);
  if (Array.isArray(v)) return `[${v.map((x) => write(x) ?? 'null').join(',')}]`;
  const parts = [];
  for (const k of Object.keys(v)) { const text = write(v[k]); if (text !== undefined) parts.push(`"${k}":${text}`); }
  return `{${parts.join(',')}}`;
}
const check = (v) => { const text = JSON.stringify(v); if (text !== write(v)) assert.strictEqual(text, write(v)); return text; };

let seed = 7;
const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
const name = () => { let s = ''; for (let n = 1 + random(9); n > 0; n--) s += String.fromCharCode(97 + random(26)); return s; };
const value = (depth) => {
  switch (random(depth > 2 ? 8 : 10)) {
    case 0: return random(1e9); case 1: return -random(1e6) / 100; case 2: return name(); case 3: return true; case 4: return null; case 5: return undefined;
    case 6: return NaN; case 7: return 'a text that is longer than the sixteen units of a block'; case 8: return [value(depth + 1), value(depth + 1)]; default: return { [name()]: value(depth + 1) };
  }
};
for (let round = 0; round < 12000; round++) {
  const names = Array.from({ length: 1 + random(12) }, name);
  const make = () => { const o = {}; for (const k of names) o[k] = value(0); return o; };
  check([make(), make(), make()]);
  check(make());
  if (round % 4000 === 0) globalThis.gc?.();
}

// The same objects, changed between calls.
const row = () => ({ id: 1, name: 'n', price: 2.5 });
const rows = () => [row(), row(), row(), row()];
const texts = [check(rows()), check(rows())];
{ const r = rows(); Object.defineProperty(r[2], 'name', { enumerable: false }); texts.push(check(r), check(r)); }
{ const r = rows(); Object.defineProperty(r[1], 'name', { get() { return 'got'; }, enumerable: true }); texts.push(check(r), check(r)); }
{ const r = rows(); delete r[0].id; delete r[3].price; texts.push(check(r), check(r)); r[0].id = 5; texts.push(check(r)); }
{ const r = rows(); r[1][Symbol('s')] = 1; r[2].name = Symbol('t'); r[3].id = () => {}; texts.push(check(r)); }
{ const r = rows(); r[1].toJSON = () => 'mine'; r[2].toJSON = 5; texts.push(check(r), check(r)); }
{ const r = rows(); r[1][3] = 'index'; texts.push(check(r)); Object.freeze(r[0]); Object.freeze(r[2]); texts.push(check(r)); }
Object.prototype.toJSON = function() { return Object.keys(this).length; };
texts.push(JSON.stringify(rows()), JSON.stringify({ a: { b: 1 } }));
delete Object.prototype.toJSON;
texts.push(check(rows()), check(Object.assign(Object.create({ inherited: 1 }), row())));
class Row { constructor() { this.id = 1; this.name = 'n'; } }
texts.push(check([new Row(), row(), new Row(), new Row()]));
Row.prototype.toJSON = () => 'row';
texts.push(check([new Row(), row(), new Row()]));
// Large ones, dictionaries, and the ways with a replacer or indentation in between.
const wide = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`key${i}`, i]));
for (const n of [6, 7, 8, 127, 128, 129, 200, 3000]) { check([wide(n), wide(n), wide(n)]); const w = wide(n); delete w.key3; check([w, w]); w.key3 = 1; check([w, wide(n), w]); }
texts.push(JSON.stringify(rows().slice(0, 1), null, 1), JSON.stringify(rows(), ['id']), JSON.stringify(rows(), (k, v) => (k === 'id' ? undefined : v)), JSON.stringify(rows(), null, null), JSON.stringify(rows(), undefined, 0));
texts.push(String(JSON.stringify(undefined)), String(JSON.stringify(() => {})), JSON.stringify(null), JSON.stringify('é"\ud800'), JSON.stringify(new String('s')), JSON.stringify(new Date(0)));
const round = {}; round.list = [row(), { round }];
for (const bad of [round, { big: 1n }, 1n]) try { JSON.stringify(bad); } catch (err) { texts.push(err.name + err.message); }
texts.push(check(rows()), check(JSON.parse(check('x'.repeat(100000)))).length);
console.log(texts.join('\n'));
