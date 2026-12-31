'use strict';
// Functions of one script get hot in one context after the other, and by turns. Each time their machine code is for another one, while frames, generators and async
// functions of the contexts before are still in the old code. What they see has to be that of their own context all the same.
const vm = require('node:vm');

const source = `(() => {
  const own = globalThis.tag;
  class Point { constructor(x) { this.x = x; } get twice() { return this.x * 2; } }
  function inner(x) { return [x, own].tagged() + String(x).tagged(); }
  function outer(n) { let s = 0; for (let i = 0; i < n; i++) s += inner(i & 7).length + new Point(i).twice; return s; }
  function kinds(i) { return [[], {}, () => i, /x/, new Map(), new Point(i)].map((o) => Object.getPrototypeOf(Object.getPrototypeOf(o)) === null ? 1 : 0); }
  function protos(i) {
    return Object.getPrototypeOf([i]) === Array.prototype && Object.getPrototypeOf({ i }) === Object.prototype && Object.getPrototypeOf(() => i) === Function.prototype
      && Object.getPrototypeOf(new Point(i)) === Point.prototype && Object.getPrototypeOf(/a/g) === RegExp.prototype;
  }
  function* steps(n) { for (let i = 0; i < n; i++) yield own + ':' + [i].tagged() + inner(i & 3); }
  async function waits(n) { let s = ''; for (let i = 0; i < n; i++) { s += (await [i]).tagged(); if (i % 50 === 0) s += inner(i & 3); } return own + s.length + s.slice(-20); }
  function there(n, f) { let s = '', got = ''; for (let i = 0; i < n; i++) { s = inner(i & 7) + s.slice(0, 10); if (i === n >> 1) got = f(); } return own + '(' + s + ' ' + got + ')'; }
  function fails(o) { try { return o.a.b; } catch (e) { return e instanceof TypeError; } }
  function sum(n) { const list = [n, 1, 2]; let s = 0; for (const x of list) s += x; for (const k in list) s += k.length; return s; }
  return { inner, outer, kinds, protos, steps, waits, there, fails, sum, tag: own };
})()`;

const script = new vm.Script(source, { filename: 'shared.js' });
function make(tag, same = script) {
  const context = vm.createContext({ tag });
  // the contexts differ in what is built in
  vm.runInContext(`
    Array.prototype.tagged = function () { return '[' + tag + this.join() + ']'; };
    String.prototype.tagged = function () { return '<' + tag + this + '>'; };
    if (tag === 'b') Array.prototype[Symbol.iterator] = function* () { for (let i = this.length; i-- > 0;) yield this[i] * 10; };
    if (tag === 'c') Object.prototype.above = 1;
  `, context);
  return same.runInContext(context);
}

// one after the other, as test runners do; also where the script is made anew of the same text
for (const tag of 'abcdef') {
  const c = make(tag, tag < 'd' ? script : new vm.Script(source, { filename: 'shared.js' }));
  let right = 0;
  for (let i = 0; i < 1500; i++) if (c.protos(i)) right++;
  console.log(tag, c.outer(4000), right, c.inner(3), c.kinds(1).join(''), c.fails({}), c.sum(3));
}

// by turns, with frames of each still at work
const [a, b, c] = ['a', 'b', 'c'].map((tag) => make(tag));
const all = [a, b, c];
const running = all.map((x) => x.steps(4000));
const waiting = all.map((x) => x.waits(1500));
const seen = [];
for (let round = 0; round < 60; round++) {
  const k = round % 3;
  let last;
  for (let i = 0; i < 25; i++) for (const g of running) last = g.next().value;
  seen.push(last, all[k].outer(500), all[k].sum(round));
}
console.log(seen.slice(-9).join(' '), seen.length);
console.log(running.map((g) => g.next().value).join(' '));

// a calls b calls a, and what is called takes the code that the caller is in
console.log(a.there(3000, () => b.there(3000, () => a.there(3000, () => c.there(3000, () => b.inner(1))))));
for (let i = 0; i < 12; i++) console.log(i, all[i % 3].there(900, () => all[(i + 1) % 3].there(900, () => all[i % 3].inner(i))));

// a function that is a part of others, of which one changes while it is
const late = make('d');
late.outer(3000);
vm.runInContext('0', vm.createContext({}));
for (const x of [a, late, a, late]) console.log(x.tag, x.outer(3000), x.inner(5));
Promise.all(waiting).then((list) => { console.log(list.join('\n')); });
