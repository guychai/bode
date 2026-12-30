// The names that stack traces and call sites give methods, accessors and functions whose name was changed or removed,
// as in Node.
'use strict';
const place = (e) => e.stack.split('\n')[1].trim().replace(/\/.*\//, '').replace(/trace_names\.js:\d+:\d+/, 'FILE');
const table = (tests) => {
  for (const custom of [false, true]) {
    Error.prepareStackTrace = custom ? (e, [s]) => `\n${[s.getFunctionName(), s.getMethodName(), s.getTypeName()]}` : undefined;
    for (const [name, f] of Object.entries(tests)) try { f(); } catch (e) { console.log(custom ? 'site' : 'trace', name, place(e)); }
  }
  Error.prepareStackTrace = undefined;
};
const make = (text) => (() => function () { throw new Error(text); })();
{
  class T { get x() { throw new Error(); } set x(v) { throw new Error(); } static get s() { throw new Error(); } }
  class U extends T { get q() { return super.x; } }
  const o = { get p() { throw new Error(); }, name: 5 }, x = Object.getOwnPropertyDescriptor(T.prototype, 'x').get;
  const alias = Object.defineProperty({}, 'other', { get: x, set: x }), hidden = {};
  Object.defineProperty(hidden, 'k', { get() { throw new Error(); } });
  Object.defineProperty(hidden, 'k2', { get: function named() { throw new Error(); } });
  table({
    get: () => new T().x, set: () => { new T().x = 1; }, static: () => T.s, below: () => new U().x, super: () => new U().q, literal: () => o.p,
    alias: () => alias.other, number: () => x.call(1), undefined: () => x.call(undefined), foreign: () => x.call({}), hidden: () => hidden.k, named: () => hidden.k2,
  });
}
{
  class M { go() { throw new Error(); } get x() { throw new Error(); } #p() { throw new Error(); } q() { this.#p(); } get #r() { throw new Error(); } t() { return this.#r; } }
  const hidden = Object.defineProperty({}, 'h', { value: make() }), shown = { s: make() }, two = {}, up = { __proto__: { up: make() } };
  two.a = two.b = make();
  const getter = Object.defineProperty({}, 'e', { get: make(), enumerable: true }), sy = Symbol('sy'), symbol = { [sy]: make() }, list = [make()];
  const again = new M(), own = Object.defineProperty(new M(), 'z', { value: M.prototype.go }), x = Object.getOwnPropertyDescriptor(M.prototype, 'x').get;
  again.other = M.prototype.go;
  table({
    hidden: () => hidden.h(), shown: () => shown.s(), two: () => two.a(), up: () => up.up(), getter: () => getter.e, symbol: () => symbol[sy](), list: () => list[0](),
    again: () => again.other(), own: () => own.z(), private: () => new M().q(), 'private getter': () => new M().t(),
    moved: () => M.prototype.go.call({ k: M.prototype.go }), 'moved getter': () => x.call({ get k() { }, l: x }),
  });
}
{
  class D { get y() { throw new Error(); } go() { throw new Error(); } }
  const y = Object.getOwnPropertyDescriptor(D.prototype, 'y').get, go = D.prototype.go;
  const tests = { get: () => new D().y, method: () => new D().go(), 'getter alone': () => y(), alone: () => go(), arrow: () => { throw new Error(); } };
  for (const value of [5, '', 'other', undefined]) {
    for (const f of [y, go, tests.arrow]) Object.defineProperty(f, 'name', { value, configurable: true });
    console.log('-- name', value); table(tests);
  }
  for (const f of [y, go, tests.arrow]) Object.defineProperty(f, 'name', { get: () => 'called', configurable: true });
  console.log('-- a getter'); table(tests);
  for (const f of [y, go, tests.arrow]) delete f.name;
  console.log('-- none'); table(tests);
  for (const value of ['above', 7]) { Object.defineProperty(Function.prototype, 'name', { value }); console.log('-- above', value); table(tests); }
}
