'use strict';
// Which objects are what: the same for all realms, though each has its own Intl and WebAssembly.
module.exports = {
  kinds: new WeakMap(), // objects of Intl -> { kind, ...slots }
  exportsOf: new WeakMap(), // instances of WebAssembly -> their exports
};
