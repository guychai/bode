'use strict';
// Functions whose variables are captured, and those with a loop or `try` on a side way, as a part of the code that calls them.
const assert = require('node:assert');
const out = [];
const N = 3000;

// a scope of its own, kept by a closure
function counter(start) { let n = start; return () => ++n; }
function useCounter(i) { const next = counter(i); next(); return next(); }
let sum = 0;
for (let i = 0; i < N; i++) sum += useCounter(i);
out.push(['counter', sum]);

// all of them stay apart
const kept = [];
for (let i = 0; i < N; i++) { const c = counter(i); if (i % 500 === 0) kept.push(c); }
out.push(['kept', kept.map((f) => f() + f()).join()]);

// scopes in scopes, left again before the end
function nested(a, b) {
  let x = a;
  const f = () => x + b;
  let r = 0;
  if (a % 3 !== 0) { let y = a * 2; const g = () => { x++; return y + x; }; r += g(); y = 1; r += g(); }
  { const z = r; const h = (k) => z + k + x; r = h(1); }
  return r + f();
}
function callNested(i) { return nested(i, 1) - nested(i + 1, 2); }
sum = 0;
for (let i = 0; i < N; i++) sum += callNested(i) * (i & 7);
out.push(['nested', sum]);

// `this`, the home object and new.target of arrow functions
class Base { name() { return 'base'; } }
class Sub extends Base {
  constructor(v) { super(); this.v = v; }
  name() { return 'sub'; }
  parent() { const f = () => super.name() + this.v; return f(); }
  twice(cb) { const own = this; return cb((x) => { own.v = x; return this === own; }); }
}
function loose() { const f = () => typeof this; return f(); }
function strictThis() { const f = () => this; return f(); }
const s = new Sub(1);
let last;
for (let i = 0; i < N; i++) { last = [s.parent(), s.twice((f) => f(i & 3)), loose.call(s), strictThis.call(undefined), strictThis.call(5), strictThis() === undefined]; }
out.push(['this', last, s.v]);

// a scope whose frame is only made on the way out: by an error, an unusual type, a call of the engine
function thrower(i) { let n = i; const f = () => n; if (i % 100 === 99) throw new Error(`no ${f()}`); return f(); }
function around(i) { let m = 0; const g = () => m; m = thrower(i); return g(); }
let errors = 0;
sum = 0;
for (let i = 0; i < N; i++) { try { sum += around(i); } catch (e) { errors++; sum += e.message.length; } }
out.push(['thrown', sum, errors]);
function odd(v) { let w = v; const f = () => w + 1; w = v; return [f(), JSON.stringify(f())]; }
let texts = 0;
for (let i = 0; i < N; i++) texts += odd(i % 50 === 0 ? 'x' : i)[1].length;
out.push(['odd', texts]);

// loops and handlers on a side way
function sideLoop(list) { if (typeof list === 'number') return list; let t = 0; for (const x of list) t += x; return t; }
function sideTry(f, x) { if (f === null) return x; try { return f(x); } catch { return -x; } }
const bad = (x) => { throw x; };
function mix(i) { return sideLoop(i) + sideLoop(i % 64 === 0 ? [1, i] : 2) + sideTry(null, i) + sideTry(i % 32 === 0 ? bad : null, 3); }
sum = 0;
for (let i = 0; i < N; i++) sum += mix(i);
out.push(['side', sum]);

// a callback made for each call, as in streams
function step(chunk, state, work) {
  const before = state.n;
  work(chunk, (err, val) => { if (err) { state.failed++; return; } if (val != null) state.n += val; if (before !== state.n) state.changed++; });
}
const state = { n: 0, failed: 0, changed: 0 };
for (let i = 0; i < N; i++) step(i & 15, state, i % 10 === 0 ? (c, cb) => cb(c) : (c, cb) => cb(null, c || null));
out.push(['step', state]);

// handlers of functions that have no frame when the error comes: which one gets it, and what it sees
function inner(i) { let at = 'a'; try { at = 'b'; if (i % 40 === 0) null.x; at = 'c'; return at; } catch (e) { return `${at}${e.name[0]}`; } }
function middle(i, f) { let r = 'm'; try { r += f(i); if (i % 90 === 1) throw i; } catch (e) { r += `(${e})`; } finally { r += '!'; } return r; }
function outer(i) { let list = [i]; try { list.push(middle(i, inner)); list.push(middle(i, i % 70 === 3 ? thrower : inner)); if (i % 200 === 7) undefined.y(); } catch (e) { list.push(e instanceof TypeError); } return list.join(); }
let all = 0; const some = [];
for (let i = 0; i < N; i++) { const t = outer(i); all += t.length; if (i % 40 === 0 || i % 90 === 1 || i % 70 === 3 || i % 200 === 7) some.push(t); }
let mark = 0;
for (const t of some) for (let i = 0; i < t.length; i++) mark = (mark * 31 + t.charCodeAt(i)) | 0;
out.push(['handlers', all, some.length, mark, some.slice(0, 4)]);
function caughtHere(f, x) { let n = 0; try { n = 1; n += f(x); } catch { n = -n; } return n; }
function passes(x) { return x + thrower(x); }
sum = 0;
for (let i = 0; i < N; i++) sum += caughtHere(passes, i) + caughtHere((x) => { try { return thrower(x); } finally { sum++; } }, i);
out.push(['caught', sum]);
// a scope made while a handler is there
function scoped(i) { let r = 0; try { let v = i; const f = () => v; v++; if (i % 77 === 5) throw f; { const w = v; const g = () => w + v; r = g(); } } catch (f) { r = f(); } return r; }
sum = 0;
for (let i = 0; i < N; i++) sum += scoped(i);
out.push(['scoped', sum]);

// garbage is collected meanwhile
function grow(i) { let box = { i, text: `${i}` }; const get = () => box; box = { i: get().i + 1, text: get().text + i }; return get; }
let gets = [];
for (let i = 0; i < 20 * N; i++) { const g = grow(i); if (i % 997 === 0) gets.push(g); }
out.push(['grow', gets.map((g) => g().i).join(), gets.at(-1)().text]);
// (as Node says)
const wants = [
  '["counter",4504500]',
  '["kept","3,1003,2003,3003,4003,5003"]',
  '["nested",-31500]',
  '["this",["base2",true,"object",null,5,true],3]',
  '["thrown",4452229,30]',
  '["odd",10916]',
  '["side",9080573]',
  '["step",{"n":20368,"failed":262,"changed":2550}]',
  '["handlers",35604,167,-1927452245,["0,mbT!,mbT!","1,mc(1)!,mc(1)!","3,mc!,m3!","7,mc!,mc!,true"]]',
  '["caught",13361970]',
  '["scoped",8945709]',
];
for (let i = 0; i < wants.length; i++) assert.strictEqual(JSON.stringify(out[i]), wants[i]);
assert.strictEqual(out.at(-1)[1], Array.from({ length: 61 }, (_, i) => i * 997 + 1).slice(0, gets.length).join());
assert.strictEqual(out.at(-1)[2], '5982059820');
