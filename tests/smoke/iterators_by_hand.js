// `next` called by hand on the iterators of arrays, maps, sets and texts, also of pairs, as compiled code does it: what comes, its order and shape, the end, and changes on the way.
const assert = require('node:assert');
const read = (it) => { const all = []; let r; while (!(r = it.next()).done) all.push(r.value); assert.deepStrictEqual(r, { value: undefined, done: true }); assert.deepStrictEqual(it.next(), r); return all; };
const makers = [
  (n) => { const a = Array.from({ length: n }, (_, i) => (i % 3 ? i * 1.5 : `t${i}`)); return [a.entries(), a.map((v, i) => [i, v])]; },
  (n) => { const m = new Map(Array.from({ length: n }, (_, i) => [i % 2 ? `k${i}` : i, { i }])); return [m.entries(), [...m]]; },
  (n) => { const m = new Map(Array.from({ length: n + 3 }, (_, i) => [i, null])); m.delete(0); m.delete(n >> 1); m.delete(n + 2); return [m[Symbol.iterator](), [...m]]; },
  (n) => { const s = new Set(Array.from({ length: n }, (_, i) => (i % 4 ? i : `s${i}`))); return [s.entries(), [...s].map((v) => [v, v])]; },
  (n) => { const s = new Set(Array.from({ length: n }, (_, i) => i / 2)); return [s.values(), [...s]]; },
  (n) => { const t = 'aé\u0100z\u{1f600}b\ud83dc'.repeat(3).slice(0, n); return [t[Symbol.iterator](), Array.from(t)]; },
  (n) => { const a = [1, , undefined, 4].concat(Array(n)); return [a.entries(), Array.from({ length: n + 4 }, (_, i) => [i, a[i]])]; },
];
const parts = ['a', 'b'.repeat(300)].join('') + 'c'.repeat(600);
for (let round = 0; round < 400; round++) {
  for (const make of makers) { const [it, all] = make(round % 23); assert.deepStrictEqual(read(it), all); }
  // a pair is an array of its own
  const map = new Map([[1, 2], [3, 4]]), it = map.entries(), first = it.next();
  first.value.push(5);
  first.value[0] = 9;
  assert.deepStrictEqual([first.value.length, Array.isArray(first.value), Object.keys(first), map.get(1)], [3, true, ['value', 'done'], 2]);
  map.set(5, 6);
  map.delete(3);
  assert.deepStrictEqual(read(it), [[5, 6]]);
  if (round % 50 === 0) assert.strictEqual(read((parts + round)[Symbol.iterator]()).join(''), parts + round);
}
const own = [7, 8].entries();
own.next = () => ({ value: 'own', done: false });
for (let i = 0; i < 300; i++) assert.strictEqual((i % 2 ? own : [7, 8].entries()).next().value[0], i % 2 ? 'o' : 0);
for (const wrong of [{}, 'ab'[Symbol.iterator](), new Set([1]).entries(), new Map().keys()]) for (let i = 0; i < 100; i++) assert.throws(() => Object.getPrototypeOf([].entries()).next.call(wrong), TypeError);
console.log('ok');
