'use strict';
// CommonJS: the Module class and require().
const path = require('path');
const builtins = require('internal/builtins');
const { codes: { ERR_INVALID_ARG_VALUE, ERR_INVALID_MODULE_SPECIFIER, ERR_REQUIRE_ESM, ERR_UNKNOWN_BUILTIN_MODULE, ERR_INVALID_ARG_TYPE } } = require('internal/errors');
const { validateString, validateObject } = require('internal/validators');
const { getOption } = require('internal/options');
const { deprecate, emitExperimentalWarning } = require('internal/util');
const resolver = require('internal/resolve');
const { inspect } = require('internal/inspect');

// ---- built-in modules

const publicNames = ['_http_agent', '_http_client', '_http_common', '_http_incoming', '_http_outgoing', '_http_server', '_tls_common', '_tls_wrap', 'assert', 'assert/strict', 'async_hooks', 'buffer', 'child_process', 'cluster', 'console', 'constants', 'crypto', 'dgram', 'diagnostics_channel', 'dns', 'dns/promises', 'domain', 'events', 'fs', 'fs/promises', 'http', 'http2', 'https', 'inspector', 'inspector/promises', 'module', 'net', 'os', 'path', 'path/posix', 'path/win32', 'perf_hooks', 'process', 'punycode', 'querystring', 'readline', 'readline/promises', 'repl', 'stream', 'stream/consumers', 'stream/promises', 'stream/web', 'string_decoder', 'sys', 'timers', 'timers/promises', 'tls', 'trace_events', 'tty', 'url', 'util', 'util/types', 'v8', 'vm', 'wasi', 'worker_threads', 'zlib'];
const schemeOnly = ['ffi', 'sea', 'sqlite', 'test', 'test/reporters'];
const available = new Set(publicNames);
if (getOption('--experimental-stream-iter')) available.add('stream/iter').add('zlib/iter');
/** Built-ins that need an option, and are only known with "node:". */
const experimental = { __proto__: null, 'bench': '--experimental-bench', 'bench/reporters': '--experimental-bench', 'vfs': '--experimental-vfs' };
/** The library id of a public built-in, or undefined. */
function builtinId(request) {
  if (request.startsWith('node:')) {
    const id = request.slice(5);
    return available.has(id) || schemeOnly.includes(id) || (experimental[id] !== undefined && getOption(experimental[id])) ? id : undefined;
  }
  if (available.has(request)) return request;
  if (request.startsWith('internal/') && getOption('--expose-internals') && builtins.names.has(request)) return request;
  return undefined;
}
function loadBuiltin(id) {
  if (id === 'process') return process;
  if (!builtins.names.has(id)) {
    const err = new Error(`bode does not implement the built-in module '${id}' yet`);
    err.code = 'ERR_NOT_IMPLEMENTED';
    throw err;
  }
  return builtins(id);
}

// ---- Module

function Module(id = '', parent) {
  this.id = id;
  this.path = path.dirname(id);
  setOwn(this, 'exports', {});
  parents.set(this, parent);
  updateChildren(parent, this, false);
  this.filename = null;
  this.loaded = false;
  this.children = [];
}
const setOwn = (o, k, value) => Object.defineProperty(o, k, { __proto__: null, value, writable: true, enumerable: true, configurable: true });
const parents = new WeakMap();
function updateChildren(parent, child, scan) {
  const children = parent?.children;
  if (children && !(scan && children.includes(child))) children.push(child);
}
Object.defineProperty(Module.prototype, 'parent', { __proto__: null, configurable: true, 
  get: parentAccess(function() { return parents.get(this); }), set: parentAccess(function(v) { parents.set(this, v); }) });
function parentAccess(fn) {
  if (!getOption('--pending-deprecation')) return fn;
  return deprecate(fn, 'module.parent is deprecated due to accuracy issues. Please use require.main to find program entry point instead.', 'DEP0144');
}
Object.defineProperty(Module.prototype, 'isPreloading', { __proto__: null, configurable: true, get() { return isPreloading; } });
let isPreloading = false;
let mainModule;

Module._cache = { __proto__: null };
Module._pathCache = { __proto__: null };
Module._extensions = { __proto__: null };
Module.globalPaths = [];
Module.Module = Module;
Module.builtinModules = Object.freeze([...available, ...[...schemeOnly, ...Object.keys(experimental).filter((n) => getOption(experimental[n]))].map((n) => `node:${n}`)]);
Module.isBuiltin = function isBuiltin(id) { return typeof id === 'string' && !id.startsWith('internal/') && builtinId(id) !== undefined; };
Module._builtin = (id) => loadBuiltin(builtinId(id));
Module.wrapper = ['(function (exports, require, module, __filename, __dirname) { ', '\n});'];
const originalWrapper = Module.wrapper, originalParts = [...Module.wrapper];
Module.wrap = function wrap(script) { return Module.wrapper[0] + script + Module.wrapper[1]; };
const originalWrap = Module.wrap;
Module._debug = () => {};

Module._initPaths = function() {
  const home = process.env.HOME;
  const paths = [path.resolve(process.execPath, '..', '..', 'lib', 'node')];
  if (home) paths.unshift(path.resolve(home, '.node_modules'), path.resolve(home, '.node_libraries'));
  if (process.env.NODE_PATH) paths.unshift(...process.env.NODE_PATH.split(':').filter(Boolean));
  Module.globalPaths = paths;
  modulePaths = paths;
};
let modulePaths = [];

Module._nodeModulePaths = function(from) {
  from = path.resolve(from);
  if (from === '/') return ['/node_modules'];
  const top = require('internal/vfs/state').hooks?.boundary(from) ?? '/'; // a mounted file system is a world of its own
  const out = [];
  for (let dir = from; ; dir = path.dirname(dir)) {
    if (path.basename(dir) !== 'node_modules') out.push(dir === '/' ? '/node_modules' : `${dir}/node_modules`);
    if (dir === top) return out;
  }
};

const isRelative = (r) => r === '.' || r === '..' || r.startsWith('./') || r.startsWith('../');
Module._resolveLookupPaths = function(request, parent) {
  if (builtinId(request) !== undefined) return null;
  if (!isRelative(request)) {
    let paths = parent?.paths?.length ? modulePaths.length ? [...parent.paths, ...modulePaths] : parent.paths : modulePaths;
    if (paths === undefined) paths = [];
    return paths.length > 0 ? paths : null;
  }
  if (!parent || !parent.id || !parent.filename) return ['.', ...Module._nodeModulePaths('.'), ...modulePaths].slice(0, 1);
  return [path.dirname(parent.filename)];
};

const toReal = (file, isMain) => (getOption(isMain ? '--preserve-symlinks-main' : '--preserve-symlinks') ? path.resolve(file) : resolver.realpath(file));
function tryFile(file, isMain) { return resolver.statKind(file) === 0 ? toReal(file, isMain) : false; }
function tryExtensions(base, exts, isMain) {
  for (const ext of exts) { const f = tryFile(base + ext, isMain); if (f) return f; }
  return false;
}
function tryPackage(dir, exts, isMain, request) {
  const pkg = resolver.readPackage(path.join(dir, 'package.json'));
  const main = pkg?.main;
  if (!main) return tryExtensions(path.resolve(dir, 'index'), exts, isMain);
  const file = path.resolve(dir, main);
  let actual = tryFile(file, isMain) || tryExtensions(file, exts, isMain) || tryExtensions(path.resolve(file, 'index'), exts, isMain);
  if (actual) return actual;
  actual = tryExtensions(path.resolve(dir, 'index'), exts, isMain);
  if (!actual) {
    const err = new Error(`Cannot find module '${file}'. Please verify that the package.json has a valid "main" entry`);
    err.code = 'MODULE_NOT_FOUND';
    err.path = path.resolve(dir, 'package.json');
    err.requestPath = request;
    throw err;
  }
  process.emitWarning(`Invalid 'main' field in '${path.resolve(dir, 'package.json')}' of '${main}'. Please either fix that or report it to the module author`, 'DeprecationWarning', 'DEP0128');
  return actual;
}
const resolveBareFor = (parentDir) => (spec, from) => {
  const id = builtinId(spec);
  if (id !== undefined) return spec;
  void parentDir;
  return Module._resolveFilename(spec, { id: from, filename: from, paths: Module._nodeModulePaths(path.dirname(from)) });
};

Module._findPath = function(request, paths, isMain, conditions = 'require') {
  const absolute = path.isAbsolute(request);
  if (absolute) paths = [''];
  else if (!paths || paths.length === 0) return false;
  const key = `${request}\0${paths.length === 1 ? paths[0] : paths.join('\0')}`;
  const cached = Module._pathCache[key];
  if (cached && typeof conditions === 'string') return cached;
  const trailingSlash = /(^|\/)\.{0,2}$/.test(request) && request.length > 0 && /(\/|^\.\.?$|\/\.\.?$)$/.test(request);
  let exts;
  for (const dir of paths) {
    if (dir && !request.startsWith('..') && resolver.statKind(dir) < 1) continue;
    if (!absolute && !isRelative(request)) {
      const split = resolver.splitPackageName(request);
      if (split) {
        const pkg = resolver.readPackage(path.resolve(dir, split.name, 'package.json'));
        if (pkg && pkg.exports != null) {
          const target = resolver.resolveExports(pkg, split.subpath, conditions, undefined, resolveBareFor(dir));
          const found = tryFile(target, isMain);
          if (found) return found;
          const err = new Error(`Cannot find module '${target}'`);
          err.code = 'MODULE_NOT_FOUND';
          err.path = pkg.jsonPath;
          throw err;
        }
      }
    }
    const base = path.resolve(dir, request);
    let filename;
    const kind = resolver.statKind(base);
    if (!trailingSlash) {
      if (kind === 0) filename = toReal(base, isMain);
      if (!filename) { exts ??= Object.keys(Module._extensions); filename = tryExtensions(base, exts, isMain); }
    }
    if (!filename && kind === 1) { exts ??= Object.keys(Module._extensions); filename = tryPackage(base, exts, isMain, request); }
    if (filename) { Module._pathCache[key] = filename; return filename; }
  }
  return false;
};

function trySelf(parentPath, request, conditions) {
  if (!parentPath) return false;
  const pkg = resolver.packageScope(path.join(parentPath, 'x'));
  if (!pkg || pkg.exports == null || pkg.name === undefined) return false;
  if (request !== pkg.name && !request.startsWith(`${pkg.name}/`)) return false;
  const target = resolver.resolveExports(pkg, `.${request.slice(pkg.name.length)}`, conditions, undefined, resolveBareFor(parentPath));
  return tryFile(target, false) || notFoundTarget(target);
}
function notFoundTarget(target) {
  const err = new Error(`Cannot find module '${target}'`);
  err.code = 'MODULE_NOT_FOUND';
  throw err;
}

Module._resolveFilename = function(request, parent, isMain, options) {
  if (builtinId(request) !== undefined) return request;
  const conditions = options?.conditions ?? 'require';
  let paths;
  if (typeof options === 'object' && options !== null) {
    if (Array.isArray(options.paths)) {
      if (isRelative(request)) { for (const p of options.paths) validateString(p, 'path'); paths = options.paths; }
      else {
        const fake = new Module('', null);
        paths = [];
        for (const p of options.paths) {
          fake.paths = Module._nodeModulePaths(p);
          for (const l of Module._resolveLookupPaths(request, fake) ?? []) if (!paths.includes(l)) paths.push(l);
        }
      }
    } else if (options.paths === undefined) paths = Module._resolveLookupPaths(request, parent);
    else throw new ERR_INVALID_ARG_VALUE('options.paths', options.paths);
  } else paths = Module._resolveLookupPaths(request, parent);
  if (request[0] === '#' && (parent?.filename || parent?.id === '<repl>')) {
    const from = parent.filename ?? path.join(process.cwd(), 'x');
    const target = resolver.resolveImports(request, from, conditions, undefined, resolveBareFor(path.dirname(from)));
    if (builtinId(target) !== undefined) return target;
    return tryFile(target, false) || notFoundTarget(target);
  }
  const self = trySelf(parent?.filename ? path.dirname(parent.filename) : parent?.id === '<repl>' ? process.cwd() : undefined, request, conditions);
  if (self) return self;
  const filename = Module._findPath(request, paths, isMain, conditions);
  if (filename) return filename;
  const requireStack = [];
  for (let c = parent; c; c = parents.get(c)) requireStack.push(c.filename || c.id);
  let message = `Cannot find module '${request}'`;
  if (requireStack.length > 0) message += `\nRequire stack:\n- ${requireStack.join('\n- ')}`;
  const err = new Error(message);
  err.code = 'MODULE_NOT_FOUND';
  err.requireStack = requireStack;
  throw err;
};

const cycleWarner = new Proxy({}, {
  get(target, prop) {
    if (prop in target || prop === '__esModule') return target[prop];
    process.emitWarning(`Accessing non-existent property '${String(prop)}' of module exports inside circular dependency`);
    return undefined;
  },
  getOwnPropertyDescriptor(target, prop) {
    if (Object.hasOwn(target, prop) || prop === '__esModule') return Object.getOwnPropertyDescriptor(target, prop);
    process.emitWarning(`Accessing non-existent property '${String(prop)}' of module exports inside circular dependency`);
    return undefined;
  },
});
function exportsForCycle(module) {
  const e = module.exports;
  if (e && typeof e === 'object' && sys.kindOf(e) !== 'Proxy' && Object.getPrototypeOf(e) === Object.prototype && !e.__esModule) Object.setPrototypeOf(e, cycleWarner);
  return e;
}

const relativeCache = new Map();
Module._load = function(request, parent, isMain) {
  let relKey;
  if (parent) {
    relKey = `${parent.path}\0${request}`;
    const filename = relativeCache.get(relKey);
    if (filename !== undefined) {
      const cached = Module._cache[filename];
      if (cached !== undefined && (cached.loaded || !cached[kIsESM])) { updateChildren(parent, cached, true); return cached.loaded ? cached.exports : exportsForCycle(cached); }
      relativeCache.delete(relKey);
    }
  }
  if (request.startsWith('node:')) {
    const id = builtinId(request);
    if (id === undefined) throw new ERR_UNKNOWN_BUILTIN_MODULE(request);
    return loadBuiltin(id);
  }
  const filename = Module._resolveFilename(request, parent, isMain);
  const cached = Module._cache[filename];
  if (cached !== undefined) {
    updateChildren(parent, cached, true);
    if (cached.loaded) return cached.exports;
    if (cached[kIsESM] && cached !== mainModule) throw require('internal/esm').cycleError(`require() ES Module ${filename}`, parent?.filename);
    return exportsForCycle(cached);
  }
  const id = builtinId(filename);
  if (id !== undefined) return loadBuiltin(id);
  const module = new Module(filename, parent);
  if (isMain) { mainModule = process.mainModule = module; module.id = '.'; }
  Module._cache[filename] = module;
  if (relKey !== undefined) relativeCache.set(relKey, filename);
  let threw = true;
  try { module.load(filename); threw = false; } finally {
    if (threw) {
      delete Module._cache[filename];
      if (relKey !== undefined) {
        relativeCache.delete(relKey);
        const children = parent?.children;
        if (Array.isArray(children)) { const i = children.indexOf(module); if (i !== -1) children.splice(i, 1); }
      }
    } else if (module.exports && typeof module.exports === 'object' && sys.kindOf(module.exports) !== 'Proxy' && Object.getPrototypeOf(module.exports) === cycleWarner) Object.setPrototypeOf(module.exports, Object.prototype);
  }
  return module.exports;
};
const kIsESM = Symbol('kIsESM');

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
  this.filename ??= filename;
  this.paths ??= Module._nodeModulePaths(path.dirname(filename));
  Module._extensions[findExtension(filename)](this, filename);
  this.loaded = true;
};
let requireChannel;
Module.prototype.require = function(id) {
  validateString(id, 'id');
  if (id === '') throw new ERR_INVALID_ARG_VALUE('id', id, 'must be a non-empty string');
  // Without the module there are no subscribers either.
  if (builtins.loaded.diagnostics_channel === undefined) return Module._load(id, this, false);
  requireChannel ??= builtins('diagnostics_channel').tracingChannel('module.require');
  return requireChannel.traceSync(Module._load, { __proto__: null, parentFilename: this.filename, id }, Module, id, this, false);
};

function makeRequire(mod) {
  const require = function require(p) { return mod.require(p); };
  require.resolve = function resolve(request, options) { validateString(request, 'request'); return Module._resolveFilename(request, mod, false, options); };
  require.resolve.paths = function paths(request) { validateString(request, 'request'); return Module._resolveLookupPaths(request, mod); };
  Object.defineProperty(require, 'main', { __proto__: null, value: mainModule, writable: true, enumerable: true, configurable: true });
  require.extensions = Module._extensions;
  require.cache = Module._cache;
  return require;
}

const stripShebangAndBom = (s) => (s.charCodeAt(0) === 0xfeff ? s.slice(1) : s);
const urlOf = (filename) => (path.isAbsolute(filename) ? require('internal/url').pathToFileURL(filename).href : filename);

Module.prototype._compile = function(content, filename, format) {
  if (format === 'module') { loadESM(this, filename, content); return undefined; }
  let fn;
  if (Module.wrap !== originalWrap || Module.wrapper !== originalWrapper || Module.wrapper[0] !== originalParts[0] || Module.wrapper[1] !== originalParts[1]) {
    fn = sys.runScript(Module.wrap(content), filename);
  } else {
    try { fn = sys.compileFunction(content, filename, 'exports,require,module,__filename,__dirname', urlOf(filename)); } catch (err) {
      if (format === undefined && isModuleSyntaxError(err, content, filename)) { loadESM(this, filename, content); return undefined; }
      throw err;
    }
  }
  if (getOption('--inspect-brk') && this.parent == null) void 0;
  return Reflect.apply(fn, this.exports, [this.exports, makeRequire(this), this, filename, path.dirname(filename)]);
};

/** True when source that failed to compile as CommonJS is meant to be an ES module. */
function isModuleSyntaxError(err, content, filename) {
  if (!(err instanceof SyntaxError)) return false;
  if (!/\b(import|export|await)\b/.test(content) && !/^Identifier '(exports|require|module|__filename|__dirname)' has already been declared$/.test(err.message)) return false;
  return sys.parseModule(content, filename);
}
/** node --check: compiles a file, or the source given, without running it. */
function checkSyntax(file, source) {
  if (source === undefined) {
    file = Module._resolveFilename(file, null, true);
    source = readSource(file);
  }
  if (file.endsWith('.mjs') || getOption('--input-type') === 'module' || looksLikeModule(source, file)) { sys.newSourceModule(file, source); return; }
  if (Module.wrap !== originalWrap || Module.wrapper !== originalWrapper || Module.wrapper[0] !== originalParts[0] || Module.wrapper[1] !== originalParts[1]) sys.compileScript(Module.wrap(source), file);
  else sys.compileFunction(source, file, 'exports,require,module,__filename,__dirname', file);
}
const looksLikeModule = (code, name) => {
  try { sys.compileFunction(code, name, 'exports,require,module,__filename,__dirname', name); return false; } catch (err) { return isModuleSyntaxError(err, code, name); }
};

let traced = false;
function traceRequire(from, file) {
  const mode = getOption('--trace-require-module');
  if (!mode || (traced && mode !== 'all') || (mode === 'no-node-modules' && (!from || /\/node_modules\//.test(from)))) return;
  traced = true;
  process.emitWarning(`${from ? `CommonJS module ${from}` : 'require()'} is loading ES Module ${file} using require().\nSupport for loading ES Module in require() is an experimental feature and might change at any time`, 'ExperimentalWarning');
}

/** require() of an ES module: evaluates it now and exposes its namespace. */
function loadESM(module, filename, source) {
  const esm = require('internal/esm');
  if (getOption('--experimental-require-module') === false && !(module === mainModule)) throw new ERR_REQUIRE_ESM(filename, false, parents.get(module)?.filename, null);
  module[kIsESM] = true;
  const isMain = module === mainModule;
  if (!isMain) traceRequire(parents.get(module)?.filename, filename);
  if (isMain) { esm.runMain(filename, source); return; }
  const ns = esm.requireSync(filename, source, module);
  module.exports = Object.hasOwn(ns, 'module.exports') ? ns['module.exports'] :
    Object.hasOwn(ns, 'default') && !Object.hasOwn(ns, '__esModule') ? esm.withEsModuleFlag(ns, filename) : ns;
}

function readSource(filename) {
  const text = resolver.readText(filename);
  if (typeof text === 'number') return require('fs').readFileSync(filename, 'utf8');
  return stripShebangAndBom(text);
}
Module._extensions['.js'] = function(module, filename) {
  const content = readSource(filename);
  let format;
  if (filename.endsWith('.js')) {
    const type = resolver.packageScope(filename)?.type;
    if (type === 'module') format = 'module';
    else if (type === 'commonjs') format = 'commonjs';
  } else if (!path.basename(filename).includes('.')) {
    const type = resolver.packageScope(filename)?.type;
    if (type === 'module' || type === 'commonjs') format = type;
  } else if (filename.endsWith('.mjs')) format = 'module';
  else if (filename.endsWith('.cjs')) format = 'commonjs';
  module._compile(content, filename, format);
};
Module._extensions['.json'] = function(module, filename) {
  const content = readSource(filename);
  try { setOwn(module, 'exports', JSON.parse(content)); } catch (err) { err.message = `${filename}: ${err.message}`; throw err; }
};
Module._extensions['.node'] = function(module, filename) { return process.dlopen(module, path.toNamespacedPath(filename)); };

Module.runMain = function(main = process.argv[1]) {
  let resolved;
  const kind = resolver.statKind(main);
  if (kind !== 0 || main.endsWith('.mjs') === false) resolved = Module._findPath(path.resolve(main), null, true);
  else resolved = toReal(main, true);
  if (resolved && resolved.endsWith('.mjs')) { require('internal/esm').runMain(resolved); return; }
  Module._load(main, null, true);
};
Module._preload = function(requests) {
  if (!Array.isArray(requests) || requests.length === 0) return;
  isPreloading = true;
  const parent = new Module('internal/preload', null);
  // the directory may be gone
  try { parent.paths = Module._nodeModulePaths(process.cwd()); } catch (err) { if (err.code !== 'ENOENT') throw err; }
  for (const r of requests) parent.require(r);
  isPreloading = false;
};
Module._readPackage = (p) => resolver.readPackage(path.resolve(p, 'package.json'));
Module._stat = (p) => resolver.statKind(p);

Module.createRequire = function createRequire(filename) {
  const { URL, fileURLToPath } = require('internal/url');
  let file;
  if (filename instanceof URL || (typeof filename === 'string' && !path.isAbsolute(filename))) {
    try { file = fileURLToPath(filename); } catch { throw new ERR_INVALID_ARG_VALUE('filename', filename, 'must be a file URL object, file URL string, or absolute path string'); }
  } else if (typeof filename !== 'string') throw new ERR_INVALID_ARG_VALUE('filename', filename, 'must be a file URL object, file URL string, or absolute path string');
  else file = filename;
  const dir = file.endsWith('/') ? path.join(file, 'noop.js') : file;
  const m = new Module(dir);
  m.filename = dir;
  m.paths = Module._nodeModulePaths(path.dirname(dir));
  return makeRequire(m);
};
Module.syncBuiltinESMExports = function syncBuiltinESMExports() { require('internal/esm').syncBuiltins(); };
Module.findPackageJSON = function findPackageJSON(specifier, base) {
  const { URL, fileURLToPath, pathToFileURL } = require('internal/url');
  if (specifier === undefined) throw new (require('internal/errors').codes.ERR_MISSING_ARGS)('specifier');
  const toPath = (v) => (v instanceof URL || (typeof v === 'string' && v.startsWith('file:')) ? fileURLToPath(v) : v);
  if (typeof specifier !== 'string' && !(specifier instanceof URL)) throw new ERR_INVALID_ARG_TYPE('specifier', ['string', 'URL'], specifier);
  let target = toPath(specifier);
  const from = base === undefined ? undefined : toPath(base);
  if (isRelative(target) || path.isAbsolute(target)) target = path.resolve(from ? path.dirname(from) : process.cwd(), target);
  else {
    const split = resolver.splitPackageName(target);
    if (!split) throw new ERR_INVALID_MODULE_SPECIFIER(target, 'is not a valid package name', base);
    for (const dir of Module._nodeModulePaths(path.dirname(from ?? path.join(process.cwd(), 'x')))) {
      const p = path.join(dir, split.name, 'package.json');
      if (resolver.statKind(p) === 0) return p;
    }
    return undefined;
  }
  void pathToFileURL;
  const pkg = resolver.packageScope(resolver.statKind(target) === 1 ? path.join(target, 'x') : target);
  return pkg?.jsonPath;
};
class SourceMap {
  #payload;
  constructor(payload) { validateObject(payload, 'payload'); this.#payload = payload; }
  get payload() { return structuredClone(this.#payload); }
}
Module.SourceMap = SourceMap;
Module.findSourceMap = () => undefined;
Module.enableCompileCache = () => ({ status: 3 });
Module.getCompileCacheDir = () => undefined;
Module.flushCompileCache = () => {};
Module.constants = Object.freeze({ __proto__: null, compileCacheStatus: Object.freeze({ __proto__: null, FAILED: 0, ENABLED: 1, ALREADY_ENABLED: 2, DISABLED: 3 }) });
Module.registerHooks = (hooks) => require('internal/esm').registerHooks(hooks);
Module.register = deprecate(function register() { throw new Error('module.register() is not supported by bode'); }, 'module.register() is deprecated. Use module.registerHooks() instead.', 'DEP0205');
Module.stripTypeScriptTypes = () => { emitExperimentalWarning('stripTypeScriptTypes'); throw new Error('stripTypeScriptTypes() is not supported by bode'); };
Module._initPaths();

/** Forgets the modules of a file system that is gone. */
function purge(dir) {
  const inside = (p) => typeof p === 'string' && (p === dir || p.startsWith(`${dir}/`));
  for (const cache of [Module._cache, Module._pathCache]) for (const key of Object.keys(cache)) if (inside(key) || inside(cache[key])) delete cache[key];
  for (const [key, file] of relativeCache) if (inside(file)) relativeCache.delete(key);
}
module.exports = { purge, Module, parentOf: (m) => parents.get(m), makeRequire, looksLikeModule, builtinId, loadBuiltin, readSource, isRelative, checkSyntax, kIsESM };
void inspect;
