'use strict';
// Starts the program: picks the CommonJS or the ES module loader for the main file. Source text given with --eval,
// on standard input or to a worker is run by internal/process/execution.
const path = require('path');
const { getOption } = require('internal/options');
const { triggerUncaughtException } = require('internal/process/task_queues');
const { cwdURL } = require('internal/resolve');
const { URL, pathToFileURL } = require('internal/url');
const hooks = require('internal/inspector/hooks');

let mainPromise;
/** Runs `callback` once the asynchronous hooks are ready and what --import names has been loaded. */
function runWithLoader(callback) {
  const esm = require('internal/modules/esm/loader');
  mainPromise = (async () => {
    try {
      esm.waitForHooks();
      const parentURL = cwdURL();
      for (const specifier of getOption('--import')) await esm.importModule(specifier, parentURL);
      hooks.beforeMain?.();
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
function executeUserEntryPoint(main = process.argv[1]) {
  const { Module, wrapModuleLoad } = require('internal/modules/cjs/loader');
  const asURL = getOption('--entry-url');
  const file = asURL ? undefined : Module._findPath(path.resolve(main), null, true) || undefined;
  if (!asURL && !usesModuleLoader(file)) { hooks.beforeMain?.(); wrapModuleLoad(main, null, true); return undefined; }
  if (asURL) require('internal/util').emitExperimentalWarning('--entry-url');
  const url = asURL ? new URL(main, cwdURL()) : pathToFileURL(file || main);
  const esm = require('internal/modules/esm/loader');
  if (needsLoader()) return runWithLoader(() => esm.importMain(url));
  hooks.beforeMain?.();
  const job = esm.startMain(url.href);
  return job && runWithLoader(async () => { await null; await esm.run(job, true); });
}
/** Runs a data: URL as the main module. */
const runURL = (url) => runWithLoader(() => require('internal/modules/esm/loader').importMain(url));

/** --check: compiles a file, or source text with the name [eval] or [stdin], without running it. */
function checkSyntax(name, source) {
  const cjs = require('internal/modules/cjs/loader');
  const run = () => {
    let format, text = source, file = name;
    if (text === undefined) {
      file = cjs.Module._findPath(path.resolve(name), null, true);
      if (!file) throw Object.assign(new Error(`Cannot find module '${path.resolve(name)}'`), { code: 'MODULE_NOT_FOUND', requireStack: [] });
      text = require('fs').readFileSync(file, 'utf8');
      if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
      format = cjs.formatOfFile(file);
      if (format === undefined && !/\.[cm]?[jt]s$/.test(file)) require('internal/modules/esm/loader').defaultFormat(pathToFileURL(file)); // refuses extensions that nothing loads
    } else format = getOption('--input-type') || undefined;
    if (format?.endsWith('typescript')) { text = require('internal/typescript').stripModuleTypes(text, file); format = format === 'typescript' ? undefined : format.slice(0, -11); }
    if (format === undefined) format = cjs.looksLikeModule(text, file) ? 'module' : 'commonjs';
    if (format === 'module') sys.newSourceModule(path.isAbsolute(file) ? pathToFileURL(file).href : file, text);
    else if (format === 'commonjs') cjs.checkSyntax(text, file) || sys.compileFunction(text, file, 'exports, require, module, __filename, __dirname', file);
  };
  if (needsLoader()) return runWithLoader(run);
  return run();
}

function startPrompt(code) {
  const run = () => require('internal/repl/cli').start(code, require('internal/process/execution').evalSource);
  return needsLoader() ? runWithLoader(run) : run();
}

/** Says where the main module is stuck. */
function reportStalled() {
  if (getOption('--warnings') === false) return;
  for (const [url, line, column, text] of require('internal/modules/esm/loader').stalledAwaits()) sys.rawDebug(`Warning: Detected unsettled top-level await at ${url}:${line}\n${text}\n${text.slice(0, column - 1).replace(/[^\t]/g, ' ')}^\n\n\n\n`);
}

module.exports = { runWithLoader, needsLoader, isPending, executeUserEntryPoint, runURL, checkSyntax, startPrompt, reportStalled };
