// The name of a bound function is that of its function as it is now: a name that was calculated and is dead gives its place to other strings, which code made for it must not take for it.
'use strict';
const assert = require('node:assert');
require('node:v8').setFlagsFromString('--expose-gc');
const gc = require('node:vm').runInNewContext('gc');
const named = (f, value) => Object.defineProperty(f, 'name', { value });
const COUNT = 400, places = Array.from({ length: COUNT }, () => new Function('f', 'n', 'let b; for (let i = 0; i < n; i++) b = f.bind(null); return b;'));
let number = 0;
for (let round = 0; round < 12; round++) {
  const functions = Array.from({ length: COUNT }, () => function () {}), first = function () {};
  named(first, 'ab' + (number += 0.5));
  for (const bind of places) for (let k = 0; k < 6; k++) bind(first, 60);
  assert.strictEqual(places[0](first, 1).name, 'bound ab' + number);
  named(first, 'x');
  gc();
  for (let i = 0; i < COUNT; i++) assert.strictEqual(places[i](named(functions[i], 'cd' + (number += 0.5)), 1).name, 'bound cd' + number);
}
console.log('ok');
