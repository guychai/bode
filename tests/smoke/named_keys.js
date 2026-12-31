// Names in brackets, `Object(x)` and `valueOf` of what is that already, and getters of objects with many properties, as modules have that hand on what others export:
// all of it while machine code is at work, and after what it relies on has changed. Expected texts from Node.
let sum = 0, count = 0; const say = (x) => { const t = typeof x === 'object' && x !== null ? JSON.stringify(x) : String(x); count++; for (let i = 0; i < t.length; i++) sum = (sum * 31 + t.charCodeAt(i)) | 0; };
const part = (name) => { console.log(name, count, sum); count = sum = 0; };
const told = (f) => { try { return f(); } catch (e) { return e.name + ': ' + e.message; } };

// a name in brackets is the same as one behind a point
const flags = (v) => [v['__v_isRef'], v['constructor'] === Object, v['length'], v['toFixed'] === undefined];
const values = [1, 1.5, true, false, 'text', { __v_isRef: 1 }, [1, 2], () => 1, Symbol('s'), 10n, new Map(), new Uint8Array(3), new Proxy({}, { get: (t, k) => String(k) })];
for (let i = 0; i < 4000; i++) say(flags(values[i % values.length]));
const only = (v) => v['own'] === undefined ? 0 : v['own']; for (let i = 0; i < 3000; i++) say(only(i));
part('names in brackets');
Number.prototype.own = 'mine'; for (let i = 0; i < 500; i++) say(only(i)); delete Number.prototype.own; for (let i = 0; i < 500; i++) say(only(i));
Object.defineProperty(Number.prototype, 'own', { configurable: true, get() { 'use strict'; return typeof this + this; } }); for (let i = 0; i < 500; i++) say(only(i)); delete Number.prototype.own; for (let i = 0; i < 500; i++) say(only(i));
Object.prototype.own = 7; for (let i = 0; i < 500; i++) say(only(i)); delete Object.prototype.own;
part('a prototype that changes');
for (let i = 0; i < 300; i++) { say(told(() => only(undefined))); say(told(() => only(null))); const o = { a: { b: 1 } }; o['a']['b'] += i; o['a']['b']++; o['c'] ??= 3; o['a']['f'] = function (x) { return this.b + x; }; say(o['a']['f'](1)); say(o?.['a']?.['b']); say(delete o['a']['f']); say(o); say(told(() => o['x']['y'])); say(told(() => o['a']['none']())); say(told(() => { o['x']['y'] = 1; })); }
{ const l = [5, 6, 7], o = { '1': 'one', '-1': 'less', 1.5: 'x', '': 'empty', NaN: 'nan', 'a b': 2 }; for (let i = 0; i < 300; i++) { say(l['1'] + l['length']); say([o['1'], o['-1'], o['1.5'], o[''], o['NaN'], o['a b'], l['-1'], l['01']]); say('text'['1'] + 'text'['length']); const t = new Uint8Array(2); t['Infinity'] = 5; t['1'] = 6; t['-0'] = 7; say([t['Infinity'], t['1'], t['-0'], Object.keys(t)]); } }
class Above { get v() { return 'above ' + this['w']; } m(x) { return x + 1; } static ['s']() { return super['toString'] === Function.prototype.toString; } } class Below extends Above { get v() { return super['v'] + super['m'](1); } set v(x) { super['z'] = x; } }
for (let i = 0; i < 300; i++) { const b = new Below(); b['w'] = i; say(b['v']); b['v'] = 3; say(b); say(Above['s']()); }
function args() { return [arguments['length'], arguments['0'], typeof arguments['callee']]; } function count2() { return arguments['length']; } for (let i = 0; i < 300; i++) { say(args(1, 2)); say(count2(1, 2, 3)); const { ['a']: a, ['b']: b = 4 } = { a: i }; say(a + b); [values['z']] = [i]; ({ k: values['z'] } = { k: i }); say(values['z']); delete values['z']; }
part('all that is done with names');

// what is given back
const obj = (v) => Object(v), prim = (v) => v.valueOf(), text = (v) => v.toString(); const o = { a: 1 };
for (let i = 0; i < 3000; i++) { say(obj(o) === o); say(prim(i)); say(prim('t' + (i & 7))); say(prim(i % 3 === 0)); say(text('u' + (i & 7))); }
const mixed = [o, [1], 1, 'x', true, null, undefined, Symbol.iterator, 5n, new Date(0), Object('box'), Object(3), Object(false)];
for (let i = 0; i < 2000; i++) { const v = mixed[i % mixed.length]; const r = obj(v); say(typeof r); say(r === v); if (v != null) { say(typeof prim(v)); say(String(text(v)).length > 0); } else say(told(() => prim(v))); }
part('given back');
{ const was = [String.prototype.valueOf, Number.prototype.valueOf, String.prototype.toString, Boolean.prototype.valueOf];
  String.prototype.valueOf = function () { return 'other'; }; Number.prototype.valueOf = () => -1; String.prototype.toString = was[1]; Boolean.prototype.valueOf = null;
  for (let i = 0; i < 400; i++) { say(prim('t')); say(prim(i)); say(told(() => text('t'))); say(told(() => prim(true))); }
  [String.prototype.valueOf, Number.prototype.valueOf, String.prototype.toString, Boolean.prototype.valueOf] = was; for (let i = 0; i < 400; i++) { say(prim('t')); say(prim(i)); say(text('t')); say(prim(true)); }
  const Own = Object; { const Object = (x) => [x]; for (let i = 0; i < 400; i++) say(Object(o)); } const wrap = (f, x) => f(x); for (let i = 0; i < 1200; i++) say(wrap(i % 3 ? Own : i % 2 ? String : Array, o) === o); class Sub extends Object { } for (let i = 0; i < 300; i++) say(new Sub(o) === o); for (let i = 0; i < 300; i++) say(new Object(o) === o);
  for (let i = 0; i < 300; i++) { say(told(() => String.prototype.valueOf.call(i))); say(told(() => Number.prototype.valueOf.call('x'))); say(String.prototype.valueOf.call('x')); say(Number.prototype.valueOf.call(4)); } }
part('given back by others');

// a module that hands on many
const inner = {}; for (let i = 0; i < 300; i++) inner['f' + i] = (x) => x + i;
const outer = {}; for (const k in inner) Object.defineProperty(outer, k, { enumerable: true, configurable: true, get: function () { return inner[k]; } });
const use = (n) => outer.f7(n) + (0, outer.f299)(n) + outer.f150.length; for (let i = 0; i < 3000; i++) say(use(i));
part('many getters');
inner.f7 = (x) => x * 2; for (let i = 0; i < 300; i++) say(use(i)); Object.defineProperty(outer, 'f299', { get() { return () => this === outer; } }); for (let i = 0; i < 300; i++) say(use(i));
delete outer.f3; for (let i = 0; i < 300; i++) say(use(i)); Object.defineProperty(outer, 'f7', { value: () => 'value' }); for (let i = 0; i < 300; i++) say(use(i)); Object.defineProperty(outer, 'f150', { get: undefined, set() { } }); for (let i = 0; i < 300; i++) say(told(() => use(i)));
Object.defineProperty(outer, 'f150', { get() { throw new Error('in f150'); } }); for (let i = 0; i < 300; i++) say(told(() => use(i))); Object.defineProperty(outer, 'f150', { get: Function.prototype.toString.bind(Map) }); for (let i = 0; i < 300; i++) say(told(() => use(i)));
Object.freeze(outer); for (let i = 0; i < 300; i++) say(told(() => use(i))); const other = Object.create(outer); const by = (m, n) => m.f8(n); for (let i = 0; i < 900; i++) say(by(i % 2 ? other : outer, i));
for (let i = 0; i < 900; i++) outer['f' + i % 300]; const deep = { get f1() { return deeper.f1; } }, deeper = {}; for (let i = 0; i < 200; i++) deeper['f' + i] = i; Object.defineProperty(deeper, 'f1', { get() { return deep.f1; } }); say(told(() => deep.f1));
part('many getters that change');
