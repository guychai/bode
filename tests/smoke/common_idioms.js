// What nearly all programs do and machine code does itself: filter(Boolean), pop and shift until nothing is left, parseInt of numbers, Object.prototype.toString.call, symbols
// as conditions; and all that makes them something else
'use strict';
const assert = require('node:assert');
const same = (a, b, why) => { if (!Object.is(a, b)) assert.fail(`${why}: ${String(a)}, not ${String(b)}`); };
const often = (f, n = 3000) => { for (let i = 0; i < n; i++) f(i); };

// filter(Boolean)
const mixed = [1, 0, '', 'a', null, undefined, NaN, {}, [], -0, 0n, 1n, Symbol.iterator, false, true];
const truths = (l) => l.filter(Boolean);
often((i) => { const r = truths(i % 7 ? mixed : [, i, , 'x']); same(r.length, i % 7 ? 7 : i ? 2 : 1, 'filter'); same(Object.getPrototypeOf(r), Array.prototype, 'its prototype'); });
assert.deepStrictEqual(truths(mixed), [1, 'a', mixed[7], mixed[8], 1n, Symbol.iterator, true]);
assert.deepStrictEqual(truths([]), []);
class List extends Array {}
assert(truths(List.from([1, 0, 2])) instanceof List);
Array.prototype[1] = 'below';
assert.deepStrictEqual([1, , 0].filter(Boolean), [1, 'below']);
delete Array.prototype[1];
const seen = [];
often((i) => same([1, 0].filter((x) => Boolean(x)).length, 1, 'filter with a function'), 300);
for (const f of [Boolean, Number, String, (x) => seen.push(x) && !x, Boolean]) seen.push([0, 1, ''].filter(f).length);
assert.deepStrictEqual(seen, [1, 1, 2, 0, 1, '', 2, 1]);
assert.strictEqual(Array.prototype.filter.call({ length: 3, 0: 1, 2: 'x' }, Boolean).length, 2);

// until nothing is left, and one more
function drain(l, first) { let n = 0, x; while ((x = first ? l.shift() : l.pop()) !== undefined) n += x; return n; }
often((i) => { const l = Array.from({ length: i % 5 }, (_, k) => k + 1); same(drain(l, i & 1), [0, 1, 3, 6, 10][i % 5], 'drain'); same(l.length, 0, 'length'); l.push(i); same(l[0], i, 'and more'); });
const empty = [];
often(() => { same(empty.pop(), undefined, 'pop'); same(empty.shift(), undefined, 'shift'); same(empty.length, 0, 'length'); });
const take = (l) => l.pop(), first = (l) => l.shift();
often(() => { take([]); first([]); });
same(take([, ,]), undefined, 'pop of a hole');
same(take(Object.assign([], { length: 3 })), undefined, 'pop of a long hole');
assert.throws(() => take(Object.freeze([])), TypeError);
assert.throws(() => first(Object.freeze([])), TypeError);
assert.throws(() => take(Object.defineProperty([], 'length', { writable: false })), TypeError);
const late = []; late.name = 'x';
same(take(late), undefined, 'pop with a property'); same(late.name, 'x', 'which stays');

// parseInt of numbers
const whole = (x) => parseInt(x, 10), plain = (x) => parseInt(x), byText = (x) => parseInt(String(x), 10);
const numbers = [0, -0, 1, -1, 0.5, -0.5, 1.9, -1.9, 1e-6, 9.9e-7, -5e-7, 1e-7, 1e20, 123456789012345680000, 1e21, 1.5e300, -1e21, 2 ** 31, -(2 ** 31) - 0.5, 2 ** 53, NaN, Infinity, -Infinity, 4.999999999999999, 0.000001];
often((i) => { const x = i % 3 ? i / 3 : numbers[i % numbers.length]; same(whole(x), byText(x), `parseInt(${x}, 10)`); same(plain(x), byText(x), `parseInt(${x})`); });
for (const x of numbers) { same(whole(x), byText(x), `parseInt(${x}, 10)`); same(plain(x), byText(x), `parseInt(${x})`); }
same(parseInt(12.5, 16), 18, 'by 16'); same(parseInt(12.5, 0), 12, 'by 0'); same(parseInt(12.5, 37), NaN, 'by 37');

// Object.prototype.toString.call
const tag = (x) => Object.prototype.toString.call(x);
const tags = [[undefined, 'Undefined'], [null, 'Null'], [1, 'Number'], ['a', 'String'], [true, 'Boolean'], [Symbol(), 'Symbol'], [1n, 'BigInt'], [[], 'Array'], [{}, 'Object'], [() => 1, 'Function'], [class {}, 'Function'], [new Date(), 'Date'],
  [/x/, 'RegExp'], [new Error('x'), 'Error'], [new TypeError('x'), 'Error'], [new Map(), 'Map'], [new Uint8Array(1), 'Uint8Array'], [Promise.resolve(), 'Promise'], [(function () { return arguments; })(), 'Arguments'], [JSON, 'JSON'],
  [new Proxy([], {}), 'Array'], [new Proxy(() => 1, {}), 'Function'], [Object(1), 'Number'], [Object('a'), 'String'], [{ [Symbol.toStringTag]: 'Own' }, 'Own'], [{ [Symbol.toStringTag]: 1 }, 'Object'], [Object.create(null), 'Object'], [globalThis, 'global'], [Math, 'Math']];
often((i) => { const [x, name] = tags[i % tags.length]; same(tag(x), `[object ${name}]`, name); });
Object.prototype[Symbol.toStringTag] = 'All';
same(tag({}), '[object All]', 'a tag for all'); same(tag([]), '[object All]', 'also of arrays');
delete Object.prototype[Symbol.toStringTag];
same(tag({}), '[object Object]', 'and no more');

// symbols, BigInts and all others as conditions, and their types
const conditions = [Symbol('x'), 0n, 1n, '', 'a', 0, 1, NaN, null, undefined, {}, false, true], wanted = 'TFTFTFTFFFTFT', kinds = ['symbol', 'bigint', 'bigint', 'string', 'string', 'number', 'number', 'number', 'object', 'undefined', 'object', 'boolean', 'boolean'];
often((i) => { const x = conditions[i % 13]; if (x) same(wanted[i % 13], 'T', 'a condition'); else same(wanted[i % 13], 'F', 'a condition'); same(!x, wanted[i % 13] === 'F', 'not'); same(typeof x, kinds[i % 13], 'typeof'); same((x || 'z') === 'z', wanted[i % 13] === 'F', 'or'); });
