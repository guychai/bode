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
console.log(out.join('\n'));
