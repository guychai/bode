// indexOf, includes and lastIndexOf in arrays with holes, whose prototype may have what is missing, against the standard's own words
'use strict';
const assert = require('assert');
const first = (a, v, from = 0) => { for (let i = from; i < a.length; i++) if (i in a && a[i] === v) return i; return -1; };
const last = (a, v, from = a.length - 1) => { for (let i = from; i >= 0; i--) if (i in a && a[i] === v) return i; return -1; };
const has = (a, v, from = 0) => { for (let i = from; i < a.length; i++) if (Object.is(a[i], v) || a[i] === v) return true; return false; };
const o = {}, VALUES = [1, 0, -0, NaN, 9.5, 'a', 'text' + VALUES_OF(3), '', null, undefined, true, false, o, 5n, 2n ** 70n];
function VALUES_OF(n) { return 'x'.repeat(n); }
const far = [1, 2]; far[100000] = 'a'; far[5] = undefined;
const LISTS = [[], [,], [, , 1], [1, , 1, , 1], [1, , 'a', , 'textxxx', , null, , undefined, , true, , o, , 5n, , 2n ** 70n, , NaN, , 0, ,], [undefined], [, undefined], [NaN, , NaN], [false, , false], [0, , -0], new Array(50), far, VALUES.slice(), VALUES.concat([,], VALUES)];
// (the long one takes nearly all of the time: it is searched in four of the rounds)
const check = (all = true) => {
  for (const a of LISTS) if (all || a.length < 100000) for (const v of VALUES) {
    const said = `${String(v)} in a list of ${a.length}`;
    assert.strictEqual(a.indexOf(v), first(a, v), said);
    assert.strictEqual(a.lastIndexOf(v), last(a, v), said);
    assert.strictEqual(a.includes(v), has(a, v), said);
    for (const from of [0, 1, 2, 5, a.length - 1, a.length]) if (from >= 0) {
      assert.strictEqual(a.indexOf(v, from), first(a, v, from), said);
      assert.strictEqual(a.lastIndexOf(v, from), last(a, v, Math.min(from, a.length - 1)), said);
      assert.strictEqual(a.includes(v, from), has(a, v, from), said);
    }
  }
};
for (let i = 0; i < 20; i++) check(i === 0 || i === 19);
Array.prototype[1] = 'a';
Object.prototype[3] = 1;
check();
delete Array.prototype[1];
delete Object.prototype[3];
check();
// a getter that changes the array while it is searched
const changing = (method, at) => {
  const a = [1, , 3, , 5, 6, 7];
  Object.defineProperty(a, at, { get() { a.length = 5; a[4] = 'new'; return 0; }, configurable: true });
  return [a[method](7), a.length];
};
assert.deepStrictEqual([changing('indexOf', 1), changing('includes', 1), changing('lastIndexOf', 5)], [[-1, 5], [false, 5], [6, 7]]);
const shrinking = [1, , 3, 4];
Object.defineProperty(Array.prototype, 1, { get() { shrinking.length = 2; return 0; }, configurable: true });
assert.deepStrictEqual([shrinking.indexOf(4), shrinking.includes(undefined), shrinking.lastIndexOf(1)], [-1, false, 0]);
delete Array.prototype[1];
assert.strictEqual([1, 2, 3].lastIndexOf(3, -5), -1);
assert.strictEqual([1, 2, 3].lastIndexOf(1, -3), 0);
assert.strictEqual(Array.prototype.lastIndexOf.call({ length: 3, 0: 'a', 2: 'a' }, 'a'), 2);
assert.strictEqual(Array.prototype.lastIndexOf.call('banana', 'a'), 5);
assert.strictEqual(new Uint8Array([1, 2, 1]).lastIndexOf(1), 2);
console.log('ok');
