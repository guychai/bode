// Reflect.construct runs as `super(...list)` does: with functions, classes, new.target and lists of all kinds, some of which change once the code is hot
'use strict';
const assert = require('assert');
let sum = 0;
const say = (x) => { for (const c of String(x)) sum = (sum * 31 + c.charCodeAt(0)) | 0; };
const told = (f) => { try { return f(); } catch (e) { return `${e.name}: ${e.message}`; } };
const seen = (o) => (o === null || typeof o !== 'object' ? String(o) : `${Object.getPrototypeOf(o)?.constructor?.name} ${JSON.stringify(o)} ${o instanceof Object}`);

class P { constructor(a, b) { this.a = a; this.b = b; this.t = new.target?.name; } }
class Q extends P { constructor(...l) { super(...l); this.q = l.length; } }
function Old(a, b) { this.a = a; this.n = arguments.length; this.t = new.target === undefined ? 'none' : new.target.name; this.b = b; }
function Gives(a) { this.lost = 1; if (a % 3 === 0) return { given: a }; if (a % 3 === 1) return a; }
class Empty {}
class More extends Q { x = 5; }

// what Babel makes of classes
function isNative() { let t; try { t = !Boolean.prototype.valueOf.call(Reflect.construct(Boolean, [], function () {})); } catch {} return (isNative = () => !!t)(); }
const protoOf = (t) => Object.getPrototypeOf(t);
const possible = (t, e) => { if (e && (typeof e === 'object' || typeof e === 'function')) return e; if (e !== undefined) throw new TypeError('Derived constructors may only return object or undefined'); return t; };
const callSuper = (t, o, e) => (o = protoOf(o), possible(t, isNative() ? Reflect.construct(o, e || [], protoOf(t).constructor) : o.apply(t, e)));
const inherits = (t, e) => { t.prototype = Object.create(e.prototype, { constructor: { value: t, writable: true, configurable: true } }); Object.setPrototypeOf(t, e); return t; };
const A1 = inherits(function A1(a, b) { const t = callSuper(this, A1, [a, b]); t.one = 1; return t; }, P);
const A2 = inherits(function A2() { return callSuper(this, A2, arguments); }, A1);
const A3 = inherits(function A3(a) { const t = callSuper(this, A3, [a]); t.three = a; return t; }, Old);
const A4 = inherits(function A4() { return callSuper(this, A4); }, Empty);
const A5 = inherits(function A5(...l) { return callSuper(this, A5, [].concat(l)); }, Q);
const E1 = inherits(function E1(m) { const t = callSuper(this, E1, [m]); t.code = 7; return t; }, Error);
const L1 = inherits(function L1() { return callSuper(this, L1, arguments); }, Array);
const M1 = inherits(function M1(l) { return callSuper(this, M1, [l]); }, Map);
for (let i = 0; i < 400; i++) {
  say(seen(new A1(i, 'b')));
  say(seen(new A2(i, i / 2)));
  say(seen(new A3(i)));
  say(seen(new A4()));
  say(seen(new A5(i, 1, 2)));
  if (i % 9 === 0) { const e = new E1('m' + i); say(`${e.message} ${e.code} ${e instanceof E1} ${e instanceof Error} ${e.stack.split('\n')[0]}`); }
  if (i % 9 === 1) { const l = new L1(i, 2, 3); say(`${l.length} ${l} ${l instanceof L1} ${Array.isArray(l)}`); }
  if (i % 9 === 2) say(`${new M1([[i, 1]]).get(i)}`);
}

// one place for each function and list, so that each gets code of its own
const makers = [P, Q, Old, Gives, Empty, More, A1, A3].map((F) => new Function('F', 'x', 'T', 'return [Reflect.construct(F, [x, 2]), Reflect.construct(F, [x]), Reflect.construct(F, []), Reflect.construct(F, [x, 1, 2, 3], T), Reflect.construct(F, x & 1 ? [x] : [x, 1, 2])];'));
[P, Q, Old, Gives, Empty, More, A1, A3].forEach((F, k) => { for (let i = 0; i < 200; i++) for (const o of makers[k](F, i, i < 100 ? F : Empty)) say(seen(o)); });

// any function at one place, any new.target, lists that change their length, have holes, are frozen or no arrays at all
const any = (f, l, t) => Reflect.construct(f, l, t);
const all = [P, Q, Old, Empty, More, Gives, A1, function () { this.z = 1; }, P.bind(null, 7), new Proxy(Old, {}), Date, Object, Array];
const lists = [[], [1], [1, 2], [, 2], Object.freeze([3, 4]), { length: 2, 0: 'x' }, (function () { return arguments; })(8, 9), 'text', new Uint8Array(3), Array.from({ length: 12 }, (_, i) => i)];
for (let i = 0; i < 1500; i++) say(told(() => { const f = all[i % all.length], o = any(f, lists[i % lists.length], all[(i * 7) % all.length]); return o instanceof Date ? 'date' : seen(o); }));

// what cannot be made: the same errors from cold and hot code
const wrong = [[() => {}, []], [P, 1], [P], [{}, []], [P, [], {}], [P, [], () => {}], [P, [], { __proto__: Function.prototype, prototype: P.prototype }], [Math.max, []], [undefined, []], [async () => {}, []], [P, [], Math.max], [P, { get length() { throw new RangeError('no length'); } }]];
const three = (f, l, t) => Reflect.construct(f, l, t), two = (f, l) => Reflect.construct(f, l);
for (let i = 0; i < 300; i++) { say(seen(three(P, [i], Q))); say(seen(two(P, [i]))); if (i % 25 === 24) for (const w of wrong) { say(told(() => (w.length === 3 ? three(...w) : two(...w)))); } }
for (const w of wrong) console.log(told(() => (w.length === 3 ? three(...w) : two(...w))));

// new.target that changes its prototype, or has none that is an object
function Kind() {}
const kinds = (t) => Object.getPrototypeOf(Reflect.construct(P, [1, 2], t));
for (let i = 0; i < 300; i++) {
  if (i === 200) Kind.prototype = { second: 1 };
  if (i === 250) Kind.prototype = 5;
  if (i === 280) Object.defineProperty(P, 'name', { value: 'renamed' });
  say(kinds(Kind) === Kind.prototype ? 'its own' : kinds(Kind) === Object.prototype ? 'plain' : 'wrong');
}
const asks = new Proxy(function () {}, { get(t, k) { say(`asked for ${String(k)}`); return Reflect.get(t, k); } });
for (let i = 0; i < 50; i++) kinds(asks);

// arguments of the running function as the list, with one that a program has changed
function passes() { if (arguments[0] === 77) Object.defineProperty(arguments, 0, { get() { say('read'); return 'got'; } }); return Reflect.construct(Old, arguments, P); }
for (let i = 0; i < 200; i++) say(seen(passes(i % 100, 2)));

// what is thrown within has no line of Reflect.construct in its stack, but one of the constructor
class Fails { constructor(x) { if (x > 190) throw new Error('at ' + x); this.x = x; } }
const fails = (x) => Reflect.construct(Fails, [x]);
let lines = '';
for (let i = 0; i < 193; i++) { try { fails(i); } catch (e) { lines = e.stack.split('\n').slice(0, 3).map((l) => l.replace(/\(.*[\\/]/, '(').trim()).join(' | '); } }
console.log(lines);

// Reflect.construct itself goes, or is called in other ways
const { construct } = Reflect;
for (let i = 0; i < 200; i++) { say(seen(construct(P, [i]))); say(seen(construct.call(null, P, [i], Q))); say(seen(Reflect.apply(construct, 1, [Old, [i, i]]))); }
const deep = (n) => (n === 0 ? new P(1) : Reflect.construct(function () { return deep(n - 1); }, [n]));
assert.strictEqual(deep(500).a, 1);
assert.throws(() => deep(1e6), RangeError);
const last = (i) => Reflect.construct(P, [i]);
for (let i = 0; i < 200; i++) { if (i === 150) Reflect.construct = (f, l) => ({ mine: l }); say(seen(last(i))); }
console.log(sum);
