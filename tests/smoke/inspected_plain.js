'use strict';
// What util.inspect prints for plain objects, arrays and objects of classes, and for those where something is not as
// usual, before and after the code is warm. The text beside this file is that of Node.
const { inspect, format } = require('util'), vm = require('vm');
const custom = inspect.custom;
class Point { constructor() { this.x = 1; this.y = 'two'; } }
class Deep extends Point { constructor() { super(); this.z = [new Point()]; } }
class Named { static name = 5; constructor() { this.a = 1; } }
class Tagged { get [Symbol.toStringTag]() { return 'Tag'; } }
class Own { [custom](depth, options) { return `own ${depth} ${options.compact}`; } }
class Failing extends Error {}
const Odd = class { constructor() { this.a = 1; } static [Symbol.hasInstance]() { return false; } };
const Moved = function() { this.m = 1; };
const old = new Moved();
Moved.prototype = {};
const holes = [1, , 3]; // eslint-disable-line no-sparse-arrays
const getter = [1, 2, 3];
Object.defineProperty(getter, 1, { get() { return 7; }, enumerable: true });
const hidden = [1, 2];
Object.defineProperty(hidden, 0, { value: 9, enumerable: false });
const named = Object.assign([1, null, undefined, 'a', 5n, true, Symbol('s'), -0], { more: 1, 'not-a-name': 2 });
const bare = [1, 2];
Object.setPrototypeOf(bare, null);
const circle = { a: { b: [] } };
circle.a.b.push(circle, circle.a);
const make = () => [
  {}, [], { a: 1 }, { 'a-b': 1, "it's": 2, 3: 4, [Symbol('q')]: 5 }, { a: { b: { c: { d: 1 } } } }, [[[[1]]]], new Point(), new Deep(), new Named(), new Tagged(), new Own(),
  new (class {})(), new (class extends Array {})(1, 2, 3), new (class Object {})(), new Odd(), old, holes, getter, hidden, named, bare, circle,
  { constructor: Point }, { constructor: 5, a: 1 }, { __proto__: null, a: 1 }, { __proto__: { a: 1 } }, { __proto__: new Point(), b: 1 }, Object.create(Map.prototype), Object.create(Array.prototype),
  Object.create(Failing.prototype), Object.create(Point.prototype), { href: 'x' }, { __proto__: { href: 1 } }, { get a() { return 1; }, set b(v) {} }, { [custom]: 5, a: 1 }, { [custom]() { return { b: 1 }; } },
  { [Symbol.toStringTag]: 'T', a: 1 }, vm.runInNewContext('({ a: 1, b: [1, { c: 2 }] })'), vm.runInNewContext('new (class Other { constructor() { this.o = 1; } })()'),
  Object.freeze({ f: 1 }), Object.freeze([1]), Array(3), Array.from({ length: 120 }, (_, i) => i), Array.from({ length: 30 }, (_, i) => `text ${i}`), ['a'.repeat(100), 'b\n'.repeat(20)], [1.5, -0, NaN],
  "it's", 'a"b\'c', 'a`"\'', 'line\n', '\ud800', 'x'.repeat(6000).length, Point, Object.assign(() => {}, { p: 1 }), Object.assign(function f() {}, { [Symbol('z')]: 1 }), Object.assign(new Date(0), { d: 1 }), Object.assign(/x/g, { r: 1 }),
  new Proxy({ a: 1 }, {}), new Map([[{ a: 1 }, [1]]]), new Set([[1], { b: 2 }]), Promise.resolve({ a: 1 }), new String('abc'), new Uint8Array(3), (function() { return arguments; })(1, 2),
];
const all = (options) => make().map((value) => inspect(value, options)).join('\n');
const first = all();
console.log(first);
for (const options of [{ showHidden: true }, { compact: false }, { compact: true }, { sorted: true, breakLength: 40 }, { depth: 0 }, { colors: true, depth: 5 }, { maxArrayLength: 1, maxStringLength: 3 }, { maxArrayLength: 0 }, { numericSeparator: true }, { getters: true }]) {
  console.log(JSON.stringify(options), all(options).replaceAll('\u001b', '^'));
}
for (let i = 0; i < 300; i++) if (all() !== first) throw new Error(`differs in round ${i}`);
console.log(format('a %s %d %i', 'b', 5, 6.5, 'c', { d: 1 }, [1]), format('x', 5, 'y'), format(5, 'x'), format('100%', 1), format('%%', 1), format('%o', [1]));

// stylize of the program, which changes the array on the way
const list = [1, 2, 3, 4];
console.log(inspect(list, { stylize(text) { if (list.length === 4) list.length = 2; return `<${text}>`; } }));

const shown = { p: new Point(), o: { a: 1 }, l: [1, 2] };
const show = (what) => console.log(what, inspect(shown), inspect([]), inspect({}));
const changed = (what, object, key, descriptor) => {
  const before = Object.getOwnPropertyDescriptor(object, key);
  Object.defineProperty(object, key, { configurable: true, ...descriptor });
  show(what);
  if (before) Object.defineProperty(object, key, before); else delete object[key];
  show('back');
};
changed('tag of a class', Point.prototype, Symbol.toStringTag, { value: 'Tagged' });
changed('constructor', Point.prototype, 'constructor', { value: Deep });
changed('no constructor', Point.prototype, 'constructor', { value: undefined });
changed('constructor that is asked', Point.prototype, 'constructor', { get() { return Deep; } });
changed('name', Point, 'name', { value: 'Other' });
changed('name that is asked', Point, 'name', { get() { return 'Asked'; } });
changed('empty name', Point, 'name', { value: '' });
changed('instanceof', Point, Symbol.hasInstance, { value: () => false });
changed('own method of a class', Point.prototype, custom, { value: () => 'mine' });
changed('own method of all objects', Object.prototype, custom, { value() { return Array.isArray(this) ? 'list' : 'object'; } });
changed('tag of all objects', Object.prototype, Symbol.toStringTag, { value: 'All' });
changed('no iterator', Array.prototype, Symbol.iterator, { value: undefined });
changed('constructor of arrays', Array.prototype, 'constructor', { value: Point });
Object.setPrototypeOf(Point.prototype, { inherited: 1 });
show('another prototype');
