'use strict';
// Runs a test of test262 (its harness included) in the whole runtime instead of the bare engine: for
// intl402, as Intl is part of the library. Started by tools/test262.mjs; works in Node.js as well.
const fs = require('node:fs'), vm = require('node:vm');
const host = (global, run) => ({
  global, evalScript: run, gc: () => globalThis.gc?.(),
  createRealm() { const context = vm.createContext({}), inner = (code) => vm.runInContext(code, context); return host(inner('globalThis'), inner); },
  detachArrayBuffer(buffer) { structuredClone(buffer, { transfer: [buffer] }); },
});
const [,, file] = process.argv, define = (name, value) => Object.defineProperty(globalThis, name, { __proto__: null, value, writable: true, configurable: true, enumerable: false });
define('print', console.log);
define('$262', host(globalThis, (code) => vm.runInThisContext(code)));
try { vm.runInThisContext(fs.readFileSync(file, 'utf8'), file); } catch (error) {
  process.stderr.write(`Uncaught ${error?.constructor?.name ?? 'Error'}: ${error?.message ?? error}\n`);
  process.exit(1);
}
