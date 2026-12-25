'use strict';
// Starts the program: picks the CommonJS or the ES module loader for the main file, and runs source
// text given with --eval, on standard input or to a worker.
const path = require('path');
const { getOption } = require('internal/options');
const { triggerUncaughtException } = require('internal/task_queues');
const { cwdURL } = require('internal/resolve');
const { URL, pathToFileURL } = require('internal/url');
const { codes: { ERR_EVAL_ESM_CANNOT_PRINT } } = require('internal/errors');

let mainPromise;
/** Runs `callback` once the asynchronous hooks are ready and what --import names has been loaded. */
function runWithLoader(callback) {
  const esm = require('internal/esm');
  mainPromise = (async () => {
    try {
      esm.waitForHooks();
      const parentURL = cwdURL();
      for (const specifier of getOption('--import')) await esm.importModule(specifier, parentURL);
      await callback();
    } catch (err) { triggerUncaughtException(err, true); }
  })();
  return mainPromise;
}
const needsLoader = () => getOption('--import').length > 0 || (getOption('--experimental-loader') ?? []).length > 0;
/** Whether the loop ended although the main module is still waiting for something. */
const isPending = () => mainPromise !== undefined && sys.promiseDetails(mainPromise)[0] === 0;

function usesModuleLoader(file) {
  if (needsLoader()) return true;
  if (!file || file.endsWith('.cjs')) return false;
  if (file.endsWith('.mjs') || file.endsWith('.wasm')) return true;
  if (getOption('--strip-types') !== false) {
    if (file.endsWith('.cts')) return false;
    if (file.endsWith('.mts')) return true;
  }
  return require('internal/resolve').packageType(file) === 'module';
}
function executeUserEntryPoint(main) {
  const cjs = require('internal/cjs');
  const asURL = getOption('--entry-url');
  const file = asURL ? undefined : cjs.Module._findPath(path.resolve(main), null, true) || undefined;
  if (!asURL && !usesModuleLoader(file)) { cjs.wrapLoad(main, null, true); return undefined; }
  if (asURL) require('internal/util').emitExperimentalWarning('--entry-url');
  const url = asURL ? new URL(main, cwdURL()) : pathToFileURL(file || main);
  const esm = require('internal/esm');
  if (needsLoader()) return runWithLoader(() => esm.importMain(url));
  const job = esm.startMain(url.href);
  return job && runWithLoader(async () => { await null; await esm.run(job, true); });
}
/** Runs a data: URL as the main module. */
const runURL = (url) => runWithLoader(() => require('internal/esm').importMain(url));

// ---- source text

const inputType = () => getOption('--input-type');
const detects = () => getOption('--experimental-detect-module') !== false && inputType() === '';
const isTypeError = (err) => err.code === 'ERR_INVALID_TYPESCRIPT_SYNTAX' || err.code === 'ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX';
const strip = (source) => require('internal/typescript').stripModuleTypes(source, '[eval]');
const stripsTypes = () => getOption('--strip-types') !== false && require('internal/typescript').available;

function evalModule(source, print) {
  if (print) throw new ERR_EVAL_ESM_CANNOT_PRINT();
  return runWithLoader(() => require('internal/esm').evalModule(source));
}
/** An ES module that may turn out to be TypeScript. */
function evalMaybeTyped(source, print) {
  if (!stripsTypes()) return evalModule(source, print);
  if (print) throw new ERR_EVAL_ESM_CANNOT_PRINT();
  return runWithLoader(async () => {
    const esm = require('internal/esm');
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
function evalSource(source, name, print) {
  const cjs = require('internal/cjs');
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
      const lines = err.stack.split('\n');
      lines.splice(3, 0, typeError.message);
      err.stack = lines.join('\n');
      throw err;
    }
  }
  for (const id of cjs.Module.builtinModules) {
    if (id.includes('/') || id[0] === '_' || id.startsWith('node:') || (id !== 'crypto' && Object.hasOwn(globalThis, id))) continue; // here crypto is the module, not WebCrypto
    require('internal/util').defineLazy(globalThis, id, () => cjs.Module._builtin(id), false);
  }
  const run = () => {
    // `module` replaces the global of that name for the built-in module
    for (const [key, value] of Object.entries({ __filename: name, module: m, exports: m.exports, __dirname: '.', require: cjs.makeRequire(m) })) Object.defineProperty(globalThis, key, { __proto__: null, value, writable: true, enumerable: true, configurable: true });
    // traces have this frame below the code's own
    const wrapper = sys.compileFunction('\n\n\n\n\n  return (main) =>     main();', `${name}-wrapper`, '', name)();
    const result = wrapper(() => sys.runScriptIn(script));
    if (!print) return;
    const show = () => console.log(result);
    process.on('exit', show);
    process.once('beforeExit', () => { show(); process.off('exit', show); });
  };
  if (needsLoader()) return runWithLoader(run);
  run();
  return undefined;
}

/** --check: compiles a file, or source text with the name [eval] or [stdin], without running it. */
function checkSyntax(name, source) {
  const cjs = require('internal/cjs');
  const run = () => {
    let format, text = source, file = name;
    if (text === undefined) {
      file = cjs.Module._findPath(path.resolve(name), null, true);
      if (!file) throw Object.assign(new Error(`Cannot find module '${path.resolve(name)}'`), { code: 'MODULE_NOT_FOUND', requireStack: [] });
      text = require('fs').readFileSync(file, 'utf8');
      if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
      format = cjs.formatOfFile(file);
    } else format = inputType() || undefined;
    if (format?.endsWith('typescript')) { text = require('internal/typescript').stripModuleTypes(text, file); format = format === 'typescript' ? undefined : format.slice(0, -11); }
    if (format === undefined) format = cjs.looksLikeModule(text, file) ? 'module' : 'commonjs';
    if (format === 'module') sys.newSourceModule(path.isAbsolute(file) ? pathToFileURL(file).href : file, text);
    else if (format === 'commonjs') cjs.checkSyntax(text, file) || sys.compileFunction(text, file, 'exports,require,module,__filename,__dirname', file);
  };
  if (needsLoader()) return runWithLoader(run);
  return run();
}

function startPrompt(code) {
  const run = () => require('internal/repl/cli').start(code, evalSource);
  return needsLoader() ? runWithLoader(run) : run();
}

/** Says where the main module is stuck. */
function reportStalled() {
  if (getOption('--warnings') === false) return;
  for (const [url, line, , text] of require('internal/esm').stalledAwaits()) sys.rawDebug(`Warning: Detected unsettled top-level await at ${url}:${line}\n${text}\n^\n\n\n`);
}

module.exports = { runWithLoader, isPending, executeUserEntryPoint, runURL, evalSource, evalModule, checkSyntax, startPrompt, reportStalled };
