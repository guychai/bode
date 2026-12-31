'use strict';
// What every realm of the program gets on top of the engine's globals: the main one and the contexts of node:vm.
const { getOption } = require('internal/options');

/** --disable-proto: `__proto__` is gone from Object.prototype, or fails when it is used. */
function disableProto({ prototype }) {
  const mode = getOption('--disable-proto');
  if (mode === 'delete') delete prototype.__proto__; // eslint-disable-line no-proto
  if (mode !== 'throw') return;
  const fail = () => { throw Object.assign(new Error('Accessing Object.prototype.__proto__ has been disallowed with --disable-proto=throw'), { code: 'ERR_PROTO_ACCESS' }); };
  sys.hideFrames(fail);
  Object.defineProperty(prototype, '__proto__', { __proto__: null, get: fail, set: fail, enumerable: false, configurable: true });
}

/** gc(), with --expose-gc. V8 has an enumerable one in the main realm only. */
function installGc(global, enumerable = false) {
  const gc = { gc(options = undefined) {
    const minor = options === true || options?.type === 'minor';
    if (options?.execution === 'async') return new Promise((resolve) => { setImmediate(() => { sys.gc(minor); resolve(); }); });
    sys.gc(minor);
  } }.gc;
  Object.defineProperty(global, 'gc', { __proto__: null, configurable: false, writable: true, enumerable, value: gc });
}

/** For the main realm and shadow realms, which run this file themselves. */
function installInto(global) {
  strip(global);
  require('internal/intl/index').install(global);
  require('internal/wasm').install(global);
}
/**
 * For a context, whose own copy of what it needs comes from `start` and `compile`, see context_library.js. Returns what toLocaleString() of Temporal's classes does there.
 * @param allowWasm false when the context may not compile WebAssembly (`codeGeneration.wasm`)
 */
function installContext(global, start, compile, allowWasm = true) {
  strip(global);
  const own = start(require('internal/builtins'), compile, () => sys.sysOf(start), process);
  own('internal/intl/index').install(global);
  if (!getOption('--jitless')) require('internal/util').defineLazy(global, 'WebAssembly', () => own('internal/wasm').makeWebAssembly(global, allowWasm), false);
  if (getOption('--expose-gc')) installGc(global);
  return (object, locales, options) => own('internal/intl/datetime').temporalToLocale(object, locales, options);
}
function strip(global) {
  // proposals that V8 does not have yet
  delete global.Error.prototype.stack;
  for (const name of ['chunks', 'windows', 'join', 'includes']) delete global.Iterator.prototype[name];
  disableProto(global.Object);
}
module.exports = { disableProto, installGc, installInto, installContext };
