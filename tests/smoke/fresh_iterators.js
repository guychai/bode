// Objects made and used at once: methods found by a symbol, generators without variables or of a function made anew each time, `f(...x)` over iterators of a program's own.
const { strictEqual: is, deepStrictEqual: same, throws } = require('node:assert');
const own = Symbol('own'), many = 400;
class R {
  constructor(n) { this.n = n; this.i = 0; }
  [Symbol.iterator]() { return this; }
  next() { return this.i < this.n ? { value: this.i++, done: false } : { value: undefined, done: true }; }
  [own](x) { return this.n + x; }
}
const hand = (n) => { let s = 0; for (let i = 0; i < n; i++) { const it = new R(3)[Symbol.iterator](); for (let r; !(r = it.next()).done;) s += r.value; s += new R(i)[own](1) + (new R(1)[Symbol.toPrimitive] === undefined ? 1 : 0); } return s; };
const sum = (n) => 5 * n + n * (n - 1) / 2;
for (let k = 0; k < 5; k++) is(hand(many), sum(many));
// the method becomes another one, one that is read by a getter, none, and what was missing is there
const was = R.prototype[own];
R.prototype[own] = function (x) { return this.n + x + 1; };
is(hand(many), sum(many) + many);
Object.defineProperty(R.prototype, own, { get() { return was; }, configurable: true });
is(hand(many), sum(many));
delete R.prototype[own];
throws(() => hand(1), { message: '(intermediate value)[own] is not a function' });
Object.prototype[own] = was;
is(hand(many), sum(many));
delete Object.prototype[own];
R.prototype[own] = was;
R.prototype[Symbol.toPrimitive] = null;
is(hand(many), sum(many) - many);
delete R.prototype[Symbol.toPrimitive];
is(hand(many), sum(many));

// generators that have nothing on their stack when they start
function* plain() { yield 1; yield 2; yield 3; }
class W { *walk() { yield 1; yield this; } static *all() { yield* plain(); } }
const starts = (n) => { let s = 0; const w = new W(); for (let i = 0; i < n; i++) { for (const x of plain()) s += x; for (const x of w.walk()) s += x === w ? 5 : x; for (const x of W.all()) s += x; s += [...plain()].length + plain().next().value; const [a, b] = plain(); s += a + b; } return s; };
for (let k = 0; k < 5; k++) is(starts(many), many * 25);
const held = []; for (let i = 0; i < 50; i++) held.push(plain()); for (const g of held) g.next(); same(held.map((g) => g.next().value + g.next().value), Array(50).fill(5));

// and those whose prototype is another one each time
const inner = (n, how) => {
  function* g() { yield 1; yield 2; }
  if (how === 1) g.prototype.next = () => ({ done: true });
  if (how === 2) g.prototype = null;
  if (how === 3) g.prototype = { [Symbol.iterator]: () => [7][Symbol.iterator]() };
  if (how === 4) g.prototype = Object.create(g.prototype);
  let s = 0; for (let i = 0; i < n; i++) { for (const x of g()) s += x; for (const x of g()) { s += x; break; } } return s;
};
for (let k = 0; k < 30; k++) is(inner(20, 0), 80);
for (const [how, one] of [[1, 0], [2, 4], [3, 14], [4, 4], [0, 4]]) for (let k = 0; k < 6; k++) is(inner(20, how), 20 * one, `prototype ${how}`);
const over = (it) => { let s = 0; for (const x of it) s += x; return s; };
for (let k = 0; k < 40; k++) { const g = (function* () { yield 1; yield 2; })(); if (k % 10 === 9) g.next = () => ({ done: true }); is(over(g), k % 10 === 9 ? 0 : 3); }

// spreads in calls
const f = (...a) => a.length, three = (a, b, c) => a + b * 10 + c * 100, obj = { m(...a) { return this === obj ? a : null; } };
class N extends Array { constructor(...a) { super(...a, 9, 9); } }
const calls = (n) => { let s = 0; for (let i = 0; i < n; i++) { s += three(...new R(3)) + f(1, ...new R(2), ...plain()) + obj.m(...plain(), 4).length + new N(...plain()).length + obj?.m(...new R(1)).length + Math.max(...plain()) + three(...[1, 2, 3]); } return s; };
for (let k = 0; k < 5; k++) is(calls(many), many * (210 + 6 + 4 + 5 + 1 + 3 + 321));
let closed = 0;
const bad = (at, what) => ({ i: 0, [Symbol.iterator]() { return this; }, next() { if (this.i++ === at) { if (what === 'throw') throw new Error('here'); return what; } return { value: this.i, done: false }; }, return() { closed++; return {}; } });
const tell = (x) => { try { return f(0, ...x); } catch (e) { return e.message; } };
for (let k = 0; k < 60; k++) {
  is(tell(bad(k % 4, 'throw')), 'here');
  is(tell(bad(k % 4, 1)), 'Iterator result 1 is not an object');
  is(tell(bad(k % 4, { done: true })), k % 4 + 1);
  is(tell(new R(5)), 6);
}
is(closed, 0);
throws(() => f(...1), { message: /^Spread syntax requires/ });
const order = []; const log = (x) => (order.push(x), x);
f(log(1), ...{ *[Symbol.iterator]() { log(2); yield 0; log(3); } }, log(4)); same(order, [1, 2, 3, 4]);
is(await_text(), true);
function await_text() { (async () => { try { (await 1)(); } catch (e) { is(e.message, '(intermediate value) is not a function'); console.log('ok'); } })(); return true; }
