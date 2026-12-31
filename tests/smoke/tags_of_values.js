// Object.prototype.toString.call(x) of all kinds of values, in code that has seen only one kind, and tags that appear later
'use strict';
const assert = require('node:assert');
const { toString } = Object.prototype;
class Plain {} class Tagged { get [Symbol.toStringTag]() { return 'T'; } }
const kinds = {
  undefined: [undefined, 'Undefined'], null: [null, 'Null'], number: [1.5, 'Number'], integer: [3, 'Number'], text: ['t', 'String'], bool: [true, 'Boolean'], symbol: [Symbol('s'), 'Symbol'], big: [3n, 'BigInt'],
  object: [{ a: 1 }, 'Object'], empty: [{}, 'Object'], bare: [Object.create(null), 'Object'], made: [new Plain(), 'Object'], array: [[1], 'Array'], named: [Object.assign([1], { name: 1 }), 'Array'], fun: [() => 1, 'Function'], class: [Plain, 'Function'],
  native: [Math.max, 'Function'], bound: [toString.bind(1), 'Function'], date: [new Date(0), 'Date'], regexp: [/x/, 'RegExp'], error: [new TypeError('x'), 'Error'], args: [(function () { return arguments; })(1), 'Arguments'],
  boxed: [Object('s'), 'String'], boxedNumber: [Object(1), 'Number'], boxedBool: [Object(false), 'Boolean'], map: [new Map(), 'Map'], set: [new Set(), 'Set'], promise: [Promise.resolve(), 'Promise'], view: [new Uint8Array(1), 'Uint8Array'], buffer: [new ArrayBuffer(1), 'ArrayBuffer'],
  math: [Math, 'Math'], json: [JSON, 'JSON'], own: [{ [Symbol.toStringTag]: 'Own' }, 'Own'], odd: [{ [Symbol.toStringTag]: 5 }, 'Object'], tagged: [new Tagged(), 'T'], generator: [(function* () {})(), 'Generator'], async: [async () => 1, 'AsyncFunction'],
  proxy: [new Proxy({}, {}), 'Object'], proxyOfArray: [new Proxy([], {}), 'Array'], proxyOfFun: [new Proxy(() => 1, {}), 'Function'], proxyOfDate: [new Proxy(new Date(), {}), 'Object'], global: [globalThis, 'global'],
};
const make = () => ({ tag: new Function('s', 'return (x) => s.call(x)')(toString), isArray: new Function('s', 'return (x) => s.call(x) === "[object Array]"')(toString), name: new Function('s', 'return (x) => s.call(x).slice(8, -1)')(toString) });
for (const [first, [x, wanted]] of Object.entries(kinds)) {
  const f = make();
  const check = (v, w, why) => { assert.strictEqual(f.tag(v), `[object ${w}]`, why); assert.strictEqual(f.isArray(v), w === 'Array', why); assert.strictEqual(f.name(v), w, why); };
  for (let i = 0; i < 300; i++) check(x, wanted, first);
  for (const [next, [y, w]] of Object.entries(kinds)) check(y, w, `${first}, then ${next}`);
  for (let i = 0; i < 100; i++) check(x, wanted, `${first} again`);
}
// tags that come later: of the object itself, its prototype, that of all, and of those of numbers and texts
{
  const later = (x, holder, tag) => {
    const f = make(), was = toString.call(x);
    for (let i = 0; i < 2000; i++) assert.strictEqual(f.tag(x), was);
    Object.defineProperty(holder, Symbol.toStringTag, { value: tag, configurable: true });
    try { for (let i = 0; i < 20; i++) assert.strictEqual(f.tag(x), `[object ${tag}]`); } finally { delete holder[Symbol.toStringTag]; }
    for (let i = 0; i < 20; i++) assert.strictEqual(f.tag(x), was);
  };
  const o = { a: 1 }; later(o, o, 'Mine'); later([1], Array.prototype, 'List'); later(new Plain(), Plain.prototype, 'P'); later({}, Object.prototype, 'All'); later([2], Object.prototype, 'All');
  later(5, Number.prototype, 'N'); later('t', String.prototype, 'S'); later(true, Boolean.prototype, 'B'); later(new Date(0), Date.prototype, 'D');
  const a = []; later(a, a, 'A'); const p = {}, q = Object.create(p); later(q, p, 'Up');
  const f = make(), z = { b: 1 }; for (let i = 0; i < 2000; i++) f.tag(z); Object.setPrototypeOf(z, Tagged.prototype); assert.strictEqual(f.tag(z), '[object T]');
  const { call } = Function.prototype; const g = make(); for (let i = 0; i < 2000; i++) g.tag(z); Function.prototype.call = () => 'mine'; try { assert.strictEqual(g.tag(z), 'mine'); } finally { Function.prototype.call = call; }
}
