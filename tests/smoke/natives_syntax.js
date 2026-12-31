'use strict';
// --allow-natives-syntax: %HaveSameMap and %CollectGarbage, which nothing shows but the syntax.
require('v8').setFlagsFromString('--allow-natives-syntax');
const same = (a, b) => new Function('a', 'b', 'return %HaveSameMap(a, b)')(a, b);
class A { constructor() { this.x = 1; this.y = 2; } }
const a = new A(), b = new A();
console.log(same(a, b), same(a, new Date()), same({ x: 1 }, { x: 2 }), same({ x: 1, y: 1 }, { y: 1, x: 1 }), same(a, a));
b.z = 1;
console.log(same(a, b));
let held = new WeakRef({ big: new Array(1000) });
setTimeout(() => {
  (0, eval)('%CollectGarbage(0)');
  console.log(held.deref());
  console.log(Object.getOwnPropertyNames(globalThis).filter((name) => name.includes('%')));
  try { new Function('%NoSuchThing()'); } catch (err) { console.log(err.name); }
}, 10);
