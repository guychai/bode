'use strict';
// CommonJS: the Module class and require().
const path = require('path');
const { safeEnv } = require('internal/safe_env');
const builtins = require('internal/builtins');
const { codes: { ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_INVALID_MODULE_SPECIFIER, ERR_REQUIRE_ESM, ERR_UNKNOWN_BUILTIN_MODULE, ERR_UNKNOWN_MODULE_FORMAT } } = require('internal/errors');
const { validateString } = require('internal/validators');
const { getOption } = require('internal/options');
const { pendingDeprecate, reserve, emitExperimentalWarning, isUnderNodeModules, kEmptyObject, setOwnProperty, whenDebugged } = require('internal/util');
const hooks = require('internal/module_hooks');
const resolver = require('internal/resolve');
const watching = require('internal/watch_mode/report');
const { URL, isURL, fileURLToPath, pathToFileURL, fileHref } = require('internal/url');

let debug; // for NODE_DEBUG=module
whenDebugged('module', (log) => { debug = log; });

// ---- built-in modules

const publicNames = ['_http_agent', '_http_client', '_http_common', '_http_incoming', '_http_outgoing', '_http_server', '_tls_common', '_tls_wrap', 'assert', 'assert/strict', 'async_hooks', 'buffer', 'child_process', 'cluster', 'console', 'constants', 'crypto', 'dgram', 'diagnostics_channel', 'dns', 'dns/promises', 'domain', 'events', 'fs', 'fs/promises', 'http', 'http2', 'https', 'inspector', 'inspector/promises', 'module', 'net', 'os', 'path', 'path/posix', 'path/win32', 'perf_hooks', 'process', 'punycode', 'querystring', 'readline', 'readline/promises', 'repl', 'stream', 'stream/consumers', 'stream/promises', 'stream/web', 'string_decoder', 'sys', 'timers', 'timers/promises', 'tls', 'trace_events', 'tty', 'url', 'util', 'util/types', 'v8', 'vm', 'wasi', 'worker_threads', 'zlib'];
const schemeOnly = ['ffi', 'sea', 'sqlite', 'test', 'test/reporters'].filter((id) => !(id === 'sqlite' || id === 'ffi') || getOption(`--experimental-${id}`) !== false);
const available = new Set(publicNames);
if (getOption('--experimental-stream-iter')) available.add('stream/iter').add('zlib/iter');
/** Built-ins that need an option, and are only known with "node:". */
const experimental = { __proto__: null, 'bench': '--experimental-bench', 'bench/reporters': '--experimental-bench', 'vfs': '--experimental-vfs' };
/** The library id of a public built-in, or undefined. */
function builtinId(request) {
  const scheme = request.startsWith('node:'), id = scheme ? request.slice(5) : request;
  if (available.has(id) || (scheme && (schemeOnly.includes(id) || (experimental[id] !== undefined && getOption(experimental[id]))))) return id;
  return id.startsWith('internal/') && getOption('--expose-internals') && (builtins.names.has(id) || require('internal/test/names')[id] !== undefined) ? id : undefined;
}
const renamed = { __proto__: null }; // modules made for Node's names
/** Whether a built-in can be required by this name, without "node:". */
const isPublicBuiltin = (id) => !id.startsWith('node:') && builtinId(id) !== undefined;
const builtinNames = new Map(); // id -> the names that the module had when the program asked for it first: those that `import` knows
function loadBuiltin(id) {
  if (debug !== undefined) debug('load built-in module %s', id);
  const exports = findBuiltin(id);
  if (!builtinNames.has(id)) builtinNames.set(id, Object.keys(exports));
  return exports;
}
function findBuiltin(id) {
  if (id === 'process') return process;
  if (id.startsWith('internal/')) {
    const make = require('internal/test/names')[id];
    if (make !== undefined) return renamed[id] ??= make();
  }
  if (!builtins.names.has(id)) {
    const err = new Error(`bode does not implement the built-in module '${id}' yet`);
    err.code = 'ERR_NOT_IMPLEMENTED';
    throw err;
  }
  // these say at once if NO_COLOR is ignored
  if (process.env.FORCE_COLOR !== undefined && (id === 'assert' || id === 'assert/strict' || id === 'test' || id === 'repl')) require('internal/tty').getColorDepth();
  return builtins(id);
}

// ---- Module

// What only the loaders know about a module, and the marks Node keeps on it.
const privates = new WeakMap();
/** { parent, lastParent, source, exports, visited } of a module. */
function privateOf(module) {
  let p = privates.get(module);
  if (p === undefined) privates.set(module, p = { __proto__: null });
  return p;
}
const kIsMain = Symbol('kIsMainSymbol'), kIsCachedByESM = Symbol('kIsCachedByESMLoader'), kRequiredModule = Symbol('kRequiredModuleSymbol'), kIsExecuting = Symbol('kIsExecuting'), kURL = Symbol('kURL'), kFormat = Symbol('kFormat');

function Module(id = '', parent) {
  this.id = id;
  this.path = path.dirname(id);
  setOwnProperty(this, 'exports', {});
  privates.set(this, { __proto__: null, parent, lastParent: parent });
  updateChildren(parent, this, false);
  this.filename = null;
  this.loaded = false;
  this.children = [];
}
function updateChildren(parent, child, scan) {
  const children = parent?.children;
  if (children && !(scan && children.includes(child))) children.push(child);
}
const parentOf = (module) => privates.get(module)?.parent;
// (whether it is deprecated is asked again in a heap that goes on elsewhere)
const parentTold = () => pendingDeprecate(() => {}, 'module.parent is deprecated due to accuracy issues. Please use require.main to find program entry point instead.', 'DEP0144');
let tellOfParent = parentTold();
require('internal/moment').holds({ renew() { tellOfParent = parentTold(); } });
Object.defineProperty(Module.prototype, 'isPreloading', { __proto__: null, get() { return isPreloading; } });
Object.defineProperty(Module.prototype, 'parent', { __proto__: null,
  get: function deprecated() { tellOfParent(); return parentOf(this); }, set: function deprecated(v) { tellOfParent(); privateOf(this).parent = v; } });
Object.defineProperty(Module.prototype, 'constructor', { __proto__: null, configurable: false, enumerable: false, get() { return Module; } });
let isPreloading = false;

reserve(Module, '_stat _cache _pathCache _extensions globalPaths wrap wrapper isBuiltin _readPackage _findPath _nodeModulePaths _resolveLookupPaths _load _resolveFilename createRequire ' +
  '_initPaths _preloadModules syncBuiltinESMExports Module registerHooks builtinModules runMain register constants enableCompileCache findPackageJSON flushCompileCache ' +
  'getCompileCacheDir stripTypeScriptTypes findSourceMap SourceMap getSourceMapsSupport setSourceMapsSupport');
Module._cache = { __proto__: null };
Module._pathCache = { __proto__: null };
Module._extensions = { __proto__: null };
Module.globalPaths = [];
Module.Module = Module;
Module.builtinModules = Object.freeze([...available, ...[...schemeOnly, ...Object.keys(experimental).filter((n) => getOption(experimental[n]))].map((n) => `node:${n}`)]);
Module.isBuiltin = function isBuiltin(id) { return typeof id === 'string' && !id.startsWith('internal/') && builtinId(id) !== undefined; };

// Changing the wrapper makes modules compile as wrapped scripts from then on.
let patched = false;
let wrap = function(script) { return Module.wrapper[0] + script + Module.wrapper[1]; };
let wrapper = new Proxy(['(function (exports, require, module, __filename, __dirname) { ', '\n});'], {
  __proto__: null,
  set(target, key, value, receiver) { patched = true; return Reflect.set(target, key, value, receiver); },
  defineProperty(target, key, descriptor) { patched = true; return Object.defineProperty(target, key, descriptor); },
});
Object.defineProperty(Module, 'wrap', { __proto__: null, configurable: false, enumerable: false, get() { return wrap; }, set(value) { patched = true; wrap = value; } });
Object.defineProperty(Module, 'wrapper', { __proto__: null, configurable: false, enumerable: false, get() { return wrapper; }, set(value) { patched = true; wrapper = value; } });

// While the first module runs, with all that it loads, what is there is only looked for once, as in Node.
let requireDepth = 0, known = null;
let stat = (filename) => {
  let kind = known?.get(filename);
  if (kind !== undefined) return kind;
  kind = resolver.statKind(filename);
  if (kind >= 0) known?.set(filename, kind);
  return kind;
};
Object.defineProperty(Module, '_stat', { __proto__: null, configurable: true, enumerable: false, get() { return stat; }, set(value) { emitExperimentalWarning('Module._stat'); stat = value; } });
let readPackage = (dir) => resolver.readPackage(path.resolve(dir, 'package.json')) ?? { __proto__: null, exists: false, type: 'none' };
Object.defineProperty(Module, '_readPackage', { __proto__: null, configurable: true, enumerable: false, get() { return readPackage; }, set(value) { emitExperimentalWarning('Module._readPackage'); readPackage = value; } });

// ---- finding files

Module._initPaths = function() {
  const home = safeEnv('HOME'), given = safeEnv('NODE_PATH');
  const paths = [path.resolve(process.execPath, '..', '..', 'lib', 'node')];
  if (home) paths.unshift(path.resolve(home, '.node_modules'), path.resolve(home, '.node_libraries'));
  if (given) paths.unshift(...given.split(':').filter(Boolean));
  modulePaths = paths;
  Module.globalPaths = [...paths];
};
let modulePaths = [];

Module._nodeModulePaths = function(from) {
  from = path.resolve(from);
  const top = require('internal/vfs/state').hooks?.boundary(from) ?? '/'; // a mounted file system is a world of its own
  const out = [];
  for (let dir = from; dir !== '/'; dir = dir.slice(0, dir.lastIndexOf('/')) || '/') {
    if (!dir.endsWith('/node_modules')) out.push(`${dir}/node_modules`);
    if (dir === top) return out;
  }
  out.push('/node_modules');
  return out;
};

const { isRelative } = resolver;
Module._resolveLookupPaths = function(request, parent) {
  if (builtinId(request) !== undefined) { if (debug !== undefined) debug('looking for %j in []', request); return null; }
  if (request[0] !== '.' || (request.length > 1 && request[1] !== '.' && request[1] !== '/')) {
    const paths = parent?.paths?.length ? [...parent.paths, ...modulePaths] : modulePaths;
    if (debug !== undefined) debug('looking for %j in %j', request, paths);
    return paths.length > 0 ? paths : null;
  }
  // without a file name, as in the REPL, "./" is relative to the working directory
  const named = parent && parent.id && parent.filename, paths = [named ? path.dirname(parent.filename) : '.'];
  if (debug !== undefined) {
    if (named) { debug('RELATIVE: requested: %s from parent.id %s', request, parent.id); debug('looking for %j', paths); } else debug('looking for %j in %j', request, paths);
  }
  return paths;
};

const toReal = (file, isMain) => (getOption(isMain ? '--preserve-symlinks-main' : '--preserve-symlinks') ? path.resolve(file) : resolver.realpath(file));
function tryFile(file, isMain) { return stat(file) === 0 ? toReal(file, isMain) : false; }
function tryExtensions(base, exts, isMain) {
  for (const ext of exts) { const f = tryFile(base + ext, isMain); if (f) return f; }
  return false;
}
function tryPackage(dir, exts, isMain, request) {
  const { main } = readPackage(dir);
  if (!main) return tryExtensions(path.resolve(dir, 'index'), exts, isMain);
  const file = path.resolve(dir, main), jsonPath = path.resolve(dir, 'package.json');
  // where the part before a NUL is a file, Node finds it, and only then sees that the path is none
  if (main.includes('\0') && stat(file.slice(0, file.indexOf('\0'))) === 0) require('internal/fs_utils').getValidatedPath(file); // throws
  let actual = tryFile(file, isMain) || tryExtensions(file, exts, isMain) || tryExtensions(path.resolve(file, 'index'), exts, isMain);
  if (actual) return actual;
  actual = tryExtensions(path.resolve(dir, 'index'), exts, isMain);
  if (!actual) throw Object.assign(notFound(file, jsonPath, `. Please verify that the package.json has a valid "main" entry`), { requestPath: request });
  process.emitWarning(`Invalid 'main' field in '${jsonPath}' of '${main}'. Please either fix that or report it to the module author`, 'DeprecationWarning', 'DEP0128');
  return actual;
}
function notFound(request, from, more = '') {
  const err = new Error(`Cannot find module '${request}'${more}`);
  err.code = 'MODULE_NOT_FOUND';
  if (from) err.path = from;
  return err;
}
/** The file a resolved "exports" or "imports" target names. */
function fileOfTarget(url, parentPath, pkgPath) {
  if (url.protocol === 'node:') return url.pathname;
  if (resolver.encodedSeparator.test(url.href)) throw new ERR_INVALID_MODULE_SPECIFIER(url.href, 'must not include encoded "/" or "\\" characters', parentPath);
  const file = fileURLToPath(url);
  const actual = tryFile(file);
  if (!actual) throw notFound(file, pkgPath);
  return actual;
}
/** Resolves `subpath` in a package with "exports". */
function resolveInPackage(pkg, subpath, parentPath, conditions, pkgPath, request = subpath, from = pkgPath) {
  try {
    return fileOfTarget(resolver.resolveExports(pkg, subpath, parentPath && fileHref(parentPath), conditions), parentPath, pkgPath);
  } catch (e) {
    if (e.code === 'ERR_MODULE_NOT_FOUND') throw notFound(request, from);
    throw e;
  }
}

Module._findPath = function(request, paths, isMain, conditions = resolver.defaultConditions('require').set) {
  const absolute = path.isAbsolute(request);
  if (absolute) paths = [''];
  else if (!paths || paths.length === 0) return false;
  const key = `${request}\0${paths.join('\0')}`;
  const cached = Module._pathCache[key];
  if (cached) return cached;
  let exts;
  const trailingSlash = /(?:^|\/)\.{0,2}$/.test(request) && request.length > 0;
  const inside = !(isRelative(request) && path.normalize(request).startsWith('..'));
  for (const dir of paths) {
    if (typeof dir !== 'string') throw new ERR_INVALID_ARG_TYPE('paths', 'array of strings', paths);
    if (inside && dir && stat(dir) < 1) continue;
    if (!absolute) {
      const [, name, rest = ''] = /^((?:@[^/\\%]+\/)?[^./\\%][^/\\%]*)(\/.*)?$/.exec(request) ?? [];
      if (name) {
        const pkgPath = path.resolve(dir, name), pkg = readPackage(pkgPath);
        if (pkg.exports != null) return resolveInPackage(pkg, `.${rest}`, undefined, conditions, pkgPath, request, `${pkgPath}/package.json`);
      }
    }
    const base = path.resolve(dir, request);
    let filename;
    const kind = stat(base);
    if (!trailingSlash) {
      if (kind === 0) filename = toReal(base, isMain);
      if (!filename) { exts ??= Object.keys(Module._extensions); filename = tryExtensions(base, exts, isMain); }
    }
    if (!filename && kind === 1) { exts ??= Object.keys(Module._extensions); filename = tryPackage(base, exts, isMain, request); }
    if (filename) { Module._pathCache[key] = filename; return filename; }
    watching.required(['', ...(exts ?? [])].map((ext) => base + ext));
  }
  return false;
};

/** The path packages are looked up from on behalf of a module. */
function lookupPath(parent) {
  if (parent?.filename) return parent.filename;
  if (parent?.id !== '<repl>' && parent?.id !== 'internal/preload') return undefined;
  try { return `${process.cwd()}/`; } catch { return undefined; }
}
function trySelf(parentPath, request, conditions) {
  if (!parentPath) return false;
  const pkg = resolver.packageScope(parentPath);
  if (pkg?.exports === undefined || pkg.name === undefined || (request !== pkg.name && !request.startsWith(`${pkg.name}/`))) return false;
  return resolveInPackage(pkg, `.${request.slice(pkg.name.length)}`, parentPath, conditions, pkg.dir);
}
function resolveMapped(request, parent, conditions) {
  const parentPath = lookupPath(parent);
  if (!parentPath) return undefined;
  const mapped = resolver.packageMapResolve(request, parentPath);
  if (mapped === undefined) throw missing(request, parent);
  const pkg = resolver.readPackage(path.resolve(mapped.packagePath, 'package.json'));
  if (pkg?.exports !== undefined) return resolveInPackage(pkg, mapped.subpath, parentPath, conditions, mapped.packagePath);
  return Module._findPath(mapped.subpath, [mapped.packagePath], false, conditions);
}
/** The error for a request that nothing answers, with the modules that led to it. */
function missing(request, parent) {
  const requireStack = [];
  for (let c = parent; c; c = parentOf(c)) requireStack.push(c.filename || c.id);
  const err = notFound(request, undefined, requireStack.length > 0 ? `\nRequire stack:\n- ${requireStack.join('\n- ')}` : '');
  err.requireStack = requireStack;
  Error.captureStackTrace(err, missing);
  return err;
}

Module._resolveFilename = function(request, parent, isMain, options) {
  if (builtinId(request) !== undefined) return request;
  const conditions = options?.conditions ?? resolver.defaultConditions('require').set;
  if (resolver.hasPackageMap() && request[0] !== '#' && !isRelative(request) && !path.isAbsolute(request)) {
    const mapped = resolveMapped(request, parent, conditions);
    if (mapped !== undefined) return mapped;
  }
  let paths;
  if (typeof options !== 'object' || options === null || options.paths === undefined) paths = Module._resolveLookupPaths(request, parent);
  else if (!Array.isArray(options.paths)) throw new ERR_INVALID_ARG_VALUE('options.paths', options.paths);
  else if (isRelative(request)) ({ paths } = options);
  else {
    const fake = new Module('', null);
    paths = [];
    for (const p of options.paths) {
      fake.paths = Module._nodeModulePaths(p);
      for (const l of Module._resolveLookupPaths(request, fake)) if (!paths.includes(l)) paths.push(l);
    }
  }
  const parentPath = lookupPath(parent);
  if (request[0] === '#' && (parent?.filename || parent?.id === '<repl>')) {
    const pkg = resolver.packageScope(parentPath);
    if (pkg?.imports) {
      try { return fileOfTarget(resolver.resolveImports(request, pathToFileURL(parentPath).href, conditions), parentPath, pkg.jsonPath); } catch (e) {
        if (e.code === 'ERR_MODULE_NOT_FOUND') throw notFound(request);
        throw e;
      }
    }
  }
  const own = trySelf(parentPath, request, conditions);
  if (own) { Module._pathCache[`${request}\0${paths?.join('\0')}`] = own; return own; }
  const filename = Module._findPath(request, paths, isMain, conditions);
  if (filename) return filename;
  throw missing(request, parent);
};

/** Resolves a request to { url, format, filename } through the hooks. `options`: skipHooks; forResolve, the options of require.resolve(). */
function resolveForCJS(request, parent, isMain, { skipHooks, forResolve }) {
  const last = (spec, given) => {
    if (!forResolve && spec.startsWith('node:')) {
      const id = builtinId(spec);
      if (id === undefined) throw new ERR_UNKNOWN_BUILTIN_MODULE(spec);
      return { __proto__: null, url: spec, format: 'builtin', filename: id };
    }
    return { __proto__: null, url: undefined, format: undefined, filename: Module._resolveFilename(spec, parent, isMain, given).toString() };
  };
  if (skipHooks || hooks.resolveHooks.length === 0) return last(request, forResolve);
  if (parent && !parent[kURL] && parent.filename) parent[kURL] = hooks.filenameToURL(parent.filename);
  const { url, format } = hooks.resolveWithHooks(request, parent?.[kURL], undefined, resolver.defaultConditions('require').list, (spec, context) => {
    const found = last(spec, { __proto__: null, paths: forResolve?.paths, conditions: resolver.conditionSet('require', context.conditions, 'context.conditions') });
    return { __proto__: null, url: found.url ?? hooks.filenameToURL(found.filename), format: found.format };
  });
  return { __proto__: null, url, format, filename: hooks.urlToFilename(url) };
}

// ---- loading

function warnOfCycle(prop) { process.emitWarning(`Accessing non-existent property '${String(prop)}' of module exports inside circular dependency`); }
const cycleWarner = new Proxy({}, {
  __proto__: null,
  get(target, prop) {
    if (prop in target || prop === '__esModule') return target[prop];
    warnOfCycle(prop);
    return undefined;
  },
  getOwnPropertyDescriptor(target, prop) {
    if (Object.hasOwn(target, prop) || prop === '__esModule') return Object.getOwnPropertyDescriptor(target, prop);
    warnOfCycle(prop);
    return undefined;
  },
});
const plainExports = (e, proto) => e && typeof e === 'object' && sys.kindOf(e) !== 'Proxy' && Object.getPrototypeOf(e) === proto;
/** What a module that is still being loaded has exported so far. */
function exportsForCycle(module) {
  const esm = module[kRequiredModule];
  if (esm && sys.moduleStatus(esm.id)[0] < 4) throw require('internal/modules/esm/loader').cycleError(module.id, privateOf(module).lastParent?.filename, '');
  const e = module.exports;
  if (plainExports(e, Object.prototype) && !e.__esModule) Object.setPrototypeOf(e, cycleWarner);
  return e;
}

/** The default load step of the hooks: text of a file, null for built-in modules. */
function defaultSource(filename, format) {
  switch (format) {
    case undefined: case null: case 'module': case 'commonjs': case 'json': case 'module-typescript': case 'commonjs-typescript': case 'typescript': return require('fs').readFileSync(filename, 'utf8');
    case 'builtin': return null;
    default: throw new ERR_UNKNOWN_MODULE_FORMAT(format, hooks.filenameToURL(filename));
  }
}
const loadHooked = (url, filename, format) => hooks.loadWithHooks(url, format, undefined, resolver.defaultConditions('require').list,
  (u, context) => ({ source: defaultSource(u === url ? filename : hooks.urlToFilename(u), context.format), format: context.format }), true);
/** Source and format of a module's file; `format` is what its name and package say. */
function loadSource(module, filename, format) {
  const own = privateOf(module);
  if (module[kFormat] === undefined) module[kFormat] = format;
  if (own.source !== undefined) return { source: own.source, format: module[kFormat] };
  if (hooks.loadHooks.length === 0) return { source: defaultSource(filename, format), format };
  module[kURL] ??= hooks.filenameToURL(filename);
  const result = loadHooked(module[kURL], filename, module[kFormat]);
  if (result.format !== undefined) module[kFormat] = result.format;
  own.source = result.source;
  return { source: own.source, format: module[kFormat] };
}
/** A built-in module's exports, or what a load hook replaced it with. */
function loadBuiltinHooked(id, url, format) {
  if (hooks.loadHooks.length > 0) {
    const replaced = loadHooked(url ?? `node:${id}`, id, format || 'builtin');
    if (replaced.format && replaced.format !== 'builtin') return { replaced };
  }
  return { exports: loadBuiltin(id) };
}

const relativeCache = new Map(); // directory of the parent -> request -> file name
Module._load = function(request, parent, isMain, options = kEmptyObject) {
  let near, dir;
  if (parent) {
    if (debug !== undefined) debug('Module._load REQUEST %s parent: %s', request, parent.id);
    ({ path: dir } = parent);
    near = relativeCache.get(dir);
    const filename = near?.[request];
    if (filename !== undefined) {
      const cached = Module._cache[filename];
      if (cached !== undefined) { updateChildren(parent, cached, true); return cached.loaded ? cached.exports : exportsForCycle(cached); }
      delete near[request];
    }
  }
  const found = options.resolved ?? resolveForCJS(request, parent, isMain, options);
  const { url, filename } = found;
  let { format } = found, replaced;
  if (request === url && request.startsWith('node:') && builtinId(request) !== undefined) {
    const builtin = loadBuiltinHooked(builtinId(request), url, format);
    if (!builtin.replaced) return builtin.exports;
    ({ replaced } = builtin);
  }
  let module;
  if (!replaced) {
    module = Module._cache[filename];
    if (debug !== undefined) debug('Module._load checking cache for', filename, !!module);
    if (module !== undefined) {
      updateChildren(parent, module, true);
      if (module.loaded) return module.exports;
      // import made the module but has not run it; the second visit is a cycle
      if (!module[kIsCachedByESM] || privateOf(module).visited) return exportsForCycle(module);
      privateOf(module).visited = true;
    }
  }
  if (!replaced && isPublicBuiltin(filename)) {
    const builtin = loadBuiltinHooked(builtinId(filename), url, format);
    if (!builtin.replaced) return builtin.exports;
    ({ replaced } = builtin);
  }
  if (replaced) ({ format } = replaced);
  if (module !== undefined) privateOf(module).lastParent = parent;
  else {
    module = new Module(filename, parent);
    module[kIsMain] = !!isMain;
    if (isMain) { setOwnProperty(process, 'mainModule', module); setOwnProperty(module.require, 'main', module); module.id = '.'; }
    if (replaced) privateOf(module).source = replaced.source;
    Module._cache[filename] = module;
    module[kIsCachedByESM] = false;
    module[kURL] = url;
    module[kFormat] = format;
  }
  if (options.source !== undefined) {
    privateOf(module).source ??= options.source;
    module[kURL] ??= url;
    module[kFormat] ??= format;
  }
  if (parent) {
    if (near === undefined) relativeCache.set(dir, near = { __proto__: null });
    near[request] = filename;
  }
  let threw = true;
  try { module.load(filename); threw = false; } finally {
    if (threw) {
      delete Module._cache[filename];
      if (parent !== undefined) {
        if (near !== undefined) delete near[request];
        const children = parent?.children;
        if (Array.isArray(children)) { const i = children.indexOf(module); if (i !== -1) children.splice(i, 1); }
      }
    } else if (plainExports(module.exports, cycleWarner)) Object.setPrototypeOf(module.exports, Object.prototype);
  }
  return module.exports;
};
let requireChannel;
const { tracing, isTraceCategoryEnabled, trace, kAsyncBegin, kAsyncEnd } = require('internal/trace_events');
const kTimerCategory = 'node,node.module_timer';
let timerLogged;
const { debuglog } = require('util');
const seeTimer = () => { timerLogged = Boolean(process.env.NODE_DEBUG) && debuglog('module_timer').enabled; };
seeTimer();
require('internal/moment').holds({ renew: seeTimer });
/** Module._load, published on the tracing channel of require(); NODE_DEBUG=module_timer and trace events show how long it took. */
function wrapModuleLoad(request, parent, isMain, options) {
  if (!timerLogged && !tracing.on) return publishLoad(request, parent, isMain, options);
  const traced = isTraceCategoryEnabled(kTimerCategory), name = `require('${request}')`, start = sys.hrtime();
  if (traced) trace(kAsyncBegin, kTimerCategory, name, 0);
  try { return publishLoad(request, parent, isMain, options); } finally {
    if (timerLogged) sys.rawDebug(`MODULE_TIMER ${process.pid} [${parent?.id || ''}] [${request}]: ${require('internal/console').formatTime((sys.hrtime() - start) / 1e6)}\n`);
    if (traced) trace(kAsyncEnd, kTimerCategory, name, 0);
  }
}
function publishLoad(request, parent, isMain, options) {
  // before diagnostics_channel is loaded there are no subscribers either
  if (builtins.loaded.diagnostics_channel === undefined) return Module._load(request, parent, isMain, options);
  requireChannel ??= builtins('diagnostics_channel').tracingChannel('module.require');
  if (!requireChannel.hasSubscribers) return Module._load(request, parent, isMain, options);
  return requireChannel.traceSync(Module._load, { __proto__: null, parentFilename: parent?.filename, id: request }, Module, request, parent, isMain, options);
}
sys.hideFrames(publishLoad);
/** The module of a file that import loads, made without running it when there is none yet. */
function emplace(filename) {
  let module = Module._cache[filename];
  if (module) return module;
  module = new Module(filename, undefined);
  module.filename = filename;
  module.paths = Module._nodeModulePaths(module.path);
  module[kIsCachedByESM] = true;
  Module._cache[filename] = module;
  return module;
}

function findExtension(filename) {
  const name = path.basename(filename);
  let from = 0, i;
  while ((i = name.indexOf('.', from)) !== -1) {
    from = i + 1;
    if (i === 0) continue;
    if (Module._extensions[name.slice(i)]) return name.slice(i);
  }
  return '.js';
}
Module.prototype.load = function(filename) {
  if (debug !== undefined) debug('load %j for module %j', filename, this.id);
  if (this.loaded) throw new (require('internal/errors').codes.ERR_INTERNAL_ASSERTION)();
  watching.required([filename]);
  this.filename ??= filename;
  this.paths ??= Module._nodeModulePaths(path.dirname(filename));
  const format = this[kFormat];
  Module._extensions[format === undefined ? findExtension(filename) : format === 'json' ? '.json' : format === 'addon' ? '.node' : '.js'](this, filename);
  this.loaded = true;
  privateOf(this).exports = this.exports;
};
Module.prototype.require = function(id) {
  validateString(id, 'id');
  if (id === '') throw new ERR_INVALID_ARG_VALUE('id', id, 'must be a non-empty string');
  requireDepth++;
  try { return wrapModuleLoad(id, this, false); } finally { requireDepth--; }
};

const makeRequire = (mod) => require('internal/modules/helpers').makeRequire(mod);

// ---- compiling

const parameters = 'exports, require, module, __filename, __dirname';
const urlOf = (filename) => (path.isAbsolute(filename) ? fileHref(filename) : filename);
const esmOnly = ['Cannot use import statement outside a module', "Unexpected token 'export'", "Cannot use 'import.meta' outside a module"];
/** Whether source that failed to compile as CommonJS is meant to be an ES module. */
function isModuleSyntaxError(err, content) {
  if (!(err instanceof SyntaxError)) return false;
  if (esmOnly.includes(err.message)) return true;
  if (!/\bawait\b/.test(content) && !/^Identifier '(exports|require|module|__filename|__dirname)' has already been declared$/.test(err.message)) return false;
  return sys.parseModule(content);
}
function looksLikeModule(code, name) {
  if (!/\b(import|export|await|let|const|class)\b/.test(code)) return false;
  try { tried = { code, name, fn: sys.compileFunction(code, name, parameters, urlOf(name)) }; return false; } catch (err) { return isModuleSyntaxError(err, code); }
}
/** What the last look at a file's syntax compiled: mostly the file is loaded next. */
let tried;
function takeTried(code, name) {
  const fn = tried?.name === name && tried.code === code ? tried.fn : undefined;
  tried = undefined;
  return fn;
}
/** Compiles CommonJS source; undefined when it is an ES module instead. */
function compile(module, content, filename, format) {
  if (getOption('--enable-source-maps') || process.env.NODE_V8_COVERAGE) require('internal/source_map').note(filename, content, module);
  if (patched) return sys.runScript(Module.wrap(content), filename);
  const detect = format !== 'commonjs' && getOption(module[kIsMain] ? '--experimental-detect-module' : '--experimental-require-module') !== false;
  const { lookup, initialize } = require('internal/compile_cache');
  const entry = lookup('CommonJS', filename, content);
  if (detect && entry?.data?.format === 'module') { initialize(entry); return undefined; }
  try {
    const fn = takeTried(content, filename) ?? sys.compileFunction(content, filename, parameters, urlOf(filename), undefined, 0, 0, 0, entry?.code);
    initialize(entry, { format: 'commonjs' }, fn);
    return fn;
  } catch (err) {
    if (detect && isModuleSyntaxError(err, content)) { initialize(entry, { format: 'module' }); return undefined; }
    if (isModuleSyntaxError(err, content)) {
      require('internal/warnings').emitWarningSync(`Failed to load the ES module: ${filename}. Make sure to set "type": "module" in the nearest package.json file or use the .mjs extension.`);
    }
    throw err;
  }
}
/** Compiles a module that a patched wrapper goes around; false if the wrapper is Node's. */
function checkSyntax(content, filename) {
  if (patched) new (require('vm').Script)(Module.wrap(content), { filename });
  return patched;
}
/**
 * The text for the next call of `_compile`. An argument would live as long as the call, which is as long as the module runs, and that may be
 * the whole program.
 */
let handed;
const compileAndRun = Module.prototype._compile = function(content, filename, format) {
  if (content === undefined && handed !== undefined) { content = handed; handed = undefined; }
  if (format === 'commonjs-typescript' || format === 'module-typescript' || format === 'typescript') {
    this[kURL] ??= hooks.filenameToURL(filename);
    content = require('internal/typescript').stripModuleTypes(content, filename, this[kURL]);
    format = format === 'typescript' ? undefined : format.slice(0, -'-typescript'.length);
  }
  const fn = format === 'module' ? undefined : compile(this, content, filename, format);
  if (fn === undefined) { loadESM(this, filename, content); return undefined; }
  content = undefined;
  this[kIsExecuting] = true;
  let result;
  if (requireDepth === 0) known = new Map();
  try { result = Reflect.apply(fn, this.exports, [this.exports, makeRequire(this), this, filename, path.dirname(filename)]); } finally { if (requireDepth === 0) known = null; }
  this[kIsExecuting] = false;
  return result;
};

let traced = false;
/** --trace-require-module: says who uses require() on an ES module. */
function traceRequire(module, filename) {
  const mode = getOption('--trace-require-module'), parent = privateOf(module).lastParent;
  if (!mode || traced || (mode === 'no-node-modules' && parent && isUnderNodeModules(parent.filename))) return;
  traced = mode !== 'all';
  let from = parent?.filename || parent?.id;
  from = from === 'internal/preload' ? '--require' : from === '<repl>' ? 'The REPL' : from === '.' ? 'The entry point' : from && `CommonJS module ${from}`;
  emitExperimentalWarning('Support for loading ES Module in require()', from ? `${from} is loading ES Module ${module.id || filename} using require().\n` : '', undefined, parent?.require);
}
/** An ES module reached through require() or as the program's main file. */
function loadESM(module, filename, source) {
  const esm = require('internal/modules/esm/loader');
  if (module[kIsMain]) {
    require('internal/modules/run_main').runWithLoader(() => esm.importMain(pathToFileURL(filename).href));
    setOwnProperty(process, 'mainModule', undefined);
    return;
  }
  traceRequire(module, filename);
  module.exports = esm.requireModule(module, filename, source, privateOf(module).lastParent);
}

const typeOf = (filename) => resolver.packageScope(filename)?.type;
/** What the name of a file, and the package it is in, say about its format. */
function formatOfFile(filename) {
  const typescript = getOption('--strip-types') !== false;
  if (filename.endsWith('.cjs')) return 'commonjs';
  if (filename.endsWith('.mjs')) return 'module';
  if (filename.endsWith('.mts') && typescript) return 'module-typescript';
  if (filename.endsWith('.cts') && typescript) return 'commonjs-typescript';
  const ts = filename.endsWith('.ts') && typescript;
  if (!ts && !filename.endsWith('.js') && path.extname(filename) !== '') return undefined;
  const type = typeOf(filename), known = type === 'module' || type === 'commonjs';
  return ts ? known ? `${type}-typescript` : 'typescript' : known ? type : undefined;
}
// (stacks call these `Object..js` and so on, as in Node: they must not get a name from where they are)
const unnamed = (f) => f;
Module._extensions['.js'] = unnamed(function(module, filename) {
  let { source, format } = loadSource(module, filename, formatOfFile(filename));
  if ((format === 'module' || format === 'module-typescript') && getOption('--experimental-require-module') === false) {
    const err = new ERR_REQUIRE_ESM(filename, looksLikeModule(source, filename), parentOf(module)?.filename, /\.(js|ts)$/.test(filename) ? resolver.packageScope(filename)?.jsonPath : undefined);
    if (typeof err.stack === 'string') err.stack = err.stack.split('\n').filter((l) => !/^    at (.*\()?node:internal/.test(l)).join('\n');
    sys.passOn(err); // it is shown at the line that wanted the module
  }
  if (module._compile === compileAndRun && typeof source === 'string') { handed = source; source = undefined; }
  module._compile(source, filename, format);
});
Module._extensions['.json'] = unnamed(function(module, filename) {
  const { source } = loadSource(module, filename, 'json');
  try { setOwnProperty(module, 'exports', JSON.parse(source.charCodeAt(0) === 0xfeff ? source.slice(1) : source)); } catch (err) { err.message = `${filename}: ${err.message}`; throw err; }
});
Module._extensions['.node'] = unnamed(function(module, filename) { return process.dlopen(module, path.toNamespacedPath(filename)); });

// ---- the rest of `node:module`

Module.runMain = require('internal/modules/run_main').executeUserEntryPoint;
Module._preloadModules = function(requests) {
  if (!Array.isArray(requests)) return;
  isPreloading = true;
  const parent = new Module('internal/preload', null);
  try { parent.paths = Module._nodeModulePaths(process.cwd()); } catch (e) {
    if (e.code !== 'ENOENT') { isPreloading = false; throw e; }
  }
  for (const r of requests) parent.require(r);
  isPreloading = false;
};

Module.createRequire = function createRequire(filename) {
  let file, url;
  const wrong = () => new ERR_INVALID_ARG_VALUE('filename', filename, 'must be a file URL object, file URL string, or absolute path string');
  if (isURL(filename) || (typeof filename === 'string' && !path.isAbsolute(filename))) {
    try { url = new URL(filename); file = fileURLToPath(url); } catch { throw wrong(); }
  } else if (typeof filename !== 'string') throw wrong();
  else file = filename;
  if (file.endsWith('/')) file = path.join(file, 'noop.js');
  const m = new Module(file);
  m.filename = file;
  if (url !== undefined) m[kURL] = url.href;
  m.paths = Module._nodeModulePaths(m.path);
  return makeRequire(m);
};
Module.syncBuiltinESMExports = function syncBuiltinESMExports() { require('internal/modules/esm/loader').syncBuiltins(); };
Module.findPackageJSON = resolver.findPackageJSON;
Module.registerHooks = hooks.registerHooks;
const lazy = (name, id) => require('internal/util').defineLazy(Module, name, () => require(id)[name]);
lazy('register', 'internal/modules/esm/loader');
for (const name of ['SourceMap', 'findSourceMap', 'getSourceMapsSupport', 'setSourceMapsSupport']) lazy(name, 'internal/source_map');
lazy('stripTypeScriptTypes', 'internal/typescript');
for (const name of ['enableCompileCache', 'getCompileCacheDir', 'flushCompileCache', 'constants']) lazy(name, 'internal/compile_cache');
const findPaths = () => { if (getOption('--global-search-paths')) Module._initPaths(); };
findPaths();
require('internal/moment').holds({ forget() { modulePaths = []; Module.globalPaths = []; tried = undefined; }, renew: findPaths });

/** Forgets the modules of a file system that is gone. */
function purge(dir) {
  const inside = (p) => typeof p === 'string' && (p === dir || p.startsWith(`${dir}/`));
  for (const cache of [Module._cache, Module._pathCache]) for (const key of Object.keys(cache)) if (inside(key) || inside(cache[key])) delete cache[key];
  if (known !== null) for (const filename of known.keys()) if (inside(filename)) known.delete(filename);
  for (const [from, found] of relativeCache) if (inside(from)) relativeCache.delete(from); else for (const request of Object.keys(found)) if (inside(found[request])) delete found[request];
}
module.exports = { checkSyntax,
  purge, Module, parentOf, privateOf, makeRequire, looksLikeModule, builtinId, isPublicBuiltin, loadBuiltin, builtinNames, resolveForCJS, loadSource, wrapModuleLoad, emplace, findExtension, formatOfFile, isModuleSyntaxError, kIsExecuting, kRequiredModule,
};
