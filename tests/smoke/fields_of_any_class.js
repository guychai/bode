// Fields of classes whose constructor makes objects of many classes, in warm code: they are defined and not assigned, private ones only once, and what a base class returns may be anything
'use strict';
const log = [];
const show = (name, r) => console.log(name, r);
const tell = (o) => Reflect.ownKeys(o).map((k) => { const d = Object.getOwnPropertyDescriptor(o, k); return String(k) + ('value' in d ? '=' + (typeof d.value === 'object' && d.value ? 'o' : String(d.value)) : ' accessor') + (d.writable ? 'w' : '') + (d.enumerable ? 'e' : '') + (d.configurable ? 'c' : ''); }).join(' ');
const attempt = (f) => { try { return f(); } catch (e) { return e.name + ': ' + e.message; } };
const s = Symbol('s');
let n = 0;
class Base { constructor(o) { if (o) return o; } }
class Fields extends Base { a = n; b = 'b'; [s] = n * 2; #p = n; static get(o) { return o.#p; } static has(o) { return #p in o; } constructor(o) { super(o); this.last = 1; } }
const many = Array.from({ length: 40 }, (_, i) => i % 3 ? class extends Fields {} : class extends Fields { own = i; });
const turn = (times, f) => { let r; for (let i = 0; i < times; i++) { n = i & 7; r = f(i); } return r; };
show('many', tell(turn(4000, (i) => new many[i % 40]())));
show('private', Fields.get(turn(4000, (i) => new many[i % 40]())));
// what is there already
const cases = {
  'own data': () => ({ a: 5, z: 1 }), 'own accessor': () => ({ set a(v) { log.push('set'); }, get a() { return 1; } }), 'not writable': () => Object.defineProperty({}, 'a', { value: 1, configurable: true }), 'hidden': () => Object.defineProperty({}, 'a', { value: 1, configurable: true, writable: true }),
  'fixed': () => Object.defineProperty({}, 'a', { value: 1 }), 'frozen': () => Object.freeze({ q: 1 }), 'not extensible, all there': () => Object.preventExtensions({ a: 1, b: 2, [s]: 3, last: 4 }), 'sealed': () => Object.seal({ a: 1, b: 2, [s]: 3, last: 0 }),
  'setter above': () => ({ __proto__: { set a(v) { log.push('set above'); } } }), 'readonly above': () => Object.create(Object.freeze({ a: 1, b: 1 })), 'none above': () => Object.create(null), 'list': () => [1, 2], 'empty list': () => [], 'function': () => function f() {}, 'map': () => new Map([[1, 2]]), 'bytes': () => new Uint8Array(2), 'date': () => new Date(0), 'arguments': () => (function () { return arguments; })(1, 2), 'text': () => Object('text'), 'many properties': () => Object.fromEntries(Array.from({ length: 30 }, (_, i) => ['k' + i, i])), 'dictionary': () => { const o = { x: 1, y: 2, z: 3 }; delete o.x; return o; },
  'proxy': () => new Proxy({}, { defineProperty(t, k, d) { log.push('define ' + String(k)); return Reflect.defineProperty(t, k, d); }, set() { log.push('set'); return true; } }), 'proxy that refuses': () => new Proxy({}, { defineProperty: () => false }), 'watched': () => { const o = {}; Object.create(o).q = 1; return o; },
};
for (const name in cases) {
  const make = cases[name], C = new Function('Fields', 'return class extends Fields { constructor(o) { super(o); } };')(Fields);
  let first, last, alike = true;
  for (let i = 0; i < 400; i++) { n = 3; log.length = 0; const r = attempt(() => { const o = new C(make()); return tell(o).replace(/k\d+=\d+wec /g, '') + ' ' + Fields.get(o); }) + (log.length ? ' ' + log.join() : ''); if (i === 0) first = r; else if (r !== first) alike = false; last = r; }
  show(name, first + (alike ? '' : ' BUT ' + last));
}
// a private field is there once
{ const o = {}; new Fields(o); show('twice', [attempt(() => new Fields(o)), attempt(() => turn(300, () => new Fields(o)))].join(' | ')); }
// the same names while the classes come and go
{ const make = (base, i) => class extends base { x = i; #y = i + 1; ['z' + (i % 3)] = i; y() { return this.#y; } }; let sum = 0, o; for (let i = 0; i < 3000; i++) { o = new (make(i % 2 ? Fields : Base, i))(); sum += o.x + o.y() + (o['z' + (i % 3)] ?? 1e9); } show('made anew', sum + ' ' + tell(o)); }
// names that are numbers, and fields that are functions
{ class N extends Base { 5 = 1; 0 = 2; 'a b' = 3; f = () => this.a; g = function () {}; h = class {}; } const kinds = Array.from({ length: 9 }, () => class extends N {}); const o = turn(3000, (i) => new kinds[i % 9]()); show('numbers', tell(o).replace(/=[^=]*(?:\{\}|this\.a)/g, '=') + ' ' + [o.f.name, o.g.name, o.h.name]); }
// a setter on the prototype of the class does not count, before and after the code is warm
{ class P { constructor() {} } class Q extends P { v = 1; w = 2; } const kinds = Array.from({ length: 9 }, () => class extends Q {}); turn(3000, (i) => new kinds[i % 9]()); Object.defineProperty(P.prototype, 'v', { set() { log.push('never'); }, configurable: true }); Object.defineProperty(Object.prototype, 'w', { value: 0, configurable: true }); log.length = 0; show('late setter', tell(turn(3000, (i) => new kinds[i % 9]())) + ' ' + log.length); delete Object.prototype.w; }
