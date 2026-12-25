'use strict';
// WebAssembly modules in the ES module loader: `import ... from './x.wasm'` gives the exports of
// an instance linked with other modules, `import source x from './x.wasm'` the WebAssembly.Module.
const { emitExperimentalWarning } = require('internal/util');

const instances = new WeakMap(); // namespace -> the exports of its instance, globals still wrapped
const starting = new Map(); // URL -> what the module of glue code below finds in import.meta

function compile(url, source, shownURL) {
  try { return new WebAssembly.Module(source, { builtins: ['js-string'], importedStringConstants: 'wasm:js/string-constants' }); } catch (err) {
    err.message = `${shownURL}: ${err.message}`;
    Error.captureStackTrace(err, compile);
    throw err;
  }
}

/**
 * The record of a module: JavaScript that imports what the WebAssembly imports and has variables
 * for its exports, so that cycles and missing exports behave as they do between JavaScript modules.
 */
function translate(url, source, shownURL) {
  const module = compile(url, source, shownURL), froms = new Set(), globals = [], names = new Map();
  for (const x of WebAssembly.Module.imports(module)) {
    if (x.module.startsWith('wasm-js:')) throw new WebAssembly.LinkError(`Invalid Wasm import "${x.module}" in ${url}`);
    if (/^wasm(-js)?:/.test(x.name)) throw new WebAssembly.LinkError(`Invalid Wasm import name "${x.name}" in ${url}`);
    if (x.kind === 'global') globals.push(x);
    froms.add(x.module);
  }
  for (const x of WebAssembly.Module.exports(module)) {
    if (/^wasm(-js)?:/.test(x.name)) throw new WebAssembly.LinkError(`Invalid Wasm export name "${x.name}" in ${url}`);
    names.set(x.name, x.kind);
  }
  const start = (imports, set) => {
    emitExperimentalWarning('Importing WebAssembly module instances');
    const values = { __proto__: null };
    [...froms].forEach((from, i) => {
      const exports = instances.get(imports[i]);
      values[from] = imports[i];
      if (exports === undefined) return;
      // a global of another instance is shared, not copied
      values[from] = { __proto__: null, ...imports[i] };
      for (const x of globals) if (x.module === from) values[from][x.name] = exports[x.name];
    });
    const { exports } = new WebAssembly.Instance(module, values);
    let i = 0;
    for (const [name, kind] of names) {
      let value = exports[name];
      if (kind === 'global') { try { value = value.value; } catch { value = undefined; } } // vectors have no value in JavaScript
      set[i++](value);
    }
    return exports;
  };
  const list = [...names.keys()], from = [...froms];
  const code = [
    ...from.map((name, i) => `import * as i${i} from ${JSON.stringify(name)};`),
    ...list.map((name, i) => `let e${i}; export { e${i} as ${JSON.stringify(name)} };`),
    `import.meta.start([${from.map((_, i) => `i${i}`)}], [${list.map((_, i) => `(v) => { e${i} = v; }`)}]);`,
  ].join('\n');
  const id = sys.newSourceModule(url, code);
  starting.set(url, (imports, set) => { starting.delete(url); instances.set(sys.moduleNamespace(id), start(imports, set)); });
  sys.wasmModuleSource(id, module);
  return { id, module };
}
/** Fills the import.meta of a module made by translate(). */
function meta(url, object) {
  const start = starting.get(url);
  if (start === undefined) return false;
  object.start = start;
  return true;
}
module.exports = { translate, meta };
