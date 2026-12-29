// Objects in templates: which method makes the text, when, and what becomes of what it gives.
'use strict';
const assert = require('node:assert');
const rounds = 400;
const often = (f, want) => { for (let i = 0; i < rounds; i++) { const got = f(i); if (got !== want) assert.fail(`${got} instead of ${want} in round ${i}`); } };
const fails = (f, name, text) => {
  for (let i = 0; i < rounds; i++) {
    let e; try { f(i); } catch (x) { e = x; }
    if (!e || e.name !== name || (text !== undefined && e.message !== text)) assert.fail(`${e && e.name}: ${e && e.message} instead of ${name}: ${text}`);
  }
};

// one class, many, texts between them
{
  class Name { constructor(s) { this.str = s; } toString() { return this.str; } }
  class Code { constructor(...items) { this.items = items; } toString() { return this.items.reduce((s, c) => `${s}${c}`, ''); } }
  const n = new Name('x'), c = new Code(n, ' + ', new Name('y'), ' * ', 2, new Code(n, n));
  often(() => `${n}`, 'x');
  often(() => `<${n}|${c}>`, '<x|x + y * 2xx>');
  const classes = Array.from({ length: 40 }, (_, k) => class { constructor() { this['p' + k] = k; } toString() { return 'c' + k; } });
  const all = [...classes.map((K) => new K()), 'text', 7, 1.5, true, null, undefined, 10n, [1, [2, 3]], { a: 1 }, () => 1, new Date(NaN), /x/g, new Error('e')];
  const want = all.map((v) => String(v));
  const show = (v) => `${v}`;
  const inner = (v) => show(v) + '';
  for (let r = 0; r < 60; r++) for (let k = 0; k < all.length; k++) { assert.strictEqual(show(all[k]), want[k]); assert.strictEqual(inner(all[k]), want[k]); }
}

// what it gives
{
  const give = (v) => ({ __proto__: { toString() { return v; }, valueOf() { return 'by valueOf'; } } });
  for (const [v, want] of [['s', 's'], [5, '5'], [-0, '0'], [1.25, '1.25'], [null, 'null'], [undefined, 'undefined'], [true, 'true'], [12n, '12'], [{}, 'by valueOf'], [[], 'by valueOf'], [() => 1, 'by valueOf']]) {
    const o = give(v);
    often(() => `a${o}b`, 'a' + want + 'b');
    often(() => `${o}${o}`, want + want);
  }
  const symbol = give(Symbol('q'));
  fails(() => `${symbol}`, 'TypeError', 'Cannot convert a Symbol value to a string');
  // each time something else
  const values = ['a', 1, {}, 'b', null, 2.5, [], 'c'];
  let turn = 0;
  const changing = { __proto__: { toString() { return values[turn++ & 7]; }, valueOf() { return 'v'; } } };
  let text = ''; for (let i = 0; i < 80; i++) text += `${changing},`;
  assert.strictEqual(text, 'a,1,v,b,null,2.5,v,c,'.repeat(10));
  // neither
  const none = { __proto__: { toString() { return {}; }, valueOf() { return {}; } } };
  fails(() => `${none}`, 'TypeError', 'Cannot convert object to primitive value');
  const bare = Object.create(null);
  fails(() => `${bare}`, 'TypeError', 'Cannot convert object to primitive value');
  const klass = { __proto__: { toString: class K {} } };
  fails(() => `${klass}`, 'TypeError');
  function* g() { yield 1; }
  const gen = { __proto__: { toString: g, valueOf() { return 'after a generator'; } } };
  often(() => `${gen}`, 'after a generator');
}

// Symbol.toPrimitive, getters, proxies, objects of their own
{
  const hints = [];
  const p = { __proto__: { [Symbol.toPrimitive](h) { hints.push(h); return 'prim'; }, toString() { return 'never'; } } };
  often(() => `${p}`, 'prim');
  assert.deepStrictEqual([hints.length, new Set(hints)], [rounds, new Set(['string'])]);
  const nullish = { __proto__: { [Symbol.toPrimitive]: undefined, toString() { return 'still'; } } };
  often(() => `${nullish}`, 'still');
  let asked = 0;
  const getter = { __proto__: { get toString() { asked++; return () => 'got'; } } };
  often(() => `${getter}`, 'got');
  assert.strictEqual(asked, rounds);
  const log = [];
  const proxy = new Proxy({ toString() { return this === proxy ? 'proxy' : 'other'; } }, { get(t, k, r) { log.push(k); return Reflect.get(t, k, r); } });
  often(() => `${proxy}`, 'proxy');
  assert.deepStrictEqual(log.slice(0, 3), [Symbol.toPrimitive, 'toString', Symbol.toPrimitive]);
  often((i) => { const o = { i, toString() { return 'own' + (this.i === i); } }; return `${o}`; }, 'owntrue');
  const dict = {}; for (let i = 0; i < 2000; i++) dict['k' + i] = i;
  dict.toString = function () { return 'dict' + this.k7; };
  often(() => `${dict}`, 'dict7');
}

// methods that change while the program runs
{
  class A { toString() { return 'one'; } } class B extends A {} class C extends A { constructor() { super(); this.c = 1; } }
  const all = [new A(), new B(), new C()];
  const show = () => { let s = ''; for (const o of all) s += `${o} `; return s; };
  often(show, 'one one one ');
  A.prototype.toString = function () { return 'two'; };
  often(show, 'two two two ');
  B.prototype.toString = () => 'three';
  often(show, 'two three two ');
  all[2].toString = () => 'four';
  often(show, 'two three four ');
  A.prototype.toString = 5; A.prototype.valueOf = () => 'five';
  often(show, 'five three four ');
  delete A.prototype.toString; delete A.prototype.valueOf;
  often(show, '[object Object] three four ');
  A.prototype[Symbol.toPrimitive] = () => 'six';
  often(show, 'six six six ');
  A.prototype[Symbol.toPrimitive] = null;
  often(show, '[object Object] three four ');
  Object.prototype[Symbol.toPrimitive] = () => 'seven';
  delete A.prototype[Symbol.toPrimitive];
  try { often(() => { let s = ''; for (const o of all) s += `${o} `; return s; }, 'seven seven seven '); } finally { delete Object.prototype[Symbol.toPrimitive]; }
  often(show, '[object Object] three four ');
}

// order, errors, recursion, generators, collections
{
  const log = [];
  const say = (k) => ({ __proto__: { toString() { log.push(k); return k; } } });
  const a = say('a'), b = say('b');
  often(() => { log.length = 0; const s = `${a}${log.push('-')}${b}`; return s + log.join(''); }, 'a2ba-b');
  const bad = { __proto__: { toString() { throw new RangeError('no text'); } } };
  often(() => { let s = 'x'; try { s += `1${a}${bad}${b}`; } catch (e) { s += e.message; } finally { s += '!'; } return s; }, 'xno text!');
  fails(() => `${bad}`, 'RangeError', 'no text');
  class Tree { constructor(d) { this.kids = d ? [new Tree(d - 1), new Tree(d - 1)] : []; } toString() { return `(${this.kids[0] ?? ''}${this.kids[1] ?? '.'})`; } }
  const t = new Tree(6), text = String(t);
  often(() => `${t}`, text);
  function* parts() { for (;;) yield `${a}${yield}`; }
  const it = parts(); it.next();
  for (let i = 0; i < rounds; i++) { assert.strictEqual(it.next(i).value, 'a' + i); it.next(); }
  class Stack { toString() { return new Error('here').stack.split('\n').slice(1, 3).map((l) => l.trim().split(' ')[1]).join(); } }
  const st = new Stack();
  function outside() { return `${st}`; }
  often(outside, 'Stack.toString,outside');
  let made = 0;
  class Fresh { constructor() { this.s = 'f' + (made++ % 3); } toString() { return this.s + new Array(3).fill('.').join(''); } }
  let length = 0; for (let i = 0; i < 20000; i++) length += `${new Fresh()}${new Fresh()}`.length;
  assert.strictEqual(length, 20000 * 10);
}
