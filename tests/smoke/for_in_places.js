// `for…in` in hot code: what a loop goes over, its names and its place among them have to survive changes of the object, exits from machine code at any place, and waiting.
'use strict';
const out = [], log = (...a) => out.push(a.join(' '));
const names = (o) => { let s = ''; for (const k in o) s += k + ' '; return s; };
const sum = (o) => { let s = 0; for (const k in o) s += o[k]; return s; };
const P = { above: 1 }, kinds = () => [{}, { a: 1 }, { a: 1, b: 2, c: 3 }, { b: 2, a: 1 }, { 5: 1, x: 2, 1: 3 }, Object.create({ p: 1, q: 2 }, { own: { value: 1, enumerable: true }, hid: { value: 2 }, p: { value: 3 } }),
  Object.create(null, { z: { value: 1, enumerable: true } }), [7, 8, , 9], Object.assign([1, 2], { more: 1 }), new Uint8Array(3), 'text', 12, true, null, undefined, () => 1, new (class A { x = 1; y = 2; })(), new (class B { constructor() { this.m = 1; } get g() { return 1; } })(),
  Object.create(P), Object.defineProperty({ a: 1, b: 2 }, 'a', { enumerable: false }), Object.freeze({ f: 1, g: 2 }), new String('ab'), new Proxy({ r: 1, s: 2 }, {}), new Proxy({ r: 1, s: 2 }, { ownKeys: () => ['s', 'r', 'none'], getOwnPropertyDescriptor: (t, k) => (k === 'none' ? undefined : Reflect.getOwnPropertyDescriptor(t, k)) }),
  Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`n${i}`, i]))];
const first = kinds().map(names).join('|'); log(first.length, first.slice(0, 260));
// one kind at a time and then all of them mixed
for (const o of kinds()) for (let i = 0; i < 400; i++) names(o);
for (let i = 0; i < 200; i++) if (kinds().map(names).join('|') !== first) { log('differs in round', i); break; }

// The object changes while the loop goes over it, in round `at`.
const changes = {
  deleted: (o) => { delete o.c; }, 'deleted and back': (o) => { const v = o.c; delete o.c; o.c = v; }, added: (o) => { o.more = 1; }, hidden: (o) => { Object.defineProperty(o, 'd', { enumerable: false }); }, 'first away': (o) => { delete o.a; },
  'all away': (o) => { for (const k of Object.keys(o)) delete o[k]; }, 'new prototype': (o) => { Object.setPrototypeOf(o, { c: 9, later: 1 }); delete o.c; }, 'above it': (o) => { Object.getPrototypeOf(o).up1 = 0; delete Object.getPrototypeOf(o).up2; }, frozen: (o) => { Object.freeze(o); },
  getter: (o) => { Object.defineProperty(o, 'c', { get() { return 'got'; }, enumerable: true, configurable: true }); }, 'same names elsewhere': (o) => { for (const k in o) if (k === 'b') delete o.b; }, index: (o) => { o[3] = 1; },
};
const walk = (o, at, change) => { let s = '', i = 0; for (const k in o) { if (i++ === at) change(o); s += `${k}=${o[k]} `; } return s; };
const make = { plain: () => ({ a: 1, b: 2, c: 3, d: 4 }), below: () => Object.assign(Object.create({ up1: 1, up2: 2, c: 0 }), { a: 1, b: 2, c: 3, d: 4 }), array: () => Object.assign([1, 2, 3], { a: 1, b: 2, c: 3, d: 4 }), dictionary: () => { const o = { a: 1, b: 2, c: 3, d: 4, e: 5 }; delete o.e; for (let i = 0; i < 40; i++) o[`x${i}`] = 1; for (let i = 0; i < 40; i++) delete o[`x${i}`]; return o; } };
const changed = () => { const l = []; for (const m of Object.keys(make)) for (const c of Object.keys(changes)) for (const at of [0, 1, 2, 3]) { l.push(`${m} ${c} ${at}: ${walk(make[m](), at, changes[c])}`); delete Object.prototype.up1; delete Array.prototype.up1; } return l; };
const cold = changed(); for (const l of cold) log(l);
for (let i = 0; i < 3000; i++) walk(make.plain(), 9, null);
for (let i = 0; i < 60; i++) { const l = changed(); for (let k = 0; k < l.length; k++) if (l[k] !== cold[k]) { log('differs when hot:', l[k]); i = 99; break; } }

// Machine code is left at each kind of place in the loop: a value of another type, a throw, a call that is new, a property that is not there.
const exits = (o, v, f) => {
  let s = 0, t = '';
  for (const k in o) {
    s += v[k]; if (k === 'b') s = f(s);
    try { if (o[k] === 4) throw k; t += k; } catch (e) { t += `!${e}`; } finally { t += '.'; }
    for (const q in v) { if (q === 'c') continue; if (q === k) break; t += q; }
  }
  return `${s} ${t}`;
};
const usual = [{ a: 1, b: 2, c: 3 }, { a: 1, b: 2, c: 3 }, (x) => x + 1];
for (let i = 0; i < 4000; i++) exits(...usual);
const odd = [[{ a: 1, b: 2, c: 3 }, { a: 1.5, b: 2, c: 3 }, (x) => x + 1], [{ a: 1, b: 2, c: 3 }, { a: 1, b: 'two', c: 3 }, (x) => x + 1], [{ a: 1, b: 4, c: 3 }, { c: 1, b: 2, a: 3 }, (x) => `${x}t`], [{ b: 1 }, { a: 1n, b: 2n }, () => 2147483647], [{ a: 4, d: 4 }, { a: 1 }, null], [[1, 4], [3, 4], () => 0], ['ab', { a: 1 }, null], [null, {}, null]];
const tried = (o) => { try { return exits(...o); } catch (e) { return e.message; } };
for (let r = 0; r < 300; r++) for (const o of odd) { const t = tried(o); if (r === 0 || r === 299) log(t); }
const leaves = (o, how) => { let n = 0; outer: for (const a in o) { for (const b in o) { n++; if (how === 1 && b === 'b') continue outer; if (how === 2 && a === 'b') break outer; if (how === 3 && a === b) break; if (how === 4 && a === 'c') return `returned ${n}`; if (how === 5 && a === 'b') throw new Error(`thrown ${n}`); } } return n; };
const caught = (o, how) => { try { return leaves(o, how); } catch (e) { return e.message; } };
for (let i = 0; i < 2000; i++) for (let how = 0; how < 6; how++) caught({ a: 1, b: 2, c: 3 }, how);
log([0, 1, 2, 3, 4, 5].map((how) => caught({ a: 1, b: 2, c: 3 }, how)).join());

// A part of its caller, with values of that on the stack, and loops in loops over the same object.
const inner = (o) => { let s = 0; for (const k in o) { if (o[k] === 'x') return [k]; s += o[k]; } return s; };
const caller = (o, u) => [1, 'two', inner(o), inner(u), `${inner(o)}-${inner(u)}`, inner({ a: 5, b: 6 })];
for (let i = 0; i < 4000; i++) caller({ a: 1, b: 2 }, { q: 1 });
log(JSON.stringify([caller({ a: 1, b: 2 }, { q: 1 }), caller({ a: 1, b: 'x' }, { q: 1, r: 'x' }), caller([1, 2], null), caller({ b: 1.5 }, Object.create({ up: 1 }))]));
const pairs = (o) => { let n = 0; for (const a in o) for (const b in o) for (const c in o) n += a === b ? 1 : b === c ? 10 : 100; return n; };
for (let i = 0; i < 1000; i++) pairs({ a: 1, b: 2, c: 3 }); log(pairs({ a: 1, b: 2, c: 3 }), pairs([1, 2]), pairs({}));

// Loops that wait, each in another round, while other loops go on and the objects change; nothing else holds what they go over.
function* keys(o, change) { let i = 0; for (const k in o) { const got = yield k; if (got) change(o); i++; } return i; }
const many = (n) => { const l = []; for (let i = 0; i < n; i++) l.push(keys({ [`k${i % 7}`]: 1, b: 2, c: 3, d: 4 }, (o) => { delete o.c; })); let s = ''; for (let r = 0; r < 6; r++) for (let i = 0; i < n; i++) { const x = l[i].next(i % 5 === r); if (i < 9) s += x.done ? `(${x.value})` : x.value; } return s; };
const waits = many(40); log(waits); for (let i = 0; i < 300; i++) if (many(40) !== waits) { log('generators differ', i); break; }
{ const g = keys({ a: 1, b: 2 }); g.next(); log(JSON.stringify(g.return('early')), JSON.stringify(g.next())); const h = keys({ a: 1, b: 2 }); h.next(); try { h.throw(new Error('in')); } catch (e) { log(e.message); } }
const later = async (o) => { let s = ''; for (const k in o) { s += k; await null; for (const q in o) s += q; if (k === 'a') o.z = 1; if (k === 'b') delete o.c; } return s; };

// Much is allocated in the loop, so that the collector comes in each place of it, and the list of names belongs to no table any more.
const heavy = (o) => { let l = []; for (const k in o) { for (let i = 0; i < 40; i++) l = [l.length, { k, i }, `${k}${i}`]; l.push(names({ [k]: 1, [`${k}x`]: 2 })); } return l.join(); };
let h0 = heavy({ a: 1, b: 2, c: 3 }); for (let i = 0; i < 2000; i++) if (heavy({ a: 1, b: 2, c: 3 }) !== h0) { log('heavy differs', i); break; }
log(h0);
// any target, and strings of names that are used as keys
const t = {}, list = []; for (t.at in { a: 1, b: 2 }) list.push(t.at); for (list[list.length] in { c: 1, d: 2 }); var v; for (v in { e: 1 }); log(JSON.stringify(list), v);
(async () => { const r = []; for (let i = 0; i < 300; i++) r.push(later({ a: 1, b: 2, c: 3 })); const all = await Promise.all(r); log(all[0], all.every((x) => x === all[0])); console.log(out.join('\n')); })();
