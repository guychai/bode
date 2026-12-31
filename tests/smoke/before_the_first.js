'use strict';
// `list[list.length - 1]` of an empty list, `text[i - 1]` at its beginning, and the search of lists for values of all kinds, from an index on and from the end:
// before and after the code is hot, and with all changed that a short cut relies on.
const show = (name, v) => console.log(name, JSON.stringify(v, (k, x) => (x === undefined ? 'undefined' : typeof x === 'symbol' ? String(x) : Number.isNaN(x) ? 'NaN' : x)));
const last = (l) => l[l.length - 1];
const at = (l, i) => l[i];
const before = (s, i) => s[i - 1];
const same = {
  indexOf: (l, x) => l.indexOf(x), lastIndexOf: (l, x) => l.lastIndexOf(x), includes: (l, x) => l.includes(x),
  indexOfFrom: (l, x, i) => l.indexOf(x, i), lastIndexOfFrom: (l, x, i) => l.lastIndexOf(x, i), includesFrom: (l, x, i) => l.includes(x, i),
};
const sy = Symbol('sy'), o = {}, big = 5n;
const values = [0, -0, 1, 1.5, NaN, 'a', 'b' + String('c'), '', o, sy, Symbol('sy'), true, false, null, undefined, 5n, {}];
const lists = [[], [0], [-0], [1, 0, 'a', o, sy, 0, 'a', o, sy, 1], ['a', 'bc', 'a', '', 'bc'], [1.5, NaN, 1.5, big, null, undefined, true, false, null], [1, , 3, , 1], new Array(3), Object.freeze([1, 0, 1]), 'abca', [sy, sy]];
const objects = [[], [1], [1, 2, 3], '', 'abc', { '-1': 'own' }, { a: 1 }, new Uint8Array(2), Object.assign([], { '-1': 'named' }), Object.assign([1], { x: 1 }), new Map(), () => 1, (function () { return arguments; })(1, 2), Object.create({ '-1': 'up' })];
const all = (when) => {
  show(`${when} last`, objects.map((l) => (l.length === undefined ? 'none' : last(l))));
  for (const i of [-1, -2, -8, -9, -1.5, -(2 ** 31), 2 ** 40]) show(`${when} at ${i}`, objects.map((l) => { const v = at(l, i); return typeof v === 'function' ? 'function' : v; }));
  show(`${when} before`, ['', 'a', 'abc'].map((s) => [0, 1, 2, 3, 9].map((i) => before(s, i))));
  for (const k in same) {
    for (const l of lists) show(`${when} ${k}`, values.map((x) => { try { return same[k](l, x, 1); } catch (e) { return e.message; } }));
    if (k.endsWith('From')) for (const i of [0, 2, 5, 50, -1, -3, -50, 1.5, undefined, NaN, Infinity, -Infinity, '1']) show(`${when} ${k} ${i}`, [0, 1, o, 'a', sy].map((x) => same[k](lists[3], x, i)));
  }
};
all('cold');
const warm = () => {
  for (let i = 0; i < 3000; i++) {
    last(i & 1 ? [] : [i]); at(objects[i % 3], (i % 4) - 1); before('abc', i & 3); before('', 0);
    for (const k in same) { same[k](lists[3], values[i % 10], i % 12); same[k](lists[i % 5], values[i % 9], i & 1); }
  }
};
warm();
all('hot');
const now = (name) => show(name, [last([]), last([5]), at([1], -1), at([1], -2), before('abc', 0), before('', 0), at({}, -1), [].indexOf(1), [1, 0].lastIndexOf(0)]);
Array.prototype[-1] = 'array';
now('Array.prototype');
delete Array.prototype[-1];
now('gone');
String.prototype['-1'] = 'string';
now('String.prototype');
delete String.prototype['-1'];
Object.prototype[-1] = 'object';
now('Object.prototype');
delete Object.prototype[-1];
Object.defineProperty(Object.prototype, '-1', { configurable: true, get() { return typeof this; } });
now('a getter');
delete Object.prototype[-1];
now('gone again');
Array.prototype[1] = 'p';
show('index in the prototype', [[1, , 3].indexOf('p'), [1, , 3].lastIndexOf('p'), [1, , 3].includes('p')]);
delete Array.prototype[1];
class Sub extends Array { indexOf() { return 'mine'; } }
show('subclass', [Sub.of(1, 2).indexOf(1), Sub.of(1, 2).lastIndexOf(2), last(Sub.of(1, 2)), last(new Sub())]);
const { lastIndexOf } = Array.prototype;
Array.prototype.lastIndexOf = () => 'own';
show('own', same.lastIndexOf([1], 1));
Array.prototype.lastIndexOf = lastIndexOf;
all('at last');
