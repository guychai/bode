// splice that only takes out, with and without its result, and splice that puts one value in: at all places, of arrays of all kinds
'use strict';
const assert = require('node:assert');
const same = (a, b, why) => assert.deepStrictEqual(a, b, why);
const model = (list, at, n) => { // what splice(at, n) does, by plain steps
  const len = list.length, from = at < 0 ? Math.max(len + at, 0) : Math.min(at, len), count = Math.min(Math.max(n, 0), len - from);
  const kept = [], gone = [];
  for (let i = 0; i < len; i++) (i >= from && i < from + count ? gone : kept).push(list[i]);
  return [kept, gone];
};
const makes = () => ({
  drops: (l, at, n) => { l.splice(at, n); return l; }, uses: (l, at, n) => { const r = l.splice(at, n); return [l, r]; },
  first: (l, at) => l.splice(at, 1)[0], one: (l, at) => { l.splice(at, 1); return l.length; }, rest: (l, at) => { const r = l.splice(at); return [l, r]; }, cut: (l, at) => { l.splice(at); return l; },
});
for (const size of [0, 1, 2, 3, 5, 8, 20, 99, 100, 101, 102, 150, 300]) {
  const f = makes(), base = Array.from({ length: size }, (_, i) => (i % 3 ? i : `v${i}`)), few = (l) => (l.length > 20 ? l.length : l);
  const places = [0, 1, 2, -1, -2, size - 1, size, size + 3, -size, -size - 2, size >> 1], counts = [1, 0, 2, -1, size, 1000, 101];
  for (let round = 0; round < 8; round++) for (const at of places) {
    for (const n of counts) {
      const [kept, gone] = model(base, at, n), l = f.drops([...base], at, n), [m, r] = f.uses([...base], at, n);
      if (round % 4 === 0) { same(l, kept, `${size} ${at} ${n}`); same(m, kept); same(r, gone); }
      else { assert.strictEqual(l.length, kept.length); assert.strictEqual(l.at(-1), kept.at(-1)); assert.strictEqual(l[1], kept[1]); same(few(r), few(gone)); assert.strictEqual(m.at(-1), kept.at(-1)); }
      l.push('more'); r.push('more'); // (each has a list of its own)
      assert.strictEqual(l.at(-1), 'more'); assert.strictEqual(m.length, kept.length);
    }
    const [kept, gone] = model(base, at, 1), [head, tail] = model(base, at, size);
    assert.strictEqual(f.first([...base], at), gone[0]); assert.strictEqual(f.one([...base], at), kept.length);
    same(few(f.rest([...base], at)[1]), few(tail)); same(few(f.cut([...base], at)), few(head));
  }
}
// others than plain arrays, after many of those
const f = makes();
for (let i = 0; i < 2000; i++) { f.drops([1, 2, 3], 1, 1); f.uses([1, 2, 3], 1, 1); f.first([1, 2, 3], i & 1); }
{
  const holed = () => [1, , 3, , 5];
  let l = f.drops(holed(), 0, 1); same(l, [, 3, , 5]); assert.ok(!(0 in l) && !(2 in l));
  l = f.drops(holed(), 1, 1); same(l, [1, 3, , 5]);
  const [m, r] = f.uses(holed(), 0, 2); same(m, [3, , 5]); same(r, [1, , ]); assert.ok(!(1 in r));
  for (const make of [f.drops, f.uses]) {
    assert.throws(() => make(Object.freeze([1, 2, 3]), 0, 1), TypeError);
    assert.throws(() => make(Object.defineProperty([1, 2, 3], 'length', { writable: false }), 0, 1), TypeError);
    assert.throws(() => make(Object.seal([1, 2, 3]), 0, 1), TypeError);
  }
  const like = { length: 3, 0: 'a', 1: 'b', 2: 'c', splice: Array.prototype.splice }; f.drops(like, 0, 1); same({ ...like, splice: 0 }, { length: 2, 0: 'b', 1: 'c', splice: 0 });
  class L extends Array {} const [kept, gone] = f.uses(L.from([1, 2, 3]), 0, 1); assert.ok(kept instanceof L && gone instanceof L); same([...gone], [1]);
  let made = 0; const own = [1, 2, 3]; own.constructor = { get [Symbol.species]() { made++; } }; f.drops(own, 0, 1); assert.strictEqual(made, 1); same([...own], [2, 3]);
  Array.prototype[1] = 'P'; try { const x = f.drops([1, , 3], 0, 1); assert.strictEqual(x[0], 'P'); assert.ok(0 in x); } finally { delete Array.prototype[1]; }
  assert.strictEqual(f.drops([1, 2, 3], 0.5, '1').length, 2); assert.strictEqual(f.drops([1, 2, 3], undefined, 1).length, 2); same(f.drops([1, 2, 3], -0, 1), [2, 3]);
}
// going through a list from the end, and objects in it with collections between
{
  const { setFlagsFromString } = require('node:v8'); setFlagsFromString('--expose-gc'); const gc = require('node:vm').runInNewContext('gc');
  for (let k = 0; k < 40; k++) {
    const l = Array.from({ length: 60 }, (_, i) => ({ i })), out = [];
    for (let i = l.length - 1; i >= 0; i--) if (i % 2) { out.push(l.splice(i, 1)[0]); if (i === 31) gc(); } else if (i % 3 === 0) l.splice(i, 1);
    assert.strictEqual(out.map((o) => o.i).join(), Array.from({ length: 30 }, (_, i) => 59 - 2 * i).join()); assert.strictEqual(l.map((o) => o.i).join(), Array.from({ length: 60 }, (_, i) => i).filter((i) => i % 2 === 0 && i % 3).join());
  }
}
// one value put in
{
  const make2 = () => ({ put: (l, at, x) => { l.splice(at, 0, x); return l; }, puts: (l, at, x) => l.splice(at, 0, x), first: (l, x) => { l.splice(0, 0, x); return l; } });
  const items = ['new', 1.5, undefined, null, { i: 1 }, 7, true];
  for (const size of [0, 1, 2, 3, 4, 7, 8, 9, 99, 100, 101, 130, 300]) {
    const g = make2(), base = Array.from({ length: size }, (_, i) => (i % 3 ? i : `v${i}`));
    for (let round = 0; round < 12; round++) for (const at of [0, 1, 2, -1, -2, size - 1, size, size + 3, -size, -size - 2, size >> 1]) {
      const x = items[(round + at + 900) % items.length], from = at < 0 ? Math.max(size + at, 0) : Math.min(at, size), wanted = [...base.slice(0, from), x, ...base.slice(from)];
      const l = g.put([...base], at, x), r = g.puts([...base], at, x);
      assert.strictEqual(l.length, size + 1); assert.strictEqual(l[from], x); assert.strictEqual(r.length, 0); assert.strictEqual(l[size], wanted[size]);
      if (round % 3 === 0) { same(l, wanted, `${size} ${at}`); same(g.first([...base], x), [x, ...base]); }
    }
    const grown = []; for (let i = 0; i < 250; i++) g.put(grown, i >> 1, i); // the same array longer and longer
    const model2 = []; for (let i = 0; i < 250; i++) model2.splice(i >> 1, 0, ...[i]); same(grown, model2);
  }
  const g = make2(); for (let i = 0; i < 2000; i++) g.put([1, 2, 3], 1, i);
  const h = g.put([1, , 3], 0, 0); same(h, [0, 1, , 3]); assert.ok(!(2 in h));
  assert.throws(() => g.put(Object.freeze([1, 2, 3]), 0, 1), TypeError); assert.throws(() => g.put(Object.preventExtensions([1, 2, 3]), 1, 1), TypeError);
  class L extends Array {} assert.ok(g.put(L.from([1]), 0, 2) instanceof L);
  Object.defineProperty(Array.prototype, 3, { set() { throw new RangeError('set'); }, configurable: true }); try { assert.throws(() => g.put([1, 2, 3], 1, 1), RangeError); } finally { delete Array.prototype[3]; }
  assert.strictEqual(g.put([1, 2, 3], 0, 1).length, 4);
}
