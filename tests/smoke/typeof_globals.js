'use strict';
// `typeof` of globals in code that is hot, while they come, go and change what they are.
const assert = require('assert'), vm = require('vm');
const read = new Function('n', 'let s = ""; for (let i = 0; i < n; i++) s = typeof one + typeof two + typeof three + typeof Proxy; return s;');
const hot = (want) => { for (let i = 0; i < 5; i++) assert.strictEqual(read(1000), want + 'function'); };

hot('undefinedundefinedundefined');
globalThis.one = 1;
hot('numberundefinedundefined');
globalThis.one = 'text';
hot('stringundefinedundefined');
delete globalThis.one;
hot('undefinedundefinedundefined');
let asked = 0;
Object.defineProperty(globalThis, 'two', { configurable: true, get() { asked++; return asked % 2 ? 1n : Symbol.iterator; } });
hot('undefinedsymbolundefined');
assert.strictEqual(asked, 5000);
Object.defineProperty(globalThis, 'two', { configurable: true, get() { throw new RangeError('two'); } });
assert.throws(() => read(1), RangeError);
Object.defineProperty(globalThis, 'two', { configurable: true, writable: true, value: null });
hot('undefinedobjectundefined');
// one comes for another, so that there are as many as before
globalThis.other = 1;
hot('undefinedobjectundefined');
delete globalThis.other;
globalThis.one = 2n;
hot('bigintobjectundefined');
delete globalThis.one;
globalThis.other = 1;
hot('undefinedobjectundefined');
delete globalThis.other;
// a property of the prototype
Object.prototype.one = () => 1;
hot('functionobjectundefined');
delete Object.prototype.one;
hot('undefinedobjectundefined');
// a declaration hides the property, and is not to be read too early
globalThis.three = 3;
hot('undefinedobjectnumber');
vm.runInThisContext(`{ let early; try { early = (${read})(1); } catch (err) { early = err; } globalThis.early = early; } let three = true;`);
assert(early instanceof ReferenceError, String(early));
hot('undefinedobjectboolean');
vm.runInThisContext('three = undefined');
hot('undefinedobjectundefined');
// another realm has its own
const other = vm.runInNewContext(`(${read})`, { one: 1 });
for (let i = 0; i < 5; i++) assert.strictEqual(other(1000), 'numberundefinedundefinedfunction');
hot('undefinedobjectundefined');
console.log('ok');
