// Calls with a list of more arguments than fit on V8's stack end in a RangeError, as in Node, and not in a list of a million properties. All numbers here are far
// enough from the limit for both. Lists that are no arguments may be as long as they like.
const assert = require('node:assert');
const { Worker, isMainThread, workerData } = require('node:worker_threads');
const list = (n) => new Array(n).fill(1);
function count() { return arguments.length; }
class Base { constructor(...a) { this.n = a.length; } }
class Derived extends Base { constructor(a) { super(...a); } }
const ways = {
  spread: (a) => count(...a), apply: (a) => count.apply(null, a), 'Reflect.apply': (a) => Reflect.apply(count, null, a), new: (a) => new Base(...a).n,
  construct: (a) => Reflect.construct(Base, a).n, super: (a) => new Derived(a).n, max: (a) => Math.max(...a) * a.length, min: (a) => Math.min(...a) * a.length,
  'max, apply': (a) => Math.max.apply(null, a) * a.length, 'min, Reflect.apply': (a) => Reflect.apply(Math.min, null, a) * a.length, push: (a) => [].push(...a),
  bound: (a) => count.bind(null)(...a), fromCharCode: (a) => String.fromCharCode.apply(null, a).length, like: (a) => count.apply(null, { ...a, length: a.length }),
  typed: (a) => count.apply(null, new Uint8Array(a.length)), eval: (a) => (0, eval)(...a) * a.length, 'direct eval': (a) => eval(...a) * a.length,
};
const tooMany = { name: 'RangeError', message: 'Maximum call stack size exceeded' };
const few = isMainThread ? 25000 : 100000, many = isMainThread ? 130000 : 520000;
for (const [name, call] of Object.entries(ways)) {
  for (let i = 0; i < 3; i++) assert.strictEqual(call(list(few)), few, name);
  assert.throws(() => call(list(many)), tooMany, name);
  // the same once the call is machine code
  const short = list(7);
  for (let i = 0; i < 5000; i++) if (call(short) !== 7) assert.fail(name);
  assert.throws(() => call(list(many)), tooMany, `${name}, hot`);
  assert.strictEqual(call(list(few)), few, `${name}, hot`);
}
assert.strictEqual([...list(many)].length, many);
assert.strictEqual([].concat(list(many), list(3)).length, many + 3);
const y = new Array(1e6); y[0] = 1;
assert.throws(() => y.push(...y), tooMany);
assert.strictEqual(y.length, 1e6);
if (isMainThread) {
  new Worker(__filename).on('exit', (code) => assert.strictEqual(code, 0));
  const set = new Set(list(200000).map((_, i) => i)); // the library has no such calls of its own
  new Worker('const p = require("node:worker_threads"); p.parentPort.postMessage(p.workerData.size)', { eval: true, workerData: set }).on('message', (n) => assert.strictEqual(n, 200000));
}
