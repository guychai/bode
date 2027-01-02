// Several values pushed at once: onto empty arrays, at every length where there is no room for all of them, and onto arrays that are no plain ones.
'use strict';
const assert = require('node:assert');

const two = (o, a, b) => o.push(a, b);
const three = (o, a, b, c) => o.push(a, b, c);
const five = (o, a, b, c, d, e) => o.push(a, b, c, d, e);
const eight = (o, a, b, c, d, e, f, g, h) => o.push(a, b, c, d, e, f, g, h);
const all = [[2, two], [3, three], [5, five], [8, eight]];
const values = (i) => [i, 't' + i, { i }, i + 0.5, null, undefined, i % 2 === 0, [i]];

// from each length on, and with the room that made it: pushed one by one, a literal, or cut
for (let round = 0; round < 40; round++) {
  for (let from = 0; from < 40; from++) {
    for (const [n, push] of all) {
      const one = [], cut = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40];
      for (let k = 0; k < from; k++) one.push(k + 1);
      cut.length = from;
      const v = values(round);
      for (const o of [one, cut, one.slice()]) {
        assert.strictEqual(push(o, ...v), from + n);
        assert.strictEqual(o.length, from + n);
        for (let k = 0; k < from; k++) if (o[k] !== k + 1) assert.fail(`${k} of ${from} + ${n}: ${o[k]}`);
        for (let k = 0; k < n; k++) if (o[from + k] !== v[k]) assert.fail(`${from} + ${k} of ${n}: ${o[from + k]}`);
      }
    }
  }
}

// one list that gets long, and the lengths that it gives
function long(n) {
  const o = [];
  let sum = 0;
  for (let i = 0; i < n; i++) { sum += o.push(i, -i, 'x'); sum -= o.push(i); sum += o.length; }
  return [o, sum];
}
for (const n of [1, 10, 100, 1000, 20000]) {
  const [o, sum] = long(n);
  let right = 0;
  for (let i = 0; i < n; i++) right += (4 * i + 3) - (4 * i + 4) + (4 * i + 4);
  assert.strictEqual(sum, right);
  assert.strictEqual(o.length, 4 * n);
  for (let i = 0; i < n; i++) if (o[4 * i] !== i || o[4 * i + 1] !== -i || o[4 * i + 2] !== 'x' || o[4 * i + 3] !== i) assert.fail('at ' + i);
}

// the array pushes itself and what it held
const nest = () => { const o = [1]; o.push(o, o[0], o.length); return o; };
for (let i = 0; i < 2000; i++) { const o = nest(); assert.ok(o.length === 4 && o[1] === o && o[2] === 1 && o[3] === 1); }

// others than plain arrays, at a place that is hot
class Mine extends Array {}
for (let i = 0; i < 500; i++) {
  const mine = new Mine();
  assert.strictEqual(three(mine, 1, 2, 3), 3);
  assert.ok(mine instanceof Mine && mine[2] === 3);
  const named = [];
  named.name = 'n';
  assert.strictEqual(three(named, 1, 2, 3), 3);
  assert.deepStrictEqual(Object.keys(named), ['0', '1', '2', 'name']);
  const holes = [, 1, , ];
  assert.strictEqual(three(holes, 1, 2, 3), 6);
  assert.ok(!(0 in holes) && !(2 in holes) && holes[5] === 3);
  const wide = [];
  wide.length = 5;
  assert.strictEqual(three(wide, 1, 2, 3), 8);
  assert.ok(!(4 in wide) && wide[5] === 1);
  const frozen = Object.freeze([1]);
  assert.throws(() => three(frozen, 1, 2, 3), TypeError);
  assert.strictEqual(frozen.length, 1);
  const shut = Object.preventExtensions([1]);
  assert.throws(() => three(shut, 1, 2, 3), TypeError);
  assert.strictEqual(shut.length, 1);
  const stuck = Object.defineProperty([1], 'length', { writable: false });
  assert.throws(() => three(stuck, 1, 2, 3), TypeError);
  assert.strictEqual(stuck.length, 1);
  const like = { length: 2, push: [].push };
  assert.strictEqual(three(like, 1, 2, 3), 5);
  assert.strictEqual(like[4], 3);
}

// a setter that the prototype gets in between
let set = 0;
const before = [];
for (let i = 0; i < 300; i++) three(before, i, i, i);
Object.defineProperty(Array.prototype, 1000, { configurable: true, set() { set++; } });
const o = [];
for (let i = 0; i < 400; i++) three(o, i, i, i);
delete Array.prototype[1000];
assert.strictEqual(set, 1);
assert.strictEqual(o.length, 1200);
assert.ok(!(1000 in o) && o[999] === 333 && o[1001] === 333);
