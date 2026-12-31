// What Object.prototype.toString says of all kinds of values, with tags of all kinds: as values, from getters, on primitives, through proxies.
const say = Object.prototype.toString, tag = Symbol.toStringTag;
const seen = (v) => JSON.stringify(say.call(v));
const args = (function() { return arguments; })(1);
const values = [undefined, null, true, 1, 'x', 3n, Symbol('s'), {}, [], args, function() {}, class {}, async () => {}, function* () {}, (function* () {})(), new Error('a'), new TypeError('b'),
  new Date(0), /x/, new Boolean(false), new Number(1), new String('s'), Object(1n), Object(Symbol()), new Map(), new Set(), new WeakMap(), Promise.resolve(), new ArrayBuffer(1), new Uint8Array(1),
  Buffer.from('a'), new DataView(new ArrayBuffer(1)), Math, JSON, Reflect, globalThis, Intl, new Proxy([], {}), new Proxy({}, {}), new Proxy(function() {}, {}), new Proxy(new Date(0), {}),
  new Proxy(new Error('c'), {}), Object.create(null), Object.create([]), Object.create(new Date(0)), new URL('http://a/'), new Response(), [].values(), 'x'[Symbol.iterator](), new Map().entries()];
console.log(values.map(seen).join('\n'));
for (const t of ['Mine', '', 'é', '\ud800', '\u{1f600}', 5, null, undefined, {}, new String('no')]) {
  console.log(seen({ [tag]: t }), seen(Object.assign([], { [tag]: t })), seen(Object.create({ get [tag]() { return t; } })), seen(new Proxy({}, { get: () => t })));
}
const told = [];
for (const C of [String, Number, Boolean]) {
  Object.defineProperty(C.prototype, tag, { configurable: true, get() { 'use strict'; told.push(this.valueOf()); return `${C.name}!`; } });
  console.log(seen(C(1)), seen(new C(1)));
  delete C.prototype[tag];
  Object.defineProperty(C.prototype, tag, { configurable: true, value: 'value' });
  console.log(seen(C(1)), seen(new C(1)));
  delete C.prototype[tag];
  console.log(seen(C(1)), seen(new C(1)));
}
console.log(told.join());
Object.defineProperty(Object.prototype, tag, { configurable: true, value: 'all' });
console.log(seen({}), seen(1), seen([]), seen(null), seen(Object.create(null)));
delete Object.prototype[tag];
const { proxy, revoke } = Proxy.revocable({}, {});
revoke();
for (const v of [proxy, { get [tag]() { throw new RangeError('mine'); } }, new Proxy({}, { get() { throw new RangeError('trap'); } })]) try { say.call(v); } catch (err) { console.log(err.name, err.message); }
