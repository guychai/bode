// `new Array(n)` for lengths that nobody knows before, filled from the front, from the end and in between, while machine code is at work,
// and after what that relies on has changed. Expected texts from Node.
let sum = 0, count = 0; const say = (x) => { const t = typeof x === 'object' && x !== null ? JSON.stringify(x) : String(x); count++; for (let i = 0; i < t.length; i++) sum = (sum * 31 + t.charCodeAt(i)) | 0; };
const part = (name) => { console.log(name, count, sum); count = sum = 0; };
const told = (f) => { try { return f(); } catch (e) { return e.name + ': ' + e.message; } };
const show = (a) => { let t = a.length + ':'; for (let i = 0; i < a.length; i++) t += i in a ? a[i] : '_'; return t + Object.keys(a).length + a.includes(undefined) + a.indexOf(1); };
const up = (l) => { const n = l.length, a = new Array(n); for (let i = 0; i < n; i++) a[i] = l[i]; return a; }, down = (l) => { let n = l.length; const a = new Array(n); while (n--) a[n] = l[n]; return a; };
const some = (n, s) => { const a = Array(n); for (let i = n - 1; i >= 0; i -= s) a[i] = i; return a; }, max = (l, k) => { k = k || 0; const n = Math.max(0, l.length - k), a = new Array(n); for (let i = 0; i < n; i++) a[i] = l[i + k]; return a; };
const pick = (n, k) => { const a = new Array(n); a[k] = 'k'; a[n >> 1] = 'm'; a.push('p'); return a; }, args = function () { const n = arguments.length, a = new Array(n); for (let i = 0; i < n; i++) a[i] = arguments[i]; return a; };
const L = Array.from({ length: 200 }, (_, i) => i % 9 === 4 ? 't' + i : i % 7 ? i : i / 2), sizes = [0, 1, 2, 3, 4, 5, 8, 9, 12, 16, 17, 31, 32, 33, 64, 100, 127, 128, 129, 130, 199];
const all = () => { for (let j = 0; j < 40; j++) for (const n of sizes) { const l = L.slice(0, n); say(show(up(l))); say(show(down(l))); say(show(some(n, 1 + j % 4))); say(show(max(l, j % 5))); say(show(pick(n, j % (n + 3)))); say(show(args(...l))); const e = new Array(n); say(show(e)); e.length = n + 1; e[n] = 5; say(show(e)); } };
all(); part('filled');
const odd = [3, 2.5, -1, NaN, '4', undefined, null, 2 ** 32, 2 ** 32 - 1, true, { length: 2 }, 1e6, 0, -0]; const of = (n) => new Array(n), called = (n) => Array(n);
for (let j = 0; j < 1400; j++) { const n = odd[j % odd.length]; for (const f of [of, called]) { const a = told(() => f(n)); say(typeof a === 'string' ? a : a.length + ' ' + (0 in a) + (a.length === 1 ? String(a[0]) : '')); } }
part('odd lengths');
const big = (n) => { const a = new Array(n); a[n - 1] = 1; a[0] = 2; a[n >> 1] = 3; let c = 0; for (const k in a) c += +k; return c + a.length; }; for (let j = 0; j < 300; j++) { say(big(100 + j)); say(big(100000 + j)); }
part('large');
// written to while its length and its nature change
const amid = (l, at, f) => { const n = l.length, a = new Array(n); for (let i = n - 1; i >= 0; i--) { if (i === at) f(a); a[i] = l[i]; } return a; }, ahead = (l, at, f) => { const n = l.length, a = new Array(n); for (let i = 0; i < n; i++) { if (i === at) f(a); a[i] = l[i]; } return a; };
const acts = [() => { }, (a) => Object.freeze(a), (a) => { a.length = 2; }, (a) => Object.seal(a), (a) => Object.preventExtensions(a), (a) => { a.push(7); }, (a) => Object.setPrototypeOf(a, { __proto__: Array.prototype, set 1(v) { say('set ' + v); } }), (a) => { a.x = 1; }, (a) => Object.defineProperty(a, 'length', { writable: false }), (a) => Object.defineProperty(a, 1, { get: () => 'got', configurable: true }), (a) => { a.length = 0; }, (a) => a.fill(0)];
for (let j = 0; j < 1200; j++) for (const f of [amid, ahead]) { const l = L.slice(0, 3 + j % 30); say(show(f(l, j % 11, j < 400 ? acts[0] : acts[j % acts.length]))); }
part('changed amid');
Object.defineProperty(Array.prototype, 3, { configurable: true, get() { return 'above'; }, set(v) { say('above ' + v); } }); all(); delete Array.prototype[3]; Object.prototype[5] = 'root'; all(); delete Object.prototype[5]; all();
part('elements above');
{ const Own = Array; class Sub extends Array { } const make = (C, n) => { const a = new C(n); a[n - 1] = 1; return a; }; for (let j = 0; j < 900; j++) { const a = make(j < 300 ? Own : j % 3 ? Sub : Own, 1 + j % 20); say(a.constructor.name + show(a)); } }
{ const was = globalThis.Array; globalThis.Array = function (n) { this.n = n; }; for (let j = 0; j < 300; j++) say(new Array(j)); globalThis.Array = was; for (let j = 0; j < 300; j++) say(show(new Array(j % 40))); }
part('other constructors');
