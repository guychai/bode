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
