'use strict';
// `list.push.apply(list, other)` and the like, before and after the code is hot, for all kinds of lists and with all changed that a short cut relies on.
const { push } = Array.prototype;
const { apply } = Function.prototype;
const show = (name, f) => {
  let r;
  try { r = f(); } catch (e) { r = `${e.name}: ${e.message}`; }
  console.log(name, JSON.stringify(r, (k, v) => (v === undefined ? 'undefined' : v)));
};
const ways = {
  apply: (r, l) => [push.apply(r, l), r],
  own: (r, l) => [r.push.apply(r, l), r],
  proto: (r, l) => { Array.prototype.push.apply(r, l); return r; },
  reflect: (r, l) => [Reflect.apply(push, r, l), r],
  middle: (r, l) => `${r.length}${push.apply(r, l) + r.length}${r}`,
  passed: (r, ...l) => { (function () { push.apply(r, arguments); }(...l[0])); return r; },
  thrice: (r, l) => { for (let i = 0; i < 3; i++) push.apply(r, l); return r; },
};
const lists = [[1, 2, 3], [], ['a'], [1.5, , 'x'], [undefined, null], Array.from({ length: 40 }, (_, i) => i)];
const holes = new Array(3);
const all = (when) => {
  for (const k in ways) {
    const f = ways[k];
    lists.forEach((l, i) => show(`${when} ${k} ${i}`, () => f([0], l)));
    show(`${when} ${k} holes`, () => f([], holes));
    show(`${when} ${k} frozen`, () => f(Object.freeze([1]), [2]));
    show(`${when} ${k} frozen by nothing`, () => f(Object.freeze([1]), []));
    show(`${when} ${k} sealed`, () => f(Object.seal([1]), [2, 3]));
    show(`${when} ${k} from a frozen one`, () => f([1], Object.freeze([2, 3])));
    show(`${when} ${k} no list`, () => f([1], 5));
    if (k !== 'passed') show(`${when} ${k} like a list`, () => f([1], { length: 2, 0: 'x' }));
    if (k !== 'passed') show(`${when} ${k} null`, () => f([1], null));
    if (k !== 'own') show(`${when} ${k} to an object`, () => f({ length: 1 }, [4, 5]));
    show(`${when} ${k} to a fixed length`, () => f(Object.defineProperty([1], 'length', { writable: false }), [2]));
  }
  show(`${when} itself`, () => { const a = [1, 2]; return [ways.apply(a, a), a.length]; });
};
all('cold');
const warm = () => { for (let i = 0; i < 2500; i++) for (const k in ways) ways[k]([i], lists[i % 7 % 3]); };
warm();
all('hot');
warm();
const like = () => show('changed', () => [ways.apply([0], [1, , 3]), ways.own([0], [1, 2]), ways.reflect([0], [7])]);
Array.prototype[1] = 'p';
like();
delete Array.prototype[1];
let noted = '';
Object.defineProperty(Array.prototype, 2, { configurable: true, set(v) { noted += `set ${v} `; }, get() { return 'got'; } });
const amid = [ways.apply([0], [1, , 3]), ways.own([0], [1, 2]), ways.reflect([0], [7])].map(([n, l]) => [n, l.length, Object.keys(l).join()].join('|')).join(' ');
delete Array.prototype[2];
console.log(noted, amid);
like();
Array.prototype.push = function (...l) { return `mine ${l}`; };
like();
Array.prototype.push = push;
push.apply = (r, l) => `own apply ${l}`;
like();
delete push.apply;
const { apply: reflected } = Reflect;
Reflect.apply = () => 'reflected';
like();
Reflect.apply = reflected;
Function.prototype.apply = function () { return 'apply of a program'; };
const got = [ways.apply([0], [1]), ways.own([0], [1])];
Function.prototype.apply = apply;
console.log(got);
class Sub extends Array { push(...l) { return super.push(...l, 'sub'); } }
show('subclass', () => [ways.own(Sub.of(1), [2, 3]), ways.apply(Sub.of(1), [2, 3])]);
like();
