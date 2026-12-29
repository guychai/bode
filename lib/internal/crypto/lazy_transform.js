'use strict';
// A Transform that becomes one only when it is used as a stream: hashes and ciphers seldom are.
const { Transform } = require('stream');
function LazyTransform(options) { this._options = options; }
Object.setPrototypeOf(LazyTransform.prototype, Transform.prototype);
Object.setPrototypeOf(LazyTransform, Transform);
for (const name of ['_readableState', '_writableState']) {
  Object.defineProperty(LazyTransform.prototype, name, {
    __proto__: null, configurable: true, enumerable: true,
    get: [function() {
      Reflect.apply(Transform, this, [this._options]);
      this._writableState.decodeStrings = false;
      return this[name];
    }][0],
    set: [function(value) { Object.defineProperty(this, name, { __proto__: null, value, enumerable: true, configurable: true, writable: true }); }][0],
  });
}
module.exports = LazyTransform;
