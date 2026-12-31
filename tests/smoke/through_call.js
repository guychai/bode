'use strict';
// Methods of arrays that call back, reached by `call` and `apply`: before and after the code is hot, and with all changed that a short cut relies on.
const { map, forEach, filter, reduce, some, find, sort, slice } = Array.prototype;
const show = (name, f) => {
  let r;
  try { r = f(); } catch (e) { r = `${e.name}: ${e.message}`; }
  console.log(name, typeof r === 'object' ? JSON.stringify(r) : String(r));
};
const ways = {
  map: (l, f) => Array.prototype.map.call(l, f),
  mapThis: (l, f, t) => map.call(l, f, t),
  each: (l, f) => { const r = []; [].forEach.call(l, (x, i) => { r.push(f(x, i)); }); return r; },
  filter: (l, f) => filter.call(l, f),
  reduce: (l, f) => reduce.call(l, (a, x, i) => a + f(x, i), 0),
  reduceBare: (l, f) => reduce.call(l, (a, x) => a + f(x, 0)),
  some: (l, f) => some.call(l, (x) => f(x, 0) > 4),
  find: (l, f) => find.call(l, (x) => f(x, 0) > 4),
  sort: (l, f) => sort.call(slice.call(l), (a, b) => f(b, 0) - f(a, 0)),
  apply: (l, f) => map.apply(l, [f]),
  nested: (l, f) => map.call(l, (x) => map.call(l, (y) => f(x, y)).length),
  native: (l) => map.call(l, String),
  none: (l) => map.call(l),
};
const list = [1, 2, 3, 4], add = (x, i) => x + i + 1;
function own(x) { return `${x}${this && this.k}`; }
const all = (when) => {
  for (const k in ways) show(`${when} ${k}`, () => ways[k](list, add));
  show(`${when} this`, () => ways.mapThis(list, own, { k: 'k' }));
  show(`${when} holes`, () => ways.map([1, , 3], add));
  show(`${when} like`, () => ways.map({ length: 2, 0: 5, 1: 6 }, add));
  show(`${when} text`, () => ways.map('abc', add));
  show(`${when} typed`, () => ways.map(new Uint8Array([7, 8]), add));
  show(`${when} nothing`, () => ways.map(undefined, add));
  show(`${when} no function`, () => ways.map(list, 5));
  show(`${when} bound`, () => ways.map(list, own.bind({ k: 'b' })));
  show(`${when} class`, () => ways.map(list, class A {}));
  show(`${when} proxy`, () => ways.map(new Proxy([1, 2], {}), add));
};
all('cold');
const warm = () => { for (let i = 0; i < 3000; i++) for (const k in ways) if (k !== 'none') ways[k](list, add); };
warm();
all('hot');
// what is on the stack, and what an error leaves behind
const deep = (l) => map.call(l, (x) => { if (x === 3) throw new Error('three'); return x; });
for (let i = 0; i < 3000; i++) { try { deep(i % 7 ? [1, 2] : list); } catch {} }
try { deep(list); } catch (e) { console.log(e.stack.split('\n').slice(0, 4).map((x) => x.replace(/\(?[^ (]*through_call.*$/, '').trim()).join(' | ')); }
// a callback that changes the array
const grown = [1, 2, 3];
show('grows', () => map.call(grown, (x) => { if (grown.length < 6) grown.push(9); return x; }));
show('grown', () => grown);
// and in the middle of an expression
const middle = (l, f) => `${l.length}:${[0].concat(map.call(l, f), l.length)}`;
for (let i = 0; i < 3000; i++) middle(list, add);
show('middle', () => middle(list, add));
show('middle other', () => middle([1, , 2], add));

class Sub extends Array {}
show('subclass', () => ways.map(Sub.from(list), add) instanceof Sub);
const kind = [1, 2];
kind.constructor = { [Symbol.species]: function (n) { this.made = n; } };
show('species of its own', () => ways.map(kind, add));
const species = Object.getOwnPropertyDescriptor(Array, Symbol.species);
Object.defineProperty(Array, Symbol.species, { configurable: true, get() { return function () { this.other = 1; }; } });
show('species', () => ways.map(list, add));
Object.defineProperty(Array, Symbol.species, species);
Array.prototype[1] = 'p';
show('index in the prototype', () => ways.map([1, , 3], add));
delete Array.prototype[1];
warm();
Array.prototype.map = function () { return 'mine'; };
show('map of a program', () => ways.map(list, add));
show('the old one', () => ways.mapThis(list, add));
Array.prototype.map = map;
map.call = function (l) { return `own call of ${l}`; };
show('own call', () => ways.map(list, add));
delete map.call;
show('again', () => ways.map(list, add));
warm();
const { call } = Function.prototype;
Function.prototype.call = function () { return 'call of a program'; };
const other = ways.map(list, add);
Function.prototype.call = call;
console.log(other);
show('at last', () => ways.map(list, add));
