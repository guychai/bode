'use strict';
// Which objects are what, and natives that every realm needs at once: the same for all realms, though each has its own Intl and WebAssembly.
module.exports = {
  kinds: new WeakMap(), // objects of Intl -> { kind, ...slots }
  intlOf: new WeakMap(), // Object.prototype of a realm -> what gives the realm's classes of Intl by name
  exportsOf: new WeakMap(), // instances of WebAssembly -> their exports
  sortBy: sys.sortBy,
};
