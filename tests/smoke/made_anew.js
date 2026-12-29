// Classes that are made anew in each round, whose prototypes and shapes no machine code can know beforehand, and arrays with more names than fit in the object.
// What Node says is in made_anew.txt (`node made_anew.js --print`).
'use strict';
const lines = [];
const show = (v, d = 0) => {
  if (typeof v === 'function') return `f ${v.name}`;
  if (typeof v === 'symbol' || v === undefined || Object.is(v, -0)) return Object.is(v, -0) ? '-0' : String(v);
  if (v === null || typeof v !== 'object' || d > 3) return typeof v === 'string' ? JSON.stringify(v) : String(v);
  const keys = Reflect.ownKeys(v).map((k) => { const p = Object.getOwnPropertyDescriptor(v, k); return `${String(k)}${p.writable === false ? '!' : ''}${p.enumerable ? '' : '~'}: ${'value' in p ? show(p.value, d + 1) : 'accessor'}`; });
  return `${Array.isArray(v) ? '[' : '{'}${keys.join(', ')}${Array.isArray(v) ? ']' : '}'}`;
};
const say = (name, f) => { let r; try { r = show(f()); } catch (e) { r = `${e.name}: ${e.message}`; } lines.push(`${name}: ${r}`); };
// `make` gives a new kind of thing for each round, `use` works with it often; only the last results are told, and how many different ones there were
const often = (name, make, use, rounds = 60, times = 40) => {
  const seen = new Set(); let last;
  for (let i = 0; i < rounds; i++) { const it = make(i); for (let j = 0; j < times; j++) { let r; try { r = show(use(it, i, j)); } catch (e) { r = `${e.name}: ${e.message}`; } if (i + j > 0) last = r; seen.add(r.length); } }
  lines.push(`${name}: ${last} ${[...seen].sort((a, b) => a - b).slice(0, 8)}`);
};

// ---- classes
const base = (i) => { class M { constructor(k, d) { this.k = k; this.d = d; } sum() { return this.k + this.d + i; } } return M; };
often('one', base, (M, i, j) => { const o = new M(j, 1); return [o.sum(), o instanceof M, Object.getPrototypeOf(o) === M.prototype, o]; });
often('spread', base, (M, i, j) => { const o = new M(...[j, 1, 5].slice(0, 1 + j % 3)); return [o.sum(), o]; });
often('spread hole', base, (M, i, j) => new M(...[, j]));
often('sub', (i) => { class N extends base(i) {} return N; }, (N, i, j) => { const o = new N(j, 2); return [o.sum(), o.constructor === N, o]; });
often('sub own', (i) => { class N extends base(i) { constructor(...a) { super(...a, i); this.own = a.length; } sum() { return super.sum() * 2; } } return N; }, (N, i, j) => { const o = new N(j, 2); return [o.sum(), o]; });
often('three', (i) => { class N extends base(i) { get twice() { return this.k * 2; } } class O extends N { e = 1; #p = 2; get p() { return this.#p; } } return O; },
  (O, i, j) => { const o = new O(...[j, 2]); return [o.twice, o.p, o]; });
often('function', (i) => { function F(a) { this.a = a; if (a === 7) return { other: i }; } F.prototype.get = function () { return this.a; }; return F; }, (F, i, j) => { const o = new F(j); return [o.get?.(), o]; });
often('many fields', () => class { a = 1; b = 2; c = 3; d = 4; e = 5; f = 6; g = 7; h = 8; i = 9; j = 10; }, (C) => { const o = new C(); o.k = 11; return o; });
often('no object', () => class extends Object { constructor() { return undefined; } }, (C) => new C());
often('own object', (i) => class extends Object { constructor() { return { i }; } }, (C) => new C());
often('mixin', () => ((B) => class extends B { m() { return this.size; } })(Map), (C, i, j) => { const o = new C([[j, 1]]); return [o.m(), o.get(j)]; });
often('error', () => class E extends Error { constructor(m) { super(m); this.code = 'X'; } }, (E, i, j) => { const e = new E(`m${j}`); return [e.message, e.code, e instanceof Error, Object.keys(e)]; });
often('new.target', () => { class A { constructor() { this.t = new.target.name; } } class B extends A {} return [A, B]; }, (L, i, j) => new L[j & 1]());
often('construct', () => { class A { constructor(x) { this.x = x; } } class B { b() { return 1; } } return [A, B]; }, ([A, B], i, j) => { const o = Reflect.construct(A, [j], j % 2 ? A : B); return [o instanceof A, o instanceof B, o]; });
often('bound', (i) => base(i).bind(null, i), (F, i, j) => new F(j));
often('proxy', (i) => new Proxy(base(i), { get: (t, k, r) => Reflect.get(t, k, r) }), (F, i, j) => new F(j, j));
often('setter', () => { const got = []; class A { constructor(v) { this.k = v; this.z = 1; } set k(v) { got.push(v); } } A.got = got; return A; }, (A, i, j) => { const o = new A(j); return [A.got.length, o]; });
often('read only', () => { class A { constructor(v) { this.k = v; } } Object.defineProperty(A.prototype, 'k', { value: 0, writable: false }); return A; }, (A) => new A(1));
often('not callable', base, (M) => M(1));
often('no super', (i) => class extends base(i) { constructor() { return 1; } }, (N) => new N());
often('super null', () => class extends null {}, (N) => new N());
often('methods', () => ({ m() {}, a: () => 1, async s() {}, *g() {} }), (o, i, j) => { const f = [o.m, o.a, o.s, o.g][j % 4]; return new f(); });
// the prototype changes, and the parent
often('other prototype', () => { function F() { this.a = 1; } return F; }, (F, i, j) => { if (j === 20) F.prototype = { b: i }; if (j === 30) F.prototype = 5; const o = new F(); return [o.b, Object.getPrototypeOf(o) === Object.prototype, o]; });
often('getter there', () => { function F() { this.a = 1; } return Object.defineProperty(F, 'prototype', { value: { v: 1 } }); }, (F) => new F().v);
often('other parent', () => { class A { constructor() { this.a = 1; } } class B { constructor() { this.b = 1; } } class C extends A {} return [A, B, C]; }, ([A, B, C], i, j) => { if (j === 20) Object.setPrototypeOf(C, B); if (j === 35) Object.setPrototypeOf(C, null); return new C(); });
often('later method', base, (M, i, j) => { const o = new M(1, 2); if (j === 20) M.prototype.k2 = 5; if (j === 25) Object.defineProperty(M.prototype, 'd', { set(v) { this.dd = v; }, configurable: true }); return [o.k2, o]; });
// one place that makes objects of many classes, whose code is another one each time
const kinds = [base(0), base(1), class { constructor(a) { this.q = a; } }, function (a, b) { this.b = b; this.a = a; }, class extends base(2) {}, class { z = 1; }, class extends Array {}, Map, Date, Boolean];
often('any', () => kinds, (l, i, j) => { const o = new l[(i + j) % 10](...[j, 3].slice(0, j % 3)); return [o.constructor.name.length, Object.keys(o)]; });
often('any, two', () => kinds, (l, i, j) => { const o = new l[(i * 7 + j) % 8](j % 4, 3); return [o.constructor === l[(i * 7 + j) % 8], Object.keys(o)]; });

// each class with code of its own, made at one place through the prototype, as terser clones its nodes
const nodes = (() => { const l = []; for (let i = 0; i < 24; i++) { const B = l[i >> 2]; const C = new Function('B', i % 3 === 0 ? `return function F${i}(p) { if (p) { this.k = p.k; this.f${i} = p.k + ${i}; } this.n = ${i}; }` : i % 3 === 1 ? `return class F${i} { constructor(p) { this.n = ${i}; this.k = p?.k; ${[1, 2, 3, 4, 5].slice(i % 6).map((x) => `this.g${x} = p?.k;`).join(' ')} } }`
  : `return class F${i} extends B { constructor(p) { super(p); this.d${i} = ${i}; } }`)(B); if (i % 3 === 0 && B) C.prototype = Object.create(B.prototype); C.prototype.CTOR = C; C.prototype.copy = function (deep) { if (deep) { const self = this.copy(); return self; } return new this.CTOR(this); }; l.push(C); } return l; })();
for (const C of nodes) C.prototype.copy = nodes[0].prototype.copy;
often('clones', () => nodes.map((C, i) => new C({ k: i })), (l, i, j) => { let s = ''; for (const o of l) { const c = o.copy(j % 5 === 0); s += c.k === o.k && c.CTOR === o.CTOR && Object.keys(c).join() === Object.keys(o).join() ? c.n : 'X'; } return s; });
often('clones with more', () => nodes, (l, i, j) => { const more = [j, { j }, `t${j}`]; const o = new l[(i + j) % 24]({ k: more[1] }, more[0], more[2]); const p = new l[(i * 5 + j) % 24](...[{ k: more }, j]); return [o.k === more[1], p.k === more, more]; });

// ---- closures
often('closures', (i) => { const kept = []; return { add: (x) => kept.push(x), kept, all: () => kept.map((x) => x + i) }; }, (o, i, j) => { if (o.kept.length < 5) o.add(j); return o.all(); });

// ---- arrays with names
const S = Symbol('s');
const named = (i, n) => { const a = i % 4 === 3 ? new Array(5) : [i, i + 1, i + 2].slice(i % 4); for (let k = 0; k < n; k++) a[`p${k}`] = k * 10 + i; return a; };
for (let n = 2; n < 10; n++) {
  often(`names ${n}`, (i) => named(i, n), (a, i, j) => { a.push(j); a.p1 = j; a[`p${n - 1}`] = { j }; let s = 0; for (let k = 0; k < n - 1; k++) s += a[`p${k}`]; return [s, a.p0, a.p1, a.p2, a.p3, a.p4, a.p5, a.length, a[0], a.at(-1), a.hasOwnProperty('p3'), Object.hasOwn(a, 'p4'), 'p5' in a, Object.keys(a).length]; });
}
often('fields', () => null, (_, i, j) => { const a = [j]; a.pos = i; a.end = j; a.trailing = false; a.flags = i + j; const b = [i, j]; b.pos = a.end; b.end = a.pos; b.trailing = true; b.flags = a.flags; b.more = 1; return [a, b.pos, b.end, b.trailing, b.flags, b.more, b.length]; });
often('mixed', () => null, (_, i, j) => { const o = [[1], {}, () => 1, new Map(), Promise.resolve(1), new Uint8Array(2)][j % 6]; o.a = 1; o.b = 2; o.c = j; o.d = 4; o.e = 5; let s = 0; for (const k of ['a', 'b', 'c', 'd', 'e', 'f']) s += o[k] ?? 100; return [s, o.d, o.f, o.hasOwnProperty('d'), Object.hasOwn(o, 'f')]; });
often('delete', () => null, (_, i, j) => { const a = named(j, 6); delete a[`p${j % 6}`]; a.x = 1; const n = a.p5; delete a.x; a.p0 = 9; return [n, a]; });
often('delete last', () => null, (_, i, j) => { const a = named(j, 5); for (let k = 4; k >= j % 5; k--) delete a[`p${k}`]; a.back = j; a.p2 ??= 7; a.p3 ??= 8; a.p4 ??= 9; return a; });
often('define', () => null, (_, i, j) => { const a = named(j, 3); Object.defineProperty(a, 'g', { get() { return this.p0 + this.length; }, set(v) { this.p1 = v; }, configurable: true, enumerable: j % 2 === 0 }); a.w = 1; a.g = 77; Object.defineProperty(a, 'r', { value: 4 }); const l = [a.g, a.p1, a.w, a.r]; try { a.r = 5; } catch (e) { l.push(e.message); } return [l, a]; });
often('symbols', () => null, (_, i, j) => { const a = named(j, 3); a[S] = j; a.after = 1; a[Symbol.iterator] = function* () { yield 'own'; }; return [a[S], [...a], S in a, a]; });
often('frozen', () => null, (_, i, j) => { const a = Object[['freeze', 'seal', 'preventExtensions'][j % 3]](named(1, 5)); const l = []; for (const f of [() => { a.p4 = 0; }, () => { a.n = 0; }, () => { delete a.p3; }, () => a.push(1)]) try { l.push(f() ?? 'done'); } catch (e) { l.push(e.message); } return [l, a]; });
often('copies', () => null, (_, i, j) => { const a = named(2, 5); return [{ ...a }, Object.assign([], a), a.slice(), a.concat(a), structuredClone(a), JSON.stringify(a), Object.entries(a).length, a.toSorted()]; }, 20, 20);
often('as prototype', (i) => named(i, 5), (a, i, j) => { const o = Object.create(a); if (j === 10) a.p3 = 'new'; if (j === 20) a.q = 'later'; if (j === 30) delete a.p4; const l = [o.p3, o.q, o.p4, o.length]; o.p3 = 1; return [l, Object.keys(o)]; });
often('class of arrays', () => class L extends Array { a = 1; b = 2; c = 3; d = 4; e = 5; }, (L, i, j) => { const l = new L(); l.push(j); const m = l.map((x) => x + 1); m.d = 9; return [l.d, m.d, m]; });
often('match', () => /(?<y>b)(c)?/d, (r) => { const m = r.exec('abd'); m.more = 1; return [m.index, m.input, m.groups.y, m.more, Object.keys(m)]; });
often('template', () => (s, ...v) => { const c = s.concat(); c.raw2 = s.raw; c.a = 1; c.b = 2; c.c = 3; return [c, v]; }, (f, i, j) => f`x${j}y`);
{
  const kept = [];
  for (let i = 0; i < 3000; i++) { const a = [i]; a.pos = { i }; a.end = [i]; a.x = `t${i}`; a.y = { y: i }; if (i % 3 === 0) a.z = [i, i]; if (i % 7 === 0) { a.z2 = 1; a.z3 = 2; a.z4 = { i }; } kept.push(a); }
  let bad = 0;
  kept.forEach((a, i) => { if (a.pos.i !== i || a.end[0] !== i || a.x !== `t${i}` || a.y.y !== i || (i % 3 === 0 && a.z[1] !== i) || (i % 7 === 0 && a.z4.i !== i)) bad++; });
  say('kept', () => bad);
  for (const a of kept) { a.length = 0; for (let k = 0; k < 6; k++) a.push(k); }
  say('grown', () => kept.filter((a, i) => a.length !== 6 || a[5] !== 5 || a.y.y !== i).length);
}

// ---- things that built-in functions make
often('collections', () => [], (l, i, j) => { const m = new Map(), s = new Set(); l.push(m, s); if (l.length > 9) l.splice(0, 3); m.set(j, s).set('k', 1); s.add(j).add(j + 1); return [m.size, s.size, m.get(j) === s, s.has(j), m instanceof Map, Object.getPrototypeOf(s) === Set.prototype, [...m.keys()], new Map().size, new Set()]; });
often('collections by name', () => null, (_, i, j) => { const C = j % 8 === 7 ? WeakMap : j % 2 ? Map : Set; const c = new C(); c.more = j; return [c.constructor.name, c.size, c]; });
often('collections of others', (i) => i % 2 ? require('vm').runInNewContext('[Map, Set]') : [Map, Set], ([M, S], i, j) => { const m = new M(), s = new S(); return [m instanceof M, m instanceof Map, s instanceof S, s instanceof Set, m.set(1, 2).size]; });
often('collection lives', () => new Map(), (m, i, j) => { const n = new Map(); n.set('at', { j }); m.set(j, n); if (j > 6) m.delete(j - 6); let s = 0; for (const [k, v] of m) s += k + v.get('at').j; return [s, m.size]; });
often('results by hand', (i) => [i, i + 1, i + 2], (a, i, j) => { const l = []; for (const it of [a.entries(), a.values(), new Map([[1, j]]).entries(), new Set([j]).values(), 'ab'[Symbol.iterator](), 'xay'.matchAll(/[a]/g)]) { for (let r = it.next(); ; r = it.next()) { l.push(r); if (r.done) break; } } l[1].value = 'own'; l[2].more = 1; delete l[3].done; return l; });
often('descriptors', () => ({ a: 1, get b() { return 2; }, set c(v) {} }), (o, i, j) => { const l = ['a', 'b', 'c', 'd'].map((k) => Object.getOwnPropertyDescriptor(o, k)); l[0].value = j; l[0].enumerable = false; l[1].more = 1; Object.defineProperty(o, 'd', l[0]); return [l, Object.getOwnPropertyDescriptors(o), Object.keys(l[1])]; });
often('own names', (i) => { const l = []; for (let k = 0; k < 40; k++) { const o = k % 5 === 4 ? [k] : k % 5 === 3 ? () => 1 : {}; for (let n = 0; n < k % 9; n++) o[`n${(n * 7 + k) % 11}`] = n; if (k % 6 === 0) delete o.n3; if (k % 7 === 0) o.later = undefined; l.push(o); } l.push(Object.create({ n1: 1 }), 'n1', 5, new String('n1'), new Proxy({ n1: 1 }, {})); return l; },
  (l, i, j) => { const has = Object.prototype.hasOwnProperty, n = `n${j % 11}`; let s = ''; for (const o of l) s += +has.call(o, 'n1') + +has.call(o, 'later') + +has.call(o, 'length') + +has.call(o, n) + +has.call(o, '0'); if (j === 20) l[0].n1 = 1; if (j === 30) for (const o of l) if (typeof o === 'object') delete o.n1; return s; }, 20);

// ---- sealed and frozen
const fields = (o, i, n) => { for (let k = 0; k < n; k++) o[`f${k}`] = i + k; return o; };
for (const how of ['seal', 'freeze', 'preventExtensions']) for (const n of [1, 3, 22, 90]) {
  often(`${how} ${n}`, () => { class S { constructor(i) { fields(this, i, n); Object.defineProperty(this, 'g', { get() { return this.f0; }, configurable: true }); this.s = [i]; Object[how](this); } } return S; }, (S, i, j) => {
    const o = new S(j), l = [Object.isSealed(o), Object.isFrozen(o), Object.isExtensible(o)];
    for (const f of [() => { o.f0 = 7; }, () => { o.later = 1; }, () => delete o.s, () => { o.s.push(1); }, () => { o.g = 1; }, () => Object.defineProperty(o, 'f0', { enumerable: false })]) try { f(); l.push(1); } catch (e) { l.push(e.message.replace(/#<S>|\[object Object\]/, 'S')); }
    return [l, o.f0, o.g, o.s, Object.getOwnPropertyDescriptor(o, 's'), Object.keys(o).length, 'later' in o];
  }, 12, 30);
}
often('sealed prototype', () => { class P { m() { return this.v; } get w() { return 5; } } P.prototype.d = 1; return P; }, (P, i, j) => { const o = new P(); o.v = j; if (j === 10) Object.seal(P.prototype); if (j === 20) Object.freeze(P.prototype); let r; try { o.d = 2; r = o.d; } catch (e) { r = e.message; } return [o.m(), o.w, r, Object.isFrozen(P.prototype)]; });
often('sealed twice', () => null, (_, i, j) => { const o = { a: 1, b: { j } }; if (j % 2) Object.seal(o); o.a = 2; if (j % 3) Object.freeze(o); const c = { ...o }; c.z = 1; return [Object.isSealed(o), Object.isFrozen(o), Object.isFrozen(c), Object.isSealed({}), Object.isFrozen(Object.preventExtensions({})), c]; });
often('sealed others', () => null, (_, i, j) => { const o = [new Map([[1, 2]]), [1, 2], () => 1, new Date(0), Object.create(null), Object.create({ q: 1 }), new String('ab')][j % 7]; o.x = 1; o.y = 2; Object[j % 2 ? 'freeze' : 'seal'](o); let r = 0; try { o.x = 5; } catch (e) { r = 1; } return [r, o.x, Object.isFrozen(o), Object.isSealed(o), Reflect.ownKeys(o)]; });
often('substr', () => ['abcdef', 'a\u1234ef\ud83d\ude00z', 'x'.repeat(50) + 'yz', ''], (l, i, j) => l.map((s) => [s.substr(j % 5, 2), s.substr(j % 9), s.substr(-(j % 4), 3), s.substr(j % 3, -1), s.substr(1.7, 2.9), s.substr(NaN, j), s.substr(undefined, undefined), s.substr('1', '2'), s.substr(1, Infinity), s.substr(-Infinity, 2), s.substr(1, NaN), s.substr(2 ** 40, 1), s.substr(0, 2 ** 40)]));

// bound functions: made with their two properties, whatever the function had
{
  const f = function foo(a, b, c) { return [this && this.x, a, b, c]; }, out = [];
  const names = b => Reflect.ownKeys(b).map(k => `${String(k)}:${JSON.stringify(Object.getOwnPropertyDescriptor(b, k))}`).join(' ');
  for (let i = 0; i < 300; i++) {
    const b = i % 3 === 0 ? f.bind({ x: i }) : i % 3 === 1 ? f.bind({ x: i }, 1, 2) : f.bind({ x: i }, 1, 2, 3, 4);
    if (i > 296) out.push(names(b), JSON.stringify(b(7, 8, 9)));
    b.more = i; b.name2 = 'n';
    if (i > 298) out.push(names(b));
  }
  class A { static make() { return new this(); } } class B extends A {}
  const bb = B.bind(null);
  out.push(names(bb), Object.getPrototypeOf(bb) === A, new bb() instanceof B, bb.make === A.make);
  const anon = (() => (a, b) => a)(), odd = function odd() {};
  Object.defineProperty(odd, 'length', { value: -3 }); Object.defineProperty(odd, 'name', { value: 5 });
  out.push(names(anon.bind(1)), names(odd.bind()), names(f.bind().bind(1, 2)), names(Math.max.bind(0)));
  const bare = function () {}; Object.setPrototypeOf(bare, null); delete bare.name; delete bare.length;
  out.push(names(Function.prototype.bind.call(bare)), Object.getPrototypeOf(Function.prototype.bind.call(bare)));
  for (const x of out) lines.push(String(x));
}

// the first name moves the elements of a short array out of it, while the code around it knows where they are
{
  const seen = new Set();
  const one = (i, k) => { const y = [i, i, 1]; y[0] = i * 2; y.p1 = 5; y[1] = k; let s = 0; for (let j = 0; j < 3; j++) s += y[j]; y[2] = 9; return `${s} ${y} ${y.p1}`; };
  const four = (i, k) => { const y = [i, i, 1]; y[0] = i * 2; y.p1 = 5; y.p2 = 6; y[1] = k; y.p3 = 7; y.p4 = 8; y[2] = k; y.push(4); return `${y} ${Object.entries(y)}`; };
  const twice = (i, k) => { const y = [i, 1], z = y; y[0] = k; z.late = y; y[1] = k + 1; z[0]++; y.length = 1; return `${z} ${y.late === z}`; };
  for (let i = 0; i < 300; i++) seen.add(one(1, 2)).add(four(1, 2)).add(twice(1, 2)).add(one('a', null));
  lines.push(...seen);
}

// private members of arrays and others that have more names than fit in the object
{
  const seen = new Set(), bound = function () {}.bind(); bound.x = 1; bound.prototype = { sort: 'bound' };
  class V extends Array { a = 1; b = 2; c = 3; #p = { x: 4 }; d = 5; #m() { return this.d; } get p() { return this.#p.x; } set p(v) { this.#p = { x: v }; } get m() { return this.#m(); } static has(o) { return #p in o; } }
  class P extends Promise { a = 1; b = 2; #q = 3; #r = 4; sum() { return this.#q + ++this.#r; } }
  class S extends Object { constructor(k) { super(); this.k = k; } }
  const anew = () => class W extends Array { a; #p = 5; #m() { return this.a; } get m() { return this.#m(); } get p() { return this.#p++; } b = { a: this.a }; #n = this.b; get n() { return this.#n.a; } late = 7; };
  const tell = (o) => { const r = [o.a, o.b, o.c, o.d, o.p, o.m, V.has(o), o.length]; o.p = r.length; o.push(o.p); o[0] = o.p + 1; return `${r} ${o.p} ${o.join()}`; };
  for (let i = 0; i < 200; i++) {
    seen.add(tell(new V())).add(tell(new V(3))).add(tell(new V(1, 2, 3, 4, 5)));
    const s = new P(() => {}); seen.add(`${s.sum()} ${s.sum()}`);
    if (i % 5 === 0) { const W = anew(); for (let j = 0; j < 8; j++) { const w = new W(j); seen.add(`${w.p}${w.p} ${w.m} ${w.n} ${w.late} ${Object.keys(w)}`); } }
    const made = Reflect.construct(S, [i & 1], bound); seen.add(`${made.sort} ${made.k}`);
  }
  lines.push(...seen);
}

// a prototype gets more after the first object of its class was made
{
  const seen = new Set();
  const f = (x) => {
    let r = 0;
    for (let i = 0; i < 40; i++) {
      function M(a) { if (new.target) this.t = 1; return a; }
      M.prototype.a = 7;
      const o = new M(x), before = o.b;
      M.prototype.b = i;
      const p = Object.create(o), none = p.c;
      o.c = 5;
      r += (before === undefined && none === undefined ? 0 : 1000) + (o.b === i ? 0 : 100) + (p.c === 5 ? 0 : 10) + (o instanceof M ? 0 : 1);
    }
    return r;
  };
  for (let k = 0; k < 30; k++) seen.add(f(k));
  lines.push(`later ${[...seen]}`);
}

// `this` of a function that could also be a constructor, called by natives, by others, and with things that are no objects
{
  const who = new Function('a', 'return [typeof this, this === globalThis, a]'), strict = function (a) { 'use strict'; return [typeof this, a]; }, seen = new Set();
  class E extends require('events') {} const e = new E(); e.on('x', function (a) { seen.add(`on ${this === e} ${a}`); });
  for (let i = 0; i < 400; i++) {
    const free = [who, strict][i & 1];
    seen.add(`replace ${'a1b'.replace(/[a-z]/g, who)} ${'a1b'.replace(/[a-z]/, strict)}`);
    seen.add(`map ${[1].map(who)} ${[1].map(who, 5)} ${[1].map(strict, 5)} ${[1].map(strict)}`);
    seen.add(`plain ${i & 1} ${free(2)} ${(0, who)(3)} ${free.call(null, 4)} ${free.call(5, 4)} ${free.apply('s', [6])} ${Reflect.apply(free, undefined, [7])} ${free.bind()(8)} ${free.bind(1)(9)}`);
    seen.add(`sort ${[2, 1].sort(new Function('a', 'b', 'return this === globalThis ? a - b : b - a'))} ${JSON.stringify([1], function (k, v) { return k === '0' ? typeof this : v; })}`);
    e.emit('x', 1);
  }
  lines.push(...seen);
}

// private fields and methods: neither frozen, nor copied, nor told of
{
  const out = [];
  class Stamp { constructor(o) { return o; } }
  class P extends Stamp { #x = 1; #m() { return 'm' + this.#x; } get #g() { return this.#x * 2; } static bump(o) { o.#x++; return `${o.#m()} ${o.#g}`; } static has(o) { return #x in o; } }
  class Own { #steps; #n = 0; constructor(a) { this.a = a; this.b = 2; this.c = 3; this.d = 4; Object.freeze(this); } step(v) { this.#steps = [v]; this.#n++; return this.#steps.length + this.#n; } }
  class Sealed { #v; #f() { return this.#v; } constructor(a) { this.a = a; Object.seal(this); } set(v) { this.#v = v; this.a = v; return this.#f(); } }
  const run = i => {
    const o = new Own(i), s = new Sealed(i), p = new P({ a: i, b: 2 });
    const q = { ...p }, r = Object.assign({}, p), t = { z: 1, ...p }, { a, ...rest } = p;
    const f = Object.freeze(new P({ a: 1 })), g = new P(Object.freeze({ a: 1, b: 2, c: 3, d: 4, e: 5 }));
    const names = [q, r, t, rest].map(x => Reflect.ownKeys(x).join() + P.has(x));
    const c = structuredClone(p);
    return [o.step(i), o.step(i), s.set(i), P.bump(p), P.bump(p), P.bump(f), P.bump(g), names, P.has(p), P.has(c), Object.isFrozen(o), Object.isSealed(o), Object.isFrozen(s), Object.isSealed(s), Object.isFrozen(f), Object.isFrozen(g),
      Reflect.ownKeys(p).length, Object.keys(o).join(), JSON.stringify(p), Object.entries(p).length, Object.keys(Object.getOwnPropertyDescriptors(p)).join()].join('|');
  };
  for (let i = 0; i < 400; i++) { let x; try { x = run(i); } catch (e) { x = String(e); } if (i < 2 || i > 397) out.push(x); }
  // with a shape of its own
  const many = {}; for (let i = 0; i < 300; i++) many['k' + i] = i; for (let i = 0; i < 300; i += 2) delete many['k' + i];
  const w = new P(many); Object.freeze(w); out.push(P.bump(w), Object.isFrozen(w), Object.keys({ ...w }).length, P.has({ ...w }));
  for (const x of out) lines.push(String(x));
}

if (process.argv[2] === '--print') console.log(lines.join('\n'));
else {
  const want = require('fs').readFileSync(__filename.replace(/js$/, 'txt'), 'utf8').trimEnd().split('\n'), have = lines.join('\n').split('\n');
  let bad = 0;
  for (let i = 0; i < Math.max(want.length, have.length); i++) if (want[i] !== have[i] && bad++ < (process.argv[2] ?? 10)) console.log(`line ${i + 1}\n  Node ${want[i]}\n  bode ${have[i]}`);
  if (bad > 0) { console.log(`${bad} of ${want.length} lines differ`); process.exitCode = 1; }
}
