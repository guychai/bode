// `next()` of the iterators of arrays, maps and sets called by hand, those that a class hands on, and `entries()` in loops that become hot at any moment.
const { strictEqual: is, deepStrictEqual: same } = require('node:assert');
const walk = (it) => { const out = []; for (let r = it.next(); !r.done; r = it.next()) out.push(r.value); return out; };
const first = (m) => m.keys().next().value;
const holes = [1, , 3], long = [1, 2.5, 'x', null, undefined, { a: 1 }, 7n, true];
for (let k = 0; k < 3000; k++) {
  const m = new Map([[k, 'a'], ['b', k + 0.5], [null, undefined]]), s = new Set([k, 'x']);
  is(first(m), k); is(first(s), k); is(first(new Map()), undefined);
  if (k % 50 === 0) {
    same(walk(m.keys()), [k, 'b', null]); same(walk(m.values()), ['a', k + 0.5, undefined]); same(walk(m.entries()), [[k, 'a'], ['b', k + 0.5], [null, undefined]]);
    same(walk(s.values()), [k, 'x']); same(walk(s.entries()), [[k, k], ['x', 'x']]);
    same(walk(long[Symbol.iterator]()), long); same(walk(long.keys()), [0, 1, 2, 3, 4, 5, 6, 7]); same(walk(holes.values()), [1, undefined, 3]); same(walk([].values()), []);
    same(walk(new Uint8Array([1, 2]).values()), [1, 2]);
  }
}
const step = (it) => { const r = it.next(); return `${r.value} ${r.done} ${Object.keys(r)}`; };
for (let k = 0; k < 3000; k++) {
  // what is deleted, added or cut while it goes on, and the end, which stays
  const m = new Map([[1, 1], [2, 2], [3, 3]]), it = m.keys(); step(it); m.delete(2); is(step(it), '3 false value,done'); m.set(4, 4); is(step(it), '4 false value,done'); is(step(it), 'undefined true value,done'); m.set(5, 5); is(step(it), 'undefined true value,done');
  const l = [1, 2, 3], at = l.values(); step(at); l.push(4); is(step(at), '2 false value,done'); l.length = 2; is(step(at), 'undefined true value,done'); l.push(9, 9); is(step(at), 'undefined true value,done');
}
const set = new Set(); for (let i = 0; i < 20000; i++) { set.add(i); if (set.size > 10) set.delete(set.values().next().value); } same([...set], [19990, 19991, 19992, 19993, 19994, 19995, 19996, 19997, 19998, 19999]);
const next = [][Symbol.iterator]().next, mapNext = new Map().keys().next, setNext = new Set().keys().next;
for (let k = 0; k < 3000; k++) { for (const [f, it] of [[next, new Map().keys()], [mapNext, new Set().keys()], [setNext, [].keys()], [next, {}], [mapNext, 1]]) { let t = 'none'; try { f.call(it); } catch (e) { t = e.name; } is(t, 'TypeError'); } }

// handed on, with methods that change
class Holds { constructor(l) { this.l = l; } [Symbol.iterator]() { return this.l[Symbol.iterator](); } }
const sum = (x) => { let s = 0; for (const v of x) s += v; return s; };
for (let k = 0; k < 3000; k++) { is(sum(new Holds([1, 2, 3])), 6); is(sum(new Holds(new Set([4, 5]))), 9); }
const pairs = (l) => { let s = 0; for (const [i, v] of l.entries()) s += i * v; return s; };
for (let k = 0; k < 3000; k++) { is(pairs([5, 6, 7]), 20); is(pairs([]), 0); is(pairs([1.5, 2.5]), 2.5); }
is(pairs(new Map([[2, 3], [4, 5]])), 26);
const proto = Object.getPrototypeOf([][Symbol.iterator]());
const own = [1, 2, 3].values(); own.next = () => ({ done: true }); is(sum(own), 0); is(own.next().done, true);
proto.next = function () { const r = next.call(this); if (!r.done) r.value *= 10; return r; };
is(sum(new Holds([1, 2, 3])), 60); same(walk([1, 2].values()), [10, 20]);
// (nothing else may be called meanwhile: Node's own library goes through arrays this way too)
const fails = (f) => { try { f(); } catch (e) { return e instanceof TypeError; } return false; };
delete proto.next; const without = [fails(() => sum(new Holds([1]))), fails(() => walk([1].values()))]; proto.next = next; is(without[0] && without[1], true);
is(sum(new Holds([1, 2, 3])), 6); same(walk([1, 2].values()), [1, 2]);
console.log('ok');
