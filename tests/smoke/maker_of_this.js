'use strict';
// A frame shows the name of the `constructor` of its `this`, for the program itself too, whose `this` is `module.exports`.
const assert = require('node:assert');
const frame = (f) => / {4}at (.*) \(/.exec(f().stack.split('\n')[1])[1];
const o = { method() { return new Error('x'); } };
const own = Object.getOwnPropertyDescriptor(Object.prototype, 'constructor');
let me;
const seen = [];
for (const value of [own.value, function Made() {}, class Built {}, 5, own.value]) {
  Object.defineProperty(Object.prototype, 'constructor', { ...own, value });
  me = new Error('x');
  seen.push(/ {4}at (.*) \(/.exec(me.stack.split('\n')[1])[1], frame(() => o.method()));
}
assert.deepStrictEqual(seen, ['Object.<anonymous>', 'Object.method', 'Made.<anonymous>', 'Made.method', 'Built.<anonymous>', 'Built.method', 'Object.<anonymous>', 'Object.method', 'Object.<anonymous>', 'Object.method']);
