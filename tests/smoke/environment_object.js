// process.env as a program sees it: an ordinary object, not a proxy, and one that others can inherit from without changing it.
'use strict';
for (const k of Object.keys(process.env)) if (k !== 'PATH') delete process.env[k];
process.env.PATH = '/bin';

{ // inherited
  const env = Object.create(process.env);
  env.ZZ = 1; console.log(process.env.ZZ, env.ZZ, Object.keys(env), Object.hasOwn(env, 'ZZ'));
  env.PATH = 2; console.log(process.env.PATH === '2', env.PATH, Object.hasOwn(env, 'PATH'));
  delete env.ZZ; console.log(env.ZZ);
  console.log(Reflect.set(process.env, 'Q1', 5, env), process.env.Q1, env.Q1, typeof env.Q1);
  const o = {}; console.log(Reflect.set(process.env, 'Q2', 5, o), process.env.Q2, o);
  class E extends Object {} ; const e = Object.setPrototypeOf({ a: 1 }, process.env); e.a = 2; e.b = Symbol.iterator; console.log(process.env.a, process.env.b, typeof e.b);
  Object.defineProperty(env, 'D', { value: 3 }); console.log(process.env.D, env.D);
  try { env[Symbol.for('s')] = 1; console.log('symbol', Object.getOwnPropertySymbols(env).length); } catch (x) { console.log(x.message); }
  function hot(v) { const t = Object.create(process.env); t.HOT = v; return t.HOT; } let n = 0; for (let i = 0; i < 3000; i++) n += hot(i); console.log(n, process.env.HOT);
  console.log(Reflect.set(process.env, 'Q3', 7), typeof process.env.Q3, Reflect.set(5 === 5 ? process.env : 0, 'Q4', 1, 7));
}

{ // prototypes
  const e = process.env, i = Object.create(e);
  console.log('toString' in e, 'nope' in e, e.__proto__ === Object.prototype, Object.getPrototypeOf(e) === Object.prototype, i.__proto__ === e, typeof e.toString, e.constructor === Object, Object.getPrototypeOf(Object.getPrototypeOf(e)) === Object.prototype, String(e), Object.hasOwn(e, 'toString'));
  console.log(typeof e.hasOwnProperty, e.hasOwnProperty('PATH'), 'toString' in i, 'PATH' in i);
}

{ // described
  const e = process.env, p = Object.getPrototypeOf(e), util = require('util');
  console.log(Reflect.ownKeys(p), Object.getOwnPropertyDescriptor(p, 'constructor'), p.constructor?.name, e.constructor.name, Object.prototype.toString.call(e), Object.isFrozen(p));
  process.env = { __proto__: null }; process.env = e; for (const k of Object.keys(e)) if (k !== 'PATH') delete e[k]; e.PATH = '/bin';
  console.log(util.inspect(e), util.inspect(Object.create(e)), Object.keys(e));
  const w = []; for (const k in Object.create(e)) w.push(k); console.log(w);
  p.fromProto = 4; console.log(e.fromProto, 'fromProto' in e); for (const k in e) console.log(k); delete p.fromProto;
  Object.defineProperty(Object.prototype, 'acc', { get() { return this === e ? 'env' : this === i ? 'inheritor' : 'other'; }, set(v) { console.log('set', v, this === e, this === i); }, configurable: true });
  const i = Object.create(e); console.log(e.acc, i.acc); e.acc = 1; i.acc = 2; console.log(Object.keys(i), Object.keys(e)); delete e.acc; delete Object.prototype.acc;
  Object.defineProperty(Object.prototype, 'ro', { value: 1, writable: false, configurable: true }); console.log(Reflect.set(i, 'ro', 2), Reflect.set(e, 'ro', 2), e.ro); delete e.ro; delete Object.prototype.ro;
  try { Object.setPrototypeOf(e, { zz: 1 }); console.log(e.zz); } catch (x) { console.log(x.message); }
  console.log({ ...i }, Object.assign({}, e), JSON.stringify(e), structuredCloneTry(e));
  function structuredCloneTry(v) { try { return structuredClone(v); } catch (x) { return x.message; } }
  class Q { constructor() { return Object.create(e); } } class R extends Q { PATH = 'own'; f = 1; } const r = new R(); console.log(r.PATH, e.PATH, e.f, r.f);
}

{ // printed
  const e = process.env, util = require('util'), v8 = require('v8'), assert = require('assert'); for (const k of Object.keys(e)) if (k !== 'PATH') delete e[k]; e.PATH = '/bin';
  console.log(e, { e }, util.format('%j %o %s', e, e, e), util.inspect(e, { showProxy: true }));
  console.log(util.types.isProxy(e), util.types.isExternal(e), util.isDeepStrictEqual(e, { PATH: '/bin' }), util.isDeepStrictEqual({ ...e }, { PATH: '/bin' }));
  try { assert.deepStrictEqual(e, { PATH: '/x' }); } catch (x) { console.log(x.message); } try { assert.deepEqual(e, { PATH: '/bin' }); console.log('equal'); } catch (x) { console.log(x.message); }
  console.log(structuredClone({ e })); console.table(e); console.dir(e, { showProxy: true }); console.log(new Proxy(e, {}), util.inspect(new Proxy(e, {}), { showProxy: true }));
}

new (require('node:worker_threads').Worker)(
  'const u = require("util"), e = process.env, i = Object.create(e); i.Q = 1; console.log(e, u.types.isProxy(e), e.Q, i.Q)', { eval: true, env: { A: 1 } });
