'use strict';
// What iterator helpers give to loops, spreads, patterns and the library, which take it without a result object: the order of all calls, how each ends, and that a program which puts its own `next` in the way is asked
const out = [];
const say = (name, ...v) => out.push(`${name}: ${v.map(String).join(' ')}`);
const list = Array.from({ length: 40 }, (_, i) => i);
const sum = (it) => { let s = 0; for (const x of it) s += x; return s; };
const ways = (make) => {
  const r = [sum(make()), [...make()].length, Array.from(make()).length, new Set(make()).size, make().toArray().length, Math.max(...make())];
  const [a, , b] = make(), [, ...rest] = make();
  return `${r.join()},${a},${b},${rest.length}`;
};
for (let i = 0; i < 60; i++) {
  const all = [
    ways(() => list.values().map((x, i) => x + i)), ways(() => list.values().filter((x) => x % 3)), ways(() => list.values().take(7)), ways(() => list.values().drop(30)),
    ways(() => list.values().flatMap((x) => [x, -x])), ways(() => new Set(list).values().map((x) => x * 2).filter((x) => x % 4).drop(1).take(5)), ways(() => new Map(list.map((x) => [x, x])).keys().map((x) => x)),
    ways(() => 'abc'.matchAll(/./g).map((m) => m.index)), ways(() => (function* () { yield* list; })().map((x) => x + 1)), ways(() => Iterator.from({ i: 0, next() { return { done: this.i > 8, value: this.i++ }; } }).map((x) => x)),
  ];
  if (i === 0 || i === 59) say('ways', all.join(' | '));
}

// an iterator that notes what is asked of it
const noted = (log, n = 4) => ({
  __proto__: Iterator.prototype, i: 0,
  get next() { log.push('get next'); return function () { log.push('next'); const o = this; return { get done() { log.push('done'); return o.i >= n; }, get value() { log.push('value'); return o.i++; } }; }; },
  get return() { log.push('get return'); return () => { log.push('return'); return {}; }; },
});
for (const [name, go] of Object.entries({
  whole: (l) => sum(noted(l, 2).map((x) => x)), drop: (l) => sum(noted(l, 3).drop(2)), take: (l) => sum(noted(l, 3).take(1)), 'break': (l) => { for (const x of noted(l).filter((x) => x)) if (x) break; },
  'throws inside': (l) => { for (const x of noted(l).map(() => { throw new Error('f'); })) return x; }, 'throws in the loop': (l) => { for (const x of noted(l).map((x) => x)) throw new Error(`body ${x}`); },
  pattern: (l) => { const [a] = noted(l).map((x) => x); return a; }, 'inner': (l) => sum(noted(l, 2).flatMap(() => noted(l, 1))), 'next throws': (l) => sum({ __proto__: Iterator.prototype, next() { throw new Error('next'); }, return() { l.push('return'); } }.map((x) => x)),
})) for (const times of [1, 30]) { let l, r; for (let i = 0; i < times; i++) { l = []; try { r = go(l); } catch (e) { r = e.message; } } say(name, r, l.join()); }

// one that is asked while it works, one that is over, and one that goes on after an error
{
  let it; const deep = [];
  it = list.values().map((x) => { if (x === 2) try { for (const y of it) deep.push(y); } catch (e) { deep.push(e.message); } return x; });
  say('itself', sum(it), deep.join(), [...it].length, JSON.stringify(it.next()));
  const bad = list.values().map((x) => { if (x === 3) throw new Error('at 3'); return x; });
  let s = 0; try { for (const x of bad) s += x; } catch (e) { say('error', s, e.message, [...bad].length); }
}

// stack traces show the step
{
  const lines = (e) => e.stack.split('\n').slice(0, 4).map((l) => l.trim().replace(/(\(|at )[^ ]*[\\/]/, '$1').replace(/:\d+:\d+\)?/, '')).join(' | ');
  const inner = () => { throw new Error('here'); };
  for (let i = 0; i < 2; i++) for (const f of [() => { for (const x of list.values().map(inner)) return x; }, () => [...list.values().filter(inner)], () => list.values().map(inner).toArray()]) try { f(); } catch (e) { if (i) say('trace', lines(e)); }
}

// a program that puts something in the way: on one helper, on the prototype of all, and of what they step
{
  const make = () => list.values().map((x) => x + 1), f = (it) => { let n = 0; for (const x of it) { n += x; if (n > 1e4) break; } return n; };
  for (let i = 0; i < 200; i++) f(make());
  const own = make(); own.next = () => ({ done: false, value: 5000 });
  const proto = Object.getPrototypeOf(make()), keep = proto.next;
  const a = f(own);
  proto.next = function () { const r = keep.call(this); return r.done ? r : { done: false, value: r.value * 10 }; };
  const b = f(make()), c = [...make()].length;
  proto.next = keep;
  const d = f(make());
  const steps = Object.getPrototypeOf([].values()), old = steps.next;
  steps.next = function () { const r = old.call(this); return r.done ? r : { done: false, value: 2 }; };
  const e = f(make());
  steps.next = old;
  proto.return = () => { say('closed'); return {}; };
  for (const x of make()) break;
  const [q] = make();
  delete proto.return;
  say('changed', a, b, c, d, e, f(make()), q);
  const other = require('vm').runInNewContext('[1, 2, 3].values().map((x) => x * 2)');
  say('of another context', sum(other));
  const wrong = make();
  say('of something else', (() => { try { return keep.call([].values()); } catch (e) { return e.message; } })(), sum({ [Symbol.iterator]: () => ({ next: keep.bind(wrong) }) }));
}
console.log(out.join('\n'));
