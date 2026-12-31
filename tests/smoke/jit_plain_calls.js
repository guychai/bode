'use strict';
// Object.create, Array.prototype.reverse, properties of numbers and boolean values, loops over classes derived from Map and Set, and the makers of iterators with `.call`:
// what machine code does itself, and what must send it back to the interpreter.
const say = (...x) => console.log(...x), ROUNDS = 3000, attempt = (f) => { try { return f(); } catch (e) { return `${e.name}: ${e.message}`; } };
const hot = (f, ...args) => { let r; for (let i = 0; i < ROUNDS; i++) r = f(...args); return r; };

// ---- Object.create
{
  const bare = () => Object.create(null), fill = (names) => { const o = Object.create(null); for (const n of names) o[n] = n.length; return o; };
  const o = hot(bare);
  say(Object.getPrototypeOf(o), Object.keys(o), 'toString' in o, Object.isExtensible(o), o.toString);
  say(hot(fill, ['a', 'bb', 'ccc', 'dddd', 'eeeee', 'ffffff', 'ggggggg', '3', '1']), hot(fill, []));
  const over = (p) => Object.create(p), P = { x: 1, get y() { return this.z; } };
  const q = hot(over, P); q.z = 5;
  say(q.x, q.y, Object.getPrototypeOf(q) === P, P.isPrototypeOf(q));
  P.x = 2; say(q.x, over(P).x);
  // other prototypes than the usual one, and what is none
  for (const p of [null, [], () => 1, new Proxy({ x: 9 }, {}), Object.freeze({ x: 3 }), new Map()]) { const r = over(p); say(typeof r, Object.getPrototypeOf(r) === p, attempt(() => r.x)); }
  for (const p of [undefined, 1, 'a', true, Symbol.iterator]) say(attempt(() => over(p)));
  say(attempt(() => Object.create()));
  const more = (p, d) => Object.create(p, d);
  say(hot(more, null, { a: { value: 1, enumerable: true } }), hot(more, P, undefined).x);
  const spread = () => ({ ...Object.assign(Object.create(null), { a: 1 }), b: 2 }); say(hot(spread));
  // a prototype that changes while the loop is at work
  const seen = []; const base = { v: 0 };
  for (let i = 0; i < ROUNDS; i++) { const r = Object.create(base); if (i % 1000 === 999) base['n' + i] = i; seen[i % 5] = Object.keys(Object.getPrototypeOf(r)).length; }
  say(seen);
}

// ---- reverse
{
  const turn = (a) => a.reverse(), twice = (a) => a.reverse().reverse().length;
  for (const make of [() => [], () => [1], () => [1, 2], () => [1, 'b', { c: 3 }], () => [1.5, null, undefined, -0], () => [1, , 3], () => [, 2], () => [1, 2, 3, , ,]]) {
    let r; for (let i = 0; i < ROUNDS; i++) r = turn(make());
    say(r, r.length, 0 in r); say(twice(make()));
  }
  const list = [1, 2, 3]; say(turn(list) === list);
  const long = Array.from({ length: 1001 }, (_, i) => i); turn(long); say(long[0], long[500], long[1000]);
  say(attempt(() => turn(Object.freeze([1, 2]))), attempt(() => turn(Object.freeze([1]))), attempt(() => turn(Object.seal([1, 2]))), attempt(() => turn(Object.preventExtensions([1, , 3]))));
  const named = [1, 2, 3]; named.x = 1; say(turn(named));
  const sized = [1, 2, 3]; Object.defineProperty(sized, 'length', { writable: false }); say(turn(sized));
  say(Array.prototype.reverse.call({ length: 3, 0: 'a', 2: 'c' }), new Uint8Array([1, 2, 3]).reverse());
  class L extends Array {} say(turn(L.from([1, 2, 3])));
  const seen = []; say(turn(new Proxy([1, 2, 3], { get(t, k, r) { if (typeof k === 'string') seen.push(k); return Reflect.get(t, k, r); } })), seen);
  // a hole shows what the prototype has, from then on
  Array.prototype[1] = 'p'; const h = turn([1, , 3, 4]); delete Array.prototype[1]; say(h, 1 in h, 2 in h);
  const getter = [1, 2, 3]; Object.defineProperty(getter, 0, { get() { return 'g'; }, set(v) { say('set', v); }, configurable: true, enumerable: true }); say(turn(getter)[2]);
}

// ---- properties of numbers and boolean values
{
  const isLike = (v) => typeof v?.then === 'function', get = (v) => v.x, fixed = (v) => v.toFixed, V = [1, 'a', { a: 1 }, [1], null, 1.5, true, { b: 1 }, 10n, Symbol.iterator, () => 1, undefined, NaN];
  const count = (f) => { let n = 0; for (let i = 0; i < ROUNDS * 4; i++) if (f(V[i % V.length])) n++; return n; };
  say(count(isLike));
  Number.prototype.then = function() {}; say(count(isLike)); delete Number.prototype.then;
  Boolean.prototype.then = () => 1; say(count(isLike)); delete Boolean.prototype.then;
  Object.prototype.then = () => 1; say(count(isLike)); delete Object.prototype.then;
  say(count(isLike));
  const W = [1, 'a', {}, true, [2], -0], all = (f) => { let r; for (let i = 0; i < ROUNDS * 4; i++) r = f(W[i % 6]); return W.map(f); };
  say(all(fixed).map((f) => typeof f), all(get));
  Object.defineProperty(Number.prototype, 'x', { get() { 'use strict'; return typeof this + String(this); }, configurable: true }); say(all(get));
  Object.defineProperty(Number.prototype, 'x', { get: Function('return typeof this'), configurable: true }); say(all(get)); delete Number.prototype.x;
  Object.defineProperty(Boolean.prototype, 'x', { get() { return !this; }, configurable: true }); say(all(get)); delete Boolean.prototype.x;
  const set = (v) => { v.x = 1; }; for (const v of W) say(attempt(() => { for (let i = 0; i < 50; i++) set(v); }));
}

// ---- loops over classes derived from Map and Set
{
  class M extends Map { get size2() { return this.size * 2; } } class N extends M {} class S extends Set {}
  const sum = (m) => { let s = ''; for (const [k, v] of m) s += k + v; return s; }, each = (m) => { let s = ''; for (const x of m) { s += x; if (s.length > 5) break; } return s; };
  const m = new M([['a', 1], ['b', 2]]), n = new N([['c', 3]]), s = new S([1, 2, 3]);
  say(hot(sum, m), hot(sum, n), hot(each, s), hot(sum, new Map([['z', 0]])), hot((x) => [...x], m), hot((x) => new Map(x).size, n), hot((x) => Array.from(x), s), hot((x) => new Set(x), s));
  // what is added and taken away on the way
  const grow = (m) => { let c = 0; for (const [k] of m) { if (c++ < 5) m.set(k + c, 0); m.delete(k); } return c; }; say(grow(new M([['q', 1]])), hot(() => grow(new M([['q', 1]]))));
  M.prototype[Symbol.iterator] = function* () { yield ['own', 9]; }; say(sum(m), sum(n), [...m], new Map(n)); delete M.prototype[Symbol.iterator]; say(sum(m), sum(n));
  n[Symbol.iterator] = () => [['mine', 8]][Symbol.iterator](); say(sum(n)); delete n[Symbol.iterator]; say(sum(n));
  Object.setPrototypeOf(M.prototype, { [Symbol.iterator]: function* () { yield ['other', 7]; } }); say(sum(m), sum(n)); Object.setPrototypeOf(M.prototype, Map.prototype); say(sum(m));
  Object.setPrototypeOf(m, null); say(attempt(() => sum(m)));
  S.prototype[Symbol.iterator] = Set.prototype.entries; say(hot(each, s)); delete S.prototype[Symbol.iterator]; say(each(s));
  class F extends Map { constructor(x) { super(x); this.name = 'f'; } } say(hot(sum, new F([['k', 4]])));
  class D1 extends Map {} class D2 extends D1 {} class D3 extends D2 {} class D4 extends D3 {} class D5 extends D4 {} say(hot(sum, new D3([['d', 3]])), hot(sum, new D5([['d', 5]])));
  const old = Map.prototype[Symbol.iterator]; Map.prototype[Symbol.iterator] = function() { return [['changed', 1]].values(); }; say(sum(new N([['c', 3]]))); Map.prototype[Symbol.iterator] = old; say(sum(new N([['c', 3]])));
}

// ---- the makers of iterators with `.call`, as TypeScript writes it
{
  const values = (o) => { const s = typeof Symbol === 'function' && Symbol.iterator, m = s && o[s]; if (m) return m.call(o); throw new TypeError('no'); };
  const loop = (l) => { let s = ''; for (let f = values(l), g = f.next(); !g.done; g = f.next()) s += g.value; return s; };
  say(hot(loop, [1, 2, 3]), hot(loop, []), hot(loop, new Set(['a', 'b'])), hot(loop, new Map([['a', 1]])), hot(loop, 'xyz'), hot(loop, new Uint8Array([7, 8])), hot(loop, [1, , 3]));
  const mixed = [[1, 2], new Set([3]), new Map([[4, 5]]), 'ab', new Uint8Array([6])]; let t = ''; for (let i = 0; i < ROUNDS; i++) t = loop(mixed[i % 5]) + t.slice(0, 20); say(t);
  const by = (f, l) => { let s = ''; for (const x of f.call(l)) s += x + ';'; return s; };
  say(hot(by, Array.prototype.keys, ['a', 'b']), hot(by, Array.prototype.entries, ['a', 'b']), hot(by, Map.prototype.keys, new Map([[1, 2]])), hot(by, Map.prototype.values, new Map([[1, 2]])), hot(by, Set.prototype.entries, new Set([1])));
  say(by(Array.prototype.keys, { length: 2 }), attempt(() => by(Map.prototype.keys, new Set([1]))), attempt(() => by(Map.prototype.keys, [1])), attempt(() => by(Array.prototype.values, null)));
  const it = hot((l) => l[Symbol.iterator].call(l), [1]); say(Object.prototype.toString.call(it), it.next(), it.next(), Object.getPrototypeOf(it) === Object.getPrototypeOf([].values()));
}

// ---- typeof of values that are known by then
{
  const kind = (v) => (v === null ? 'null' : typeof v !== 'object' ? typeof v : typeof v === 'object' && Array.isArray(v) ? 'array' : 'object'), V = [1, 'a', null, {}, [], undefined, true, 5n, () => 1, 2.5, Symbol('s'), new Proxy({}, {}), new Proxy(() => 1, {})];
  let r; for (let i = 0; i < ROUNDS; i++) r = V.map(kind).join(); say(r);
}

// ---- instanceof with another class each time
{
  class A { } class B extends A { } class C { } function F() { } const arrow = () => 1, bound = F.bind(null), calls = [];
  class Own { static [Symbol.hasInstance](v) { return v === 5; } }
  class Asks { static get [Symbol.hasInstance]() { calls.push('asked'); return undefined; } }
  const px = new Proxy(C, { get(t, k) { if (calls.length < 5) calls.push(String(k)); return t[k]; } }), foreign = require('vm').runInNewContext('[Array, Object, function G() {}, []]');
  const getter = Object.defineProperty(() => 1, 'prototype', { get() { return A.prototype; } });
  const is = (v, c) => v instanceof c, one = (v, c) => { try { return is(v, c) ? 1 : 0; } catch (e) { return `${e.name}: ${e.message}`; } };
  const classes = { A, B, C, F, Map, Array, Object, Function, bound, Own, Asks, px, getter, foreignArray: foreign[0], foreignObject: foreign[1], foreignFunction: foreign[2] };
  const values = [new A(), new B(), new C(), new F(), new Map(), [], {}, F, Object.create(null), 5, 'a', null, undefined, new Proxy(new B(), {}), foreign[3], Symbol('s'), 5n, true];
  for (const c of [A, B, C, F, Map, Array, Object]) hot(is, new B(), c);
  for (const [name, c] of Object.entries(classes)) { let r; for (let i = 0; i < 40; i++) r = values.map((v) => one(v, c)).join(' '); say(name, r); }
  say(calls.length > 5, calls[0]);
  // what is no function, or has no prototype
  for (const c of [arrow, {}, Object.create(Function.prototype), Object.create(A), 1, null, undefined]) { say(one({}, c)); say(one(1, c)); }
  // and what changes
  const changing = [A, B, C, F]; let n = 0; const all = () => { n = 0; for (let i = 0; i < ROUNDS; i++) if (is(values[i & 3], changing[(i >> 2) & 3])) n++; return n; };
  say(all()); F.prototype = A.prototype; say(all()); Object.setPrototypeOf(C.prototype, A.prototype); say(all());
  Object.defineProperty(C, Symbol.hasInstance, { value: () => true }); say(all()); Object.setPrototypeOf(B, { __proto__: Function.prototype, [Symbol.hasInstance]: () => false }); say(all());
  F.prototype = 1; say(one(new C(), F), one(1, F)); delete A[Symbol.hasInstance]; say(one(values[1], A));
}

// ---- instanceof of values of many types, and what they do when the class changes
{
  class A { } class B { } const V = [1, 'a', undefined, null, true, new A(), {}, [1], 1.5, 5n, Symbol('s'), new Proxy(new A(), {}), Object.create(null), () => 1], is = (v) => v instanceof A;
  const all = () => { let r = 0; for (let i = 0; i < ROUNDS; i++) if (is(V[i % V.length])) r++; return r; };
  say(all(), all()); Object.setPrototypeOf(V[6], A.prototype); say(all()); A.prototype.constructor = B; say(all());
  Object.defineProperty(A, Symbol.hasInstance, { value: (v) => v === null }); say(all());
}

// ---- fields of classes derived from Map, Set and others
{
  class Q extends Map { x = 1; #z = this.size; 'a b' = [this.x]; w = 4; v = 5; z() { return this.#z; } } class S extends Set { x = 'x'; } class W extends WeakMap { x = 2; }
  class E extends Error { code = 'E'; } class L extends Array { x = 3; y = 4; } class P extends Promise { x = 5; } class U extends Uint8Array { x = 6; }
  const own = (o) => JSON.stringify(Object.getOwnPropertyDescriptors(o));
  const q = hot(() => { const m = new Q([[1, 2]]); m.set(3, 4); return m; }); say(own(q), q.z(), q.size, [...q]);
  say(own(hot(() => new S([1]))), own(hot(() => new W())), hot(() => new E('m')).code, own(hot(() => new L(2))), own(hot(() => new P(() => 0))), own(hot(() => new U(1))));
  // a field that is there already, one that cannot be added, and an accessor above it
  class Closed { constructor() { return Object.preventExtensions(new Map()); } } class C extends Closed { x = 1; } say(hot(() => attempt(() => new C())));
  class Fixed { constructor() { return Object.defineProperty(new Map(), 'x', { value: 0 }); } } class F extends Fixed { x = 1; } say(hot(() => attempt(() => new F())));
  Object.defineProperty(Map.prototype, 'x', { set() { say('never'); }, configurable: true }); say(own(hot(() => new Q()))); delete Map.prototype.x;
  // the same fields for an object of another kind
  let next; class Any { constructor() { return next; } } class N extends Any { x = 1; y = 2; } const make = (o) => { next = o; return own(new N()); };
  hot(() => make(new Map())); for (const o of [{}, [], new Set(), () => 1, new Date(0), new Map([[1, 2]])]) say(attempt(() => make(o)));
}

// Maps and sets of lists: filled in place, with keys of all kinds, the same ones twice, holes, pairs that are none, and what looks on
{
  const show = (c) => (c instanceof Map ? [...c].map(([k, v]) => `${Object.is(k, -0) ? '-0' : String(k)}=${String(v)}`) : [...c].map(String)).join() + ' of ' + c.size;
  const O = { toString: () => 'O' }, S = Symbol('s'), kept = [];
  const maps = [
    (i) => new Map([[i, i + 1]]), (i) => new Map([['a', i], ['b', 2], ['a', 3]]), () => new Map([]), () => new Map(undefined), () => new Map(null), (i) => new Map([[-0, i], [0, 2]]),
    (i) => new Map([[NaN, i], [NaN, 2]]), (i) => new Map([[O, S], [S, O], [undefined, null], [null, undefined], [true, false], [1.5, i]]), (i) => new Map([[1n, i], [1n, 2]]),
    (i) => new Map([[i, 1, 2]]), (i) => new Map([[i]]), (i) => new Map([[, i]]), (i) => new Map([[i, ]]), () => new Map([[]]), () => new Map([{ 0: 'x', 1: 'y' }]),
    (i) => new Map(Array.from({ length: i % 40 }, (_, k) => [k % 25, `v${k}`])), (i) => new Map([['x' + i, i], ['x' + i, 2]]), (i) => new Map(new Map([[i, 2]])),
    (i) => { const m = new Map([[i, [i]]]); m.set('more', 1).set('and', 2).delete(i); return m; }, (i) => { const m = new Map([[i % 100, 1]]); kept[i % 100] = m; return kept[(i * 7) % 100] ?? m; },
  ];
  const sets = [
    (i) => new Set([i]), (i) => new Set(['a', 'b', 'a', 'a' + i, 'a' + i]), () => new Set([]), () => new Set(), () => new Set(null), (i) => new Set([-0, 0, NaN, NaN, i]), () => new Set([1n, 1n]), () => new Set([, 1]),
    (i) => new Set([O, S, undefined, null, true, i]), (i) => new Set(Array.from({ length: i % 40 }, (_, k) => k % 25)), () => new Set('hello'), (i) => new Set(new Set([i, 2])),
  ];
  for (const f of [...maps, ...sets]) { let last, n = 0; for (let i = 0; i < 3000; i++) { last = f(i); n += last.size; } console.log(show(last), n); }
  const bad = [(x) => new Map([x]), (x) => new Map(x), (x) => new Set(x)];
  for (const f of bad) for (const x of [1, 'ab', true, {}, Symbol.iterator]) {
    let r; for (let i = 0; i < 300; i++) try { r = f(x).size; } catch (e) { r = `${e.name}: ${e.message}`; }
    console.log(r);
  }
  // the same places after others were there
  const m = (l) => new Map(l), s = (l) => new Set(l), own = Object.assign([[1, 2]], { *[Symbol.iterator]() { yield ['own', 1]; yield ['two', 2]; } });
  class L extends Array { *[Symbol.iterator]() { yield ['derived', 1]; } }
  for (let i = 0; i < 2000; i++) { m([[i, 1]]); s([i]); }
  console.log(show(m(own)), show(s(own)), show(m(L.of(1, 2))), show(s(L.of(1, 2))), show(m(m([[1, 2]]))), show(s(s([1]))), show(m([[1, 2], [3, 4]].values())), show(s([1, 2].values())));
  console.log(show(m([Object.freeze([1, 2])])), show(m(Object.freeze([[1, 2]]))), show(m(Object.setPrototypeOf([[1, 2]], { __proto__: null, *[Symbol.iterator]() { yield ['bare', 1]; } }))));
  const l = [[1, 2]]; l.length = 3; try { console.log(show(m(l))); } catch (e) { console.log(e.message); }
  const add = Set.prototype.add, set = Map.prototype.set; let seen = 0;
  Set.prototype.add = function(x) { seen++; return add.call(this, x); }; Map.prototype.set = function(k, v) { seen++; return set.call(this, k, v + 1); };
  console.log(show(m([[1, 2], [3, 4]])), show(s([1, 2, 1])), seen);
  Set.prototype.add = add; Map.prototype.set = set;
  console.log(show(m([[1, 2], [3, 4]])), show(s([1, 2, 1])), seen);
  const it = Array.prototype[Symbol.iterator]; Array.prototype[Symbol.iterator] = function*() { yield ['mine', this.length]; };
  const mine = [m([[1, 2]]), s([1, 2])]; Array.prototype[Symbol.iterator] = it;
  console.log(...mine.map(show), show(m([[1, 2]])));
}

// ---- typeof and instanceof of variables that callbacks share
{
  class A { } class B { } let C = A; const many = [1, 'a', undefined, null, true, new A(), {}, [1], 1.5, 5n, Symbol('s'), new Proxy(new A(), {}), new Proxy(() => 1, {}), Object.create(null), () => 1, new Map(), class { }, Math.max, (() => 1).bind(null)];
  const names = (list) => { const r = {}; for (const v of list) { const t = typeof v, is = v instanceof C; if ([1, 2].some((x) => v === x) && t !== 'number') say('never'); r[t] = (r[t] ?? 0) + 1; if (is) r.is = (r.is ?? 0) + 1; } return JSON.stringify(r); };
  for (let i = 0; i < ROUNDS / 10; i++) names(many); say(names(many)); C = B; say(names(many)); C = Object; say(names(many));
  C = { [Symbol.hasInstance]: (v) => v === null }; say(names(many)); C = {}; say(attempt(() => names(many))); C = 1; say(attempt(() => names([{}])));
  const early = () => { const r = [() => typeof late, () => late instanceof A].map((f) => attempt(f)); let late = new A(); return [...r, typeof late, (() => late instanceof A)()].join(); };
  say(hot(early));
}
