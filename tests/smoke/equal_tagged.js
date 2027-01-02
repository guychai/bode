// Deep equality asks for `Symbol.toStringTag` of both sides, and a getter may answer something else each time.
const util = require('node:util'), assert = require('node:assert');
let hits = 0;
const out = [], say = (name, f) => { hits = 0; let v; try { v = f(); } catch (e) { v = e.name; } out.push(`${name}: ${v}, asked ${hits} times`); };
const equal = util.isDeepStrictEqual;
const all = (where) => {
  say(`${where}, arrays`, () => equal([1, 2], [1, 2]));
  say(`${where}, the same array`, () => { const a = [1]; return equal(a, a); });
  say(`${where}, arrays in arrays`, () => equal([[1]], [[1]]));
  say(`${where}, other lengths`, () => equal([1, 2], [1]));
  say(`${where}, objects`, () => equal({ a: 1 }, { a: 1 }));
  say(`${where}, arrays in objects`, () => equal({ a: [1] }, { a: [1] }));
  say(`${where}, objects without a prototype`, () => equal(Object.assign(Object.create(null), { a: [1] }), Object.assign(Object.create(null), { a: [1] })));
  say(`${where}, a map`, () => equal(new Map([[1, [2]]]), new Map([[1, [2]]])));
  say(`${where}, texts`, () => equal('a', 'a'));
  say(`${where}, loosely`, () => { assert.deepEqual([1], [1]); return true; });
  say(`${where}, in part`, () => { assert.partialDeepStrictEqual([1], [1]); return true; });
};
all('no getter');
for (const [name, on] of [['Object.prototype', Object.prototype], ['Array.prototype', Array.prototype]]) {
  Object.defineProperty(on, Symbol.toStringTag, { configurable: true, get() { hits++; return `T${hits}`; } });
  all(`${name}, another each time`);
  Object.defineProperty(on, Symbol.toStringTag, { configurable: true, get() { hits++; return 'T'; } });
  all(`${name}, always the same`);
  delete on[Symbol.toStringTag];
}
all('no getter any more');
// what has just been looked at changes: each object alone, by a value, by another prototype, and in another realm
const once = (where) => say(where, () => [equal([1], [1]), equal({ a: 1 }, { a: 1 }), equal({ a: [1] }, { a: [1] })].join());
const getter = { configurable: true, get() { hits++; return `T${hits}`; } };
for (const [name, on] of [['Array.prototype', Array.prototype], ['Object.prototype', Object.prototype]]) {
  once(`before ${name}`);
  Object.defineProperty(on, Symbol.toStringTag, getter);
  once(`with ${name}`);
  Object.defineProperty(on, Symbol.toStringTag, { configurable: true, value: 'T' });
  once(`a value on ${name}`);
  delete on[Symbol.toStringTag];
}
once('before another prototype');
Object.setPrototypeOf(Array.prototype, Object.create(Object.prototype, { [Symbol.toStringTag]: getter }));
once('with another prototype');
Object.setPrototypeOf(Array.prototype, Object.prototype);
once('with the usual one');
const [a, b, give, take] = require('node:vm').runInNewContext('[[1], [1], (g) => Object.defineProperty(Array.prototype, Symbol.toStringTag, g), () => delete Array.prototype[Symbol.toStringTag]]');
const there = (where) => say(where, () => [equal(a, b), equal([1], [1])].join());
there('arrays of another realm');
give(getter);
there('with a tag there');
take();
there('without it');
console.log(out.join('\n'));
