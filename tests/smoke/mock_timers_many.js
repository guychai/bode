'use strict';
// Thousands of mocked timers: they come in their order, and take no time that grows with the square of their number.
const assert = require('node:assert');
const { mock } = require('node:test');
const count = /^(?:always|dead)/.test(process.env.BODE_GC ?? '') ? 2000 : 100000;
const from = performance.now();
mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
const came = [];
let ends = 0;
const make = (i) => setTimeout(() => came.push(i), i * 7919 % 1000);
const timers = Array.from({ length: count }, (_, i) => make(i));
const every = setInterval(() => { if (++ends === 10) clearInterval(every); }, 100);
for (let i = 0; i < count; i += 3) clearTimeout(timers[i]); // from anywhere in the middle
mock.timers.tick(499);
assert.ok(came.every((i) => i * 7919 % 1000 <= 499));
mock.timers.tick(500);
const wanted = timers.map((_, i) => i).filter((i) => i % 3 !== 0).sort((a, b) => a * 7919 % 1000 - b * 7919 % 1000 || a - b);
assert.deepStrictEqual(came, wanted);
assert.strictEqual(ends, 9);
mock.timers.tick(1000);
assert.strictEqual(ends, 10);

// one that a callback clears does not come; one that it adds counts from the end of the tick
const seen = [];
const other = setTimeout(() => seen.push('cleared'), 20);
setTimeout(() => { seen.push('first'); clearTimeout(other); setTimeout(() => seen.push('added'), 0); }, 10);
setTimeout(() => seen.push('last'), 30);
mock.timers.tick(30);
assert.deepStrictEqual(seen, ['first', 'last', 'added']);
mock.timers.reset();
assert.ok(performance.now() - from < 10000);
console.log('ok');
