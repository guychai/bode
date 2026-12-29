// Array.prototype.fill writes plain arrays at once: the same as setting one element after the other, for arrays of all kinds, also those that have to go that way.
const assert = require('node:assert');
class Listed extends Array {}
const made = {
  none: () => [], few: () => [1, 2, 3], holes: () => new Array(7), some: () => { const a = [1, 2]; a.length = 9; return a; }, gap: () => [1, , 3, , , 6], long: () => new Array(3000),
  longSome: () => { const a = Array.from({ length: 2000 }, (_, i) => i); a.length = 5000; return a; }, listed: () => new Listed(40), named: () => Object.assign(new Array(5), { name: 'x' }),
  sparse: () => { const a = []; a[100000] = 1; a.length = 100003; return a; }, sealed: () => Object.seal([1, 2, 3]), sealedHoles: () => Object.seal([1, , 3]), frozen: () => Object.freeze([1, 2]),
  fixed: () => Object.defineProperty([1, 2, 3], 'length', { writable: false }), fixedHoles: () => Object.defineProperty(new Array(4), 'length', { writable: false }),
  getter: () => Object.defineProperty([1, 2, 3], 1, { get() { return 'got'; }, set() {}, configurable: true }), like: () => ({ length: 4, 1: 'a' }), bytes: () => new Uint8Array(5),
  proxy: () => new Proxy([1, 2, 3], {}), args: () => (function () { return arguments; })(1, 2, 3),
};
const slow = (a, v, from, to) => {
  const n = a.length, at = (x, none) => { x = x === undefined ? none : Math.trunc(x) || 0; return x < 0 ? Math.max(n + x, 0) : Math.min(x, n); };
  for (let i = at(from, 0), end = at(to, n); i < end; i++) a[i] = v;
  return a;
};
const tell = (f) => { 'use strict'; try { const a = f(); return [a.length, Object.keys(a).length, Object.entries(a).slice(0, 3000).join(';'), Object.entries(a).slice(-20).join(';')].join('|'); } catch (e) { return e.name; } };
const strictSlow = Function('return ' + `(a, v, from, to) => { 'use strict'; return (${slow})(a, v, from, to); }`)();
let checked = 0;
function all() {
  for (const [name, make] of Object.entries(made)) {
    for (const range of [[], [1], [-2], [0, 2], [2, -1], [5], [3, 1], [1, 1e9], [NaN, 4], [6, 7]]) {
      for (const v of ['v', undefined, 7.5]) {
        const got = tell(() => Array.prototype.fill.call(make(), v, ...range)), want = tell(() => strictSlow(make(), v, ...range));
        assert.strictEqual(got, want, `${name} ${range} ${v}`);
        checked++;
      }
    }
  }
}
all();
// a list that grows afterwards, one that is filled twice, and one that is changed by the arguments
const grown = new Array(3).fill(0); for (let i = 0; i < 100; i++) grown.push(i); grown.fill(1, 50);
assert.strictEqual(grown.join(''), '000' + Array.from({ length: 47 }, (_, i) => i).join('') + '1'.repeat(53));
const cut = [1, 2, 3, 4, 5, 6]; cut.fill('x', { valueOf() { cut.length = 2; return 1; } });
assert.deepStrictEqual([cut.length, ...cut], [6, 1, ...'xxxxx']);
const objects = new Array(4).fill({}); objects[0].a = 1; assert.strictEqual(objects[3].a, 1);
// an element of the prototype that takes what is set where nothing is
const taken = [];
Object.defineProperty(Array.prototype, 2, { set(v) { taken.push(v); }, get() { return 'proto'; }, configurable: true });
const watched = new Array(4).fill('w'); delete Array.prototype[2];
assert.deepStrictEqual([taken.join(), Object.keys(watched).join()], ['w', '0,1,3']);
all();
console.log(checked, 'fills');
