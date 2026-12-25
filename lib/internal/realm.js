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

/** gc(), with --expose-gc. V8 has an enumerable one in the main realm only. */
function installGc(global, enumerable = false) {
  const run = () => {
    const { hasObserver, now, report } = require('internal/perf_observe'), before = now();
    sys.gc();
    if (!hasObserver('gc')) return;
    const { NODE_PERFORMANCE_GC_MAJOR: kind, NODE_PERFORMANCE_GC_FLAGS_FORCED: flags } = require('perf_hooks').constants;
    report('gc', 'gc', before, { kind, flags });
  };
  const gc = { gc(options = undefined) {
    if (options?.execution === 'async') return new Promise((resolve) => { setImmediate(() => { run(); resolve(); }); });
    run();
  } }.gc;
  Object.defineProperty(global, 'gc', { __proto__: null, configurable: false, writable: true, enumerable, value: gc });
}

/** @param allowWasm false when the context may not compile WebAssembly (`codeGeneration.wasm`) */
function installInto(global, allowWasm = true) {
  // proposals that V8 does not have yet
  delete global.Error.prototype.stack;
  for (const name of ['chunks', 'windows', 'join', 'includes']) delete global.Iterator.prototype[name];
  require('internal/intl/index').install(global);
  require('internal/wasm').install(global, allowWasm);
  if (getOption('--disable-proto')) disableProto(global.Object);
  if (global !== globalThis && getOption('--expose-gc')) installGc(global);
}
module.exports = { installGc, installInto };
