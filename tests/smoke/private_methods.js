// Private methods and accessors: which objects have them and what is said about others, on objects made in many ways, often enough for machine code to do it.
'use strict';
const assert = require('node:assert');
const { Session } = require('node:inspector');
const { inspect } = require('node:util');
const v8 = require('node:v8');
v8.setFlagsFromString('--expose-gc');
const gc = require('node:vm').runInNewContext('gc');
const N = 400;
const fails = (f, message) => { for (let i = 0; i < 40; i++) assert.throws(f, { name: 'TypeError', message }); };

class Given { constructor(o) { return o; } }
class All extends Given {
  #f = 1; #m(x) { return [this, x]; } get #g() { return this.#f; } set #s(v) { this.#f = v; } get #b() { return this.#f * 2; } set #b(v) { this.#f = v / 2; }
  static has(o) { return [#m in o, #g in o, #s in o, #b in o, #f in o]; }
  static call(o, x) { return o.#m(x); } static get(o) { return o.#g; } static set(o, v) { return o.#s = v; } static both(o, v) { o.#b += v; return o.#b; }
  static getS(o) { return o.#s; } static setG(o) { o.#g = 1; } static setM(o) { o.#m = 1; } static addM(o) { o.#m += 1; } static method(o) { return o.#m; }
}
class Only extends Given { #a() { return 'a' + this.#b(); } #b() { return 'b'; } static a(o) { return o.#a(); } static has(o) { return #a in o; } }
for (let i = 0; i < N; i++) {
  // whatever a base class gives, once
  const o = [{}, [], () => 1, new Map(), new Proxy({}, {}), Object.create(null), { a: 1, b: 2, c: 3, d: 4 }, Object.freeze([1])][i % 8];
  if (i % 8 !== 7) {
    assert.deepStrictEqual(All.has(o), [false, false, false, false, false]);
    assert.strictEqual(new All(o), o);
    assert.deepStrictEqual(All.has(o), [true, true, true, true, true]);
    const [self, x] = All.call(o, i); assert(self === o && x === i);
    assert.strictEqual(All.get(o), 1); assert.strictEqual(All.set(o, i), i); assert.strictEqual(All.get(o), i); assert.strictEqual(All.both(o, 6), i * 2 + 6);
    if (i < 40) assert.throws(() => new All(o), { name: 'TypeError', message: 'Cannot initialize private methods of class All twice on the same object' });
    assert.strictEqual(All.get(o), i + 3);
  }
  assert.strictEqual(Only.has(o), false); new Only(o); assert.strictEqual(Only.has(o), true); assert.strictEqual(Only.a(o), 'ab');
  if (i < 40) assert.throws(() => new Only(o), { name: 'TypeError', message: 'Cannot initialize private methods of class Only twice on the same object' });
  // nothing of it can be seen
  assert.strictEqual(Object.getOwnPropertySymbols(o).length, 0);
  assert(!/#|brand|private/.test(inspect(o, { showHidden: true })));
}
const all = new All({});
fails(() => All.getS(all), "'#s' was defined without a getter");
fails(() => All.setG(all), "'#g' was defined without a setter");
fails(() => All.setM(all), "Private method '#m' is not writable");
fails(() => All.addM(all), "Private method '#m' is not writable");
for (const [o, text] of [[{}, 'Receiver must be an instance of class All'], [new Proxy(all, {}), 'Receiver must be an instance of class All'], [7, 'Receiver must be an instance of class All'], [Object.create(all), 'Receiver must be an instance of class All'], [null, "Cannot read properties of null (reading 'All')"], [undefined, "Cannot read properties of undefined (reading 'All')"]]) {
  for (const f of [All.call, All.get, All.getS, All.setG, All.setM, All.method]) fails(() => f(o), text);
}
fails(() => All.has(null), "Cannot use 'in' operator to search for 'All' in null");
fails(() => Only.has('text'), "Cannot use 'in' operator to search for 'Only' in text");
const unnamed = (() => class extends Given { #m() {} static has(o) { return #m in o; } static get(o) { return o.#m; } })();
const twice = new unnamed({});
fails(() => new unnamed(twice), 'Cannot initialize private methods of class anonymous twice on the same object');
fails(() => unnamed.get({}), 'Receiver must be an instance of class anonymous');
fails(() => unnamed.has(1), "Cannot use 'in' operator to search for 'anonymous' in 1");

// frozen ones get them too, and keep them
for (let i = 0; i < N; i++) {
  const o = [Object.freeze({ i }), Object.preventExtensions({}), Object.seal([i])][i % 3]; new Only(o);
  assert.strictEqual(Only.a(o), 'ab'); assert(!Object.isExtensible(o)); if (i % 3 === 0) assert(Object.isFrozen(o));
  const later = Object.freeze(new Only({ i })); assert.strictEqual(Only.a(later), 'ab'); assert(Object.isFrozen(later));
}

// not even as a key of a module's namespace
import('node:path').then((names) => { const before = Reflect.ownKeys(names); new All(new Only(names)); assert.deepStrictEqual(Reflect.ownKeys(names), before); assert(Only.has(names) && All.get(names) === 1); });

// static ones belong to the class alone
class Shared { static #count = 0; static #next() { return ++this.#count; } static get #last() { return this.#count; } static next() { return this.#next() + this.#last; } static has(o) { return #next in o; } static set() { this.#next = 1; } static of(o) { return o.#next(); } }
class Heir extends Shared {}
for (let i = 1; i < N; i++) assert.strictEqual(Shared.next(), i * 2);
fails(() => Heir.next(), 'Receiver must be class Shared'); fails(() => Shared.of(new Shared()), 'Receiver must be class Shared');
fails(() => Shared.set(), "Private method '#next' is not writable");
assert(Shared.has(Shared) && !Shared.has(Heir) && !Shared.has(new Shared()));

// a class and its heirs have each their own, whose names may be the same, and methods are there before the first field is made
class One { #m() { return 'one'; } x = this.#m(); one() { return this.#m(); } }
class Two extends One { #m() { return 'two' + super.one(); } #y = this.#m(); two() { return this.#m() + this.#y; } }
class Three extends Two { #m() { return 3; } get #n() { return this.#m() + 1; } set #n(v) { this.v = v; } three() { this.#n = this.#n + 1; return this.v; } }
class Ten { #a() { return 1; } #b() { return 2; } #c() { return 3; } #d() { return 4; } #e() { return 5; } #f() { return 6; } #g() { return 7; } #h() { return 8; } #i() { return 9; } #j() { return this.#a() + this.#b() + this.#c() + this.#d() + this.#e() + this.#f() + this.#g() + this.#h() + this.#i(); } p = 1; q = 2; r = 3; s = 4; sum() { return this.#j() + this.s; } }
for (let i = 0; i < N * 10; i++) {
  const o = new Three(); assert.strictEqual(o.one() + o.two() + o.three(), 'onetwoonetwoone5'); assert.strictEqual(o.x, 'one');
  assert.strictEqual(new Ten().sum(), 49);
}
assert.deepStrictEqual(Object.keys(new Ten()), ['p', 'q', 'r', 's']); assert.deepStrictEqual(structuredClone(new Ten()), { p: 1, q: 2, r: 3, s: 4 });
assert.strictEqual(inspect(new Three()), "Three { x: 'one' }");

// the same method each time, for one evaluation of the class; another one for the next
const made = () => class M { #m() { return this; } get #me() { return this; } get method() { return this.#m; } get me() { return this.#me; } static has(o) { return #m in o; } static names(o) { return () => #m in o; } };
const [A, B] = [made(), made()];
const method = (o) => o.method, me = (o) => o.me, has = (C, o) => C.has(o);
for (let i = 0; i < N * 4; i++) {
  const [a, b] = [new A(), new B()];
  assert(method(a) === method(new A()) && method(a) !== method(b) && me(a) === a && me(b) === b); assert.strictEqual(method(a).name, '#m');
  assert(has(A, a) && has(B, b) && !has(A, b) && !has(B, a) && !has(A, A));
}
// names that outlive their class and all its objects: what comes after is not taken for these
const asked = [], others = [];
for (let i = 0; i < 300; i++) {
  const C = made(); let o = new C(); const keeps = (() => { class K { #k() {} static asks = (x) => #k in x; } return K.asks; })();
  asked.push(keeps, C.has); o = null;
  if (i % 60 === 59) { gc(); for (let j = 0; j < 40; j++) { const D = made(); others.push(new D(), { [Symbol('s' + j)]: j }); } }
}
gc(); for (const f of asked) for (const o of others) assert.strictEqual(f(o), false);
for (const o of others) if (o.method) assert(o.me === o && o.method.name === '#m');

// one function that makes a class each time, while those of before are gone, on objects that look the same: each class has its own methods
const round = (id, extra) => {
  class P extends Given { #a() { return id; } #b() { return -id; } get #g() { return id * 2; } static a(o) { return o.#a; } static b(o) { return o.#b(); } static g(o) { return o.#g; } static has(o) { return #a in o; } }
  class F { #m() { return id; } f = this.#m(); static of(o) { return o.#m() + o.f; } static has(o) { return #m in o; } }
  class S { #m() { return -id; } static of(o) { return o.#m(); } static has(o) { return #m in o; } }
  for (let i = 0; i < 60; i++) {
    const o = extra ? { x: 1 } : {}; assert(!P.has(o) && !F.has(o)); new P(o);
    assert.strictEqual(P.a(o)(), id); assert.strictEqual(P.b(o), -id); assert.strictEqual(P.g(o), id * 2); assert(P.has(o) && !F.has(o) && !S.has(o));
    const f = new F(), s = new S(); assert.strictEqual(F.of(f), id * 2); assert.strictEqual(S.of(s), -id); assert(F.has(f) && !F.has(s) && S.has(s) && !S.has(f) && !P.has(f) && !P.has(s));
  }
};
for (let id = 1; id < 60; id++) { round(id, id % 5 === 4); if (id % 2) gc(); }

// a constructor whose prototype is changed, and one that goes on after a failure
class Late { #m() { return 1; } v = this.#m(); static make() { return new Late(); } }
for (let i = 0; i < N; i++) { if (i === 200) Object.defineProperty(Late.prototype, 'v', { set() { throw new Error('not asked'); } }); if (i === 300) Object.setPrototypeOf(Late.prototype, new Proxy({}, { set() { throw new Error('not asked'); } })); assert.strictEqual(Late.make().v, 1); }
class Shy extends Given { #m() { return 'm'; } a = 1; #b = 2; static m(o) { return o.#m() + o.#b; } }
for (let i = 0; i < N; i++) { const o = Object.freeze({}); assert.throws(() => new Shy(o), TypeError); assert.throws(() => Shy.m(o), { message: 'Cannot read private member #b from an object whose class did not declare it' }); assert.strictEqual(Shy.m(new Shy({})), 'm2'); }

// debuggers see the private members that Node tells them of
const s = new Session(); s.connect();
class Seen { #a() {} #f = 1; get #g() { return 1; } set #g(v) {} p = 2; }
globalThis.shown = new Seen();
const ask = (method, params) => { let r; s.post(method, params, (e, x) => { assert.ifError(e); r = x; }); return r; };
const { result } = ask('Runtime.evaluate', { expression: 'shown' }), told = ask('Runtime.getProperties', { objectId: result.objectId, ownProperties: true });
assert.deepStrictEqual(told.privateProperties.map((p) => [p.name, p.value?.value, p.get?.type, p.set?.type]), [['#g', undefined, 'function', 'function'], ['#f', 1, undefined, undefined]]);
s.disconnect();
console.log('ok');
