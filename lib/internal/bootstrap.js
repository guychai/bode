'use strict';
// Entry point of the Node runtime. Compiled as a function of `sys` (see src/node_bind.blood).
//
// Library modules are wrapped as functions of (exports, require, module, process, sys);
// `require` here only finds library modules.

const loaded = { __proto__: null };
const names = new Set(sys.builtinNames());
const process = { __proto__: null };

function requireBuiltin(id) {
  let m = loaded[id];
  if (m !== undefined) return m.exports;
  const fn = sys.compileBuiltin(id, 'exports, require, module, process, sys');
  if (fn === undefined) throw new Error(`No such built-in module: ${id}`);
  m = loaded[id] = { id, exports: {}, loaded: false };
  try { fn(m.exports, requireBuiltin, m, process, sys); } catch (err) { delete loaded[id]; throw err; }
  m.loaded = true;
  return m.exports;
}
requireBuiltin.names = names;
requireBuiltin.loaded = loaded;
loaded['internal/builtins'] = { id: 'internal/builtins', exports: requireBuiltin, loaded: true };

sys.setPrepareStackTrace((error, raw, custom) => requireBuiltin('internal/callsite').prepare(error, raw, custom));
// import() may run before anything else needed the ES module loader; loading it replaces these hooks
const viaLoader = (name) => (...args) => requireBuiltin('internal/esm').hooks[name](...args);
sys.setHooks(viaLoader('resolve'), viaLoader('load'), viaLoader('meta'), viaLoader('dynamic'));
const setup = requireBuiltin('internal/process');
setup(process);
requireBuiltin('internal/globals');
requireBuiltin('internal/main')();
