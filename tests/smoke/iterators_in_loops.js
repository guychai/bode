// Iterators of arrays, maps and sets in hot loops: made there, handed on by classes, with keys, values and entries, with holes, changes on the way, at their end already,
// with properties and other prototypes of their own, and with another `next` in the end.
const assert = require('node:assert');
const HOT = 400;
const each = (what, want, from = 0) => { for (let i = from; i < HOT; i++) assert.deepStrictEqual(what(i), want, `turn ${i}`); };

const list = [1, 'b', { c: 3 }], map = new Map([[1, 'x'], ['two', 2]]), set = new Set([5, 'six']);
const keys = (c) => { const r = []; for (const k of c.keys()) r.push(k); return r; };
const values = (c) => { const r = []; for (const v of c.values()) r.push(v); return r; };
const entries = (c) => { const r = []; for (const e of c.entries()) { r.push(e); e.push('own'); } return r; };
const apart = (c) => { const r = []; for (const [k, v] of c.entries()) r.push(v, k); return r; };
const count = (c) => { let n = 0; for (const _ of c.entries()) n++; return n; };
const first = (c) => { for (const e of c.entries()) return e; return 'none'; };
for (const [c, k, v] of [[list, [0, 1, 2], list], [map, [1, 'two'], ['x', 2]], [set, [5, 'six'], [5, 'six']]]) {
  // each kind has functions of its own, and then all go through the same
  const own = [keys, values, entries, apart, count, first].map((f) => (0, eval)(`(${f})`));
  for (const [ks, vs, es, as, n, f1] of [own, [keys, values, entries, apart, count, first]]) {
    each(() => ks(c), k); each(() => vs(c), [...v]);
    each(() => es(c), k.map((x, i) => [x, v[i], 'own']));
    each(() => as(c), k.flatMap((x, i) => [v[i], x]));
    each(() => n(c), k.length); each(() => f1(c), [k[0], v[0]]);
  }
}
// holes, nothing at all, and elements that change their type
each(() => entries([, 1]), [[0, undefined, 'own'], [1, 1, 'own']]);
each(() => keys([, , ,]), [0, 1, 2]);
each(() => entries([]), []); each(() => first(new Map()), 'none');
{ const f = (l) => { let s = ''; for (const [i, v] of l.entries()) s += i + typeof v; return s; }; for (let i = 0; i < HOT; i++) assert.strictEqual(f(i % 3 ? [i, 0.5] : ['a', null, i]), i % 3 ? '0number1number' : '0string1object2number'); }

// what grows, shrinks and loses entries while the loop is at work
each(() => { const l = [1, 2, 3], r = []; for (const [i, v] of l.entries()) { r.push(v); if (i < 3) l.push(v * 10); if (i === 4) l.length = 2; } return r; }, [1, 2, 3, 10, 20]);
each(() => { const m = new Map([[1, 1], [2, 2], [3, 3]]), r = []; for (const [k] of m.entries()) { r.push(k); m.delete(k + 1); if (k === 3) m.set(9, 9); } return r; }, [1, 3, 9]);
each(() => { const s = new Set([1, 2, 3]), r = []; for (const k of s.keys()) { r.push(k); if (k === 2) s.clear(); } return r; }, [1, 2]);

// handed on by a class, begun by others, or at its end already
class Over { constructor(of, how) { this.of = of; this.how = how; } [Symbol.iterator]() { return this.of[this.how](); } }
{ const all = (o) => { const r = []; for (const x of o) r.push(x); return r; }, a = new Over(list, 'values'), m = new Over(map, 'entries'), s = new Over(set, 'keys');
  each(() => all(a), list); each(() => all(m), [...map]); each(() => all(s), [...set]); each(() => [...a, ...s], [...list, 5, 'six']); }
each(() => { const it = list.values(); it.next(); const r = []; for (const x of it) r.push(x); for (const x of it) r.push('again', x); it.next(); return r; }, list.slice(1));
each(() => { const it = map.entries(), r = []; for (const e of it) { r.push(e[0]); break; } for (const e of it) r.push(e[0]); for (const e of it) r.push(e); return r; }, [1, 'two']);

// `next` read of iterators with and without anything of their own
const read = (it) => it.next;
const usual = [][Symbol.iterator]().next, own = () => ({ value: 'mine', done: true });
for (let i = 0; i < HOT; i++) {
  assert.strictEqual(read(list.values()), usual);
  if (i % 5 === 4) { const it = list.keys(); it.next = own; assert.strictEqual(read(it), own); assert.deepStrictEqual([...it], []); }
  if (i % 7 === 6) { const it = list.keys(); Object.setPrototypeOf(it, { next: own }); assert.strictEqual(read(it), own); }
  if (i % 9 === 8) assert.strictEqual(read(map.keys()), new Map().keys().next);
  assert.strictEqual(list.values().other, undefined); assert.strictEqual(set.values()[Symbol.toStringTag], 'Set Iterator');
}
// in the end the methods are others
const proto = Object.getPrototypeOf([][Symbol.iterator]()), step = proto.next;
const total = (l) => { let s = 0; for (const v of l.values()) s += v; for (const k of l.keys()) s += k; return s; };
for (let i = 0; i < HOT; i++) total([1, 2, 3]);
let calls = 0;
proto.next = function () { calls++; return step.call(this); };
const sum = total([1, 2, 3]), seen = calls;
proto.next = step;
assert.strictEqual(sum, 9); assert.strictEqual(seen, 8);
for (let i = 0; i < HOT; i++) total([1, 2, 3]);
assert.strictEqual(calls, 8);
console.log('ok');
