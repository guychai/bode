// Classes written out in a table: what can be seen of the order in which their elements are made, and that no two classes share anything.
const vm = require('node:vm');
const id = new Map(), num = (f) => { if (f === undefined) return '-'; if (!id.has(f)) id.set(f, id.size); return id.get(f); };
const flags = (d) => `${'writable' in d ? +d.writable : '-'}${+d.enumerable}${+d.configurable}`;
const fn = (f) => f === undefined ? '-' : typeof f !== 'function' ? `${typeof f}` : `${f.name}/${f.length}/${'prototype' in f ? 'p' : ''}/${String(f).replace(/\s+/g, ' ').slice(0, 30)}`;
const list = (o) => Reflect.ownKeys(o).map((k) => { const d = Object.getOwnPropertyDescriptor(o, k); return `  ${String(k)} ${'value' in d ? fn(d.value) : `${fn(d.get)} & ${fn(d.set)}`} ${flags(d)}`; });

const s1 = Symbol('one'), s2 = Symbol();
const table = [
  `class { a() {} [say('k1')]() {} b() {} get [say('k2')]() { return 1; } c() {} set [say('k2')](v) {} d() {} }`,
  `class { a() {} static { say('block ' + Reflect.ownKeys(this.prototype) + '|' + Reflect.ownKeys(this)); } b() {} static f = say('field'); c() {} static [say('sk')]() {} d() {} }`,
  `class { a() {} b = say('never'); c() {} static g = say(typeof this.prototype.d); d() {} }`,
  `class { m() { return 1; } m() { return 2; } x() {} m() { return 3; } }`,
  `class { get a() { return 1; } set a(v) {} }`,
  `class { set a(v) {} get a() { return 1; } }`,
  `class { get a() { return 1; } b() {} set a(v) {} }`,
  `class { get a() { return 1; } a() {} set a(v) {} }`,
  `class { get a() { return 1; } get a() { return 2; } set a(v) {} set a(w) {} }`,
  `class { a() {} get a() { return 1; } b() {} }`,
  `class { get a() { return 1; } b() {} get a() { return 2; } c() {} set a(v) {} }`,
  `class { get a() { return 1; } get ['a']() { return 2; } set a(v) {} }`,
  `class { get a() { return 1; } ['a']() { return 2; } set a(v) {} b() {} }`,
  `class { static name() {} static length() {} x() {} }`,
  `class { static get name() { return 'own'; } static get length() { return 7; } x() {} y() {} }`,
  `class { static prototype() {} }`,
  `class { static ['proto' + 'type']() {} a() {} }`,
  `class { static get ['prototype']() {} a() {} }`,
  `class { static 'prototype'() {} }`,
  `class { static [say('proto') + 'type'] = say('value'); static [say('after')]() {} }`,
  `class { get constructor() {} }`,
  `class { ['constructor']() { return 'not it'; } a() {} b() {} }`,
  `class { 'constructor'() { this.made = 1; } a() {} b() {} }`,
  `class { 1() {} a() {} 0() {} b() {} get 2() { return 2; } '01'() {} '1'() {} 1e3() {} 0x10() {} .5() {} 7n() {} set 2(v) {} }`,
  `class { [s1]() {} a() {} get [s2]() { return 1; } set [s2](v) {} b() {} static [s1]() {} [Symbol.iterator]() {} get [Symbol.toStringTag]() { return 'T'; } }`,
  `class extends null { a() {} get b() { return 1; } c() {} }`,
  `class extends null { constructor() { return Object.create(new.target.prototype); } a() { return super.toString; } b() {} }`,
  `class extends (say('heritage'), Array) { a() { return super.length; } get b() { return super.map === Array.prototype.map; } set b(v) { super.length = v; } c() {} }`,
  `class extends (function () { say('called'); }) { a() {} get b() { return 1; } }`,
  `class { #a() { return 1; } b() { return this.#a(); } get #c() { return 2; } d() { return this.#c; } set #c(v) { this.e = v; } f() { this.#c = 4; return this.e; } static #g() { return 5; } static h() { return this.#g(); } static get #i() { return 6; } static j() { return this.#i; } }`,
  `class { #a; b() { return #a in this; } c() {} static k = (o) => #a in o; }`,
  `class { async a() {} *b() {} async *c() {} get d() { return 1; } async get() {} set() {} async() {} get get() { return 1; } set set(v) {} }`,
  `class { get "quoted name"() { return 1; } set "quoted name"(v) {} "x-y"() {} get ''() { return 0; } "\\u{1F600}"() {} get \\u0061b() { return 1; } }`,
  `class { get a() { return super.b; } set a(v) { super.b = v; } b() { return super.b; } static c() { return super.name; } static get d() { return super.call === Function.prototype.call; } }`,
  `class { get __proto__() { return 1; } set __proto__(v) {} hasOwnProperty() {} toString() {} valueOf() {} }`,
  `class { a() {} [(() => { throw new Error('halfway'); })()]() {} b() {} }`,
  `class { a() {} static { throw new Error('in block'); } b() {} }`,
  `class { a() {} static { this.prototype.a = 1; Object.freeze(this.prototype); } b() {} get c() { return 1; } }`,
  `class Named { static a() { return Named.name; } b() { return Named; } c() { try { Named = 1; } catch (e) { return e.message; } } }`,
];
const out = [];
for (const text of table) {
  out.push(text);
  const said = [], say = (x) => { said.push(x); return x; };
  let make; try { make = new Function('say', 's1', 's2', `return (${text});`); } catch (e) { out.push(`  ${e.name}: ${e.message}`); continue; }
  let first;
  for (let round = 0; round < 4; round++) {
    said.length = 0; let lines;
    try {
      const A = make(say, s1, s2), P = A.prototype;
      lines = [`  static (${typeof Object.getPrototypeOf(A)})`, ...list(A), '  prototype', ...list(P)];
      // each class has functions, and so pairs, of its own
      const own = [A, P].flatMap((o) => Reflect.ownKeys(o).filter((k) => k !== 'caller' && k !== 'arguments').flatMap((k) => { const d = Object.getOwnPropertyDescriptor(o, k); return [d.value, d.get, d.set].filter((f) => typeof f === 'function' && f !== A); }));
      for (const f of own) { if (id.has(f)) lines.push(`  SHARED ${f.name}`); num(f); }
      let o; try { o = Reflect.construct(A, []); lines.push(`  made ${Reflect.ownKeys(o).map(String)}`); } catch (e) { lines.push(`  ${e.constructor.name}: ${e.message}`); }
      for (const [t, w] of [[A, 's'], [o, 'i']]) for (const k of t ? Reflect.ownKeys(w === 's' ? A : P) : []) {
        if (['constructor', 'caller', 'arguments', 'prototype'].includes(k)) continue;
        try { const v = t[k]; lines.push(`  ${w} ${String(k)} ${typeof v === 'function' ? (() => { try { const r = v.call(t, { __proto__: null }); return `called ${typeof r === 'object' || typeof r === 'function' ? typeof r : String(r)}`; } catch (e) { return `${e.constructor.name}: ${e.message}`; } })() : String(v)}`); } catch (e) { lines.push(`  ${w} ${String(k)} ${e.constructor.name}: ${e.message}`); }
      }
    } catch (e) { lines = [`  ${e.constructor.name}: ${e.message}`]; }
    lines.push(`  said ${said.map(String).join(' ; ')}`);
    const all = lines.join('\n'); if (round === 0) { first = all; out.push(all); } else if (all !== first) out.push(`  DIFFERENT IN ROUND ${round}\n${all}`);
  }
}

// private accessors by way of a trace, as nothing else tells their names
class Hidden { get #p() { return new Error('g'); } set #p(v) { v.e = new Error('s'); } static get #q() { return new Error('q'); } all() { const o = {}; this.#p = o; return [this.#p, o.e, Hidden.#q].map((e) => e.stack.split('\n')[1].trim().replace(/\(.*/, '')); } }
out.push(new Hidden().all().join(' ; '));

// a change of one class is not seen in another that the same code made, whether before or after
const make = (Base) => class extends Base { get x() { return 1; } set x(v) {} m() { return 1; } get y() { return 1; } z() {} };
const short = (A) => ['x', 'm', 'y'].map((k) => { const d = Object.getOwnPropertyDescriptor(A.prototype, k); return d ? `${k}${flags(d)}${d.get ? 'g' : ''}${d.set ? 's' : ''}` : `no ${k}`; }).join(' ');
const changes = [
  (p) => Object.defineProperty(p, 'x', { enumerable: true }), (p) => Object.defineProperty(p, 'x', { set: undefined }), (p) => Object.defineProperty(p, 'x', { get: undefined, enumerable: true }),
  (p) => Object.defineProperty(p, 'x', { configurable: false }), (p) => { delete p.x; }, (p) => Object.defineProperty(p, 'm', { enumerable: true }), (p) => { p.m = 5; }, (p) => Object.defineProperty(p, 'y', { value: 1 }),
  (p) => Object.freeze(p), (p) => Object.defineProperty(p, 'y', { set() {} }), (p) => Object.setPrototypeOf(p, Array.prototype), (p) => Object.defineProperties(p, { x: { enumerable: true }, m: { enumerable: true }, y: { enumerable: true } }),
];
for (const same of [true, false]) for (const [i, change] of changes.entries()) {
  const Base = class {}, l = Array.from({ length: 6 }, () => make(same ? Base : class {}));
  const o = l.map((A) => new A()); for (const q of o) { q.x; q.m(); }
  change(l[2].prototype); const later = make(Base), copy = Object.defineProperties({}, Object.getOwnPropertyDescriptors(l[1].prototype));
  Object.defineProperty(copy, 'x', { enumerable: true }); Object.defineProperty(copy, 'y', { configurable: false });
  out.push(`change ${i} ${[...l, later].map(short).join(' / ')} | ${o.map((q) => { try { return `${q.x}${typeof q.m === 'function' ? q.m() : q.m}${Object.keys(Object.getPrototypeOf(q))}`; } catch (e) { return e.message; } }).join(' ')}`);
}

// the same in several realms
const code = `(class { get x() { return super.toString === Object.prototype.toString; } set x(v) {} m() {} static s() {} async n() {} *g() {} })`;
const realms = [vm.createContext({}), vm.createContext({})], classes = [];
for (let i = 0; i < 4; i++) for (const r of [null, ...realms]) classes.push([r, r ? vm.runInContext(code, r) : vm.runInThisContext(code)]);
for (const [r, A] of classes) {
  const g = r ? vm.runInContext('globalThis', r) : globalThis, d = Object.getOwnPropertyDescriptor(A.prototype, 'x');
  if (A === classes[1][1]) Object.defineProperty(A.prototype, 'x', { enumerable: true });
  out.push([d.get instanceof g.Function, d.set instanceof g.Function, A.prototype.m instanceof g.Function, Object.getPrototypeOf(A.prototype) === g.Object.prototype, new A().x, flags(d), Object.getPrototypeOf(A.prototype.n) !== g.Function.prototype, classes.filter(([, B]) => Object.getOwnPropertyDescriptor(B.prototype, 'x').get === d.get).length].join(' '));
}
console.log(out.join('\n'));
