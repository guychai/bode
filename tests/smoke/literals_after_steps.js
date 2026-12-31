// Object literals whose first object the interpreter made, as there was no room for machine code to do it: the rest is done in machine code, with the same result.
const assert = require('assert');
const kept = new WeakMap(), key = Symbol('key');
const check = (o) => { if (typeof o !== 'object') throw new TypeError('no object'); };
class Made {
  constructor(type, options = undefined) {
    if (arguments.length === 0) throw new TypeError('missing');
    if (options != null) check(options, 'options', 6);
    kept.set(this, { type: `${type}`, first: !!options?.first, second: !!options?.second, third: Boolean(options?.[key]), a: 1, b: null, c: 'c', d: 4.5, e: undefined, f: [type], g: -0, [`${type}h`]: 8, i: 9 });
  }
}
const names = 'type,first,second,third,a,b,c,d,e,f,g,xh,i';
function round(times, options, first, second, third) {
  for (let i = 0; i < times; i++) {
    const o = kept.get(new Made('x', options));
    if (o.type !== 'x' || o.first !== first || o.second !== second || o.third !== third || o.a !== 1 || o.b !== null || o.c !== 'c' || o.d !== 4.5 || o.e !== undefined || o.f[0] !== 'x' || !Object.is(o.g, -0) || o.xh !== 8 || o.i !== 9) assert.fail(`${i}: ${JSON.stringify(o)}`);
    if (i % 997 === 0) assert.strictEqual(Object.keys(o).join(), names);
  }
}
round(60000, undefined, false, false, false);
round(60000, { second: 1 }, false, true, false);
round(20000, { first: 1, [key]: 1 }, true, false, true);
// a setter and a constant of the prototype say nothing to a literal
let called = 0;
Object.defineProperty(Object.prototype, 'first', { configurable: true, get() { return 'proto'; }, set() { called++; } });
Object.defineProperty(Object.prototype, 'i', { configurable: true, writable: false, value: 'constant' });
round(20000, { first: 1 }, true, false, false);
round(20000, undefined, false, false, false);
delete Object.prototype.first; delete Object.prototype.i;
assert.strictEqual(called, 0);
round(20000, { second: 1 }, false, true, false);
// the prototype of literals gets another shape on the way
for (let n = 0; n < 30; n++) { Object.prototype[`p${n}`] = n; round(500, { second: 1 }, false, true, false); delete Object.prototype[`p${n}`]; }
console.log('literals_after_steps: ok');
