// Machine code relies on the methods of prototypes. When one is replaced, in whatever way, the new one counts from then on: for calls, and for reading it.
//   bode tests/smoke/replaced_method.js
'use strict';
const ways = {
  assign(o, f) { Object.assign(o, { m: f }); },
  assignTwo(o, f) { Object.assign(o, { x: 1 }, { m: f }); },
  assignMore(o, f) { Object.assign(o, { other: 1, m: f, last: 2 }); },
  store(o, f) { o.m = f; },
  keyed(o, f) { o['mm'.slice(1)] = f; },
  reflect(o, f) { Reflect.set(o, 'm', f); },
  define(o, f) { Object.defineProperty(o, 'm', { value: f }); },
  remove(o, f) { delete o.m; o.m = f; },
  sloppyWith(o, f) { Function('o', 'f', 'with (o) { m = f; }')(o, f); },
  below(o, f) { Reflect.set({}, 'm', f, o); },
  accessor(o, f) { Object.defineProperty(o, 'm', { get() { return f; }, configurable: true }); Object.defineProperty(o, 'm', { value: f, writable: true, enumerable: true }); },
  fromEntries(o, f) { for (const [k, v] of Object.entries({ m: f })) o[k] = v; },
  swap(o, f) { [o.m] = [f]; },
};
const bad = [];
for (const [name, way] of Object.entries(ways)) for (const kind of ['literal', 'class', 'root']) {
  const run = Function('return function (o) { let t = 0; for (let i = 0; i < 300; i++) t += o.m(); return t; }')();
  const get = Function('return function (o) { let t; for (let i = 0; i < 300; i++) t = o.m; return t; }')();
  const proto = kind === 'literal' ? { m() { return 1; } } : kind === 'class' ? class { m() { return 1; } }.prototype : Object.prototype;
  if (kind === 'root') Object.prototype.m = () => 1;
  const o = kind === 'root' ? { a: 1 } : Object.create(proto);
  for (let i = 0; i < 20; i++) { run(o); get(o); }
  for (let v = 2; v < 6; v++) {
    const f = () => v; way(proto, f);
    if (run(o) !== 300 * v || get(o) !== f) { bad.push(name + ' ' + kind + ' ' + v); break; }
    for (let i = 0; i < 20; i++) run(o);
  }
  delete Object.prototype.m; delete Object.prototype.other; delete Object.prototype.last; delete Object.prototype.x;
}
if (bad.length) { console.log('WRONG: ' + bad.join(', ')); process.exitCode = 1; } else console.log('fine');
