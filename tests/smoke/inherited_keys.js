// `key in object` and `object[key]` for what is inherited: values, getters, setters, nothing, proxies and exotic objects in the chain, and all of it changed in between
const T = Symbol.toStringTag, own = Symbol('own'), none = Symbol('none');
const hot = (f, ...a) => { let r; for (let i = 0; i < 3000; i++) r = f(...a); return r; };
const seen = (name, f) => { let r; try { r = f(); } catch (e) { r = `${e.name}: ${e.message}`; } console.log(name, r); };
class A { get [T]() { return `A of ${typeof this}`; } get plain() { return this === A.prototype ? 'itself' : 'other'; } set only(v) {} m() {} static s() {} }
class B extends A { get [T]() { return 'B'; } get plain() { return 'B'; } }
A.prototype.value = 1; A.prototype[own] = undefined; A.prototype.empty = undefined;

// one function for each key, many kinds of objects
const keys = ['plain', 'm', 'only', 'value', 'empty', 'nowhere', 'toString', '__proto__', 'constructor', 'length', '0', '1', '-0', '4294967295', 0, 1, -0, 1.5, T, own, none];
const dictionary = Object.create(null); for (let i = 0; i < 2000; i++) dictionary['k' + i] = i;
const under = Object.create(dictionary);
const sparse = Object.create({ 0: 'zero' });
const proxied = Object.create(new Proxy({}, { has: (t, k) => { count++; return k === 'nowhere' || k === none; }, get: (t, k, r) => { count++; return r === proxied ? String(k) : 'wrong'; } }));
let count = 0;
const objects = { a: new A(), b: new B(), proto: A.prototype, protob: B.prototype, class: A, classb: B, plain: {}, bare: Object.create(null), dictionary, under, array: [1, , 3], inherits: Object.create([1, 2]), sparse, bytes: new Uint8Array(1),
  overBytes: Object.create(new Uint8Array(1)), text: Object('ab'), overText: Object.create(Object('ab')), args: (function () { return arguments; })(1), proxied, fun: () => 1, map: new Map() };
for (const k of keys) {
  const has = new Function('o', 'k', 'return k in o'), get = new Function('o', 'k', 'return o[k]');
  const h = [], g = [];
  for (const name in objects) { h.push(`${name} ${hot(has, objects[name], k)}`); let v; try { v = hot(get, objects[name], k); } catch (e) { v = e.name; } g.push(`${name} ${typeof v === 'function' ? v.name : typeof v === 'object' ? typeof v : String(v)}`); }
  console.log(String(k), Object.is(k, -0), '|', h.join(', '), '|', g.join(', '));
}
console.log('proxies asked', count);

// the key and the place in one function, as programs have them
const inPlain = (o) => 'plain' in o, inTag = (o) => T in o, inNone = (o) => none in o, inNowhere = (o) => 'nowhere' in o, inOnly = (o) => 'only' in o;
const list = [new A(), new B(), Object.create(new B()), {}, [], A.prototype];
const sum = (f) => { const r = list.map(() => 0); for (let i = 0; i < 6000; i++) if (f(list[i % list.length])) r[i % list.length]++; return r.join(' '); };
for (const f of [inPlain, inTag, inNone, inNowhere, inOnly]) console.log(f.toString(), sum(f));
// ... and what is no object
for (const v of [1, 'text', undefined, null, true, own, 1n]) seen(String(v), () => { let r; for (let i = 0; i < 300; i++) r = inPlain(i < 299 ? list[0] : v); return r; });

// changed while it is hot
{
  const p = { a: 1 }, o = Object.create(p), has = (k) => k in o, s = [];
  for (let i = 0; i < 9000; i++) {
    if (i === 3000) delete p.a;
    if (i === 4000) Object.defineProperty(p, 'a', { get() { return 5; }, configurable: true });
    if (i === 5000) Object.setPrototypeOf(p, new Proxy({}, { has: () => i > 6000 }));
    if (i === 5500) delete p.a;
    if (i === 7000) Object.setPrototypeOf(p, null);
    if (i === 8000) Object.setPrototypeOf(o, { a: 2 });
    const r = has('a'); if (r !== s.at(-1)?.[1]) s.push([i, r]);
  }
  console.log(JSON.stringify(s));
}

// getters read from the prototype itself
const tag = (i) => (i & 1 ? A : B).prototype[T], named = (i) => (i & 1 ? A : B).prototype.plain, byKey = (i, k) => (i & 1 ? A : B).prototype[k], one = () => A.prototype[T];
const both = (f, ...a) => { let r = []; for (let i = 0; i < 4000; i++) r[i & 1] = f(i, ...a); return r.join(' / '); };
console.log(both(tag), '|', both(named), '|', both(byKey, 'plain'), '|', both(byKey, T), '|', both(one));
Object.defineProperty(A.prototype, T, { get: function () { return 'new ' + (this === A.prototype); }, configurable: true });
console.log(both(tag), '|', both(one));
Object.defineProperty(A.prototype, T, { value: 'value', configurable: true });
console.log(both(tag), '|', both(one));
delete A.prototype[T];
console.log(both(tag), '|', both(one));
Object.defineProperty(A.prototype, T, { set() {}, configurable: true });
console.log(both(tag), '|', both(one));
{
  const many = []; for (let i = 0; i < 20; i++) many.push(Object.create({}, { ['x' + i]: { value: 1 }, [T]: { get() { return i + (this === many[i] ? 'y' : 'n'); } } }));
  const f = (o) => o[T], k = (o, k) => o[k]; let s = ''; for (let i = 0; i < 8000; i++) { const r = f(many[i % 20]) + k(many[i % 20], i & 1 ? T : 'none'); if (i >= 7980) s += r + ' '; }
  console.log(s);
}
// a getter by key that throws, that is bound, that is a native, that is a proxy, and one that is no strict function
{
  const o = { get bad() { throw new Error('bad ' + (this === o)); }, get sloppy() { return typeof this; } };
  Object.defineProperty(o, 'bound', { get: function () { return this.b; }.bind({ b: 'bound' }) });
  Object.defineProperty(o, 'size', { get: Object.getOwnPropertyDescriptor(Map.prototype, 'size').get });
  Object.defineProperty(o, 'proxy', { get: new Proxy(function () { return this === o; }, {}) });
  const f = (o, k) => o[k];
  for (const k of ['bad', 'sloppy', 'bound', 'size', 'proxy']) seen(k, () => { let r, n = 0; for (let i = 0; i < 2000; i++) { try { r = f(o, k); } catch (e) { r = e.message; n++; } } return `${r} ${n}`; });
  const call = (o, k, x) => o[k](x), m = { get f() { return function (x) { return this === m ? x + 1 : 'wrong'; }; } }, over = Object.create(m);
  console.log(hot(call, m, 'f', 1), hot(call, over, 'f', 1));
}
// getters by name of several classes at one place
{
  const make = (n) => new (Function('n', 'return class K' + n + ' { get q() { return n + (this.own ?? 0); } }')(n))(), list = Array.from({ length: 12 }, (_, i) => Object.assign(make(i), i % 5 === 4 ? { own: 100 } : {}));
  for (const n of [1, 2, 3, 4, 5, 12]) { const f = Function('o', 'return o.q'), g = Function('l', 'n', 'let s = 0; for (let i = 0; i < 4000; i++) s += l[i % n].q; return s'); let s = 0; for (let i = 0; i < 4000; i++) s += f(list[i % n]); console.log(n, s, g(list, n)); }
  const two = [make(1), make(2)], h = (o) => o.q; let s = ''; for (let i = 0; i < 6000; i++) { if (i === 3000) Object.defineProperty(Object.getPrototypeOf(two[1]), 'q', { get() { return 7; }, configurable: true }); if (i === 4000) Object.defineProperty(two[0], 'q', { value: 'own' }); if (i === 5000) Object.setPrototypeOf(two[1], null); const v = h(two[i & 1]); if (i % 1000 > 997) s += v + ' '; }
  console.log(s);
}
