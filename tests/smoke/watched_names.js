// Hot code that looks through prototypes for one name relies on that name alone: a library that puts something else there, as bluebird does with Error, costs nothing,
// and what does matter is seen at once.
'use strict';
const { spawnSync } = require('node:child_process');
class A extends Error {}
class B extends A {}
const has = (v, C) => v instanceof C, tag = (v) => Object.prototype.toString.call(v), HOT = 20000;
class Row { constructor(n) { this.n = n; } }
// (these rely on where properties are that the object has, whatever else it gets)
const Table = { a: 1, b: 2, get c() { return this.a; } }, look = () => Table.b + Table.c, trace = (o) => { Error.captureStackTrace(o); return 'stack' in o; };
const base = () => Error.prototype === Object.getPrototypeOf(A.prototype), absent = () => Table.d === undefined;
const settle = async (o) => (await o).n;
const warm = async () => {
  let n = 0;
  const vs = [{}, new B('x')];
  for (let i = 0; i < HOT; i++) { if (has(vs[i % 2], B)) n++; if (tag(i) === '[object Number]') n++; }
  for (let i = 0; i < HOT; i++) { if (base()) n++; if (trace({})) n++; n += look(); }
  for (let i = 0; i < HOT; i++) n += await settle(new Row(1));
  return n;
};
(async () => {
  if (process.argv[2] === 'child') {
    await warm();
    Table.x = 1;
    if (!Error.types) Object.defineProperty(Error, 'types', { value: {}, configurable: true });
    if (!Row.prototype.extra) Row.prototype.extra = () => 1;
    if (!Number.prototype.extra) Number.prototype.extra = () => 1;
    return;
  }
  const child = spawnSync(process.execPath, [__filename, 'child'], { encoding: 'utf8', env: { ...process.env, BODE_JIT: 'log' } });
  console.log('outdated by', child.stderr.split('\n').filter((l) => / changed, with /.test(l)), child.status);
  console.log(await warm());
  // what matters, on each object of the chain
  for (const C of [Error, A]) {
    Object.defineProperty(C, Symbol.hasInstance, { value: (v) => v === C, configurable: true });
    console.log(has(new B('x'), B), has({}, B), has(C, B));
    delete C[Symbol.hasInstance];
    console.log(has(new B('x'), B), has({}, B), has(C, B));
    await warm();
  }
  Object.setPrototypeOf(A, class { static [Symbol.hasInstance]() { return true; } });
  console.log(has({}, B), has(1, B));
  Object.setPrototypeOf(A, Error);
  console.log(has({}, B), has(1, B), has(new A(), B), await warm());
  for (const P of [Number.prototype, Object.prototype]) {
    P[Symbol.toStringTag] = 'Mine';
    console.log(tag(1), tag(new Row(1)));
    delete P[Symbol.toStringTag];
    console.log(tag(1), tag(new Row(1)), await warm());
  }
  for (const P of [Row.prototype, Object.prototype]) {
    for (let i = 0; i < 5; i++) {
      Object.defineProperty(P, 'then', { value(done) { done({ __proto__: null, n: 7, then: undefined }); }, configurable: true, writable: true });
      const got = await settle(new Row(1));
      delete P.then;
      console.log(got, await settle(new Row(1)));
    }
    console.log(await warm());
  }
  // properties that move, change and go
  const all = () => [look(), absent(), base(), trace({})].join(' ');
  for (let i = 0; i < HOT; i++) absent();
  console.log(all());
  Table.d = 5; console.log(all());
  delete Table.x; delete Table.a; console.log(all());
  Table.a = 10; delete Table.d; console.log(all());
  Object.defineProperty(Table, 'b', { get: () => 100 }); console.log(all());
  Object.defineProperty(Table, 'c', { value: 1000 }); console.log(all());
  const { captureStackTrace, stackTraceLimit } = Error;
  delete Error.stackTraceLimit; Error.stackTraceLimit = stackTraceLimit; console.log(all());
  Error.captureStackTrace = () => {}; console.log(all());
  delete Error.captureStackTrace; try { all(); } catch (e) { console.log(e.name, e.message); }
  Error.captureStackTrace = captureStackTrace; console.log(all());
  // an object that has `then` from its prototype, which gets other things and then another `then`
  class Later { then(done) { done(new Row(2)); } }
  let n = 0;
  for (let i = 0; i < HOT; i++) n += await settle(new Later());
  for (let i = 0; i < 6; i++) Later.prototype['x' + i] = i;
  n += await settle(new Later());
  delete Later.prototype.x0;
  n += await settle(new Later());
  // (from here on `then` has another place)
  delete Later.prototype.constructor;
  n += await settle(new Later());
  Later.prototype.then = function(done) { done(new Row(100)); };
  n += await settle(new Later());
  delete Later.prototype.then;
  console.log(n, await settle(new Later()));
})();
