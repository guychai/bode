'use strict';
// Values shared by the parts of the REPL.
const path = require('path');
const { Module } = require('internal/modules/cjs/loader');

/** Option of the REPL that `node` itself starts. */
const kStandalone = Symbol('kStandaloneREPL');

/** Modules offered at the prompt; programs may replace or extend the list. */
const builtinLibs = {
  list: Module.builtinModules.filter((id) => id[0] !== '_' && !id.startsWith('node:')),
  prefixed: [],
};
// (Node also offers those that need an option)
builtinLibs.prefixed = [...new Set([...builtinLibs.list, 'bench', 'bench/reporters', 'dtls', 'quic', 'vfs'].map((id) => `node:${id}`).concat(Module.builtinModules.filter((id) => id.startsWith('node:'))))];

let names;
/** Names of the globals every context has. */
const globalBuiltins = () => (names ??= new Set(require('vm').runInNewContext('Object.getOwnPropertyNames(globalThis)')));

let count = 0;
const resourceName = () => `REPL${++count}`;

/** Where modules are looked for: as if from a file in the current directory. */
function modulePaths() {
  let dir;
  try { dir = process.cwd(); } catch { dir = path.dirname(process.execPath); } // the directory was removed
  return Module._nodeModulePaths(path.join(dir, 'repl'));
}

module.exports = { kStandalone, kSetEditorMode: Symbol('_setEditorMode'), builtinLibs, globalBuiltins, resourceName, modulePaths };
