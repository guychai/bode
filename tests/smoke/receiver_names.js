// What a stack trace calls the receiver of a call, as V8 does.
'use strict';
const assert = require('assert');
const thrower = function () { throw new Error('x'); };
const frame = (f) => { try { f(); } catch (e) { return e.stack.split('\n')[1].trim().replace(/ \(.*/, ''); } };
const on = (o) => frame(() => { Object.defineProperty(o, 'thrower', { value: thrower, enumerable: true, configurable: true, writable: true }); o.thrower(); });
const tag = Symbol.toStringTag;
const names = {
  MapIterator: () => new Map().entries(), SetIterator: () => new Set().values(), 'Array Iterator': () => [].values(), StringIterator: () => ''[Symbol.iterator](), RegExpStringIterator: () => 'a'.matchAll(/a/g), Iterator: () => [].values().map((x) => x), 'Segment Iterator': () => new Intl.Segmenter().segment('a')[Symbol.iterator](), 'Map Iterator': () => Object.getPrototypeOf(new Map().entries()),
  Generator: () => (function* () {})(), named: () => (function* named() {})(), m: () => ({ *m() {} }).m(), g: () => { function* g() {} g.prototype = {}; return g(); }, AsyncGenerator: () => Object.create((async function* q() {}).prototype),
  Arguments: () => (function () { return arguments; })(1), Module: () => module, Proxy: () => new Proxy(class {}, {}), T: () => ({ [tag]: 'T' }), A: () => { class A {} return Object.assign(new A(), { [tag]: 'T' }); }, B: () => { class A {} A.prototype[tag] = 'Far'; class B {} return Object.create(Object.create(Object.setPrototypeOf(B.prototype, A.prototype))); },
  Old: () => { function Old() {} Old.prototype = { a: 1 }; return new Old(); }, OldTag: () => { function OldTag() {} OldTag.prototype = { [tag]: 'T' }; return new OldTag(); }, Object: () => ({}), Error: () => new Error('a'),
};
for (const name in names) assert.strictEqual(on(names[name]()), `at ${name}.thrower`);
assert.strictEqual(on((function () { 'use strict'; return arguments; })()), 'at Arguments.thrower');
const next = (it) => { try { it.next(); } catch (e) { return e.stack.split('\n')[2].trim(); } };
assert.strictEqual(next((function* () { throw new Error('x'); })()), 'at Generator.next (<anonymous>)');
assert.strictEqual(next((function* named() { throw new Error('x'); })()), 'at named.next (<anonymous>)');

assert.throws(() => structuredClone(globalThis), { message: '#<Object> could not be cloned.' });

Error.prepareStackTrace = (e, sites) => sites.map((s) => [s.getTypeName(), s.getFunctionName(), s.getMethodName()]);
const sites = (f) => { try { f(); } catch (e) { return e.stack; } };
const ns = Object.defineProperty({ __proto__: null }, tag, { value: 'Module' });
ns.sum = function sum() { throw new Error('x'); };
assert.deepStrictEqual(sites(() => ns.sum())[0], ['Module', 'sum', 'sum']);
assert.deepStrictEqual(sites(() => new (class Q { constructor() { throw new Error('x'); } })())[0], [null, 'Q', null]);
assert.deepStrictEqual(sites(() => new (function F() { throw new Error('x'); })())[0], [null, 'F', null]);
assert.deepStrictEqual(sites(() => [1].forEach(() => { throw new Error('x'); }))[1], ['Array', 'forEach', 'forEach']);
assert.deepStrictEqual(sites(() => { 'use strict'; Object.defineProperty(BigInt.prototype, 'go', { configurable: true, value: function go() { throw new Error('x'); } }); 5n.go(); })[0], ['BigInt', 'go', 'go']);

// what a function that prepares traces reads in `stack` is the trace without it, as vitest expects that looks for its caller there
Error.prepareStackTrace = (e, s) => `${s.length > 1}|${e.stack}`;
function outermost() { return new Error('m').stack; }
assert.match(outermost(), /^true\|Error: m\n {4}at outermost \(.*receiver_names\.js:\d+:\d+\)\n {4}at Object\.<anonymous> /);
Error.prepareStackTrace = (e) => e.stack;
const held = {};
Error.captureStackTrace(held);
assert.match(held.stack, /^Error\n {4}at Object\.<anonymous> /);
Error.prepareStackTrace = () => { throw new Error('no'); };
const again = new Error('again');
for (let i = 0; i < 2; i++) assert.throws(() => again.stack, /^Error: no/);
// fields are initialized at the parenthesis of the constructor
Error.prepareStackTrace = (e, s) => s.slice(1, 3).map((x) => [x.getFunctionName(), x.getColumnNumber()]);
class Field { at = new Error('x').stack; constructor(first, second = 1) { this.b = first ?? second; } }
class Later { at = (() => new Error('x').stack)(); constructor(first) { this.b = first; } }
assert.deepStrictEqual(new Later(1).at, [['<instance_members_initializer>', 48], ['Later', 63]]);
assert.deepStrictEqual(new Field(1).at[0], ['Field', 53]);
// a generator of another context, as Jest has them
delete Error.prepareStackTrace;
const far = require('vm').runInNewContext("[function* () { throw new Error('x'); }, async function* () {}, function* named() { throw new Error('x'); }]");
assert.strictEqual(next(far[0]()), 'at Generator.next (<anonymous>)');
assert.strictEqual(next(far[2]()), 'at named.next (<anonymous>)');
