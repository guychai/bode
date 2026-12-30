// Operators and statements that hold new objects while code of the program runs and asks for a collection.
require('v8').setFlagsFromString('--expose-gc');
const gc = require('vm').runInNewContext('gc');
const junk = () => { for (let i = 0; i < 40; i++) ({ junk: i, a: [i], f() { return i; } }); };
const G = (v) => { gc(); junk(); return v; };
const key = (k) => ({ toString() { return G(k); }, valueOf() { return G(k); } });
const it = (...v) => ({ [Symbol.iterator]() { G(); let i = 0; return { next() { G(); return i < v.length ? { value: v[i++], done: false } : { value: undefined, done: true }; }, return(x) { G(); return {}; } }; } });
const got = (o) => { const r = {}; for (const k of Object.keys(o)) Object.defineProperty(r, k, { get() { return G({ of: o[k] }); }, enumerable: true, configurable: true }); return r; };
const every = (target) => new Proxy(target, new Proxy({}, { get(_, trap) { G(); return (...a) => { G(); const r = Reflect[trap](...a); G(); return r; }; } }));
const C = {
  literal: () => ({ a: { b: [1] }, [key('k')]: { c: 2 }, ...got({ x: 1, y: 2 }), get [key('g')]() { return 1; }, [key('m')]() {}, z: G({}) }),
  array: () => [{ a: 1 }, ...it({ b: 1 }, { c: 2 }), [G(3)], ...it()],
  call: () => ((...a) => a)({ a: 1 }, ...it({ b: 2 }), { c: G(1) }),
  construct: () => new (class { constructor(...a) { G(); this.a = a; } })({ a: 1 }, ...it({ b: 2 })),
  derived: () => new (class extends (class { constructor() { G(); this.x = { y: G(1) }; } }) { f = { g: G(2) }; #p = [G(3)]; constructor() { super(G({})); this.q = this.#p; } })(),
  classes: () => { const K = class { static [key('s')] = { t: G(1) }; [key('i')] = { u: G(2) }; static { G(); this.v = [G(3)]; } static get [key('g')]() { return { w: 1 }; } }; return [K.s, new K().i, K.v, K.g]; },
  heritage: () => { const B = function () {}; const P = new Proxy(B, { get(t, k) { return G(t[k]); } }); return new (class extends P { a = { b: 1 }; })(); },
  target: () => Reflect.construct(function () { this.a = { b: G(1) }; }, [], Object.defineProperty(function () {}.bind(), 'prototype', { get() { return G({ p: 1 }); } })),
  pattern: () => { const { a, b: { of: [c] = [G(1)] }, ...r } = got({ a: 1, b: undefined, d: 4, e: 5 }); return [a, c, r]; },
  list: () => { const [a, , b = { d: G(1) }, ...r] = it({ x: 1 }, 2, undefined, { y: 1 }, { z: 2 }); return [a, b, r]; },
  assign: () => { const o = {}; [o[key('a')], { x: o[key('b')] = { n: G(1) } }] = it({ v: 1 }, got({})); return o; },
  store: () => { const o = { a: { n: 1 } }; o[key('a')] = { m: G(2) }; o[key('b')] ??= { q: G(3) }; o[key('c')] ||= [G(4)]; return o; },
  plus: () => [`${key('a')}${key('b')}` + key('c'), key(1) + key(2), key(3) * key(4), key(5) < key(6), key(7n) ** key(3n), key('x') == 'x'],
  incs: () => { const o = { a: key(1) }; o[key('a')]++; o[key('a')] += key(5); return [o, o[key('a')]--]; },
  has: () => [key('a') in { a: 1 }, { a: 1 } instanceof { [Symbol.hasInstance]() { return G(true); } }, delete { a: 1 }[key('a')]],
  loops: () => { const out = []; for (const { of, ...r } of it({ of: { a: 1 }, b: 2 }, { of: [1], c: { d: 1 } })) { out.push(of, r); G(); } for (const k in every({ a: 1, b: 2 })) out.push(k); for (const x of it(1, 2)) { G(); break; } return out; },
  generator: () => { const g = (function* (a) { try { const x = yield { a }; yield* it({ b: x }, [2]); } finally { G(); yield { f: 1 }; } })({ p: 1 }); return [g.next(), g.next({ q: 1 }), G(g.next()), g.return({ r: 1 }), g.next()]; },
  template: () => ((s, ...v) => [s, s.raw, v])`a${G({ x: 1 })}b${[G(1)]}`,
  proxy: () => { const p = every({ a: { b: 1 }, c: [1] }); p.d = { e: G(1) }; const { a, ...r } = p; return [a, r, { ...p }, 'a' in p, delete p.a, Object.keys(p), Object.entries(p), JSON.stringify(p), Object.getOwnPropertyDescriptors(p), Object.assign({}, p), p instanceof Object]; },
  apply: () => [every(function (...a) { return [this, a]; }).call({ t: 1 }, { a: 1 }), new (every(class { constructor(x) { this.x = x; } }))({ y: 1 })],
  define: () => Object.defineProperties({}, got({ a: 1 }) && { a: { get value() { return G({ v: 1 }); }, get enumerable() { return G(true); } }, b: { get get() { return G(() => ({ g: 1 })); }, enumerable: true } }),
  using: () => { const out = []; { using a = { [Symbol.dispose]() { out.push(G({ d: 1 })); } }, b = { [Symbol.dispose]() { out.push(G({ d: 2 })); } }; G(); } return out; },
  thrown: () => { try { try { throw G({ e: 1 }); } finally { G(); } } catch ({ e, ...r }) { return [e, r, G([1])]; } },
  withs: () => new Function('o', 'G', 'with (o) { a = { n: G(1) }; return [a, typeof b, (() => a)()]; }')(every({ a: 1, b: G({}) }), G),
  evals: () => [eval('({ a: { b: G(1) } })'), (0, eval)('[1, { a: 2 }]'), new Function('a', 'return { a, b: [1] }')(G({ x: 1 }))],
  regexp: () => { const r = /(?<n>b)(c)/dg; r.exec = function (s) { G(); return RegExp.prototype.exec.call(this, s); }; return ['abcabc'.replace(r, () => G('x')), [...'abcbc'.matchAll(/(?<n>b)/dg)], 'a1b2'.split({ [Symbol.split]: (s) => G([s]) })]; },
  args: () => (function (a, b) { arguments[key('0')] = { z: G(1) }; return [a, b, arguments]; })({ a: 1 }, { b: G(2) }),
  chain: () => [got({ a: 1 })?.a?.of, got({ a: null }).a.of?.b, got({ f: 1 }).f.of ?? { d: G(1) }],
};
const A = {
  async awaits() { const a = { x: 1 }; const b = await { get then() { G(); return (f) => f(G({ t: 1 })); } }; return [a, b, await G({ y: 1 })]; },
  async loop() { const out = []; for await (const x of { async *[Symbol.asyncIterator]() { yield { a: 1 }; G(); yield* it({ b: 1 }, Promise.resolve(G([2]))); } }) { G(); out.push(x); } return out; },
  async all() { return [await Promise.all(it({ a: 1 }, Promise.resolve({ b: 1 }))), await Promise.allSettled(it(Promise.reject(G({ r: 1 })), 2)), await Promise.race(it({ c: 1 }))]; },
  async fromAsync() { return Array.fromAsync(it({ a: 1 }, G({ b: 2 })), async (x) => G({ m: x })); },
  async usings() { const out = []; { await using a = { async [Symbol.asyncDispose]() { out.push(G({ d: 1 })); } }; G(); } return out; },
};
const { inspect } = require('util');
const show = (n, v, how) => console.log(n, how, inspect(v, { depth: 6, breakLength: Infinity, showProxy: false }).slice(0, 700));
(async () => {
  const only = process.argv[2];
  for (const [n, f] of Object.entries(C)) { if (only && only !== n) continue; let v, first; for (let i = 0; i < 3; i++) { try { v = f(); } catch (e) { v = e.message; } G(); const s = inspect(v, { depth: 6 }); if (i === 0) { first = s; show(n, v, ''); } else if (s !== first) show(n, v, 'CHANGED'); } }
  for (const [n, f] of Object.entries(A)) { if (only && only !== n) continue; let v; for (let i = 0; i < 3; i++) { try { v = await f(); } catch (e) { v = e.message; } G(); if (i === 0) show(n, v, ''); } }
})();
