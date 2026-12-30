// What functions of another context make has the prototypes of that context, also once the caller is machine code.
const { strictEqual } = require('assert'), vm = require('vm'), { getPrototypeOf } = Object;
const I = vm.runInNewContext('({ keys: Object.keys, values: Object.values, slice: Array.prototype.slice, concat: Array.prototype.concat, from: Array.from, List: Array, list: [1, 2], map: new Map([[1, 2]]), set: new Set([1]), MapIter: Object.getPrototypeOf(new Map().values()), SetIter: Object.getPrototypeOf(new Set().values()) })');
const o = { a: 1 }, own = [1, 2, 3], given = [1, 2, 3]; given.part = I.slice; given.join2 = I.concat;
const cases = {
  keys: [() => I.keys(o), I.List.prototype], values: [() => I.values(o), I.List.prototype], ownKeys: [() => Object.keys(o), Array.prototype], bound: [(f = I.keys.bind(null)) => f(o), I.List.prototype],
  part: [() => given.part(1), getPrototypeOf(given.part(1))], joined: [() => given.join2(own), getPrototypeOf(given.join2(own))], from: [() => I.List.from(own), I.List.prototype], ownFrom: [() => Array.from(I.list), Array.prototype],
  map: [() => I.map.values(), I.MapIter], set: [() => I.set.entries(), I.SetIter], slice: [() => I.list.slice(1), I.List.prototype], spread: [() => [...I.list], Array.prototype],
};
for (const name in cases) { const [f, wanted] = cases[name]; for (let i = 0; i < 3000; i++) strictEqual(getPrototypeOf(f()) === wanted, true, `${name}, round ${i}`); }
// one place that gets functions of both, in turns and late
const list = (f) => f(o);
for (let i = 0; i < 6000; i++) { const inner = i > 3000 ? i % 3 === 0 : i > 2900; strictEqual(getPrototypeOf(list(inner ? I.keys : Object.keys)) === (inner ? I.List : Array).prototype, true, `round ${i}`); }

const assert = require('assert');
// functions bound with the `bind` of either context, called, called by way of `call`, and used with `new`: hot, and with functions of both contexts in turn
const N = 3000;
const there = vm.runInContext(`({ bind: Function.prototype.bind, call: Function.prototype.call, proto: Function.prototype, Object, Array,
  f: function (a, b) { return [this, a, b]; }, C: class { constructor(a, b) { this.a = a; this.b = b; this.t = new.target; } }, has: Object.prototype.hasOwnProperty, slice: Array.prototype.slice, keys: Object.keys })`, vm.createContext({}));
const here = { bind: Function.prototype.bind, call: Function.prototype.call, proto: Function.prototype, Object, Array,
  f: function (a, b) { return [this, a, b]; }, C: class { constructor(a, b) { this.a = a; this.b = b; this.t = new.target; } }, has: Object.prototype.hasOwnProperty, slice: Array.prototype.slice, keys: Object.keys };
const realms = [here, there];
function made(bind, f, self, x) { return bind.call(f, self, x); }
function direct(f, self, x) { return f.bind(self, x); }
for (const own of realms) for (const by of realms) {
  for (let i = 0; i < N; i++) {
    const self = { i }, b = made(by.bind, own.f, self, i), d = direct(own.f, self, i);
    assert.strictEqual(Object.getPrototypeOf(b), own.proto); assert.strictEqual(Object.getPrototypeOf(d), own.proto);
    assert.strictEqual(b.name, 'bound f'); assert.strictEqual(b.length, 1);
    const r = b(7), q = by.call.call(d, null, 8);
    assert(r[0] === self && r[1] === i && r[2] === 7 && q[0] === self && q[2] === 8);
    assert.strictEqual(Object.getPrototypeOf(r), own.Array.prototype);
    const K = made(by.bind, own.C, null, i), o = new K(5), twice = new (direct(K, null, 6))(9);
    assert(o.a === i && o.b === 5 && o.t === own.C && o instanceof own.C && o instanceof K && !('prototype' in K));
    assert(twice.a === i && twice.b === 6 && twice.t === own.C && Object.getPrototypeOf(twice) === own.C.prototype);
  }
}
// native functions of both, bound to `call`, in the same places
const uncurry = (own, by, f) => by.bind.call(own.call, f);
for (const by of realms) {
  const has = realms.map((o) => uncurry(o, by, o.has)), slice = realms.map((o) => uncurry(o, by, o.slice)), keys = realms.map((o) => by.bind.call(o.keys, null));
  for (let i = 0; i < N; i++) {
    const k = i & 1;
    assert(has[k]({ a: 1 }, 'a') && !has[k]({ a: 1 }, 'b'));
    assert.strictEqual(slice[k]([1, 2, 3], 1).length, 2);
    assert.strictEqual(Object.getPrototypeOf(keys[k]({ a: 1 })), realms[k].Array.prototype);
  }
  for (const k of [0, 1]) for (let i = 0; i < N; i++) assert.strictEqual(Object.getPrototypeOf(keys[k]({ a: i })), realms[k].Array.prototype);
}
// methods that take a function, of the other context, and those of ours for its arrays; and functions that are constants where they are called
{
  const twice = (x) => x * 2, odd = (x) => x & 1, theirs = there.Array.prototype, ours = Array.prototype, list = vm.runInContext('[1, 2, 3]', vm.createContext({}));
  const other = Object.getPrototypeOf(list), mapOf = list.map, { keys } = list.constructor.constructor('return Object')(), own = [1, 2, 3];
  assert(other !== ours && other !== theirs);
  const given = Object.assign([1, 2, 3], { map: mapOf, filter: list.filter, some: list.some });
  for (let i = 0; i < 6000; i++) {
    assert.strictEqual(Object.getPrototypeOf(list.map(twice)), other); assert.strictEqual(Object.getPrototypeOf(list.filter(odd)), other);
    assert.strictEqual(Object.getPrototypeOf(own.map(twice)), ours); assert.strictEqual(Object.getPrototypeOf(ours.map.call(list, twice)), ours);
    assert.strictEqual(Object.getPrototypeOf(given.map(twice)), other); assert.strictEqual(Object.getPrototypeOf(given.filter(odd)), other); assert(given.some(odd));
    assert.strictEqual(Object.getPrototypeOf(mapOf.call(own, twice)), other); assert.strictEqual(Object.getPrototypeOf(keys(own)), other);
    const k = i % 3 === 0 ? keys : Object.keys; assert.strictEqual(Object.getPrototypeOf(k(own)), i % 3 === 0 ? other : ours);
  }
}
