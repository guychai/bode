// Flags: --expose-gc
// `instanceof` in hot code, which keeps what is above what: the answers have to stay right when prototypes change, when a proxy is among them, and when classes die and
// others take their places.
const assert = require('assert');
let seed = 12345;
const rand = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
// the same, asked step by step
const above = (o, C) => {
  if ((typeof o !== 'object' && typeof o !== 'function') || o === null) return false;
  for (let p = Reflect.getPrototypeOf(o); p !== null; p = Reflect.getPrototypeOf(p)) if (p === C.prototype) return true;
  return false;
};
const is = (o, C) => o instanceof C;
const four = (o, A, B, C, D) => (o instanceof A ? 1 : 0) + (o instanceof B ? 2 : 0) + (o instanceof C ? 4 : 0) + (o instanceof D ? 8 : 0);
const make = (n) => {
  const list = [class {}];
  while (list.length < n) { const Base = list[rand(list.length)]; list.push(rand(8) ? class extends Base {} : class {}); }
  return list;
};
const look = (classes, objects, times, what) => {
  for (let i = 0; i < times; i++) {
    const o = objects[rand(objects.length)], C = classes[rand(classes.length)], D = classes[rand(classes.length)];
    if (is(o, C) !== above(o, C)) assert.fail(`${what}: is ${is(o, C)} in round ${i}`);
    const n = (above(o, C) ? 1 : 0) + (above(o, D) ? 2 : 0) + (above(o, Object) ? 4 : 0) + (above(o, Array) ? 8 : 0);
    if (four(o, C, D, Object, Array) !== n) assert.fail(`${what}: four is ${four(o, C, D, Object, Array)}, not ${n}, in round ${i}`);
  }
};

const classes = make(60), others = [1, 'text', null, undefined, true, 5n, Symbol('s'), [], {}, () => 1, Object.create(null), new Map()];
const objects = classes.map((C) => new C()).concat(others);
look(classes, objects, 20000, 'as made');

// other prototypes for prototypes, for objects and for functions
for (let i = 0; i < 200; i++) {
  const A = classes[rand(60)], B = classes[rand(60)], how = rand(4);
  if (how === 0) { try { Object.setPrototypeOf(A.prototype, rand(6) ? B.prototype : null); } catch (e) { assert.match(e.message, /Cyclic/); } }
  else if (how === 1) Object.setPrototypeOf(objects[rand(60)], B.prototype);
  else if (how === 2) objects[rand(60)] = Object.create(objects[rand(60)]);
  else objects[rand(60)] = new A();
  look(classes, objects, 60, `change ${i}`);
}
function Old() {}
const old = new Old();
for (let i = 0; i < 3000; i++) assert.strictEqual(is(old, Old), true);
Old.prototype = {};
for (let i = 0; i < 3000; i++) { assert.strictEqual(is(old, Old), false); assert.strictEqual(is(new Old(), Old), true); }
Old.prototype = 1;
for (let i = 0; i < 300; i++) assert.throws(() => is(old, Old), TypeError);

// a proxy is asked each time
let asked = 0, answer = classes[0].prototype;
const proxy = new Proxy({}, { getPrototypeOf() { asked++; return answer; } }), below = Object.create(Object.create(proxy));
for (let i = 0; i < 3000; i++) {
  answer = classes[i % 3].prototype;
  assert.strictEqual(is(below, classes[0]), above(below, classes[0]));
  assert.strictEqual(is(proxy, classes[1]), above(proxy, classes[1]));
}
assert.ok(asked >= 12000);
function OfProxy() {}
OfProxy.prototype = proxy;
const n = asked;
for (let i = 0; i < 3000; i++) assert.strictEqual(is(below, OfProxy), true);
assert.strictEqual(asked, n);

// classes that die
for (let i = 0; i < 12; i++) {
  const some = make(40);
  look(some, some.map((C) => new C()), 1500, `lot ${i}`);
  globalThis.gc?.();
}
console.log('ok');
