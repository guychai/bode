'use strict';
// Entry point of the Node runtime. Compiled as a function of `sys` (see src/node_bind.blood).
//
// Library modules are wrapped as functions of (exports, require, module, process, sys);
// `require` here only finds library modules.

const loaded = { __proto__: null };
const names = new Set(sys.builtinNames());
const process = { __proto__: null };
// (a program may put something else in its place)
const push = Function.prototype.call.bind(Array.prototype.push);

function requireBuiltin(id) {
  let m = loaded[id];
  if (m !== undefined) return m.exports;
  const fn = sys.compileBuiltin(id, 'exports, require, module, process, sys');
  if (fn === undefined) throw new Error(`No such built-in module: ${id}`);
  m = loaded[id] = { id, exports: {}, loaded: false };
  if (process.moduleLoadList !== undefined) push(process.moduleLoadList, `NativeModule ${id}`);
  try { fn(m.exports, requireBuiltin, m, process, sys); } catch (err) { delete loaded[id]; throw err; }
  m.loaded = true;
  return m.exports;
}
requireBuiltin.names = names;
requireBuiltin.loaded = loaded;
loaded['internal/builtins'] = { id: 'internal/builtins', exports: requireBuiltin, loaded: true };

sys.setPrepareStackTrace((...args) => requireBuiltin('internal/callsite').prepare(...args));
{
  // what a program finds, and may replace; the engine itself does this without a call
  const ErrorPrepareStackTrace = { ErrorPrepareStackTrace(error, trace) {
    let head;
    try { head = Error.prototype.toString.call(error); } catch { head = '<error>'; }
    if (process.sourceMapsEnabled) return requireBuiltin('internal/source_map').prepare(head, trace);
    return trace.length === 0 ? head : `${head}\n    at ${trace.join('\n    at ')}`;
  } }.ErrorPrepareStackTrace;
  sys.setDefaultPrepare(ErrorPrepareStackTrace);
  Object.defineProperty(Error, 'prepareStackTrace', { __proto__: null, value: ErrorPrepareStackTrace, writable: true, enumerable: false, configurable: true });
}
// import() may run before anything else needed the ES module loader; loading it replaces these hooks
const viaLoader = (name) => (...args) => requireBuiltin('internal/modules/esm/loader').hooks[name](...args);
sys.setHooks(viaLoader('resolve'), viaLoader('load'), viaLoader('meta'), viaLoader('dynamic'));
const setup = requireBuiltin('internal/process');
setup(process);
requireBuiltin('internal/globals');
if (sys.writeImage()) requireBuiltin('internal/image').write();
else requireBuiltin('internal/main/run_main_module')();
