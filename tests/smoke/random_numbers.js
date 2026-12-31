// Math.random in machine code: numbers from 0 up to 1, spread evenly, never the same twice, and the state goes on between the ways it is called
'use strict';
const assert = require('node:assert');
const COUNT = 200000, places = new Array(16).fill(0), low = new Array(16).fill(0), seen = new Set();
let sum = 0, pairs = 0, last = 0;
const { random } = Math;
for (let i = 0; i < COUNT; i++) {
  const x = i % 1000 === 7 ? Reflect.apply(random, Math, []) : i & 1 ? Math.random() : random();
  if (!(x >= 0 && x < 1)) assert.fail(`${x}`);
  assert(Number.isInteger(x * 2 ** 53));
  places[Math.floor(x * 16)]++;
  low[(x * 2 ** 53) % 16]++;
  if (x > last) pairs++;
  sum += last = x;
  seen.add(x);
}
assert.strictEqual(seen.size, COUNT);
assert(Math.abs(sum / COUNT - 0.5) < 0.01, `${sum / COUNT}`);
assert(Math.abs(pairs / COUNT - 0.5) < 0.01, `${pairs}`);
for (const n of [...places, ...low]) assert(Math.abs(n / (COUNT / 16) - 1) < 0.08, `${places} ${low}`);

// another function in its place, once the code is hot
function pick(n) { let r = 0; for (let i = 0; i < n; i++) r = Math.random(); return r; }
pick(5000);
Math.random = () => 7;
assert.strictEqual(pick(3), 7);
Math.random = random;
assert(pick(3) < 1);
