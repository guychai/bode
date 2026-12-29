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
