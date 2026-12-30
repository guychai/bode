// Traps of proxies that machine code calls, and proxies without a trap, with all that a program may change around them. Each line of proxy_traps.txt is what Node 26 says for one of
// these ways. To see it: `node proxy_traps.js WAY`, and to make the file anew: `node proxy_traps.js --all`.
const assert = require('node:assert');
const lines = [], only = process.argv[2] === '--all' ? undefined : process.argv[2];
const show = (v) => (typeof v === 'symbol' || typeof v === 'function' ? String(v).slice(0, 30) : Object.is(v, -0) ? '-0' : typeof v === 'string' ? JSON.stringify(v) : typeof v === 'object' && v !== null ? (Array.isArray(v) ? `[${v.map(show)}]` : `{${Object.keys(v).map((k) => `${k}:${show(v[k])}`)}}`) : String(v));
/** What `f(i)` gives in 600 rounds, each answer once, with the round where it begins. */
const way = (name, f, n = 600) => {
  if (only && only !== name) return;
  let last, text = `${name}:`;
  for (let i = 0; i < n; i++) {
    let r;
    try { r = show(f(i)); } catch (e) { r = e instanceof Error ? `${e.name} ${e.message}` : `thrown ${show(e)}`; }
    if (r !== last) text += ` ${i}=${r}`;
    last = r;
  }
  lines.push(text.length > 700 ? `${text.slice(0, 700)}… ${text.length} ${require('node:crypto').createHash('sha256').update(text).digest('hex').slice(0, 12)}` : text);
};
const strict = { set(p, v) { 'use strict'; return p.a = v; }, setKey(p, k, v) { 'use strict'; return p[k] = v; } };
const S = Symbol('s');

// ---- traps, and what they get
for (const [name, h] of Object.entries({ arrow: { get: (t, k, r) => [k, r === p1(), t.a] }, plain: { get(t, k, r) { return [k, this === h1(), arguments.length]; } }, reflect: { get(t, k, r) { return Reflect.get(t, k, r); } }, inherited: new (class { get(t, k) { return t[k]; } })() })) {
  const p = new Proxy({ a: 1, get up() { return this === p; } }, h);
  globalThis.p1 = () => p; globalThis.h1 = () => h;
  way(`get-${name}`, () => [p.a, p['a'], p.none, p.up]);
  way(`get-${name}-keys`, (i) => p[[0, -0, 1.5, 'a', S, '7', 1e21, -1, null, undefined, true, 2n][i % 12]], 24);
}
let texts = 0;
{ const p = new Proxy({ a: 1 }, { get get() { texts += 1000; return (t, k) => [k, texts]; } }), key = { toString() { texts++; return 'a'; } }; way('key-object', () => { texts = 0; return p[key]; }); }
{ const p = new Proxy({ a: 1 }, { get: (t, k) => t[k] }), key = { toString() { throw new Error('no text'); } }; way('key-throws', (i) => p[i > 300 ? key : 'a']); }
{ const p = new Proxy({ a: 1 }, { get: (t, k) => typeof k }); way('key-kinds', (i) => [p[i], p[i + 0.5], p[S], p.x]); }

// ---- the trap changes, or what is above the handler
{ const h = { get: () => 1 }, p = new Proxy({ a: 0 }, h); way('trap-replaced', (i) => { if (i === 200) h.get = () => 2; if (i === 300) h.get = undefined; if (i === 400) h.get = null; if (i === 450) h.get = (t, k) => k; if (i === 500) h.get = 5; if (i === 550) delete h.get; return p.a; }); }
{ const h = {}, p = new Proxy({ a: 0 }, h); way('trap-above', (i) => { if (i === 200) Object.prototype.get = () => 'above'; if (i === 300) delete Object.prototype.get; if (i === 400) Object.setPrototypeOf(h, { get: () => 'other' }); if (i === 500) Object.setPrototypeOf(h, null); return p.a; }); delete Object.prototype.get; }
{ class H { get() { return 1; } } const p = new Proxy({ a: 0 }, new H()); way('trap-class', (i) => { if (i === 200) H.prototype.get = () => 2; if (i === 400) delete H.prototype.get; return p.a; }); }
{ const h = {}, p = new Proxy({ a: 0 }, h); way('trap-getter', (i) => { if (i === 300) Object.defineProperty(h, 'get', { get() { return (t, k) => k; } }); return p.a; }); }
{ const h = { get(t, k) { h.get = () => 'second'; return 'first'; } }, first = h.get, p = new Proxy({}, h); way('trap-replaces-itself', () => { h.get = first; return [p.a, p.a]; }); }
{ let asked = 0; const h = new Proxy({ get: (t, k) => k }, { get(t, k) { asked++; return t[k]; } }), p = new Proxy({}, h); way('handler-is-proxy', () => { asked = 0; return [p.a, p.b, asked]; }); }

// ---- the trap changes the target, or throws, or revokes
const makers = {
  stays: (t, k) => Object.defineProperty(t, k, { value: 1, writable: false, configurable: false }), frozen: (t) => Object.freeze(t), closed: (t) => Object.preventExtensions(t),
  mute: (t, k) => Object.defineProperty(t, k, { set() {}, configurable: false }), fixed: (t, k) => Object.defineProperty(t, k, { get() {}, configurable: false }), sealed: (t) => Object.seal(t),
};
for (const [name, change] of Object.entries(makers)) for (const made of ['before', 'within']) for (const at of ['a', 'b', S]) {
  const run = (kind, use) => way(`${name}-${made}-${String(at)}-${kind}`, (i) => {
    const t = { a: 1, [S]: 2 }, odd = i > 300;
    if (odd && made === 'before') change(t, at);
    const within = () => { if (odd && made === 'within') change(t, at); };
    return use(new Proxy(t, { get(x, k) { within(); return 'other'; }, set() { within(); return true; }, has() { within(); return false; } }));
  });
  run('get', (p) => p[at]); run('set', (p) => p[at] = 'new'); run('has', (p) => at in p);
}
way('get-same', () => new Proxy(Object.freeze({ a: NaN, b: 0 }), { get: (t, k) => (k === 'a' ? NaN : -0) }).a);
way('get-zero', () => new Proxy(Object.freeze({ a: NaN, b: 0 }), { get: (t, k) => (k === 'a' ? NaN : -0) }).b);
{ const p = new Proxy({ a: 1 }, { get(t, k) { if (k === 'x') throw new TypeError('of the trap'); return t[k]; } }); way('trap-throws', (i) => p[i % 100 === 99 ? 'x' : 'a'], 200); }
way('revoked-within', (i) => { const { proxy, revoke } = Proxy.revocable({ a: 1 }, { get(t, k) { if (i > 300) revoke(); return t[k]; } }); return [proxy.a, i > 300 ? (() => { try { return proxy.a; } catch (e) { return e.message; } })() : 0]; });
{ const { proxy, revoke } = Proxy.revocable({ a: 1 }, {}); way('revoked', (i) => { if (i === 300) revoke(); return i & 1 ? proxy.a : 'a' in proxy; }, 310); way('revoked-set', () => { proxy.a = 1; }, 60); }

// ---- set
for (const v of [true, 1, 'x', {}, false, 0, '', undefined, null, NaN]) {
  const p = new Proxy({ a: 1 }, { set: () => v });
  way(`set-${show(v)}`, () => (p.a = 5)); way(`set-${show(v)}-strict`, () => strict.set(p, 5)); way(`set-${show(v)}-key`, (i) => strict.setKey(p, i & 7, i), 9);
}
{ let got; const p = new Proxy({}, { set(t, k, v, r) { got = [k, v, r === p, r === below, arguments.length]; return true; } }), below = Object.create(p); class Below { constructor(o) { return o; } } class Sub extends Below { a = 1; put(v) { super.b = v; } }
  way('set-receiver', () => { p.a = 1; return got; }); way('set-below', () => { below.a = 2; return got; }); way('set-reflect', () => { Reflect.set(p, 'x', 3, below); return got; });
  const child = { __proto__: p, put(v) { super.b = v; } }; way('set-super', () => { child.put(4); return got; }); way('get-super', () => ({ __proto__: new Proxy({}, { get: (t, k, r) => typeof r.own }), own: 1, read() { return super.x; } }).read()); }
{ const kinds = { missing: () => ({}), there: () => ({ a: 1 }), readonly: () => Object.defineProperty({}, 'a', { value: 1, configurable: true }), closed: () => Object.preventExtensions({}), above: () => Object.create(Object.freeze({ a: 1 })), setter: () => ({ set a(v) { this.b = [v, this === last]; }, b: 0 }), settersAbove: () => Object.create({ set a(v) { this.b = [v, this === last]; } }), list: () => [1, 2, 3], bytes: () => new Uint8Array(2), func: () => function () {}, text: () => new String('ab') };
  var last;
  for (const [name, make] of Object.entries(kinds)) for (const [hn, h] of Object.entries({ none: {}, define: { defineProperty(t, k, d) { t.seen = Object.keys(d).join('-'); return Reflect.defineProperty(t, k, d); } }, reflect: { set: (t, k, v, r) => Reflect.set(t, k, v, r) } })) {
    way(`through-${name}-${hn}`, (i) => { const t = make(); last = new Proxy(t, h); strict.set(last, i & 1); return [t.a, t.b, t.seen]; }, 60);
    way(`through-${name}-${hn}-keys`, (i) => { const t = make(); last = new Proxy(t, h); strict.setKey(last, i & 3, 9); return [Object.keys(t).length, t[0], t[3], t.length]; }, 60);
    way(`through-${name}-${hn}-length`, (i) => { const t = make(); last = new Proxy(t, h); strict.setKey(last, 'length', 1); return [t.length, t[1]]; }, 60);
  } }
{ const t = { a: 1 }, h = {}, p = new Proxy(t, h); way('through-changes', (i) => { if (i === 200) Object.defineProperty(t, 'a', { get() { return this === p; }, set(v) { this.c = v; }, configurable: true }); if (i === 400) h.defineProperty = (x, k, d) => { x[`d-${k}`] = 1; return Reflect.defineProperty(x, k, d); }; p.a = 3; return [p.a, t.c, Object.keys(t)]; }); }
{ const t = {}, p = new Proxy(t, {}); way('through-grows', (i) => { p[`k${i % 90}`] = i; p.n = (p.n ?? 0) + 1; return i % 100 ? 0 : [Object.keys(t).length, p.n, p.k3]; }); }

// ---- what is behind a proxy without traps
{ const a = [1, 2, 3], p = new Proxy(a, {}); way('list', (i) => { if (i % 50 === 0) p.push(i); let n = 0; for (let j = 0; j < p.length; j++) n += p[j]; return i % 50 ? 0 : [n, p.length, 2 in p, 99 in p, p.at(-1), p.includes(3), [...p].length, Array.isArray(p)]; }); }
{ class A { #x = 1; y = 2; get z() { return this === p; } m() { return this === p; } static has(o) { return #x in o; } read() { return this.#x; } } const p = new Proxy(new A(), {}); way('class', () => [p.y, p.z, p.m(), A.has(p)]); way('private', () => p.read()); }
{ const p = new Proxy(function f(a, b) { return [this === undefined, a, b, new.target !== undefined]; }, {}); way('function', () => [p.length, p.name, 'prototype' in p, p(1, 2), typeof new p()]); }
{ const p = new Proxy(new Map([[1, 2]]), { get(t, k) { const v = t[k]; return typeof v === 'function' ? v.bind(t) : Reflect.get(t, k); } }); way('map', () => [p.size, p.get(1), p.has(1)]); }
{ const inner = new Proxy({ a: 1 }, { get: (t, k, r) => [k, r === outer] }), outer = new Proxy(inner, {}), three = new Proxy(new Proxy(outer, {}), { has: (t, k) => k in t }); way('proxies', () => [outer.a, three.b, 'a' in three, 'z' in three]); way('proxies-set', () => { three.q = 1; return Object.keys(three).join(); }); }
{ const p = new Proxy({ a: 1 }, { get: (t, k) => (k === Symbol.unscopables ? undefined : k), has: (t, k) => k === 'word' }); way('with', () => { with (p) { return word; } }); }
{ const deep = Array.from({ length: 4 }).reduce((t) => new Proxy(t, {}), { a: 1 }); way('nested', () => { deep.b = 2; return [deep.a, deep.b, 'a' in deep]; }); }
way('many-shapes', (i) => { const o = { [`k${i % 40}`]: i, a: i }, p = new Proxy(o, { get: (t, k) => t[k], set: (t, k, v) => (t[k] = v, true), has: (t, k) => k in t }); p.b = 1; return [p.a === i, p.b, `k${i % 40}` in p, 'zz' in p]; });
way('many-kinds', (i) => { const p = [{ a: 1 }, new Proxy({ a: 2 }, {}), new Proxy({ a: 3 }, { get: (t, k) => t[k] }), 'text', new Proxy([4], {}), Object.create(new Proxy({ a: 5 }, {}))][i % 6]; return p.a; }, 60);

// ---- around it
{ const p = new Proxy({ a: 1 }, { get: (t, k) => t[k] }), g = function* () { let n = 0; while (true) n += (yield p.a + n) + p.a; }(); g.next(); way('yield', () => (g.next(1), p.a)); }
{ let depth = 0; const p = new Proxy({}, { get(t, k) { depth++; return p.x; } }); way('endless', () => { depth = 0; try { p.x; } catch (e) { return [e.name, e.message, depth > 500]; } }, 30); }
{ let p = {}; p = new Proxy(p, { get: (t, k, r) => r.x, has: (t, k) => k in p, set: (t, k, v, r) => { r[k] = v; return true; } }); way('endless-more', (i) => { try { i % 3 === 0 ? p.x : i % 3 === 1 ? 'x' in p : (p.x = 1); } catch (e) { return e.name; } }, 30); }
{ const at = (e) => e.stack.split('\n').slice(0, 4).map((l) => l.replace(/\(?\/.*\//, '(').trim()).join(' | ');
  const p = new Proxy({}, { get(t, k) { if (k === 'x') throw new Error('here'); return at(new Error(k)); }, set() { return false; } });
  way('stack', () => p.word); way('stack-thrown', () => { try { p.x; } catch (e) { return at(e); } }); way('stack-strict', () => { try { strict.set(p, 1); } catch (e) { return at(e); } });
  const f = new Proxy(Object.freeze({ a: 1 }), { get: () => 2 }); way('stack-invariant', () => { try { f.a; } catch (e) { return at(e); } }); }
{ const f = function (t, k) { return [f.caller === null || typeof f.caller, f.arguments === null || typeof f.arguments]; }; const p = new Proxy({}, { get: f }); way('caller', () => p.a); }
{ let sum = 0; const p = new Proxy({ a: 1 }, { get(t, k) { const all = []; for (let i = 0; i < 20; i++) all.push({ i, k: `${k}${i}` }); return { made: all.length, k: `${k}!` }; }, set(t, k, v) { t[k] = { v, more: [k] }; return `${k}` + v; } });
  way('garbage', (i) => { p[`n${i % 5}`] = { i }; const r = p[`r${i % 9}`]; sum += r.made; return r.k.length + r.made; }, 3000); }

// proxies made where the code is hot, of targets of all kinds
{ class C { x = 5; } const make = (t, h) => new Proxy(t, h), tell = (p) => [typeof p, Array.isArray(p), Object.prototype.toString.call(p), p.x, Object.getPrototypeOf(p) === null];
  const kinds = { plain: () => ({ x: 1 }), array: () => [1, 2], fn: () => function () { return 7; }, cls: () => class { static x = 3; }, map: () => new Map([[1, 2]]), made: () => new C(), proxy: () => new Proxy({ x: 9 }, {}), date: () => new Date(0), none: () => Object.create(null), callable: () => new Proxy(() => 8, {}) };
  for (const [name, kind] of Object.entries(kinds)) { way(`make-${name}`, () => tell(make(kind(), {}))); way(`make-here-${name}`, () => { const t = kind(); return tell(new Proxy(t, { get: (o, k, r) => (k === 'x' ? 'trap' : Reflect.get(o, k, o)) })); }); }
  const all = Object.values(kinds); way('make-mixed', (i) => { const p = make(all[i % all.length](), {}); return [typeof p, i % all.length === 2 ? p() : 0]; });
  way('make-literal', (i) => { const p = new Proxy({ a: i & 1 }, { get(t, k) { return t[k] + 1; } }); return p.a + p.a; });
  way('make-array', (i) => { const p = new Proxy([i & 1, 2, 3], {}); p.push(4); return [p.length, p[0], p[3], p.map((x) => x + 1)]; });
  way('make-wrong', (i) => make(i & 1 ? 1 : {}, i & 2 ? {} : null)); way('make-uncalled', () => Proxy({}, {})); way('make-more', () => new Proxy({ x: 2 }, {}, 5).x); way('make-less', () => new Proxy({}));
  class D extends Proxy.revocable({}, {}).proxy.constructor { constructor(t) { super(); return new Proxy(this, { get: (o, k) => (k === 'me' ? o === t : o[k]) }); } v = 4; } way('make-from-constructor', () => { const d = new D(1); return [d.v, d.me]; }); }

// Reflect.set with all kinds of receivers
{ const set = (o, k, v, r) => { 'use strict'; return Reflect.set(o, k, v, r); }, set3 = (o, k, v) => Reflect.set(o, k, v);
  const targets = { plain: () => ({ a: 1 }), empty: () => ({}), frozen: () => Object.freeze({ a: 1 }), closed: () => Object.preventExtensions({ b: 1 }), fixed: () => Object.defineProperty({}, 'a', { value: 1 }), setter: () => ({ set a(v) { this.b = v; } }), under: () => Object.create({ a: 1 }), underFixed: () => Object.create(Object.freeze({ a: 1 })), array: () => [1, 2], typed: () => new Uint8Array(2) };
  const handlers = { none: () => ({}), define: () => ({ defineProperty(t, k, d) { t.seen = Object.keys(d).join('-'); return Reflect.defineProperty(t, k, d); } }), own: () => ({ getOwnPropertyDescriptor: () => undefined }), under: () => Object.create({ defineProperty: () => false }) };
  const show = (o) => JSON.stringify(Object.getOwnPropertyDescriptors(o)).length + JSON.stringify(o);
  for (const [name, make] of Object.entries(targets)) {
    const k = name === 'array' || name === 'typed' ? 1 : 'a';
    way(`set3-${name}`, (i) => { const o = make(); return [set3(o, k, i & 3), show(o)]; }); way(`set-same-${name}`, (i) => { const o = make(); return [set(o, k, i & 3, o), show(o)]; });
    way(`set-other-${name}`, (i) => { const o = make(), r = { c: 1 }; return [set(o, k, i & 3, r), show(o), show(r)]; }); way(`set-primitive-${name}`, () => set(make(), k, 1, 5));
    for (const [hn, h] of Object.entries(handlers)) way(`set-${name}-${hn}`, (i) => { const o = make(), p = new Proxy(o, h()); return [set(o, k, i & 3, p), show(o)]; });
  }
  way('set-revoked', () => { const o = { a: 1 }, { proxy, revoke } = Proxy.revocable(o, {}); revoke(); return set(o, 'a', 2, proxy); }); way('set-proxy-of-other', () => { const o = { a: 1 }, x = { a: 5 }; return [set(o, 'a', 2, new Proxy(x, {})), o.a, x.a]; });
  const o = { a: 1 }, h = { set: (t, k, v, r) => Reflect.set(t, k, v, r) }, p = new Proxy(o, h); way('set-late-define', (i) => { if (i === 400) h.defineProperty = (t, k, d) => Reflect.defineProperty(t, k, { value: d.value + 1 }); p.a = i & 7; return o.a - (i & 7); });
  const list = [], q = new Proxy(list, { get: (t, k, r) => Reflect.get(t, k, r), set: (t, k, v, r) => Reflect.set(t, k, v, r) }); way('set-list', (i) => { q[i % 50] = i & 3; q.push(1); q.length = Math.min(q.length, 60); return [q.length === list.length, q[i % 50] === (i & 3)]; }); }

// Reflect.get that finds a getter, on receivers of all kinds
{ class A { constructor(v) { this.v = v; } get x() { return this === undefined ? 'none' : typeof this === 'object' ? [this.v, this instanceof A] : typeof this; } get deep() { return Reflect.get(this, 'x', this); } get bad() { throw new Error(`bad ${this.v}`); } set only(v) {} }
  const sloppy = { get x() { return typeof this; } }, a = new A(1), under = Object.create(a, { v: { value: 2 } }), list = Object.defineProperty([1, 2], 1, { get() { return this.length; } }), key = ['x', 'v', 'deep', 'only', 'none'];
  way('getter-same', () => Reflect.get(a, 'x', a)); way('getter-two', () => Reflect.get(a, 'x')); way('getter-other', (i) => Reflect.get(a, 'x', { v: i & 3 })); way('getter-under', () => Reflect.get(under, 'x', under)); way('getter-deep', () => Reflect.get(a, 'deep', { v: 9, x: 5 })); way('getter-throws', () => Reflect.get(a, 'bad', { v: 3 }));
  way('getter-receivers', (i) => Reflect.get(a, 'x', [5, 'text', null, undefined, a, true, S][i % 7])); way('getter-sloppy', (i) => Reflect.get(sloppy, 'x', [5, 'text', null, undefined, a, true, S][i % 7])); way('getter-keys', (i) => Reflect.get(a, key[i % 5], under)); way('getter-list', (i) => [Reflect.get(list, i & 1), Reflect.get(list, `${i & 1}`, [1])]);
  way('getter-applied', () => [Reflect.get.call(null, a, 'x', under), Reflect.get.apply(null, [a, 'x', under]), Reflect.get(...[a, 'x', under])]); way('getter-more', () => Reflect.get(a, 'x', under, 1, 2)); way('getter-late', (i) => { if (i === 300) Object.defineProperty(A.prototype, 'x', { get() { return 'new'; }, configurable: true }); return Reflect.get(a, 'x', a); });
  const h = { get(t, k, r) { return Reflect.get(t, k, r); } }, p = new Proxy(new (class { v = 1; get twice() { return this.v * 2; } })(), h); way('getter-behind', () => [p.twice, p.v]); way('getter-behind-none', () => new Proxy(a, {}).deep); }

// which trap refused, also if the handler looks different afterwards
{ const put = (p, v) => { 'use strict'; p.a = v; }, drop = (p) => { 'use strict'; delete p.a; };
  way('refused-gone', () => { const h = { set() { delete h.set; return ''; } }; put(new Proxy({ a: 1 }, h), 1); }); way('refused-define', () => put(new Proxy({ a: 1 }, { defineProperty: () => false }), 1)); way('refused-null', () => put(new Proxy({ a: 1 }, Object.create({ set: () => true, defineProperty: () => false }, { set: { value: null } })), 1));
  way('refused-frozen', () => put(new Proxy(Object.freeze({ a: 1 }), new Proxy({}, { has: () => true })), 1)); way('refused-below', () => put(Object.create(new Proxy({ a: 1 }, { set: () => 0 })), 1)); way('refused-two', () => put(new Proxy(new Proxy({ a: 1 }, { set: () => 0 }), {}), 1)); way('refused-closed', () => put(new Proxy(Object.preventExtensions({}), {}), 1));
  way('refused-delete', () => { const h = { deleteProperty() { delete h.deleteProperty; return 0; } }; drop(new Proxy({ a: 1 }, h)); }); way('refused-delete-sealed', () => drop(new Proxy(Object.seal({ a: 1 }), {}))); way('refused-prevent', () => { const h = { preventExtensions() { delete h.preventExtensions; return 0; } }; Object.preventExtensions(new Proxy({}, h)); });
  way('refused-defined', () => { const h = { defineProperty() { delete h.defineProperty; return 0; } }; Object.defineProperty(new Proxy({}, h), 'a', {}); }); way('refused-defined-closed', () => Object.defineProperty(new Proxy(Object.preventExtensions({}), {}), 'a', {})); }

// the length of typed arrays, which its getter tells for the array alone
{ const u = new Uint8Array(4), p = new Proxy(u, {}), q = new Proxy(p, {}), o = { __proto__: u, get l() { return super.length; } }, l = new Proxy([1, 2], {});
  way('typed-length', () => p.length); way('typed-length-two', () => q.length); way('typed-length-keys', (i) => p[['length', 'x', 1][i % 3]], 60); way('typed-length-mixed', (i) => (i & 1 ? p : u).length, 60); way('typed-length-list', (i) => [l, [1], p][i % 3].length, 60);
  way('typed-length-super', () => o.l); way('typed-length-under', () => o.length); way('typed-length-receivers', (i) => Reflect.get(u, 'length', [u, p, new Uint8Array(7), o, 5][i % 5]), 60); way('typed-length-trap', (i) => new Proxy(u, { get: (t, k, r) => Reflect.get(t, k, i & 1 ? t : r) }).length, 60); }

// a trap that is something else once the access is hot, in the handler itself or above it
{ const odd = { object: {}, array: [], regexp: /a/, number: 5, cls: class K {}, native: Math.max, bound: function (...a) { return a.length; }.bind(null), proxy: new Proxy((...a) => a.length, {}), notCalled: new Proxy({}, {}) };
  const uses = { get: { name: (p) => p.x, number: (p) => p[1], key: (p, k) => p[k], reflect: (p) => Reflect.get(p, 'x') }, has: { name: (p) => 'x' in p, number: (p) => 1 in p, key: (p, k) => k in p, reflect: (p) => Reflect.has(p, 'x') },
    set: { name: (p) => { p.x = 1; return 'set'; }, number: (p) => { p[1] = 1; return 'set'; }, key: (p, k) => { 'use strict'; p[k] = 1; return 'set'; }, reflect: (p) => Reflect.set(p, 'x', 1) } };
  for (const [trap, all] of Object.entries(uses)) for (const [use, f] of Object.entries(all)) for (const [name, other] of Object.entries(odd)) for (const above of [false, true]) {
    const h = { [trap]: () => 1 }, p = new Proxy({}, above ? Object.create(h) : h), run = new Function('f', `return (p, k) => f(p, k); // ${trap} ${use} ${name} ${above}`)(eval(`(${f})`));
    way(`not-a-trap-${trap}-${use}-${name}${above ? '-above' : ''}`, (i) => { if (i === 500) h[trap] = other; if (i === 550) h[trap] = () => 1; return run(p, i & 1 ? 'x' : 'y'); });
  } }

// texts of errors about what a proxy is not, and what is assigned past an inherited property
{ const u = new Uint8Array(2), p = new Proxy(u, {}), made = (r) => ({ constructor: { [Symbol.species]: function () { return r; } } }), closed = () => Object.preventExtensions({ __proto__: { a: 0 }, b: 1 });
  const T = Object.getPrototypeOf(Uint8Array.prototype); for (const k of Object.getOwnPropertyNames(T)) { const f = Object.getOwnPropertyDescriptor(T, k).value; if (typeof f === 'function' && k !== 'constructor') way(`not-typed-${k}`, (i) => f.call([p, {}, undefined][i], k === 'with' ? 0 : (x) => x), 3); }
  for (const k of ['map', 'filter', 'slice', 'subarray']) way(`not-typed-made-${k}`, () => Object.assign(new Uint8Array(2), made({}))[k]((x) => x), 2); way('not-typed-from', () => Uint8Array.from.call(Array, [1]), 2); way('not-typed-of', () => Uint8Array.of.call(Object, 1), 2);
  const odd = [5, 'x', {}, S, true, 7n].map((x) => new Proxy({ [Symbol.toPrimitive]: x }, {})); way('not-primitive', (i) => { const o = odd[i]; return `${o}`; }, 6);
  way('closed-set', (i) => { 'use strict'; const o = closed(); (i & 1 ? new Proxy(o, {}) : o).a = 1; }, 4); }

// a trap that is no part of the function that has the access, which is one of another
{ const seen = [], q = new Proxy({ a: 1 }, { set: function () { return Reflect.set(...arguments); }, get: function () { return Reflect.get(...arguments); } }), f = (q) => { 'use strict'; let n = 0; try { q.b = null; } catch (e) { seen.push(e.message); } n += q.a; return n; }, g = (...all) => f(...all); way('not-inlined', () => [g(q), seen.length]); }

(async () => {
  const p = new Proxy({ a: 1 }, { get: (t, k) => (k === 'later' ? Promise.resolve(7) : t[k]) });
  let n = 0;
  for (let i = 0; i < 500; i++) n += await p.later + p.a + (await p.a);
  lines.push(`await: ${n}`);
  const text = `${lines.join('\n')}\n`, file = require('node:path').join(__dirname, 'proxy_traps.txt');
  if (only) { process.stdout.write(text); return; }
  if (process.argv[2] === '--all') { require('node:fs').writeFileSync(file, text); return; }
  const want = require('node:fs').readFileSync(file, 'utf8').split('\n');
  text.split('\n').forEach((l, i) => assert.strictEqual(l, want[i]));
  assert.strictEqual(lines.length + 1, want.length);
})();
