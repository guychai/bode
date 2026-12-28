// Arrays whose prototype is Object.prototype, looked at by code that has met many shapes: the look for a property went round for ever when the
// table of places had just been emptied.
//
//   ./bode --expose-gc tests/smoke/array_proto_object.js      prints: ok
'use strict';
const read = (o, k) => o[k];
const write = (o, v) => { o.k2 = v; return o.k2; };
const odd = () => Object.setPrototypeOf([1, 2], Object.prototype);
let n = 0;
for (let r = 0; r < 40; r++) {
  for (let i = 0; i < 400; i++) {
    const o = i % 9 === 0 ? odd() : { ['p' + (i % 50)]: 1, k2: i };
    n += write(o, i) + read(o, 'k2') + (read(odd(), 'zz') === undefined ? 1 : 0);
  }
  Object.prototype['w' + r] = 1; // every place that was noted is out of date
  delete Object.prototype['w' + r];
  globalThis.gc?.();
}
if (n !== 6400000) throw new Error(`${n}`);
console.log('ok');
