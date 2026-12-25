'use strict';
// ES module loading on top of the engine's module records.
//
// Module keys are URLs: file:, node: and data:. The engine asks `resolve` for the key of a
// specifier and `load` for a module record of a key.
const path = require('path');
const cjs = require('internal/cjs');
const { URL, pathToFileURL, fileURLToPath } = require('internal/url');
const { codes: { ERR_INVALID_MODULE_SPECIFIER, ERR_INVALID_RETURN_PROPERTY_VALUE, ERR_MODULE_NOT_FOUND, ERR_UNKNOWN_BUILTIN_MODULE, ERR_UNKNOWN_FILE_EXTENSION, ERR_UNSUPPORTED_DIR_IMPORT, ERR_UNSUPPORTED_ESM_URL_SCHEME,
  ERR_IMPORT_ATTRIBUTE_MISSING, ERR_IMPORT_ATTRIBUTE_TYPE_INCOMPATIBLE, ERR_REQUIRE_ASYNC_MODULE, ERR_REQUIRE_CYCLE_MODULE, ERR_INVALID_URL, ERR_UNKNOWN_MODULE_FORMAT } } = require('internal/errors');
const { validateFunction } = require('internal/validators');
const resolver = require('internal/resolve');
const { getOption } = require('internal/options');

const ids = new Map(); // key -> module id
const sources = new Map(); // key -> source already read
let mainPromise;

const fileToKey = (file) => pathToFileURL(file).href;

function resolvePackage(spec, baseFile, kind, base) {
  const split = resolver.splitPackageName(spec);
  if (!split) throw new ERR_INVALID_MODULE_SPECIFIER(spec, 'is not a valid package name', base);
  const { name, subpath } = split;
  const bare = (s, from) => { const id = cjs.builtinId(s); return id !== undefined ? `node:${id}` : resolvePackage(s, from, kind, base); };
  const self = resolver.packageScope(baseFile);
  if (self?.name === name && self.exports != null) return resolver.resolveExports(self, subpath, kind, base, bare);
  const top = require('internal/vfs/state').hooks?.boundary(baseFile) ?? '/';
  for (let dir = path.dirname(baseFile); ; dir = path.dirname(dir)) {
    const pkgDir = path.join(dir, 'node_modules', name);
    if (!dir.endsWith('/node_modules') && resolver.statKind(pkgDir) === 1) {
      const pkg = resolver.readPackage(path.join(pkgDir, 'package.json'), base);
      if (pkg && pkg.exports != null) return resolver.resolveExports(pkg, subpath, kind, base, bare);
      if (subpath !== '.') return path.join(pkgDir, subpath);
      const tries = pkg?.main ? [pkg.main, `${pkg.main}.js`, `${pkg.main}.json`, `${pkg.main}.node`, `${pkg.main}/index.js`, `${pkg.main}/index.json`, `${pkg.main}/index.node`] : [];
      for (const t of [...tries, 'index.js', 'index.json', 'index.node']) {
        const f = path.join(pkgDir, t);
        if (resolver.statKind(f) === 0) return f;
      }
      throw new ERR_MODULE_NOT_FOUND(path.join(pkgDir, pkg?.main ?? 'index.js'), base, null);
    }
    if (dir === top) break;
  }
  throw new ERR_MODULE_NOT_FOUND(name, base, null, 'package');
}

function defaultResolve(spec, referrer, kind = 'import') {
  let url;
  const refUrl = referrer.startsWith('/') ? fileToKey(referrer) : referrer;
  const base = refUrl.startsWith('file:') ? fileURLToPath(refUrl) : refUrl;
  if (/^(\.\.?)?\//.test(spec) || spec === '.' || spec === '..') {
    try { url = new URL(spec, refUrl); } catch (err) {
      if (refUrl.startsWith('data:')) throw new (require('internal/errors').codes.ERR_UNSUPPORTED_RESOLVE_REQUEST)(spec, refUrl);
      throw err;
    }
  } else if (spec[0] === '#') {
    const baseFile = refUrl.startsWith('file:') ? base : path.join(process.cwd(), 'x');
    const r = resolver.resolveImports(spec, baseFile, kind, base, (s, from) => { const id = cjs.builtinId(s); return id !== undefined ? `node:${id}` : resolvePackage(s, from, kind, base); });
    if (r.startsWith('node:')) return r;
    url = pathToFileURL(r);
  } else {
    if (spec.startsWith('node:')) {
      if (cjs.builtinId(spec) === undefined) throw new ERR_UNKNOWN_BUILTIN_MODULE(spec);
      return spec;
    }
    try { url = new URL(spec); } catch {
      const id = cjs.builtinId(spec);
      if (id !== undefined) return `node:${id}`;
      if (refUrl.startsWith('data:')) throw new (require('internal/errors').codes.ERR_UNSUPPORTED_RESOLVE_REQUEST)(spec, refUrl);
      const baseFile = refUrl.startsWith('file:') ? base : path.join(process.cwd(), 'x');
      const r = resolvePackage(spec, baseFile, kind, base);
      if (r.startsWith('node:')) return r;
      url = pathToFileURL(r);
      if (r.endsWith('/') && !url.pathname.endsWith('/')) url.pathname += '/';
    }
  }
  if (url.protocol === 'data:' || url.protocol === 'node:') return url.href;
  if (url.protocol !== 'file:') throw new ERR_UNSUPPORTED_ESM_URL_SCHEME(url, ['file', 'data', 'node']);
  if (/%2f|%5c/i.test(url.pathname)) throw new ERR_INVALID_MODULE_SPECIFIER(url.pathname, 'must not include encoded "/" or "\\" characters', base);
  const file = fileURLToPath(url);
  const kindOf = file.endsWith('/') ? resolver.statKind(file.slice(0, -1)) : resolver.statKind(file);
  if (kindOf === 1) throw Object.assign(new ERR_UNSUPPORTED_DIR_IMPORT(file, base, spec), { url: String(url) });
  if (kindOf !== 0 || file.endsWith('/')) {
    throw Object.assign(new ERR_MODULE_NOT_FOUND(file, base, url), { url: String(url) });
  }
  if (getOption('--preserve-symlinks')) return url.href;
  const real = resolver.realpath(file);
  return real === file ? url.href : fileToKey(real) + url.search + url.hash;
}

// ---- module.registerHooks

const hookChain = [];
function registerHooks(hooks) {
  const { resolve, load } = hooks;
  if (resolve) validateFunction(resolve, 'hooks.resolve');
  if (load) validateFunction(load, 'hooks.load');
  const entry = { resolve, load, deregister() { const i = hookChain.indexOf(entry); if (i !== -1) hookChain.splice(i, 1); } };
  hookChain.push(entry);
  return { deregister: entry.deregister, resolve, load };
}
const overrides = new Map(); // key -> { format, source }

function resolve(spec, referrer) {
  if (!hookChain.some((h) => h.resolve)) return defaultResolve(spec, referrer);
  const parentURL = referrer.startsWith('/') ? fileToKey(referrer) : referrer;
  const chain = hookChain.filter((h) => h.resolve);
  const run = (i, s, context) => {
    if (i < 0) return { url: defaultResolve(s, context.parentURL ?? parentURL), format: undefined };
    return chain[i].resolve(s, context, (next, ctx) => run(i - 1, next ?? s, { ...context, ...ctx }));
  };
  const r = run(chain.length - 1, spec, { conditions: [...resolver.conditionsFor('import')], importAttributes: {}, parentURL });
  if (typeof r?.url !== 'string') throw new ERR_INVALID_RETURN_PROPERTY_VALUE('a URL string', 'resolve', 'url', r?.url);
  if (r.format) overrides.set(r.url, { ...overrides.get(r.url), format: r.format });
  return r.url;
}

// ---- loading

function formatOf(key, type) {
  const file = fileURLToPath(new URL(key));
  const ext = path.extname(file);
  if (ext === '.json') {
    if (type !== 'json') throw new ERR_IMPORT_ATTRIBUTE_MISSING(key, 'type', 'json');
    return 'json';
  }
  if (type === 'json') throw new ERR_IMPORT_ATTRIBUTE_TYPE_INCOMPATIBLE(key, 'json');
  if (ext === '.mjs') return 'module';
  if (ext === '.cjs') return 'commonjs';
  if (ext === '.js' || ext === '') {
    const t = resolver.packageScope(file)?.type;
    if (t === 'module') return ext === '.js' ? 'module' : 'module';
    if (t === 'commonjs') return 'commonjs';
    return cjs.looksLikeModule(sourceOf(key, file), file) ? 'module' : 'commonjs';
  }
  if (ext === '.wasm' || ext === '.ts' || ext === '.mts' || ext === '.cts') throw new ERR_UNKNOWN_FILE_EXTENSION(ext, file);
  throw new ERR_UNKNOWN_FILE_EXTENSION(ext, file);
}
function sourceOf(key, file) {
  if (!sources.has(key)) sources.set(key, cjs.readSource(file));
  return sources.get(key);
}

function load(key, type) {
  const known = ids.get(`${type}\n${key}`);
  if (known !== undefined) return known;
  const id = create(key, type);
  ids.set(`${type}\n${key}`, id);
  return id;
}
function create(key, type) {
  if (hookChain.some((h) => h.load)) return createFromHooks(key, type);
  if (overrides.get(key)?.format && !key.startsWith('node:')) return fromFormat(key, type, overrides.get(key).format);
  if (key.startsWith('node:')) return builtinModule(key);
  if (key.startsWith('data:')) return dataModule(key, type);
  return fromFormat(key, type, formatOf(key, type));
}
function fromFormat(key, type, format, given) {
  const file = key.startsWith('file:') ? fileURLToPath(new URL(key)) : key;
  const source = () => (given !== undefined ? given : sourceOf(key, file));
  switch (format) {
    case 'module': return sys.newSourceModule(key, source());
    case 'commonjs': case 'commonjs-sync': return commonjsModule(key, file, given);
    case 'json': return jsonModule(key, source());
    case 'builtin': return builtinModule(key);
    default: throw new ERR_UNKNOWN_MODULE_FORMAT(format, key);
  }
}
function createFromHooks(key, type) {
  const chain = hookChain.filter((h) => h.load);
  const run = (i, url, context) => {
    if (i < 0) {
      if (url.startsWith('node:')) return { format: 'builtin', source: null };
      if (url.startsWith('data:')) return { format: undefined, source: undefined };
      const format = context.format ?? formatOf(url, type);
      return { format, source: Buffer.from(sourceOf(url, fileURLToPath(new URL(url)))) };
    }
    return chain[i].load(url, context, (next, ctx) => run(i - 1, next ?? url, { ...context, ...ctx }));
  };
  const r = run(chain.length - 1, key, { conditions: [...resolver.conditionsFor('import')], importAttributes: type ? { type } : {}, format: overrides.get(key)?.format });
  if (r.format === undefined && key.startsWith('data:')) return dataModule(key, type);
  let { source } = r;
  if (source != null && typeof source !== 'string') source = Buffer.from(source.buffer ?? source, source.byteOffset ?? 0, source.byteLength).toString();
  return fromFormat(key, type, r.format, source ?? undefined);
}

function jsonModule(key, source) {
  let value;
  try { value = JSON.parse(source); } catch (err) {
    err.message = `${key.startsWith('file:') ? fileURLToPath(new URL(key)) : key}: ${err.message}`;
    throw err;
  }
  const id = sys.newSyntheticModule(key, ['default'], () => { sys.setSyntheticExport(id, 'default', value); });
  return id;
}

const builtinIds = new Map();
function builtinModule(key) {
  const name = key.slice(5);
  const exports = cjs.loadBuiltin(name);
  const names = Object.keys(exports).filter((k) => k !== 'default');
  const set = () => {
    for (const n of names) { let v; try { v = exports[n]; } catch { v = undefined; } sys.setSyntheticExport(id, n, v); }
    sys.setSyntheticExport(id, 'default', exports);
  };
  const id = sys.newSyntheticModule(key, [...names, 'default'], set);
  builtinIds.set(key, set);
  return id;
}
const syncBuiltins = () => { for (const set of builtinIds.values()) set(); };

function dataModule(key, type) {
  const m = /^data:([^,;]*)?((?:;[^,;]*)*),([^]*)$/.exec(key.replace(/#[^]*$/, ''));
  if (!m) throw new ERR_INVALID_URL(key);
  const mime = (m[1] || 'text/plain').toLowerCase();
  const raw = decodeURIComponent(m[3]);
  const body = /;base64$/i.test(m[2]) ? Buffer.from(raw, 'base64').toString() : raw;
  if (mime === 'application/json' || mime.endsWith('+json')) {
    if (type !== 'json') throw new ERR_IMPORT_ATTRIBUTE_MISSING(key, 'type', 'json');
    return jsonModule(key, body);
  }
  if (type === 'json') throw new ERR_IMPORT_ATTRIBUTE_TYPE_INCOMPATIBLE(key, 'json');
  if (/^(text|application)\/javascript$/.test(mime)) return sys.newSourceModule(key, body);
  throw new ERR_UNKNOWN_MODULE_FORMAT(mime, key);
}

/** A CommonJS module imported by an ES module. */
const commonjsFiles = new Map(); // key -> file
function commonjsModule(key, file, given) {
  commonjsFiles.set(key, file);
  const source = given ?? sourceOf(key, file);
  const names = new Set();
  collectExports(file, source, names, new Set());
  names.delete('default');
  names.add('module.exports');
  const list = [...names, 'default'];
  const id = sys.newSyntheticModule(key, list, () => {
    const { Module } = cjs;
    let module = Module._cache[file];
    if (module === undefined) {
      module = new Module(file, undefined);
      Module._cache[file] = module;
      try {
        if (given !== undefined) {
          module.filename = file;
          module.paths = Module._nodeModulePaths(path.dirname(file));
          module._compile(given, file, 'commonjs');
          module.loaded = true;
        } else module.load(file);
      } catch (err) { delete Module._cache[file]; throw err; }
    }
    const { exports } = module;
    for (const n of names) {
      if (n === 'module.exports') continue;
      let v;
      try { if (exports !== null && exports !== undefined && Object.hasOwn(Object(exports), n)) v = exports[n]; } catch { /* getter failed */ }
      sys.setSyntheticExport(id, n, v);
    }
    const isEsm = exports !== null && exports !== undefined && sys.kindOf(Object(exports)) === 'Module';
    sys.setSyntheticExport(id, 'default', isEsm && Object.hasOwn(exports, 'default') ? exports.default : exports);
    sys.setSyntheticExport(id, 'module.exports', exports);
  });
  return id;
}

/** Finds the names a CommonJS module exports without running it, from the usual assignment forms. */
function collectExports(file, source, names, seen) {
  if (seen.has(file)) return;
  seen.add(file);
  const src = source.replace(/\/\*[^]*?\*\/|(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
  const add = (re, group = 1) => { for (const m of src.matchAll(re)) { const n = unquote(m[group]); if (n.isWellFormed()) names.add(n); } };
  const E = '(?:\\bmodule\\s*\\.\\s*exports|\\bexports)';
  add(new RegExp(`${E}\\s*\\.\\s*([\\p{ID_Start}$_][\\p{ID_Continue}$\\u200c\\u200d]*)\\s*=(?!=)`, 'gu'));
  add(new RegExp(`${E}\\s*\\[\\s*('(?:[^'\\\\\\n]|\\\\.)*'|"(?:[^"\\\\\\n]|\\\\.)*")\\s*\\]\\s*=(?!=)`, 'g'));
  add(new RegExp(`Object\\s*\\.\\s*defineProperty\\s*\\(\\s*${E}\\s*,\\s*('(?:[^'\\\\\\n]|\\\\.)*'|"(?:[^"\\\\\\n]|\\\\.)*")\\s*,\\s*\\{\\s*(?:enumerable\\s*:\\s*(?:true|!0)\\s*,\\s*)?(?:value\\s*:|get\\b)`, 'g'));
  const reexport = (request) => {
    let target;
    try { target = cjs.Module._resolveFilename(request, { id: file, filename: file, paths: cjs.Module._nodeModulePaths(path.dirname(file)) }); } catch { return; }
    if (!path.isAbsolute(target)) return;
    if (/\.(js|cjs)$/.test(target) || path.extname(target) === '') collectExports(target, cjs.readSource(target), names, seen);
  };
  const direct = [...src.matchAll(/\bmodule\s*\.\s*exports\s*=\s*require\s*\(\s*(['"])([^'"\n]+)\1\s*\)/g)].at(-1);
  if (direct) reexport(direct[2]);
  for (const m of src.matchAll(/(?:__exportStar|__export|tslib(?:_\d+)?\.__exportStar)\s*\(\s*require\s*\(\s*(['"])([^'"\n]+)\1\s*\)/g)) reexport(m[2]);
  // Babel's `export *`: Object.keys(_mod).forEach(function (key) { ... exports[key] = _mod[key] ... })
  for (const m of src.matchAll(/\bObject\s*\.\s*keys\s*\(\s*([\w$]+)\s*\)\s*\.\s*forEach\s*\(\s*function\s*\(\s*([\w$]+)\s*\)\s*\{\s*if\s*\(\s*\2\s*===?\s*['"]default['"]/g)) {
    const source = new RegExp(`\\b(?:var|let|const)\\s+${m[1].replaceAll('$', '\\$')}\\s*=\\s*(?:[\\w$]+\\s*\\(\\s*)?require\\s*\\(\\s*(['"])([^'"\\n]+)\\1`).exec(src);
    if (source) reexport(source[2]);
  }
  for (const m of src.matchAll(/\bmodule\s*\.\s*exports\s*=\s*\{/g)) {
    // identifiers and quoted keys at the start of the literal, up to the first other form
    let rest = src.slice(m.index + m[0].length);
    for (;;) {
      const spread = /^\s*\.\.\.\s*require\s*\(\s*(['"])([^'"\n]+)\1\s*\)\s*(,|\})/.exec(rest);
      if (spread) { reexport(spread[2]); rest = rest.slice(spread[0].length); if (spread[3] === '}') break; continue; }
      const k = /^\s*(?:([\p{ID_Start}$_][\p{ID_Continue}$]*)|('(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"))\s*(,|\}|:)/u.exec(rest);
      if (!k) break;
      names.add(k[1] ?? unquote(k[2]));
      rest = rest.slice(k[0].length);
      if (k[3] === '}') break;
      if (k[3] === ':') {
        const v = /^\s*(?:[\p{ID_Start}$_][\p{ID_Continue}$.]*|\d+|'[^'\n]*'|"[^"\n]*")\s*(,|\})/u.exec(rest);
        if (!v || v[1] === '}') break;
        rest = rest.slice(v[0].length);
      }
    }
  }
}
function unquote(s) {
  if (s[0] !== '"' && s[0] !== "'") return s;
  return s.slice(1, -1).replace(/\\(?:u\{([\da-f]+)\}|u([\da-f]{4})|x([\da-f]{2})|([^]))/gi, (_, a, b, c, d) => (d === undefined ? String.fromCodePoint(parseInt(a ?? b ?? c, 16)) : ({ n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0' })[d] ?? d));
}

function meta(key, object) {
  if (key.startsWith('vm:')) { require('internal/vm').importMeta(key, object); return; }
  object.__proto__ = null;
  if (key.startsWith('file:')) {
    const file = fileURLToPath(new URL(key));
    object.dirname = path.dirname(file);
    object.filename = file;
  }
  object.main = key === mainKey;
  object.resolve = function resolve_(specifier, parent) { return resolve(`${specifier}`, parent === undefined ? key : `${parent}`); };
  Object.defineProperty(object.resolve, 'name', { value: 'resolve' });
  object.url = key;
}
let mainKey;
const dynamic = (key, spec, attributes) => require('internal/vm').dynamicImport(key, spec, attributes);
sys.setHooks(resolve, load, meta, dynamic);

function runMain(file, source) {
  const key = fileToKey(file);
  mainKey = key;
  if (source !== undefined) sources.set(key, source);
  overrides.set(key, { format: file.endsWith('.mjs') || source !== undefined ? 'module' : undefined });
  mainPromise = sys.runModule(load(key, ''));
  mainPromise.catch((err) => require('internal/task_queues').triggerUncaughtException(explain(err), true));
}
/** Runs a data: URL as the main module. */
function runMainUrl(url) {
  mainKey = url;
  try { mainPromise = sys.runModule(load(defaultResolve(url, `${process.cwd()}/`), '')); } catch (err) { mainPromise = Promise.reject(err); }
  mainPromise.catch((err) => require('internal/task_queues').triggerUncaughtException(explain(err), true));
}
function evalModule(code, name) {
  const key = `${pathToFileURL(`${process.cwd()}/`).href}${name}1`;
  mainPromise = sys.runModule(sys.newSourceModule(key, code));
  mainPromise.catch((err) => require('internal/task_queues').triggerUncaughtException(err, true));
}
const cycleError = (what, from) => new ERR_REQUIRE_CYCLE_MODULE(`Cannot ${what} in a cycle.${from ? ` (from ${from})` : ''} A cycle involving require(esm) is not allowed to maintain invariants mandated by the ECMAScript specification. Try making at least part of the dependency in the graph lazily loaded.`);
function awaitLocations([, url, , positions]) {
  const text = sources.get(url) ?? '';
  return positions.map((pos) => {
    const start = text.lastIndexOf('\n', pos - 1) + 1, end = text.indexOf('\n', pos);
    return { __proto__: null, url, line: text.slice(0, start).split('\n').length, column: pos - start + 1, sourceLine: text.slice(start, end === -1 ? undefined : end) };
  });
}
/** Says why CommonJS variables are missing in an ES module. */
function explain(err) {
  try {
    if (err instanceof ReferenceError && /^(exports|module|require|__filename|__dirname) is not defined$/.test(err.message)) {
      const { stack } = err;
      const had = err.message;
      err.message += ' in ES module scope';
      if (typeof stack === 'string') err.stack = stack.replace(had, err.message);
    }
  } catch { /* a frozen error */ }
  return err;
}
/** Evaluates an ES module synchronously for require(); its namespace. */
function requireSync(file, source, module) {
  const key = fileToKey(file);
  const parent = cjs.parentOf(module);
  sources.set(key, source);
  if (!overrides.get(key)?.format) overrides.set(key, { format: 'module' });
  const id = load(key, '');
  if ([1, 3].includes(sys.moduleStatus(id)[0])) throw cycleError(`require() ES Module ${file}`, parent?.filename);
  const graph = sys.moduleGraph(id);
  const byId = new Map(graph.map((g) => [g[0], g]));
  for (const [, from, , , specs, deps] of graph) {
    const shown = from.startsWith('file:') ? fileURLToPath(from) : from;
    deps.forEach((dep, i) => {
      const [, k, status] = byId.get(dep);
      const f = commonjsFiles.get(k);
      if (f !== undefined) {
        const m = cjs.Module._cache[f];
        if (m !== undefined && !m.loaded && m !== module) throw cycleError(`import CommonJS Module ${specs[i]}`, shown);
      } else if (status === 3) throw cycleError(`import Module ${specs[i]}`, shown);
    });
  }
  const awaiting = graph.filter((g) => g[3].length > 0);
  if (awaiting.length > 0) {
    const stack = [];
    for (let c = parent; c; c = cjs.parentOf(c)) stack.push(c.filename || c.id);
    throw new ERR_REQUIRE_ASYNC_MODULE(file, stack, getOption('--experimental-print-required-tla') ? awaiting.flatMap(awaitLocations) : undefined);
  }
  const promise = sys.runModule(id);
  let [state, result] = sys.promiseDetails(promise);
  if (state === 0) { sys.runMicrotasks(); [state, result] = sys.promiseDetails(promise); }
  promise.catch(() => {});
  if (state === 2) throw explain(result);
  if (state === 0) throw new ERR_REQUIRE_ASYNC_MODULE(file);
  return sys.moduleNamespace(id);
}
/** A namespace that also has `__esModule`, for require() of a module with a default export. */
function withEsModuleFlag(ns, file) {
  const key = fileToKey(file);
  const id = sys.newSourceModule(`${key}#require`, `export * from ${JSON.stringify(key)}; export { default } from ${JSON.stringify(key)}; export const __esModule = true;`);
  sys.runModule(id).catch(() => {});
  return sys.moduleNamespace(id);
}
/** import() from the library: a promise of the namespace. */
async function importNamespace(spec, base) {
  const id = load(defaultResolve(spec, base), '');
  await sys.runModule(id);
  return sys.moduleNamespace(id);
}
function importNow(spec, base) {
  const p = sys.runModule(load(defaultResolve(spec, base), ''));
  p.catch((err) => require('internal/task_queues').triggerUncaughtException(err, true));
}

/** Forgets the modules of a file system that is gone. */
function purge(dir) {
  const url = fileToKey(dir);
  const inside = (key) => key === url || key.startsWith(`${url}/`);
  for (const map of [sources, overrides, commonjsFiles]) for (const key of map.keys()) if (inside(key)) map.delete(key);
  for (const key of ids.keys()) if (inside(key.slice(key.indexOf('\n') + 1))) ids.delete(key);
}
module.exports = {
  purge,
  importNamespace, cycleError, hooks: { resolve, load, meta, dynamic }, runMain, runMainUrl, evalModule, requireSync, withEsModuleFlag, registerHooks, syncBuiltins, importNow, resolve: defaultResolve,
  pendingMain: () => mainPromise !== undefined && sys.promiseDetails(mainPromise)[0] === 0,
};
