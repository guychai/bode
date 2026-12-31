// Dates where a number is needed: differences, comparisons, getTime, and dates, prototypes and classes that change this
'use strict';
const assert = require('node:assert');
const is = (a, b, why) => { if (!Object.is(a, b)) assert.fail(`${why}: ${String(a)}, not ${String(b)}`); };
const make = () => ({ minus: (a, b) => a - b, less: (a, b) => a < b, most: (a, b) => { if (a >= b) return 1; return 0; }, half: (a) => a / 2, times: (a) => a * 1, rest: (a) => a % 7, plus: (a) => +a, time: (a) => a.getTime(), value: (a) => a.valueOf(), sum: (a, b) => a + b, same: (a, b) => a == b });
const early = new Date(1000), late = new Date(5500), never = new Date(NaN);
const warm = (f) => { for (let i = 0; i < 2000; i++) { f.minus(late, early); f.less(early, late); f.most(late, early); f.half(late); f.times(late); f.rest(late); f.plus(late); f.time(late); f.value(late); f.sum(late, 1); f.same(late, 5500); } return f; };
const times = (f, a, x, why) => {
  is(f.minus(a, early), x - 1000, why); is(f.minus(late, a), 5500 - x, why); is(f.minus(a, a), x - x, why); is(f.minus(a, 5), x - 5, why); is(f.minus(5, a), 5 - x, why);
  is(f.less(a, late), x < 5500, why); is(f.less(1000, a), 1000 < x, why); is(f.most(a, early), x >= 1000 ? 1 : 0, why); is(f.half(a), x / 2, why); is(f.times(a), x, why); is(f.rest(a), x % 7, why); is(f.plus(a), x, why);
};
for (const [d, x] of [[early, 1000], [late, 5500], [never, NaN], [new Date(-1), -1], [new Date(8.64e15), 8.64e15]]) {
  const f = warm(make());
  times(f, d, x, 'a date'); is(f.time(d), x, 'getTime'); is(f.value(d), x, 'valueOf');
  is(f.sum(d, 1), `${d.toString()}1`, 'a sum is a text'); is(f.same(d, x), false, 'nor equal'); is(f.same(d, d.toString()), true, 'to a time');
}
{ // a date that is set, and one with a method, a class and a prototype of its own
  const f = warm(make()), d = new Date(1);
  for (let i = 0; i < 100; i++) { d.setTime(i * 10); is(f.time(d), i * 10, 'set'); is(f.minus(d, 1), i * 10 - 1, 'set'); }
  const own = new Date(3); own.valueOf = () => 70; times(f, own, 70, 'an own method'); is(f.time(own), 3, 'and its time');
  const own2 = new Date(3); Object.defineProperty(own2, Symbol.toPrimitive, { value: (hint) => (hint === 'number' ? 80 : 'text') }); times(f, own2, 80, 'an own conversion');
  class Later extends Date { valueOf() { return super.valueOf() + 1; } } times(f, new Later(9), 10, 'a class'); is(f.time(new Later(9)), 9, 'its time');
  class Same extends Date {} times(f, new Same(9), 9, 'a plain class');
  times(f, Object.setPrototypeOf(new Date(4), { valueOf: () => 6 }), 6, 'another prototype');
  times(f, { valueOf: () => 12 }, 12, 'no date'); times(f, '12', 12, 'a text'); times(f, true, 1, 'a boolean');
  assert.throws(() => f.time({ getTime: Date.prototype.getTime }), { name: 'TypeError', message: 'this is not a Date object.' });
  assert.throws(() => f.minus(late, 3n), TypeError); assert.throws(() => f.minus(Symbol('s'), late), TypeError);
  const said = []; const asks = (n, v) => ({ valueOf() { said.push(n); return v; } }); f.minus(asks('a', 1), late); f.minus(late, asks('b', 1)); is(said.join(), 'a,b', 'in order');
}
{ // methods of all dates that change
  const all = (f, x, why) => { is(f.minus(late, early), 0, why); is(f.minus(late, 5), x - 5, why); is(f.less(early, late), false, why); is(f.less(late, x + 1), true, why); is(f.most(early, late), 1, why); is(f.half(late), x / 2, why); is(f.plus(late), x, why); is(f.rest(late), x % 7, why); };
  const f = warm(make()), was = Date.prototype.valueOf;
  Date.prototype.valueOf = () => 33;
  try { all(f, 33, 'another valueOf'); is(f.time(late), 5500, 'getTime stays'); } finally { Date.prototype.valueOf = was; }
  times(f, late, 5500, 'as before');
  const g = warm(make()), old = Object.getOwnPropertyDescriptor(Date.prototype, Symbol.toPrimitive);
  Object.defineProperty(Date.prototype, Symbol.toPrimitive, { value: (hint) => (hint === 'number' ? 44 : 't'), configurable: true });
  try { all(g, 44, 'another conversion'); is(g.sum(late, 1), 't1', 'of all'); } finally { Object.defineProperty(Date.prototype, Symbol.toPrimitive, old); }
  const h = warm(make()); delete Date.prototype[Symbol.toPrimitive];
  try { is(h.sum(late, 1), 5501, 'without one'); times(h, late, 5500, 'without one'); } finally { Object.defineProperty(Date.prototype, Symbol.toPrimitive, old); }
}
