'use strict';
// Runs source text: that of --eval, of standard input, or a worker's.
const path = require('path');
const { getOption } = require('internal/options');
const { pathToFileURL } = require('internal/url');
const { runWithLoader, needsLoader } = require('internal/modules/run_main');
const hooks = require('internal/inspector/hooks');
const { codes: { ERR_EVAL_ESM_CANNOT_PRINT } } = require('internal/errors');

const inputType = () => getOption('--input-type');
const detects = () => getOption('--experimental-detect-module') !== false && inputType() === '';
const isTypeError = (err) => err.code === 'ERR_INVALID_TYPESCRIPT_SYNTAX' || err.code === 'ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX';
const strip = (source) => require('internal/typescript').stripModuleTypes(source, '[eval]');
const stripsTypes = () => getOption('--strip-types') !== false && require('internal/typescript').available;

/** An ES module begins without a pause under --inspect-brk. */
function runModule(run) { hooks.beforeMain = undefined; return runWithLoader(run); }
function evalModule(source, print) {
  if (print) throw new ERR_EVAL_ESM_CANNOT_PRINT();
  return runModule(() => require('internal/modules/esm/loader').evalModule(source));
}
/** An ES module that may turn out to be TypeScript. */
function evalMaybeTyped(source, print) {
  if (!stripsTypes()) return evalModule(source, print);
  if (print) throw new ERR_EVAL_ESM_CANNOT_PRINT();
  return runModule(async () => {
    const esm = require('internal/modules/esm/loader');
    if (sys.parseModule(source)) return esm.evalModule(source);
    let plain;
    try { plain = strip(source); } catch (typeError) {
      if (!isTypeError(typeError)) throw typeError;
      try { sys.newSourceModule(esm.evalURL(), source); } catch (err) { err.stack = `${typeError.message}\n\n${err.stack}`; throw err; }
      throw typeError;
    }
    return esm.evalModule(plain);
  });
}
/** Runs what was given on the command line or to a worker; its errors have the line of the source in front of their stack, as those of `vm`. */
function runScriptInThisContext(script) {
  try { return sys.runScriptIn(script); } catch (err) {
    require('internal/binding/contextify').decorate(err);
    require('internal/process/task_queues').evaluated.error = err;
    return sys.passOn(err, true); // or this would be where it was thrown
  }
}
function evalSource(source, name, print) {
  const cjs = require('internal/modules/cjs/loader');
  const type = inputType();
  if (type === 'module') return evalModule(source, print);
  if (type === 'module-typescript') return evalModule(strip(source), print);
  if (type === 'commonjs-typescript') source = strip(source);
  let cwd;
  try { cwd = process.cwd(); } catch { cwd = path.dirname(process.execPath); }
  const m = new cjs.Module(name);
  m.filename = path.join(cwd, name);
  m.paths = cjs.Module._nodeModulePaths(cwd);
  const compile = (text) => sys.compileScript(text, name, pathToFileURL(m.filename).href, 0, 0);
  let script;
  try { script = compile(source); } catch (err) {
    if (detects() && cjs.isModuleSyntaxError(err, source)) return evalMaybeTyped(source, print);
    if (type !== '' || !(err instanceof SyntaxError) || !stripsTypes()) throw err;
    try {
      const plain = strip(source);
      try { script = compile(plain); } catch (e) {
        if (detects() && cjs.isModuleSyntaxError(e, plain)) return evalModule(plain, print);
        throw e;
      }
    } catch (typeError) {
      if (!isTypeError(typeError)) throw typeError;
      if (typeError.message !== err.message) { // (else it is said already)
        const lines = err.stack.split('\n');
        lines.splice(3, 0, typeError.message);
        err.stack = lines.join('\n');
      }
      throw err;
    }
  }
  for (const id of cjs.Module.builtinModules) {
    if (id.includes('/') || id[0] === '_' || id.startsWith('node:') || (id !== 'crypto' && Object.hasOwn(globalThis, id))) continue; // here crypto is the module, not WebCrypto
    require('internal/util').defineLazy(globalThis, id, () => cjs.loadBuiltin(cjs.builtinId(id)), false);
  }
  const runScriptInContext = () => {
    // `module` replaces the global of that name for the built-in module
    for (const [key, value] of Object.entries({ __filename: name, module: m, exports: m.exports, __dirname: '.', require: cjs.makeRequire(m) })) Object.defineProperty(globalThis, key, { __proto__: null, value, writable: true, enumerable: true, configurable: true });
    // traces have this frame below the code's own
    const wrapper = sys.compileFunction('\n\n\n\n\n  return (main) =>     main();', `${name}-wrapper`, '', name)();
    const result = wrapper(() => { hooks.beforeMain?.(); return runScriptInThisContext(script); });
    if (!print) return;
    const show = () => console.log(result);
    process.on('exit', show);
    process.once('beforeExit', () => { show(); process.off('exit', show); });
  };
  if (needsLoader()) return runWithLoader(runScriptInContext);
  runScriptInContext();
  return undefined;
}

module.exports = { evalSource, evalModule };
