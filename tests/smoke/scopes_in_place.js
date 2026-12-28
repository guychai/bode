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
];
for (let i = 0; i < wants.length; i++) assert.strictEqual(JSON.stringify(out[i]), wants[i]);
assert.strictEqual(out.at(-1)[1], Array.from({ length: 61 }, (_, i) => i * 997 + 1).slice(0, gets.length).join());
assert.strictEqual(out.at(-1)[2], '5982059820');
