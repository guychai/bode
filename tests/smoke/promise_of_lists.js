'use strict';
// What async functions give and promises are resolved with: machine code knows arrays and objects without a `then` by their shape or their prototype, until somebody gives them one.
const say = (...x) => console.log(...x), O = { x: 1 }, B = Object.create(null), log = [];
const kinds = { array: async (x) => [x], empty: async () => [], object: async (x) => ({ x }), nothing: async () => ({}), same: async () => O, bare: async () => B, map: async () => new Map([[1, 2]]), set: async () => new Set([1]),
  derived: async () => new (class L extends Array {})(1, 2), late: async (x) => { await 1; return [x]; }, all: (x) => Promise.all([x, kinds.array(x)]), bytes: async () => new Uint8Array(2), date: async () => new Date(0), fn: async () => say };
const round = async (n) => { const r = []; for (const k of Object.keys(kinds)) { let v; for (let i = 0; i < n; i++) v = await kinds[k](i % 7); r.push(v === say ? 'say' : v); } return r; };
const thenable = (name) => function(resolve) { log.push(name); resolve(name); };
(async () => {
  say(await round(600));
  for (const [name, proto] of [['array', Array.prototype], ['object', Object.prototype], ['map', Map.prototype], ['typed', Object.getPrototypeOf(Uint8Array.prototype)]]) {
    Object.defineProperty(proto, 'then', { value: thenable(name), configurable: true, writable: true });
    // (nothing here may wait for an object: it would be taken for a promise)
    const seen = []; for (const k of Object.keys(kinds)) seen.push(kinds[k](1).then((v) => (typeof v === 'string' ? `then of ${v}` : typeof v)));
    const got = []; for (const p of seen) got.push(await p);
    delete proto.then;
    say(name, got.join(), log.length); log.length = 0;
  }
  say(await round(300));
  // one that has its own, among others of the same shape
  const list = []; for (let i = 0; i < 2000; i++) { const l = [i]; if (i === 1500) l.then = thenable('own'); list.push((async () => l)()); }
  const r = await Promise.all(list); say(r.length, r.filter((x) => typeof x === 'string'), log);
  let n = 0; for (let i = 0; i < 2000; i++) { const l = [i]; if (i % 500 === 499) l.then = thenable('own'); const v = await (async () => l)(); if (v === 'own') n++; } say(n);
  // another prototype, and a getter
  const other = async (p) => Object.setPrototypeOf([1], p), P = Object.create(Array.prototype); let g = 0;
  for (let i = 0; i < 1000; i++) await other(P); Object.defineProperty(P, 'then', { get() { g++; return undefined; } }); for (let i = 0; i < 10; i++) await other(P); say(g);
  // arrays of another realm
  const vm = require('node:vm'), c = vm.createContext({}), make = vm.runInContext('(async (x) => [x])', c); let v; for (let i = 0; i < 1000; i++) v = await make(i); say(v.length, v instanceof Array);
  vm.runInContext('Array.prototype.then = function(f) { f("there"); }', c); say(await make(1), await kinds.array(5));
  try { await (async () => { throw [1]; })(); } catch (e) { say(e); }
})();

// Promise.all and its like with objects among the promises and values: which are asked for `then`, when, and in which order all comes
(async () => {
  await new Promise((r) => setTimeout(r, 50));
  const log = [], O = { a: 1 }, tell = (name) => ({ get then() { log.push('asked ' + name); return undefined; } }), own = (name) => ({ then(f) { log.push('then ' + name); f(name); } }), bad = { get then() { throw 'bad'; } };
  class Kept extends Promise { } const late = (v) => new Promise((r) => setTimeout(r, 0, v)), text = (v) => (typeof v === 'object' && v !== null ? (Array.isArray(v) ? `[${v.map(text)}]` : `{${Object.keys(v).map((k) => k + ':' + text(v[k]))}}`) : String(v));
  const lists = [() => [O, O, O], () => [1, O, [2], () => 1, new Map(), null], () => [O, tell('x'), 1, own('y'), O], () => [Promise.resolve(O), O, late(3), O], () => [Kept.resolve(4), O], () => [O, bad, O], () => [O, Promise.reject('no'), O], () => [O, , O],
    () => [new Proxy({}, { get(t, k) { log.push('proxy ' + String(k)); } }), O], () => new Set([O, 1]), () => [Object.create(null), Object.create({ then: 1 }), O]];
  for (const how of ['all', 'allSettled', 'any', 'race']) for (const make of lists) {
    let r; for (let i = 0; i < 40; i++) { log.length = 0; const order = []; const p = Promise[how](make()).then((v) => { order.push('done'); return text(v); }, (e) => { order.push('failed'); return 'failed ' + text(e?.errors ?? e); });
      Promise.resolve().then(() => order.push(1)).then(() => order.push(2)).then(() => order.push(3)).then(() => order.push(4)); r = await p; await null; r += ' ' + order + ' ' + log; }
    console.log(how, r);
  }
  // Object.prototype gets a then, and loses it
  const all = async () => text(await Promise.all([{ q: 1 }, 2])); console.log(await all()); Object.prototype.then = function(f) { delete Object.prototype.then; f('from above'); }; console.log(await Promise.all([{ q: 1 }, 2]).then(text)); console.log(await all());
})();
