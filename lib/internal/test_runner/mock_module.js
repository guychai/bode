'use strict';
// mock.module(): what import and require() get in place of a module. import goes through module
// hooks, which give a mocked module a URL of its own (modules cannot leave the cache) and make its
// source from the names of the exports; require() goes through Module._load.
const Module = require('module');
const { codes: { ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_INVALID_STATE } } = require('internal/errors');
const { validateBoolean, validateObject, validateOneOf } = require('internal/validators');
const { deprecate, emitExperimentalWarning, kEmptyObject } = require('internal/util');
const { URL, isURL, fileURLToPath, pathToFileURL } = require('internal/url');

const kParam = 'node-test-mock';
const kBadExports = 'Cannot create mock because named exports cannot be applied to the provided default export.';
const mocks = new Map(); // URL -> {url, cache, exports, version, active}; versions go on after a mock ends
const required = new Map(); // what require() resolves to -> mock
const values = new Map(); // URL -> exports, where the sources made here find them

const namesOf = (exports) => Object.keys(exports).filter((name) => name !== 'default');
function sourceOf({ url, exports }, isModule) {
  const names = namesOf(exports), key = JSON.stringify(url), mocked = `${isModule ? 'test' : "require('node:test')"}.mock._mockExports.get(${key})`;
  if (isModule) return [`import test from 'node:test';\nconst mocked = ${mocked};`, ...('default' in exports ? ['export default mocked.default;'] : []), ...names.map((n) => `export let ${n} = mocked[${JSON.stringify(n)}];`)].join('\n');
  return [`const mocked = ${mocked};`, ...('default' in exports ? ['module.exports = mocked.default;'] : []),
    ...(names.length > 0 ? [`if (module.exports === null || typeof module.exports !== 'object') throw new Error(${JSON.stringify(kBadExports)});`] : []),
    ...names.map((n) => `module.exports[${JSON.stringify(n)}] = mocked[${JSON.stringify(n)}];`)].join('\n');
}
const parsed = (text) => { try { return new URL(text); } catch { return null; } };
function withoutVersion(text) {
  const url = text.includes(kParam) ? parsed(text) : null;
  if (!url?.searchParams.has(kParam)) return text;
  url.searchParams.delete(kParam);
  return url.href;
}
const hooks = {
  resolve(specifier, context, nextResolve) {
    const result = nextResolve(specifier, context), mock = mocks.get(result.url);
    if (!mock?.active) return result;
    const url = new URL(result.url);
    url.searchParams.set(kParam, mock.version);
    if (!mock.cache) mock.version++;
    return { __proto__: null, url: url.href, format: result.format };
  },
  load(url, context, nextLoad) {
    const mock = mocks.get(withoutVersion(url));
    if (!mock?.active) return nextLoad(url, context);
    const { format } = url.startsWith('node:') ? { format: 'builtin' } : nextLoad(url, context);
    const as = format === 'json' ? 'module' : format === 'builtin' || format === 'commonjs-sync' || format === 'require-commonjs' ? 'commonjs' : format;
    return { __proto__: null, format: as, shortCircuit: true, source: sourceOf(mock, as === 'module' || as === 'module-typescript') };
  },
};

let installed = false;
function install() {
  if (installed) return;
  installed = true;
  Module.registerHooks(hooks);
  require('test').mock._mockExports = values;
  const { _load } = Module;
  Module._load = function(request, parent, isMain, ...rest) {
    request = withoutVersion(`${request}`);
    const id = Module.isBuiltin(request) ? (request.startsWith('node:') ? request : `node:${request}`) : required.size === 0 ? undefined : Module._resolveFilename(request, parent, isMain);
    const mock = required.get(id);
    if (mock === undefined) return Reflect.apply(_load, this, [request, parent, isMain, ...rest]);
    if (mock.cache && Module._cache[id]) return Module._cache[id].exports;
    const { exports } = mock, names = namesOf(exports), out = 'default' in exports ? exports.default : {};
    if (names.length > 0 && (typeof out !== 'object' || out === null)) throw new Error(kBadExports);
    for (const name of names) Object.defineProperty(out, name, Object.getOwnPropertyDescriptor(exports, name));
    if (mock.cache) {
      const entry = new Module(id, null);
      Object.assign(entry, { exports: out, filename: id, loaded: true, paths: Module._nodeModulePaths(entry.path) });
      Module._cache[id] = entry;
    }
    return out;
  };
}

/** The file require() finds, which may be another one than import does; null when there is none. */
function resolveForRequire(specifier, caller) {
  if (Module.isBuiltin(specifier) || specifier.startsWith('data:') || !caller.startsWith('file://')) return null;
  try {
    const from = fileURLToPath(caller), parent = new Module(from, null);
    parent.filename = from;
    parent.paths = Module._nodeModulePaths(require('path').dirname(from));
    const found = Module._resolveFilename(specifier, parent, false);
    return require('path').isAbsolute(found) ? found : null;
  } catch { return null; }
}

const copy = (from, to) => { for (const key of Reflect.ownKeys(from)) Object.defineProperty(to, key, { __proto__: null, ...Object.getOwnPropertyDescriptor(from, key) }); };
const outdated = (name, becomes) => deprecate(() => {}, `mock.module(): options.${name} is deprecated. Use ${becomes} instead.`);
const outdatedNames = outdated('namedExports', 'options.exports'), outdatedDefault = outdated('defaultExport', 'options.exports.default');
function readOptions(options) {
  const { cache = false } = options, exports = { __proto__: null };
  validateBoolean(cache, 'options.cache');
  const old = ['namedExports', 'defaultExport'].filter((name) => name in options);
  if (old.includes('namedExports')) outdatedNames();
  if (old.includes('defaultExport')) outdatedDefault();
  if ('exports' in options) validateObject(options.exports, 'options.exports');
  if ('namedExports' in options) validateObject(options.namedExports, 'options.namedExports');
  if ('exports' in options) {
    if (old.length > 0) throw new ERR_INVALID_ARG_VALUE('options.exports', options.exports, `cannot be used with ${old.map((name) => `'options.${name}'`).join(' or ')}`);
    copy(options.exports, exports);
  }
  if ('namedExports' in options) copy(options.namedExports, exports);
  if ('defaultExport' in options) Object.defineProperty(exports, 'default', { __proto__: null, ...Object.getOwnPropertyDescriptor(options, 'defaultExport') });
  return { cache, exports };
}

class MockModuleContext {
  #mock; #ids; #cached;
  constructor(mock, ids) {
    this.#mock = mock;
    this.#ids = ids;
    this.#cached = ids.map((id) => Module._cache[id]);
    mocks.set(mock.url, mock);
    values.set(mock.url, mock.exports);
    for (const id of ids) { required.set(id, mock); delete Module._cache[id]; }
  }
  restore() {
    if (this.#mock === undefined) return;
    this.#ids.forEach((id, i) => {
      required.delete(id);
      if (this.#cached[i] === undefined) delete Module._cache[id]; else Module._cache[id] = this.#cached[i];
    });
    this.#mock.active = false;
    this.#mock.version++;
    this.#mock = undefined;
  }
}

/** `filename`: of the caller. */
function mockModule(specifier, options, filename) {
  emitExperimentalWarning('Module mocking');
  if (typeof specifier !== 'string') {
    if (!isURL(specifier)) throw new ERR_INVALID_ARG_TYPE('specifier', ['string', 'URL'], specifier);
    specifier = `${specifier}`;
  }
  validateObject(options, 'options');
  const { cache, exports } = readOptions(options);
  install();
  const caller = filename.startsWith('file://') ? filename : pathToFileURL(filename).href;
  const { url, format } = require('internal/modules/esm/loader').resolveSync(caller, { __proto__: null, specifier, attributes: kEmptyObject });
  if (format) validateOneOf(format, 'format', ['builtin', 'commonjs-typescript', 'commonjs', 'json', 'module-typescript', 'module']);
  const base = parsed(url);
  if (base === null) throw new ERR_INVALID_ARG_VALUE('specifier', specifier, 'cannot compute URL');
  const last = mocks.get(base.href);
  if (last?.active || base.searchParams.has(kParam)) throw new ERR_INVALID_STATE(`Cannot mock '${specifier}'. The module is already mocked.`);
  const ids = new Set([url.startsWith('file://') ? fileURLToPath(url) : url, resolveForRequire(specifier, caller)]);
  ids.delete(null);
  return new MockModuleContext({ __proto__: null, url: base.href, cache, exports, version: last?.version ?? 0, active: true }, [...ids]);
}
module.exports = { mockModule };
