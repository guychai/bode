'use strict';
// A typed array as the list of arguments whose `length` is not the one that it is made with: that one counts, as the standard says. (V8 takes as many elements as there are, so that
// there is no text of Node to compare with)
const { strictEqual: same } = require('assert');
const all = function () { return [].map.call(arguments, String).join(); };
const hot = (f, a, want) => { for (let i = 0; i < 2000; i++) same(f(a), want); };
const text = (a) => String.fromCharCode.apply(null, a), args = (a) => all.apply(1, a), by = (a) => Reflect.apply(all, 1, a);
const abc = new Uint8Array([65, 66, 67]), two = (length) => Object.defineProperty(new Uint8Array([65, 66, 67]), 'length', length);
class S extends Uint8Array { get length() { return 1; } }
class K extends Uint8Array {}
for (const f of [text, args, by]) {
  const show = (...c) => (f === text ? String.fromCharCode(...c) : c.join());
  const whole = show(65, 66, 67);
  hot(f, abc, whole);
  hot(f, two({ value: 2 }), show(65, 66));
  if (f !== text) hot(f, two({ get() { return 4; } }), '65,66,67,undefined');
  hot(f, new S(abc), show(65));
  hot(f, new K(abc), whole);
  hot(f, Object.setPrototypeOf(new Uint8Array(3), null), '');
  const TA = Object.getPrototypeOf(Uint8Array.prototype), keep = Object.getOwnPropertyDescriptor(TA, 'length');
  Object.defineProperty(TA, 'length', { get() { return 2; }, configurable: true });
  hot(f, abc, show(65, 66));
  Object.defineProperty(TA, 'length', keep);
  hot(f, abc, whole);
  Object.defineProperty(Uint8Array.prototype, 'length', { value: 1, configurable: true });
  hot(f, abc, show(65));
  delete Uint8Array.prototype.length;
  hot(f, abc, whole);
}
