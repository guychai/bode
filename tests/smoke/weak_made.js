'use strict';
// Weak collections that hot code makes and fills, as private fields and libraries like side-channel do: the same as others, and what only they hold goes.
require('v8').setFlagsFromString('--expose-gc');
const gc = require('vm').runInNewContext('gc');
const show = (name, f) => {
  let r;
  try { r = f(); } catch (e) { r = `${e.name}: ${e.message}`; }
  console.log(name, typeof r === 'object' ? JSON.stringify(r) : String(r));
};
class Named extends WeakMap { constructor() { super(); this.n = 1; } }
class Marks extends WeakSet { has(x) { return super.has(x) ? 'yes' : 'no'; } }
const a = { a: 1 }, b = [2], c = () => 3, sy = Symbol('sy');
// (one that looks like a Map is none)
const asMap = Object.setPrototypeOf(new WeakMap([[a, 1]]), Map.prototype), asSet = Object.setPrototypeOf(new WeakSet([a]), Set.prototype);
const sizeOf = (m) => { try { return m.size; } catch (e) { return e.name; } };
for (let i = 0; i < 4000; i++) sizeOf(i & 1 ? new Map() : new Set());
const ways = {
  map: (k) => { const m = new WeakMap(); m.set(k, 1); return [m.get(k), m.has(k), m.has(b), m.get({}), m.delete(k), m.delete(k), m.has(k), String(m)]; },
  set: (k) => { const m = new WeakSet(); m.add(k); return [m.has(k), m.has(c), m.delete(k), m.delete(k), m.has(k), String(m)]; },
  two: (k) => { const m = new WeakMap(); m.set(k, m).set(c, 5); return [m.get(k) === m, m.get(c), m.set(k, 6) === m, m.get(k)]; },
  class: (k) => { const m = new Named(); m.set(k, 2); return [m.get(k), m.n, m instanceof Named, m instanceof WeakMap, m instanceof Map]; },
  marks: (k) => { const m = new Marks(); m.add(k); return [m.has(k), m.has({}), m.delete(k), m.has(k)]; },
  size: (k) => { const m = new WeakMap(), s = new WeakSet(); m.set(k, 1); s.add(k); return [m.size, s.size, sizeOf(asMap), sizeOf(asSet)]; },
  nothing: () => [new WeakMap(undefined), new WeakSet(null), new WeakMap([[a, 1]]).get(a), new WeakSet([a]).has(a)].map(String),
  mixed: (k) => { const m = new WeakMap(), s = new Map(), w = new WeakSet(), t = new Set(); m.set(k, 1); s.set(k, 2); w.add(k); t.add(k); return [m.get(k), s.get(k), s.size, w.has(k), t.size]; },
};
const all = (when) => {
  for (const k in ways) for (const [n, x] of [['object', a], ['array', b], ['function', c], ['symbol', sy], ['number', 5], ['text', 'x'], ['registered', Symbol.for('r')]]) show(`${when} ${k} ${n}`, () => ways[k](x));
  show(`${when} wrong this`, () => WeakMap.prototype.set.call(new Map(), a, 1));
  show(`${when} wrong set`, () => WeakSet.prototype.delete.call(new WeakMap(), a));
  show(`${when} wrong map`, () => Map.prototype.get.call(new WeakMap(), a));
  show(`${when} not new`, () => WeakMap());
};
all('cold');
for (let i = 0; i < 4000; i++) for (const k in ways) ways[k](i & 1 ? a : { i });
all('hot');
// what only a weak one holds goes
const made = [], refs = [];
for (let i = 0; i < 3000; i++) { const m = new WeakMap(), key = { i }; m.set(key, { big: i }); if (i % 100 === 0) { made.push(m); refs.push(new WeakRef(m.get(key))); if (i === 500) globalThis.kept = key; } }
setImmediate(() => {
  gc();
  console.log('left', refs.filter((r) => r.deref()).length, made[5].get(globalThis.kept)?.big);
  const grown = new WeakMap(), keys = [];
  for (let i = 0; i < 500; i++) { const k = { i }; if (i % 5 === 0) keys.push(k); grown.set(k, i); if (i % 90 === 0) gc(); }
  for (let i = 0; i < 100; i += 2) grown.delete(keys[i]);
  gc();
  console.log(keys.reduce((s, k) => s + (grown.has(k) ? grown.get(k) : 1000), 0));
  // a circle through a value
  const circle = new WeakMap();
  let ends = 0;
  const reg = new FinalizationRegistry(() => { ends++; });
  for (let i = 0; i < 50; i++) { const k = { i }; circle.set(k, { k }); reg.register(k, 0); }
  let turns = 0;
  const wait = () => {
    if (ends < 45 && turns++ < 200) { gc(); setTimeout(wait, 1); return; }
    console.log('ends', ends >= 45, circle instanceof WeakMap, String(reg));
    changed();
  };
  setTimeout(wait, 1);
});
function changed() {
  const { set } = WeakMap.prototype;
  WeakMap.prototype.set = function (k, v) { return set.call(this, k, `${v}!`); };
  show('own set', () => ways.map(a));
  WeakMap.prototype.set = set;
  show('again', () => ways.map(a));
  const Real = WeakMap;
  globalThis.WeakMap = class { set() {} get() { return 'other'; } has() {} delete() {} };
  show('own class', () => ways.map(a));
  globalThis.WeakMap = Real;
  show('at last', () => ways.map(a));
}
