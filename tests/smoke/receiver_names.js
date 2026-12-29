'use strict';
// What a stack line puts before the dot follows the `constructor` that objects have at that moment, for the frame of a module too.
const assert = require('node:assert');
const own = Object.prototype.constructor;
const names = () => new Error('t').stack.split('\n').filter((l) => /<anonymous> |Object\.asked|Array\.asked|k1\.asked/.test(l)).slice(0, 2).map((l) => l.trim().split(' ')[1]).join(' ');
const asked = function asked() { return names(); };
const set = (value) => Object.defineProperty(Object.prototype, 'constructor', { value, configurable: true, writable: true, enumerable: false });

const seen = [asked.call({})];
set(Array); seen.push(asked.call({}));
set({ k1: function() {} }.k1); seen.push(asked.call({}));
set(Object.defineProperty(class k1 {}, 'name', { value: 'other' })); seen.push(asked.call({}));
set(asked.bind()); seen.push(asked.call({}));
set(5); seen.push(asked.call({}));
set(own); seen.push(asked.call({}));
module.exports[Symbol.toStringTag] = 'Tagged'; seen.push(asked.call({}));
assert.deepStrictEqual(seen, [
  'Object.asked Object.<anonymous>', 'Array.asked Array.<anonymous>', 'k1.asked k1.<anonymous>', 'k1.asked k1.<anonymous>', 'Object.asked Object.<anonymous>', 'Object.asked Object.<anonymous>', 'Object.asked Object.<anonymous>', 'Object.asked Tagged.<anonymous>',
]);
