// generator functions that are made anew for each call, as compilers write async functions (`__awaiter` of TypeScript, `__async` of esbuild): each has a `prototype` of its own,
// and its generators find their methods above that
const out = [], tally = (f, n = 3000) => { const seen = new Map(); for (let i = 0; i < n; i++) { let r; try { r = f(i); } catch (e) { r = `${e.name}: ${e.message}`; } const k = String(r); seen.set(k, (seen.get(k) || 0) + 1); } return [...seen].map(([k, v]) => `${k} x${v}`).join(' | '); };
const say = (name, f, n) => out.push(`${name}: ${tally(f, n)}`);
const GP = Object.getPrototypeOf(Object.getPrototypeOf((function* () {})())), AP = Object.getPrototypeOf(Object.getPrototypeOf((async function* () {})()));
const fresh = (x) => function* inner(y = 2) { const z = yield x; try { yield z + y; } finally { x = -1; } return 'end'; };
const text = (r) => `${r.value},${r.done}`;
// what they are
say('a generator function', () => { const g = fresh(1), p = Object.getOwnPropertyDescriptor(g, 'prototype'); return [Object.getOwnPropertyNames(g).join(), p.writable, p.enumerable, p.configurable, Reflect.ownKeys(g.prototype).length, Object.getPrototypeOf(g.prototype) === GP, g.name, g.length, g.prototype !== fresh(1).prototype]; });
say('an async one', () => { const g = async function* () { yield 1; }; return [Object.getOwnPropertyNames(g).join(), Reflect.ownKeys(g.prototype).length, Object.getPrototypeOf(g.prototype) === AP, Object.getPrototypeOf(g()) === g.prototype, typeof g().next]; });
say('methods', (i) => { const o = { *m() { yield i - i + this.k; }, k: 5 }, C = class { static *s() { yield 6; } *p() { yield 7; } }; return [o.m().next().value, C.s().next().value, new C().p().next().value, 'prototype' in o.m, Object.getPrototypeOf(o.m()) === o.m.prototype]; }, 1500);
say('its generators', () => { const g = fresh(1), a = g(), b = g(); return [Object.getPrototypeOf(a) === g.prototype, a instanceof g, b instanceof fresh(1), a !== b, Object.keys(a).length, String(a), a[Symbol.iterator]() === a]; });
say('no constructor', () => new (fresh(1))());
// how they run
say('next by hand', (i) => { const a = fresh(3)(i & 1); return [text(a.next()), text(a.next(4)), text(a.next()), text(a.next())]; });
say('return and throw', (i) => { const a = fresh(3)(); a.next(); if (i & 1) return text(a.return(9)) + text(a.next()); try { a.throw(new Error('thrown')); } catch (e) { return e.message + text(a.next()); } });
say('return inside of try', () => { const a = fresh(3)(); a.next(); a.next(1); return text(a.return(8)) + text(a.next()); });
say('a loop', () => { let s = 0; for (const x of (function* () { yield 1; yield 2; yield 3; })()) s += x; return s; });
say('yield*', () => { const g = function* () { const r = yield* fresh(5)(); yield r; }, a = g(); return [text(a.next()), text(a.next(1)), text(a.next()), text(a.next())]; });
say('spread and a pattern', () => { const [a, ...b] = (function* () { yield 1; yield 2; yield 3; })(); return [a, b.length, ...(function* () { yield 'x'; })()]; });
say('helpers of iterators', () => (function* () { yield 1; yield 2; yield 3; })().map((x) => x * 2).filter((x) => x > 2).toArray());
// that they have no shape of their own at first is nobody's business
say('properties of their own', (i) => { const a = fresh(1)(); a.own = i & 1; a[7] = 'seven'; const k = Object.keys(a).join(); delete a.own; return [k, 'own' in a, 'next' in a, a.next().value]; });
say('another prototype', (i) => { const a = fresh(1)(); if (i % 3 === 0) Object.setPrototypeOf(a, null); if (i % 3 === 1) Object.setPrototypeOf(a, { next: () => 'mine' }); return String(a.next && (i % 3 === 1 ? a.next() : a.next().value)); });
say('frozen', () => { 'use strict'; const a = Object.freeze(fresh(1)()); try { a.x = 1; } catch (e) { return [e.name, a.next().value, Object.isFrozen(a)]; } });
say('a prototype itself', () => { const a = fresh(1)(), b = Object.create(a), c = { __proto__: a, k: 1 }; a.seen = 2; try { b.next(); } catch (e) { return [b.seen, c.seen, typeof c.next, e.name]; } });
say('keys of maps', () => { const a = fresh(1)(), b = fresh(1)(), m = new Map([[a, 1], [b, 2]]), w = new WeakMap([[a, 3]]); return [m.get(a), m.get(b), w.get(a), w.has(b)]; });
// `prototype` given another value, and properties on it
for (const [name, change] of Object.entries({ 'own next on it': (g) => { g.prototype.next = () => ({ value: 'own', done: false }); }, 'another object': (g) => { g.prototype = { next: () => ({ value: 'other', done: false }) }; }, 'no object': (g) => { g.prototype = 5; }, 'null above it': (g) => { Object.setPrototypeOf(g.prototype, null); }, 'of another one': (g) => { g.prototype = fresh(0).prototype; }, 'a property': (g) => { g.prototype.k = 1; } }))
  for (const at of [0, 1500]) say(`${name}, ${at ? 'late' : 'at once'}`, (i) => { const g = fresh(1); if (i >= at) change(g); const a = g(); return typeof a.next === 'function' ? a.next().value : typeof a.next; });
// the same now and then, where the code knows nothing but usual ones
say('some with an own next', (i) => { const g = fresh(1); if (i > 1500 && i % 50 === 7) g.prototype.next = () => ({ value: 'own', done: false }); return g().next().value; });
say('some with an own next, read', (i) => { const g = fresh(1); if (i > 1500 && i % 50 === 7) g.prototype.next = null; const a = g(), n = a.next; return n && n.call(a).value; });
say('some with an own return', (i) => { const g = fresh(1); if (i > 1500 && i % 50 === 7) g.prototype.return = () => ({ value: 'own' }); return g().return(3).value; });
say('some whose prototype is not below', (i) => { const g = fresh(1); if (i > 1500 && i % 50 === 7) Object.setPrototypeOf(g.prototype, { next: () => ({ value: 'other' }) }); return g().next().value; });
say('some that has next itself', (i) => { const a = fresh(1)(); if (i > 1500 && i % 50 === 7) a.next = () => ({ value: 'itself' }); return a.next().value; });
say('some in a loop', (i) => { const g = fresh(1); if (i > 1500 && i % 50 === 7) g.prototype.next = () => ({ value: 'own', done: true }); let n = 0; for (const x of g()) n += 1 + (x === undefined); return n; });
// several kinds at one place
{ const l = [() => fresh(1)(), () => [1].values(), () => new Map([[1, 1]]).keys(), () => ({ next: () => ({ value: 1, done: false }) }), () => new Set([1]).values()];
  for (const n of [1, 2, 3, 5]) say(`${n} kinds`, (i) => { const a = l[i % n](); return text(a.next()); }); }
// what is above all of them changes while the code is hot
for (const key of ['next', 'return', Symbol.iterator]) {
  const old = Object.getOwnPropertyDescriptor(GP, key), run = (i) => { const a = fresh(1)(); return key === 'next' ? a.next().value : key === 'return' ? a.return(4).value : [...(function* () { yield 1; yield 2; })()]; }, steps = [tally(run)];
  if (old) { GP[key] = function (...x) { const r = old.value.apply(this, x); return { value: `changed ${r.value}`, done: r.done }; }; steps.push(tally(run, 200)); Object.defineProperty(GP, key, old); steps.push(tally(run)); delete GP[key]; steps.push(tally(run, 200)); Object.defineProperty(GP, key, old); steps.push(tally(run, 200)); }
  else { let n = 0; GP[key] = function () { n++; return [7, 8].values(); }; steps.push(tally(run, 200), n); delete GP[key]; steps.push(tally(run, 200)); }
  out.push(`${String(key)} changed: ${steps.join(' // ')}`);
}
// the helpers that compilers write
const awaiter = (thisArg, _arguments, P, generator) => { function adopt(value) { return value instanceof P ? value : new P((resolve) => { resolve(value); }); } return new (P || (P = Promise))((resolve, reject) => { function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } } function rejected(value) { try { step(generator['throw'](value)); } catch (e) { reject(e); } } function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); } step((generator = generator.apply(thisArg, _arguments || [])).next()); }); };
const esbuilt = (__this, __arguments, generator) => new Promise((resolve, reject) => { var fulfilled = (value) => { try { step(generator.next(value)); } catch (e) { reject(e); } }, rejected = (value) => { try { step(generator.throw(value)); } catch (e) { reject(e); } }, step = (x) => x.done ? resolve(x.value) : Promise.resolve(x.value).then(fulfilled, rejected); step((generator = generator.apply(__this, __arguments)).next()); });
function one(x) { return awaiter(this, void 0, void 0, function* () { if (x % 500 === 499) throw new Error(`bad ${x % 500}`); return yield Promise.resolve(x & 3); }); }
function two(x) { return awaiter(this, arguments, void 0, function* (y, z = 3) { try { return (yield one(y)) + z + (yield 1); } catch (e) { return e.message; } finally { yield null; } }); }
const three = (x) => esbuilt(null, [x], function* (y) { const all = yield Promise.all([two(y), one(y & 7)]); return all.join('+'); });
(async () => {
  for (const [name, f] of Object.entries({ one, two, three })) { const seen = new Map(); for (let i = 0; i < 2000; i++) { let r; try { r = await f(i); } catch (e) { r = e.message; } seen.set(String(r), (seen.get(String(r)) || 0) + 1); } out.push(`${name}: ${[...seen].map(([k, v]) => `${k} x${v}`).join(' | ')}`); }
  const order = []; await Promise.all([three(1).then(() => order.push('a')), one(1).then(() => order.push('b')), two(1).then(() => order.push('c')), Promise.resolve().then(() => order.push('d'))]); out.push(order.join());
  // many that wait at once
  const all = await Promise.all(Array.from({ length: 3000 }, (_, i) => two(i * 4))); out.push(new Set(all).size + ' ' + all.length);
  console.log(out.join('\n'));
})();
