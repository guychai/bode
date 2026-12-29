// The same place of a program with values of many types and objects of many classes: `instanceof`, elements of frozen arrays, `super.x`, getters.
'use strict';
const assert = require('node:assert');
const same = (a, b, what) => { if (!Object.is(a, b)) assert.fail(`${String(a)} instead of ${String(b)} ${what ?? ''}`); };

// instanceof
{
  class A {} class B extends A {} class C {} class D extends B { constructor() { super(); this.d = 1; } }
  const revoked = Proxy.revocable({}, {}); revoked.revoke();
  const all = ['a', 5, 0.5, null, undefined, true, 10n, Symbol('s'), new A(), new B(), new C(), new D(), {}, [], Object.create(null), Object.create(new B()), () => 1, new Proxy(new B(), {}), new Proxy({}, { getPrototypeOf: () => A.prototype }), A, A.prototype];
  const reference = (v, k) => (typeof v === 'object' && v !== null) || typeof v === 'function' ? Reflect.apply(Object.prototype.isPrototypeOf, k.prototype, [v]) : false;
  const isA = (v) => v instanceof A, isB = (v) => v instanceof B, isD = (v) => v instanceof D;
  const chain = (v) => (v instanceof D ? 'D' : v instanceof B ? 'B' : v instanceof A ? 'A' : v instanceof C ? 'C' : typeof v === 'string' ? v : 'none');
  // one type for a long time, then the next one
  for (const v of all) for (let i = 0; i < 300; i++) { same(isA(v), reference(v, A)); same(isB(v), reference(v, B)); }
  for (let i = 0; i < 6000; i++) { const v = all[i % all.length]; same(isA(v), reference(v, A)); same(isD(v), reference(v, D)); same(chain(v), v === 'a' ? 'a' : reference(v, D) ? 'D' : reference(v, B) ? 'B' : reference(v, A) ? 'A' : reference(v, C) ? 'C' : 'none'); }
  const any = (v, k) => v instanceof k;
  for (let i = 0; i < 3000; i++) { const v = all[i % all.length], k = [A, B, C, D, Object, Function][i % 6]; same(any(v, k), reference(v, k)); }
  assert.throws(() => isA(revoked.proxy), TypeError);
  const old = B.prototype;
  Object.setPrototypeOf(old, C.prototype);
  for (let i = 0; i < 1000; i++) { const v = all[i % all.length]; same(isA(v), reference(v, A)); }
  Object.defineProperty(A, Symbol.hasInstance, { value: (v) => v === 'a' });
  for (let i = 0; i < 1000; i++) { const v = all[i % all.length]; same(isA(v), v === 'a'); }
  function F() {} const f = new F(); const isF = (v) => v instanceof F;
  for (let i = 0; i < 2000; i++) same(isF(i % 3 ? f : i % 2 ? 'x' : 1), i % 3 !== 0);
  F.prototype = {}; for (let i = 0; i < 500; i++) same(isF(i % 3 ? f : 'x'), false);
  F.prototype = 5; assert.throws(() => isF(f), TypeError); same(isF('x'), false);
}

// elements of frozen and sealed arrays
{
  const read = (a, i) => a[i], write = (a, i, v) => { a[i] = v; }, has = (a, i) => i in a;
  const sum = (a) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; };
  const list = (n) => Array.from({ length: n }, (_, i) => i * 2 + 0.5);
  for (const how of [Object.freeze, Object.seal, Object.preventExtensions]) {
    for (const n of [0, 1, 2, 3, 4, 5, 7, 40, 127, 128, 129, 300]) {
      const a = how(list(n)), b = how(list(n)), plain = list(n);
      for (let r = 0; r < 30; r++) for (let i = 0; i < n + 2; i++) { same(read(a, i), plain[i], `${how.name} ${n} ${i}`); same(read(b, i), plain[i]); same(read(plain, i), plain[i]); }
      for (let r = 0; r < 60; r++) same(sum(a), sum(plain));
      same(a.length, n); same(read(a, -1), undefined); same(read(a, 0.5), undefined); same(read(a, `${n - 1}`), n ? plain[n - 1] : undefined); same(has(a, 0), n > 0); same(has(a, n), false);
      assert.deepStrictEqual(Object.keys(a), Object.keys(plain)); assert.deepStrictEqual([...a], plain); same(a.join(), plain.join());
      if (n > 0) same(Object.isFrozen(a), how === Object.freeze);
      const d = Object.getOwnPropertyDescriptor(a, 'length'); same(d.writable, how !== Object.freeze); same(d.configurable, false);
      if (n > 0) {
        const e = Object.getOwnPropertyDescriptor(a, 0); same(e.writable, how !== Object.freeze); same(e.configurable, how === Object.preventExtensions); same(e.enumerable, true);
        for (let i = 0; i < 20; i++) if (how === Object.freeze) assert.throws(() => write(a, 0, 1), TypeError); else { write(a, 0, i); same(read(a, 0), i); same(read(b, 0), 0.5); }
        if (how !== Object.preventExtensions) assert.throws(() => { delete a[0]; }, TypeError);
      }
      assert.throws(() => write(a, n, 1), TypeError); assert.throws(() => a.push(1), TypeError);
      if (how === Object.freeze) assert.throws(() => { a.length = 0; }, TypeError);
    }
  }
  // holes, other properties, getters, prototypes with elements
  const holes = Object.freeze([1, , 3, , 5]), named = [1, 2, 3, 4]; named.x = 'x'; named[Symbol.iterator] = 0; Object.freeze(named);
  const getter = Object.freeze(Object.defineProperty([1, 2, 3], 1, { get() { return this.length * 10; } }));
  class List extends Array {} const sub = Object.freeze(List.of(7, 8, 9, 10));
  const plain = [1, 2, 3, 4, 5], object = Object.freeze({ 0: 'o', 1: 'p', length: 2 }), like = Object.freeze(Object.assign(Object.create(Array.prototype), { 0: 'l', 1: 'm' }));
  const all = [holes, named, getter, sub, plain, object, like, 'text', Object.freeze(['a', 'b'])];
  const want = [[1, undefined, 3, undefined, 5], [1, 2, 3, 4, undefined], [1, 30, 3], [7, 8, 9, 10], plain, ['o', 'p'], ['l', 'm'], [...'text'], ['a', 'b']];
  for (let r = 0; r < 3000; r++) { const k = r % all.length, i = r % 7; same(read(all[k], i), want[k][i], `${k} ${i}`); }
  same(named.x, 'x'); assert.deepStrictEqual(Reflect.ownKeys(named), ['0', '1', '2', '3', 'length', 'x', Symbol.iterator]);
  Array.prototype[1] = 'from the prototype'; same(read(holes, 1), 'from the prototype'); same(read(holes, 2), 3); same(read(Object.freeze([]), 1), 'from the prototype'); delete Array.prototype[1];
  for (let r = 0; r < 100; r++) same(read(holes, 1), undefined);
  Object.setPrototypeOf(plain, { 9: 'nine' }); same(read(plain, 9), 'nine');
  // what tagged templates get
  const tag = (s, ...v) => { let t = s.raw[0]; for (let i = 0; i < v.length; i++) t += v[i] + s[i + 1]; return t; };
  for (let i = 0; i < 500; i++) { same(tag`a${i}b${i + 1}\n`, `a${i}b${i + 1}\n`); same(tag`${i}`, `${i}`); same(tag`x`, 'x'); }
  const strings = (s) => s; const s = strings`a${1}\u{41}b`; assert(Object.isFrozen(s) && Object.isFrozen(s.raw)); same(s.length, 2); same(s.raw[1], '\\u{41}b'); same(s[1], 'Ab');
  assert.deepStrictEqual(Object.getOwnPropertyDescriptor(s, 'raw'), { value: s.raw, writable: false, enumerable: false, configurable: false });
  assert.deepStrictEqual(Reflect.ownKeys(s), ['0', '1', 'length', 'raw']);
  const site = () => strings`one ${1} of ${2}`, first = site(); for (let i = 0; i < 2000; i++) assert(site() === first); assert(strings`one ${1} of ${2}` !== first);
  const { Script, createContext } = require('node:vm'), script = new Script('((s) => () => s`x${1}y`)((s) => s)'), of = [createContext(), createContext()].map((c) => script.runInContext(c)), made = of.map((f) => f());
  for (let i = 0; i < 2000; i++) assert(of[i & 1]() === made[i & 1]); assert(made[0] !== made[1] && Object.getPrototypeOf(made[0]) !== Object.getPrototypeOf(made[1]) && made[0].raw[1] === 'y');
}

// getters, methods and `super` of many classes
{
  const make = (k) => { class Base { constructor() { this.n = k; } get names() { return this.n; } get self() { return this; } data(x) { return this.n + x; } }
    Object.defineProperty(Base.prototype, 'late', { get() { return `late ${this.n}`; }, configurable: true }); Base.prototype.fixed = `fixed ${k}`;
    return class extends Base { constructor() { super(); this[`own${k}`] = k; } get names() { return super.names + 1; } get self() { return super.self; } data(x) { return super.data(x) * 2; } both() { return super.late + super.fixed + super.nothing; } }; };
  const classes = Array.from({ length: 13 }, (_, k) => make(k)), l = Array.from({ length: 52 }, (_, i) => new classes[i % 13]());
  const names = (o) => o.names, self = (o) => o.self, both = (o) => o.both(), data = (o, x) => o.data(x), chained = (o, x) => [x, o.self.names, x + o.names].join();
  for (const o of l) for (let i = 0; i < 40; i++) { same(names(o), o.n + 1); same(self(o), o); }
  for (let i = 0; i < 5000; i++) { const o = l[i % 52], k = i % 13; same(names(o), k + 1); same(self(o), o); same(both(o), `late ${k}fixed ${k}undefined`); same(data(o, i), (k + i) * 2); same(chained(o, i), `${i},${k + 1},${i + k + 1}`); }
  const base = Object.getPrototypeOf(classes[0].prototype);
  Object.defineProperty(base, 'names', { get() { throw new RangeError(`no names of ${this.n}`); }, configurable: true });
  for (let i = 0; i < 130; i++) if (i % 13) same(names(l[i % 52]), i % 13 + 1); else assert.throws(() => names(l[i % 52]), { name: 'RangeError', message: 'no names of 0' });
  Object.defineProperty(base, 'names', { get: undefined, set() {}, configurable: true }); assert(Number.isNaN(names(l[0])));
  Object.defineProperty(base, 'names', { value: 41, configurable: true }); for (let i = 0; i < 130; i++) same(names(l[0]), 42);
  const odd = { __proto__: { get x() { return typeof this; } }, get x() { return super.x; } }; const x = Object.getOwnPropertyDescriptor(odd, 'x').get;
  for (let i = 0; i < 300; i++) { same(odd.x, 'object'); same(x.call(5), 'number'); same(x.call('t'), 'string'); }
}

// what `new` gives where the constructor returns something, from machine code, from the interpreter and from a function that is part of its caller's code
{
  const other = { other: true };
  const makers = Array.from({ length: 11 }, (_, k) => new Function('other', 'slow', `return function K${k}(x) { this.x = x; this.k = ${k}; if (x % 7 === 3) return; if (x % 7 === 4) return other; if (x % 7 === 5) return ${k % 2 ? "'text'" : 5.5}; if (x % 7 === 6) return slow(this, x); ${k % 3 ? 'return null;' : ''} }`)(other, (t, x) => { if (x % 2) { try { throw t; } catch (e) { return x % 3 ? e : x; } } return x; }));
  const make = (K, x) => new K(x), one = (x) => new makers[0](x), nested = (x) => [x, new makers[1](x), new makers[2](x + 1), x];
  const right = (o, k, x) => { if (x % 7 === 4) return o === other; return o.x === x && o.k === k && Object.getPrototypeOf(o) === makers[k].prototype; };
  for (let x = 0; x < 6000; x++) {
    const k = x % 11; assert(right(make(makers[k], x), k, x), `${k} ${x}`); assert(right(one(x), 0, x)); const [a, b, c, d] = nested(x); assert(a === x && d === x && right(b, 1, x) && right(c, 2, x + 1));
    const r = Reflect.construct(makers[k], [x]); assert(right(r, k, x)); same(makers[k].call({}, 5), k % 2 ? 'text' : 5.5);
  }
  // with another new.target, for a constructor that starts a generator, and where frames are left by an error or finished by the interpreter
  // where the interpreter does the `new` of a function with machine code, for one with machine code
  const once = Array.from({ length: 12 }, (_, k) => new Function('U', `for (let x = 0; x < ${300 + k * 450}; x++) { const o = new U(x); if (o.x !== x) throw new Error('' + x); const p = new U(...[x]), q = Reflect.construct(U, [x]); if (p.x !== x || q.x !== x) throw new Error('' + x); }`));
  for (const f of once) f(new Function('x', 'this.x = x; return;'));
  class Target {} const steps = function* (o) { yield o; return 7; };
  function Caller(x) { const g = steps(this); this.x = x; this.g = g.next().value; if (x % 4 === 1) return g.next().value; if (x % 4 === 2) return g; if (x % 4 === 3) { try { new Caller(-1 - x); throw x; } catch (e) { return e; } } if (x < 0) throw this; }
  const caller = (x) => new Caller(x);
  for (let x = 0; x < 4000; x++) {
    const k = x % 11, r = Reflect.construct(makers[k], [x], Target); if (x % 7 === 4) assert(r === other); else assert(r instanceof Target && !(r instanceof makers[k]) && r.x === x);
    const c = caller(x); if (x % 4 === 2) assert(c.next().value === 7 && !(c instanceof Caller)); else assert(c instanceof Caller && c.x === (x % 4 === 3 ? -1 - x : x) && c.g === c);
  }
  class Base { constructor(x) { this.x = x; if (x % 3 === 1) return other; if (x % 3 === 2) return undefined; } } class Derived extends Base { constructor(x) { super(x); this.y = x; } } class Plain extends Base {}
  for (let x = 0; x < 3000; x++) { const d = new Derived(x), p = new Plain(x); if (x % 3 === 1) assert(d === other && p === other && other.y === x); else assert(d.x === x && d.y === x && d instanceof Derived && p.x === x && p instanceof Plain); }
  class Odd extends Base { constructor(x, y) { super(x); return y; } } for (let x = 0; x < 900; x += 3) { assert(new Odd(x).x === x); assert(new Odd(x, other) === other); assert.throws(() => new Odd(x, 5), TypeError); }
}
globalThis.gc?.();
