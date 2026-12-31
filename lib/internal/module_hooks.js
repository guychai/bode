'use strict';
// module.registerHooks(): synchronous resolve and load hooks, in this thread, for both require() and
// import. Hooks added last run first; the last step of a chain is the default one.
const { codes: { ERR_INVALID_RETURN_PROPERTY_VALUE } } = require('internal/errors');
const { validateFunction } = require('internal/validators');
const { fileURLToPath, pathToFileURL } = require('internal/url');

const resolveHooks = [], loadHooks = [];
const kId = Symbol('kModuleHooksIdKey');
let nextId = 0;

class ModuleHooks {
  constructor(resolve, load) {
    this[kId] = Symbol(`module-hook-${nextId++}`);
    this.resolve = resolve;
    this.load = load;
    if (resolve) resolveHooks.push(this);
    if (load) loadHooks.push(this);
    Object.freeze(this);
  }
  deregister() {
    for (const list of [resolveHooks, loadHooks]) {
      const i = list.findIndex((h) => h[kId] === this[kId]);
      if (i !== -1) list.splice(i, 1);
    }
  }
}
ModuleHooks.prototype[Symbol.dispose] = ModuleHooks.prototype.deregister;

function registerHooks(hooks) {
  const { resolve, load } = hooks;
  if (resolve) validateFunction(resolve, 'hooks.resolve');
  if (load) validateFunction(load, 'hooks.load');
  return new ModuleHooks(resolve, load);
}

/** Runs a chain. All steps share one context, which grows by what each hook passes to the next one. */
function runChain(hooks, name, first, context, last, validate) {
  let reached = hooks.length;
  const step = (i, hook) => function nextStep(arg, given) {
    reached = i;
    if (given && given !== context) Object.assign(context, given);
    const result = hook(arg, context, steps[i - 1]);
    // a hook that did not go on has to say that this was intended
    if (i > 0 && reached === i && !result.shortCircuit) throw new ERR_INVALID_RETURN_PROPERTY_VALUE('true', name, 'shortCircuit', result.shortCircuit);
    return validate(arg, result);
  };
  const steps = [];
  for (let i = 0; i <= hooks.length; i++) steps.push(step(i, i === 0 ? last : hooks[i - 1][name]));
  return steps[hooks.length](first, context);
}

function validateResolve(specifier, { url, format, importAttributes }) {
  if (typeof url !== 'string') throw new ERR_INVALID_RETURN_PROPERTY_VALUE('a URL string', 'resolve', 'url', url);
  if (format && typeof format !== 'string') throw new ERR_INVALID_RETURN_PROPERTY_VALUE('a string', 'resolve', 'format', format);
  if (importAttributes && typeof importAttributes !== 'object') throw new ERR_INVALID_RETURN_PROPERTY_VALUE('an object', 'resolve', 'importAttributes', importAttributes);
  return { __proto__: null, url, format, importAttributes };
}
const isBytes = (v) => ArrayBuffer.isView(v) || ['ArrayBuffer', 'SharedArrayBuffer'].includes(sys.kindOf(v));
function validateLoad(url, result, needSource) {
  const { source, format } = result;
  // what hooks give for a built-in module is ignored; CommonJS without source is read by its own loader
  if (!url.startsWith('node:') && typeof source !== 'string' && !isBytes(source) && format !== 'addon' && !(format === 'commonjs' && source == null && !needSource)) {
    throw new ERR_INVALID_RETURN_PROPERTY_VALUE('a string, an ArrayBuffer, or a TypedArray', 'load', 'source', source);
  }
  if (typeof format !== 'string' && format !== undefined) throw new ERR_INVALID_RETURN_PROPERTY_VALUE('a string', 'load', 'format', format);
  return result;
}

const { ModuleResolveContext, ModuleLoadContext } = {
  ModuleResolveContext: class { constructor(parentURL, importAttributes, conditions) { this.parentURL = parentURL; this.importAttributes = importAttributes; this.conditions = conditions; } },
  ModuleLoadContext: class { constructor(format, importAttributes, conditions) { this.format = format; this.importAttributes = importAttributes; this.conditions = conditions; } },
};
/** Resolves through the hooks; `last(specifier, context)` is the default step. */
function resolveWithHooks(specifier, parentURL, importAttributes, conditions, last) {
  const context = new ModuleResolveContext(parentURL, importAttributes, conditions);
  return resolveHooks.length === 0 ? last(specifier, context) : runChain([...resolveHooks], 'resolve', specifier, context, last, validateResolve);
}
const textFormats = new Set([undefined, 'module', 'commonjs', 'json', 'module-typescript', 'commonjs-typescript', 'typescript']);
/** Loads through the hooks; require() needs source even for CommonJS. */
function loadWithHooks(url, format, importAttributes, conditions, last, needSource) {
  const context = new ModuleLoadContext(format, importAttributes, conditions);
  if (loadHooks.length === 0) return last(url, context);
  const result = runChain([...loadHooks], 'load', url, context, last, (u, r) => validateLoad(u, r, needSource));
  if (isBytes(result.source) && textFormats.has(result.format)) result.source = decode(result.source);
  return result;
}
/** UTF-8 bytes as text, without a byte order mark. */
function decode(bytes) {
  const text = (ArrayBuffer.isView(bytes) ? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength) : Buffer.from(bytes)).toString();
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

// ---- require() names modules by file name, hooks by URL

function filenameToURL(filename) {
  if (!filename) return filename;
  const id = filename.startsWith('node:') ? filename.slice(5) : filename;
  if (require('internal/modules/cjs/loader').isPublicBuiltin(id)) return `node:${id}`;
  return filename[0] === '/' ? pathToFileURL(filename).href : filename;
}
function urlToFilename(url) {
  if (!url) return url;
  return require('internal/modules/cjs/loader').builtinId(url) ?? (url.startsWith('file://') ? fileURLToPath(url) : url);
}

module.exports = { registerHooks, resolveHooks, loadHooks, resolveWithHooks, loadWithHooks, isBytes, decode, filenameToURL, urlToFilename };
