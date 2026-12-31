'use strict';
// `typeof` in hot code, of one kind of object at a time and of many by turns, also where nothing but an object can be.
const assert = require('node:assert');
const { proxy, revoke } = Proxy.revocable(function f() {}, {});
revoke();
const of = {
  object: [{}, [], new Date(0), /x/, new Error('x'), Promise.resolve(), new Map(), new WeakSet(), new WeakRef({}), new Proxy({}, {}), new Uint8Array(2),
    new ArrayBuffer(2), new DataView(new ArrayBuffer(2)), Object(1), Object('a'), Object(1n), (function* () {})(), [][Symbol.iterator](), 'a'.matchAll(/a/g),
    (function () { return arguments; })(1), (function (a) { a = 2; return arguments; })(1), Object.create(null), globalThis, Math, JSON, Iterator.from([]).map(String),
    new Intl.NumberFormat('en'), Buffer.from('a'), new URL('http://a/'), new AbortController().signal, null],
  function: [() => 1, function () {}, class {}, async () => 1, function* () {}, Math.max, (() => 1).bind(null), Math.max.bind(null, 1), new Proxy(() => 1, {}),
    new Proxy(class {}, {}), proxy, Function.prototype, Proxy, Symbol, { get a() { return 1; } }.constructor],
  undefined: [undefined], string: ['', 'a'.repeat(70)], number: [1, 1.5, NaN], boolean: [true, false], bigint: [1n, 1n << 70n], symbol: [Symbol(), Symbol.iterator],
};
const all = Object.entries(of).flatMap(([name, values]) => values.map((v) => [v, name]));
// a function of its own for each, so that it has seen one kind only
const text = 'return (v) => { const is = typeof v; return (typeof v === "object" ? v !== null : typeof v === "function") ? is + "!" : is; }';
for (const [v, name] of all) {
  const f = new Function(text)();
  const want = v !== null && (name === 'object' || name === 'function') ? name + '!' : name;
  let wrong = 0;
  for (let i = 0; i < 1500; i++) if (f(v) !== want) wrong++;
  assert.strictEqual(wrong, 0, name);
  // then all the others
  for (const [w, other] of all) if (f(w).replace('!', '') !== other) wrong++;
  assert.strictEqual(wrong, 0, `after ${name}`);
}
const f = new Function(text)();
let wrong = 0;
for (let i = 0; i < 300; i++) for (const [v, name] of all) if (f(v).replace('!', '') !== name) wrong++;
assert.strictEqual(wrong, 0);
// known to be an object, as it was just asked for a property
const known = (o) => { const p = o.constructor; return typeof o + (p ? 1 : 0); };
const objects = all.filter(([v, name]) => v != null && (name === 'object' || name === 'function') && v !== proxy);
for (let i = 0; i < 300; i++) for (const [v, name] of objects) if (!known(v).startsWith(name)) wrong++;
assert.strictEqual(wrong, 0);
console.log('ok');
