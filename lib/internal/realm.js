'use strict';
// What every realm of the program gets on top of the engine's globals: the main one and the contexts of node:vm.
const { getOption } = require('internal/options');

/** --disable-proto: `__proto__` is gone from Object.prototype, or fails when it is used. */
function disableProto({ prototype }) {
  const mode = getOption('--disable-proto');
  if (mode === 'delete') delete prototype.__proto__; // eslint-disable-line no-proto
  if (mode !== 'throw') return;
  const fail = () => { throw Object.assign(new Error('Accessing Object.prototype.__proto__ has been disallowed with --disable-proto=throw'), { code: 'ERR_PROTO_ACCESS' }); };
  Object.defineProperty(prototype, '__proto__', { __proto__: null, get: fail, set: fail, enumerable: false, configurable: true });
}

/** @param allowWasm false when the context may not compile WebAssembly (`codeGeneration.wasm`) */
function installInto(global, allowWasm = true) {
  require('internal/intl/index').install(global);
  require('internal/wasm').install(global, allowWasm);
  if (getOption('--disable-proto')) disableProto(global.Object);
}
module.exports = { installInto };
