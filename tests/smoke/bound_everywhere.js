// Bound functions wherever functions are called: by themselves, by call, apply and spread, as callbacks, getters, traps and listeners; and native functions as callbacks. Expected texts from Node.
'use strict';
const vm = require('vm'), EventEmitter = require('events');
let sum = 0, said = 0;
const say = (v) => { const t = typeof v === 'symbol' ? 'symbol' : typeof v === 'object' ? JSON.stringify(v) : String(v); for (let i = 0; i < t.length; i++) sum = (sum * 31 + t.charCodeAt(i)) | 0; said++; };
const part = (name) => { console.log(name, said, sum); sum = said = 0; };
const told = (f) => { try { return f(); } catch (e) { return `${e.name}: ${e.message}`; } };
const sloppy = new Function('a', 'b', 'return [typeof this, this === globalThis, a, b, arguments.length].join()');
function strict(a, b) { return [typeof this, this === null, String(this), a, b, arguments.length].join(); }
function rest(a, ...r) { return `${a}/${r.join()}/${this?.k}`; }
function many(a, b = 7, { c } = { c: 8 }) { return [a, b, c, this?.k].join(); }
const arrow = (...r) => r.length + ':' + r.join();
async function later(a) { return this.k + a; }
function* steps(a, b) { yield this.k; yield a; yield b; }
class Made { constructor(a, b) { this.a = a; this.b = b; } }
const o = { k: 5 }, prims = [undefined, null, 1, 'text', true, 7n, Symbol.iterator, o];
const targets = [sloppy, strict, rest, many, arrow];

// directly: a target of its own at each place, then many at one
for (let i = 0; i < 400; i++) { say(sloppy.bind(o, 1)(i)); say(strict.bind(null)(i, 2, 3)); say(rest.bind(o, 1, 2, 3)(i, 4)); say(many.bind(o)(i)); say(arrow.bind(o, i)()); }
part('at once');
const kept = []; for (const t of targets) for (const p of prims) for (let n = 0; n < 4; n++) kept.push(t.bind(p, ...[1, 'b', { c: 3 }].slice(0, n)));
for (let k = 0; k < 6; k++) for (const f of kept) { say(f()); say(f(k)); say(f(k, 'x', 'y')); say(f(...[k, 1])); say(f.call(1, k)); say(f.apply(null, [k, k + 1])); say(Reflect.apply(f, o, [k])); }
part('many');
const long = Array.from({ length: 20 }, (_, i) => i);
for (const n of [15, 16, 17, 20]) { const f = arrow.bind(null, ...long.slice(0, n)); for (let i = 0; i < 300; i++) { say(f(i)); say(f()); say(f(...long)); } }
part('long');
{ let f = rest; for (let d = 0; d < 6; d++) { f = f.bind({ k: d }, d); for (let i = 0; i < 100; i++) { say(f(i)); say(f(i, i)); } } }
part('bound twice');
const push = Array.prototype.push, list = [], natives = [Math.max.bind(null, 5), String.prototype.slice.bind('some text', 1), push.bind(list, 0), Object.prototype.hasOwnProperty.call.bind(Object.prototype.hasOwnProperty, o), Array.prototype.map.bind([1, 2, 3]), parseInt.bind(null, '101'), Reflect.apply.bind(null, rest, o)];
for (let i = 0; i < 300; i++) for (const [k, f] of natives.entries()) say(told(() => f(k === 4 ? arrow : k === 6 ? [i, 1] : k === 3 ? 'k' : i % 9 + 2)));
part('natives');
for (let i = 0; i < 200; i++) { say(told(() => Made.bind(null, 1)(i))); say(new (Made.bind(null, 1))(i)); say(Object.getPrototypeOf(new (Made.bind(o, i))()) === Made.prototype); say([...steps.bind(o, i)(2)]); }
part('classes and generators');

// who a method belongs to
class Counter { constructor(n) { this.n = n; this.add = this.add.bind(this); this.get = Counter.prototype.get.bind(this, 1); } add(v) { return this.n += v; } get(a, b) { return [this.n, a, b, arguments.length].join(); } }
for (let i = 0; i < 300; i++) { const c = new Counter(i), { add, get } = c; say(add(2)); say(get()); say(get(3, 4)); say(c.add(1)); }
part('methods');

// as callbacks
const times = function (x, i, all) { return x * this.k + i + (all ? all.length : 0); }.bind(o), odd = function (x) { return (x + this.k) % 2; }.bind(o), order = function (a, b) { return (b - a) * this.k; }.bind(o), sumUp = function (k, a, x) { return a + x * k; }.bind(null, 2);
const back = [times, odd, (x) => x, function (x) { return typeof this; }.bind('p'), String, Number, Boolean, parseInt, Math.abs, Array.isArray, isNaN, encodeURIComponent, Object.keys, JSON.stringify, (function (x) { return x + 1; }).bind()];
const lists = [[1, 2, 3], ['1', '2', 'x'], [1.5, null, undefined, 'é'], [], [3, , 4], Object.freeze([7, 8]), [[1], { a: 1 }]];
for (let k = 0; k < 40; k++) for (const l of lists) for (const f of back) {
  for (const m of ['map', 'filter', 'some', 'every', 'find', 'findIndex', 'findLast', 'flatMap', 'forEach']) say(told(() => l[m](f)));
  say(told(() => Array.from(l, f))); say(told(() => l.reduce(f))); say(told(() => l.map(f, { k: 9 })));
}
part('callbacks');
for (let i = 0; i < 400; i++) { say([1, 2, 3].map(times)); say([3, 1, 2].sort(order)); say([1, 2, 3].reduce(sumUp, 0)); say(['1', '2'].map(Number)); say([1, 2].map(String)); say(['7', '8', '9'].map(parseInt)); say(Array.prototype.map.call([1, 2], times)); say('a-b&c'.replace(/[&-]/g, encodeURIComponent)); say('a1b2'.replace(/\d/g, times)); say(Array.from([1, 2], Number)); }
part('callbacks at places of their own');
{ const m = new Map([[1, 2], [3, 4]]), s = new Set([1, 2]); const f = function (v, k) { say([this.k, v, k]); }.bind(o); for (let i = 0; i < 300; i++) { m.forEach(f); s.forEach(f); s.forEach(f, 1); } }
part('maps');
for (let i = 0; i < 300; i++) { say(told(() => [1, Symbol('q')].map(Number))); say(told(() => [1n].map(Math.abs))); say(told(() => ['%'].map(decodeURIComponent))); say(told(() => [{ get a() { throw new Error('in a'); } }].map(JSON.stringify))); say(told(() => [1].map(Made.bind(null)))); say(told(() => [1].map(o))); }
part('callbacks that throw');
{ const names = (e) => e.stack.split('\n').slice(1, 5).map((x) => x.trim().split(' ').slice(1, 3).join(' ').replace(/ ?\(?\S*bound_everywhere.*/, '')).join('|'); const at = (f) => { try { f(); } catch (e) { return names(e); } };
  const fails = function fails() { throw new Error('x'); }.bind(o); let last; for (let i = 0; i < 300; i++) { const t = [at(function a() { [1].map(fails); }), at(function b() { [Symbol('s')].map(Number); }), at(function g() { ['{'].forEach(JSON.parse); }), at(function h() { ['%'].some(decodeURIComponent); }), at(function i() { new Set([1n]).forEach(Math.abs); }), at(function j() { [{ toString: fails }].map(String); }), at(function c() { fails(); }), at(function d() { [1].forEach(fails); }), at(function e() { fails.call(1); })].join('\n'); if (t !== last) { console.log(t); last = t; } } }

// what is asked for by the engine itself
{ const q = Object.defineProperty({ k: 1 }, 'v', { get: function (a) { return [this.k, a, arguments.length].join(); }.bind(o, 3), set: function (a, b) { this.set = [a, b]; }.bind(o, 4) });
  const p = new Proxy({ z: 1 }, { get: function (h, t, k) { return h + String(k); }.bind(null, 'h'), has: function () { return this.k === 5; }.bind(o) }), it = { [Symbol.iterator]: function () { let n = this.k; return { next: function () { return { done: n-- < 3, value: n }; }.bind(null) }; }.bind(o) }, w = { valueOf: function (h) { return this.k + (h === 'number' ? 1 : 0); }.bind(o), toString: arrow.bind(null, 'x') };
  for (let i = 0; i < 400; i++) { say(q.v); q.v = i; say(o.set); say(p.z + p.y); say('n' in p); say([...it]); say(w * 2); say(w + 1); say(`${w}`); say(Reflect.get(q, 'v')); } }
part('getters, traps, iterators');
{ const e = new EventEmitter(); const f = function (a, b) { say([this.k, a, b]); }.bind(o, 1); e.on('x', f); for (let i = 0; i < 200; i++) e.emit('x', i); e.on('x', (v) => say(v)); e.on('x', f); e.once('x', f); for (let i = 0; i < 300; i++) e.emit('x', i, 2); for (let i = 0; i < 300; i++) e.emit('x'); say(e.off('x', f).listenerCount('x')); }
part('listeners');
{ const other = vm.runInNewContext('(function (a) { return [typeof this, this === globalThis, a instanceof Array, [].concat(a) instanceof Array, a.length].join(); })'), f = other.bind(undefined), g = other.bind(o, [1]); const map = vm.runInNewContext('Number'); for (let i = 0; i < 300; i++) { say(f([i])); say(g(i)); say(f.call(1, [])); say(['1', '2'].map(map)); } }
part('another realm');
{ let depth = 0; const down = function (n) { depth = n; return down(n + 1) + 1; }.bind(null), r = told(() => down(0)); console.log(r, depth > 500); const some = (function (n, m) { return m === 0 ? n : some(m - 1); }).bind(null, 3); for (let i = 0; i < 50; i++) say(some(200)); }
part('deep');

// and after all of it is warm: other methods, species and prototypes
const bothWays = () => { for (let i = 0; i < 200; i++) { say([1, 2].map(times)); say([1, 2].map(String)); say(times(i)); say(times.call(null, i)); } };
bothWays(); part('before');
{ const { map } = Array.prototype; Array.prototype.map = function (f) { return ['own', f(1, 2)]; }; bothWays(); part('own map'); Array.prototype.map = map; bothWays(); part('map again'); }
{ class Mine extends Array { static get [Symbol.species]() { return Array; } } const l = Mine.of(1, 2); for (let i = 0; i < 100; i++) say(l.map(times) instanceof Mine); Object.defineProperty(Array, Symbol.species, { value: Mine, configurable: true }); for (let i = 0; i < 100; i++) { say([1].map(times) instanceof Mine); say([1].map(Number) instanceof Mine); } Object.defineProperty(Array, Symbol.species, { get() { return this; }, configurable: true }); bothWays(); part('species'); }
{ const { call } = Function.prototype; Function.prototype.call = function () { return 'own call'; }; bothWays(); part('own call'); Function.prototype.call = call; times.call = () => 'its own'; bothWays(); part('its own call'); delete times.call; }
{ Array.prototype[1] = 'up'; const l = [1, , 3]; for (let i = 0; i < 200; i++) { say(l.map(times)); say(l.map(String)); } delete Array.prototype[1]; part('holes'); }
later.bind(o)(1).then((v) => { console.log(v); let p = Promise.resolve(1); const f = function (a, v) { return this.k + a + v; }.bind(o, 1); for (let i = 0; i < 300; i++) p = p.then(f).then(Number).finally(f); return p; }).then((v) => console.log(v));
