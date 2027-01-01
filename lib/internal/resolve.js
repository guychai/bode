'use strict';
// Module resolution shared by require() and import: package.json lookup, "exports", "imports",
// package maps, and the default ESM resolver. Resolved targets are URL objects.
const path = require('path');
const { codes: { ERR_INPUT_TYPE_NOT_ALLOWED, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_INVALID_MODULE_SPECIFIER, ERR_INVALID_PACKAGE_CONFIG, ERR_INVALID_PACKAGE_TARGET, ERR_INVALID_URL, ERR_MODULE_NOT_FOUND,
  ERR_PACKAGE_IMPORT_NOT_DEFINED, ERR_PACKAGE_MAP_EXTERNAL_FILE, ERR_PACKAGE_MAP_INVALID, ERR_PACKAGE_MAP_KEY_NOT_FOUND, ERR_PACKAGE_PATH_NOT_EXPORTED, ERR_UNSUPPORTED_DIR_IMPORT, ERR_UNSUPPORTED_RESOLVE_REQUEST } } = require('internal/errors');
const { getOption } = require('internal/options');
const vfs = require('internal/vfs/state');
const permission = require('internal/process/permission');
const { setOwnProperty, emitExperimentalWarning, kEmptyObject, kRealpathCache } = require('internal/util');
const { URL, isURL, pathToFileURL, fileHref, fileURLToPath } = require('internal/url');

/** 0 file, 1 directory, negative when missing. */
function statKind(p) {
  const mounted = vfs.hooks?.loaderStat(p);
  if (mounted !== undefined) return mounted;
  const st = sys.stat(0, p);
  if (typeof st === 'number') return st;
  return (st[1] & 0o170000) === 0o040000 ? 1 : 0;
}
/** The text of a file, or a negative error number. */
const readText = (p) => vfs.hooks?.loaderRead(p) ?? sys.readFileText(p);
const realpaths = new Map(), directories = new Map();
const realpathOptions = { [kRealpathCache]: directories };
function realpath(p) {
  let r = realpaths.get(p);
  if (r !== undefined) return r;
  const fs = require('fs');
  // mostly the folder is known, and the file is no link
  if (fs.realpathSync === vfs.realpathSync && vfs.hooks === null && !process.permission && directories.has(path.dirname(p)) && sys.normalPath(p, true) === p && sys.readlink(p) === -22) {
    directories.set(p, true);
    r = p;
  } else r = fs.realpathSync(p, realpathOptions);
  realpaths.set(p, r);
  return r;
}
const parseURL = (s, base) => { try { return new URL(s, base); } catch { return null; } };
/** A base for an error message: a path when it is a file: URL. */
const shown = (base) => { if (base == null) return undefined; try { return fileURLToPath(base); } catch { return `${base}`; } };

// ---- package.json

const packages = new Map(); // package.json path -> contents or undefined
/** The interesting fields of a package.json, or undefined when there is none. */
function readPackage(jsonPath, base, specifier) {
  if (permission.enabled && vfs.hooks?.boundary(jsonPath) === undefined) permission.check('fs.read', jsonPath);
  return contentsOf(jsonPath, base, specifier);
}
function contentsOf(jsonPath, base, specifier) {
  if (packages.has(jsonPath)) return packages.get(jsonPath);
  const text = readText(jsonPath);
  let result;
  if (typeof text === 'number' && ![-2, -20, -21, -22].includes(text)) { // a NUL in the name gives EINVAL
    const why = require('internal/errors').uvException(text, 'open').message.replace(/^\w+: |, open$/g, '');
    throw Object.assign(new Error(`Cannot read package config ${jsonPath}: ${why}.`), { code: 'ERR_INVALID_PACKAGE_CONFIG' });
  }
  if (typeof text === 'string') {
    let data;
    try { data = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text); } catch { data = null; }
    const own = (k) => (Object.hasOwn(data, k) ? data[k] : undefined), whole = (v) => typeof v === 'string' && v.isWellFormed();
    // a name or type that is no text, and bytes that are no UTF-8 (which were read as U+FFFD), are as wrong as text that is no JSON
    if (data === null || typeof data !== 'object' || Array.isArray(data) || ['name', 'type'].some((k) => Object.hasOwn(data, k) && !whole(data[k])) || (typeof own('exports') === 'string' && !whole(data.exports)) ||
      (text.includes('\ufffd') && !sys.isUtf8(require('fs').readFileSync(jsonPath)))) {
      const err = new Error(`Invalid package config ${jsonPath}${specifier === undefined ? '' : ` while importing "${specifier}" from ${shown(base)}`}.`);
      err.code = 'ERR_INVALID_PACKAGE_CONFIG';
      throw err;
    }
    const name = own('name'), main = own('main'), type = own('type'), imports = own('imports'), exports = own('exports');
    result = {
      jsonPath, dir: path.dirname(jsonPath), data,
      name,
      main: whole(main) ? main : undefined,
      type: type === 'module' || type === 'commonjs' ? type : 'none',
      exports: typeof exports === 'string' || typeof exports === 'object' ? exports : undefined, imports: imports !== null && typeof imports === 'object' ? imports : undefined,
    };
  }
  packages.set(jsonPath, result);
  return result;
}
/** Whether the search for packages may go through a folder: where --permission forbids it, it ends without a word, as in Node. */
const mayLookIn = (dir) => !permission.enabled || permission.audit || vfs.hooks?.boundary(`${dir}/package.json`) !== undefined || permission.allows('fs.read', dir);
/** The package.json that governs a file. */
function packageScope(file) {
  const top = vfs.hooks?.boundary(file);
  let dir = file.endsWith('/') ? file.slice(0, -1) : path.dirname(file);
  for (;;) {
    if (dir.endsWith('/node_modules')) return undefined;
    if (!mayLookIn(dir)) return undefined;
    const pkg = contentsOf(dir === '/' ? '/package.json' : `${dir}/package.json`);
    if (pkg) return pkg;
    const up = path.dirname(dir);
    if (up === dir || dir === top) return undefined;
    dir = up;
  }
}
const packageType = (file) => packageScope(file)?.type ?? 'none';
/** The outermost package in node_modules that a file is part of: the one that was installed. */
function rootPackage(file) {
  let found;
  for (let dir = path.dirname(file); dir.includes('/node_modules/') && mayLookIn(dir); dir = path.dirname(dir)) found = contentsOf(`${dir}/package.json`) ?? found;
  return found;
}

// ---- conditions

const conditions = { __proto__: null };
let workerCondition = false;
/** The conditions of 'import' or 'require', as a frozen array and a set. */
function defaultConditions(kind) {
  if (conditions[kind] === undefined) {
    const moduleSync = getOption('--experimental-require-module') !== false ? ['module-sync'] : [];
    const addons = getOption('--addons') === false || (getOption('--permission') && !getOption('--allow-addons')) ? [] : ['node-addons'];
    const worker = workerCondition ? ['worker'] : [];
    const user = getOption('--conditions') ?? [];
    const list = Object.freeze(kind === 'import' ? ['node', 'import', ...moduleSync, ...addons, ...worker, ...user] : ['require', 'node', ...addons, ...worker, ...user, ...moduleSync]);
    conditions[kind] = { list, set: new Set(list) };
  }
  return conditions[kind];
}
/** The conditions as a set; `given` may come from a hook. */
function conditionSet(kind, given, name = 'conditions') {
  const own = defaultConditions(kind);
  if (given === undefined || given === own.list) return own.set;
  if (given instanceof Set) return given;
  if (!Array.isArray(given)) throw new ERR_INVALID_ARG_VALUE(name, given, 'expected an array');
  return new Set(given);
}

// ---- "exports" and "imports"

const segment = (tail) => new RegExp(`(^|\\\\|\\/)((\\.|%2e)(\\.|%2e)?|(n|%6e|%4e)(o|%6f|%4f)(d|%64|%44)(e|%65|%45)(_|%5f)(m|%6d|%4d)(o|%6f|%4f)(d|%64|%44)(u|%75|%55)(l|%6c|%4c)(e|%65|%45)(s|%73|%53))${tail}(\\\\|\\/|$)`, 'i');
const invalidSegment = segment('?'), forbiddenSegment = segment('');
const encodedSeparator = /%2F|%5C/i;

const pathOf = (jsonURL) => fileURLToPath(new URL('.', jsonURL));
const importedFrom = (base) => (base ? ` imported from ${shown(base)}` : '');
const invalidTarget = (key, target, jsonURL, internal, base) => new ERR_INVALID_PACKAGE_TARGET(pathOf(jsonURL), key, typeof target === 'object' && target !== null ? JSON.stringify(target, null, '') : `${target}`, internal, shown(base));

function warnInvalidSegment(target, request, match, jsonURL, internal, base, isTarget) {
  if (process.noDeprecation) return;
  const double = /[/\\][/\\]/.test(isTarget ? target : request);
  process.emitWarning(`Use of deprecated ${double ? 'double slash' : 'leading or trailing slash matching'} resolving "${target}" for module request "${request}" ${request !== match ? `matched to "${match}" ` : ''}` +
    `in the "${internal ? 'imports' : 'exports'}" field module resolution of the package at ${fileURLToPath(jsonURL)}${importedFrom(base)}.`, 'DeprecationWarning', 'DEP0166');
}
const warned = new Set();
function warnTrailingSlash(match, jsonURL, base) {
  const file = fileURLToPath(jsonURL);
  if (process.noDeprecation || warned.has(`${file}|${match}`)) return;
  warned.add(`${file}|${match}`);
  process.emitWarning(`Use of deprecated trailing slash pattern mapping "${match}" in the "exports" field module resolution of the package at ${file}${importedFrom(base)}. Mapping specifiers ending in "/" is no longer supported.`, 'DeprecationWarning', 'DEP0155');
}

/** How a target is looked up: what stays the same while descending into it. */
function resolveString(target, subpath, match, how) {
  const { jsonURL, base, pattern, internal, isPathMap, conditions } = how;
  const bad = () => invalidTarget(match, target, jsonURL, internal, base);
  const fill = (s) => (pattern ? s.replaceAll('*', () => subpath) : s);
  if (subpath !== '' && !pattern && !target.endsWith('/')) throw bad();
  if (!target.startsWith('./')) {
    if (internal && target[0] !== '/' && !target.startsWith('../') && parseURL(target) === null) return packageResolve(pattern ? fill(target) : target + subpath, jsonURL, conditions);
    throw bad();
  }
  const request = () => (pattern ? match.replace('*', () => subpath) : match + subpath);
  if (invalidSegment.test(target.slice(2))) {
    if (forbiddenSegment.test(target.slice(2))) throw bad();
    if (!isPathMap) warnInvalidSegment(fill(target), request(), match, jsonURL, internal, base, true);
  }
  const resolved = new URL(target, jsonURL);
  if (!resolved.pathname.startsWith(new URL('.', jsonURL).pathname)) throw bad();
  if (subpath === '') return resolved;
  if (invalidSegment.test(subpath)) {
    if (forbiddenSegment.test(subpath)) {
      throw new ERR_INVALID_MODULE_SPECIFIER(request(), `request is not a valid match in pattern "${match}" for the "${internal ? 'imports' : 'exports'}" resolution of ${fileURLToPath(jsonURL)}`, shown(base));
    }
    if (!isPathMap) warnInvalidSegment(fill(target), request(), match, jsonURL, internal, base, false);
  }
  return pattern ? new URL(fill(resolved.href)) : new URL(subpath, resolved);
}
/** Resolves a target to a URL, null (excluded) or undefined (no condition matched). */
function resolveTarget(target, subpath, match, how) {
  if (typeof target === 'string') return resolveString(target, subpath, match, how);
  if (Array.isArray(target)) {
    if (target.length === 0) return null;
    let last;
    for (const item of target) {
      let r;
      try { r = resolveTarget(item, subpath, match, how); } catch (e) {
        last = e;
        if (e.code !== 'ERR_INVALID_PACKAGE_TARGET') throw e;
        continue;
      }
      if (r === undefined) continue;
      if (r !== null) return r;
      last = null;
    }
    if (last == null) return last;
    throw last;
  }
  if (typeof target === 'object' && target !== null) {
    const keys = Object.getOwnPropertyNames(target);
    for (const key of keys) if (`${+key}` === key && +key >= 0 && +key < 0xffffffff) throw new ERR_INVALID_PACKAGE_CONFIG(fileURLToPath(how.jsonURL), how.base, '"exports" cannot contain numeric property keys.');
    for (const key of keys) {
      if (key !== 'default' && !how.conditions.has(key)) continue;
      const r = resolveTarget(target[key], subpath, match, how);
      if (r !== undefined) return r;
    }
    return undefined;
  }
  if (target === null) return null;
  throw invalidTarget(match, target, how.jsonURL, how.internal, how.base);
}

function patternCompare(a, b) {
  const ai = a.indexOf('*'), bi = b.indexOf('*');
  const al = ai === -1 ? a.length : ai + 1, bl = bi === -1 ? b.length : bi + 1;
  if (al !== bl) return al > bl ? -1 : 1;
  if (ai === -1) return 1;
  if (bi === -1) return -1;
  return Math.sign(b.length - a.length);
}
/** The best key with a `*` for a name, and what the star stands for. */
function matchPattern(keys, name, onPrefix) {
  let best = '', rest;
  for (const key of keys) {
    const star = key.indexOf('*');
    if (star === -1 || !name.startsWith(key.slice(0, star))) continue;
    onPrefix?.();
    const trailer = key.slice(star + 1);
    if (name.length >= key.length && name.endsWith(trailer) && patternCompare(best, key) === 1 && key.lastIndexOf('*') === star) {
      best = key;
      rest = name.slice(star, name.length - trailer.length);
    }
  }
  return best === '' ? undefined : [best, rest];
}

/** Whether "exports" is only the main entry. */
function isMainSugar(exports, jsonURL, base) {
  if (typeof exports === 'string' || Array.isArray(exports)) return true;
  if (typeof exports !== 'object' || exports === null) return false;
  let sugar = false, i = 0;
  for (const key of Object.getOwnPropertyNames(exports)) {
    const cur = key === '' || key[0] !== '.';
    if (i++ === 0) sugar = cur;
    else if (sugar !== cur) throw new ERR_INVALID_PACKAGE_CONFIG(fileURLToPath(jsonURL), base, '"exports" cannot contain some keys starting with \'.\' and some not. The exports object must either be an object of package subpath keys or an object of main entry condition name keys only.');
  }
  return sugar;
}
function resolveExports(pkg, subpath, base, conditions) {
  const jsonURL = pathToFileURL(pkg.jsonPath);
  let { exports } = pkg;
  if (isMainSugar(exports, jsonURL, base)) exports = { '.': exports };
  const how = { jsonURL, base, pattern: false, internal: false, isPathMap: false, conditions };
  let r;
  if (Object.hasOwn(Object(exports), subpath) && !subpath.includes('*') && !subpath.endsWith('/')) r = resolveTarget(exports[subpath], '', subpath, how);
  else {
    const m = matchPattern(Object.getOwnPropertyNames(Object(exports)), subpath, () => { if (subpath.endsWith('/')) warnTrailingSlash(subpath, jsonURL, base); });
    if (m) r = resolveTarget(exports[m[0]], m[1], m[0], { ...how, pattern: true, isPathMap: subpath.endsWith('/') });
  }
  if (r == null) throw new ERR_PACKAGE_PATH_NOT_EXPORTED(pathOf(jsonURL), subpath, shown(base));
  return r;
}
function resolveImports(name, base, conditions) {
  if (name === '#' || name.endsWith('/')) throw new ERR_INVALID_MODULE_SPECIFIER(name, 'is not a valid internal imports specifier name', shown(base));
  const pkg = packageScope(fileURLToPath(base));
  if (pkg?.imports) {
    const { imports } = pkg;
    const how = { jsonURL: pathToFileURL(pkg.jsonPath), base, pattern: false, internal: true, isPathMap: false, conditions };
    let r;
    if (Object.hasOwn(imports, name) && !name.includes('*')) r = resolveTarget(imports[name], '', name, how);
    else {
      const m = matchPattern(Object.getOwnPropertyNames(imports), name);
      if (m) r = resolveTarget(imports[m[0]], m[1], m[0], { ...how, pattern: true });
    }
    if (r != null) return r;
  }
  throw new ERR_PACKAGE_IMPORT_NOT_DEFINED(name, pkg && pathOf(pathToFileURL(pkg.jsonPath)), shown(base));
}

// ---- packages

/** Splits "@scope/name/sub" into name and "./sub"; undefined when it is not a package name. */
function splitPackageName(spec) {
  let sep = spec.indexOf('/');
  if (spec[0] === '@') { if (sep === -1) return undefined; sep = spec.indexOf('/', sep + 1); }
  const name = sep === -1 ? spec : spec.slice(0, sep);
  if (/^\.|%|\\/.test(name)) return undefined;
  return { name, subpath: `.${sep === -1 ? '' : spec.slice(sep)}` };
}
/** Finds the installed (or own) package a specifier names. */
function findPackage(spec, base) {
  const split = splitPackageName(spec);
  if (!split) throw new ERR_INVALID_MODULE_SPECIFIER(spec, 'is not a valid package name', shown(base));
  const { name, subpath } = split;
  const file = fileURLToPath(base);
  const self = packageScope(file);
  if (self?.exports != null && self.name === name) return { jsonPath: self.jsonPath, subpath };
  const top = vfs.hooks?.boundary(file) ?? '/';
  for (let dir = file.endsWith('/') ? path.resolve(file) : path.dirname(file); ; dir = path.dirname(dir)) {
    const pkgDir = path.join(dir, 'node_modules', name);
    if (statKind(pkgDir) === 1) return { jsonPath: path.join(pkgDir, 'package.json'), subpath };
    if (dir === top || dir === '/') break;
  }
  throw new ERR_MODULE_NOT_FOUND(name, file, null);
}
const legacyMains = (main) => [...(main ? ['', '.js', '.json', '.node', '/index.js', '/index.json', '/index.node'].map((e) => main + e) : []), './index.js', './index.json', './index.node'];
function resolveMain(dir, main, base) {
  for (const candidate of legacyMains(main)) {
    const file = path.resolve(dir, candidate);
    permission.check('fs.read', file);
    if (statKind(file) !== 0) continue;
    const url = pathToFileURL(file);
    if (!process.noDeprecation && require('internal/modules/esm/loader').defaultFormat(url, undefined, true) === 'module') {
      const pkgPath = `${dir}/`, from = shown(base);
      if (!main) {
        process.emitWarning(`No "main" or "exports" field defined in the package.json for ${pkgPath} resolving the main entry point "${file.slice(pkgPath.length)}", imported from ${from}.\nDefault "index" lookups for the main are deprecated for ES modules.`, 'DeprecationWarning', 'DEP0151');
      } else if (path.resolve(dir, main) !== file) {
        process.emitWarning(`Package ${pkgPath} has a "main" field set to "${main}", excluding the full filename and extension to the resolved file at "${file.slice(pkgPath.length)}", imported from ${from}.\n Automatic extension resolution of the "main" field is deprecated for ES modules.`, 'DeprecationWarning', 'DEP0151');
      }
    }
    return url;
  }
  if (base === undefined) throw new ERR_INVALID_ARG_TYPE('base', ['string', 'URL'], base);
  if (typeof base === 'string') base = new URL(base);
  throw Object.assign(new Error(`Cannot find package '${path.join(dir, main ?? 'index.js')}' imported from ${shown(base)}`), { code: 'ERR_MODULE_NOT_FOUND' }); // made natively in Node: the code is not in its stack
}
/** PACKAGE_RESOLVE: a bare specifier. */
function packageResolve(spec, base, conditions) {
  if (isBuiltin(spec)) return new URL(`node:${spec}`);
  let jsonPath, subpath;
  if (hasPackageMap()) {
    const mapped = packageMapResolve(spec, fileURLToPath(base));
    if (mapped === undefined) throw new ERR_MODULE_NOT_FOUND(spec, fileURLToPath(base), null);
    jsonPath = path.join(mapped.packagePath, 'package.json');
    ({ subpath } = mapped);
  } else ({ jsonPath, subpath } = findPackage(spec, base));
  const pkg = readPackage(jsonPath, base, spec);
  if (pkg?.exports != null) return resolveExports(pkg, subpath, base, conditions);
  if (subpath === '.') return resolveMain(path.dirname(jsonPath), pkg?.main, base);
  return new URL(subpath, pathToFileURL(jsonPath));
}
const isBuiltin = (id) => !id.startsWith('node:') && require('internal/modules/cjs/loader').builtinId(id) !== undefined;

// ---- package maps (--experimental-package-map)

const hasPackageMap = () => !!getOption('--experimental-package-map');
let packageMap;
class PackageMap {
  constructor(file, data) {
    this.file = file; this.packages = new Map(); this.byPath = new Map();
    const invalid = (message, cause) => { const e = new ERR_PACKAGE_MAP_INVALID(file, message); if (cause !== undefined) setOwnProperty(e, 'cause', cause); return e; };
    const { packages } = data;
    if (!packages || typeof packages !== 'object') throw invalid('missing "packages" object');
    for (const [key, entry] of Object.entries(packages)) {
      const { url } = entry;
      if (url === undefined) throw invalid(`package "${key}" is missing "url" field`);
      if (typeof url !== 'string') throw invalid(`package "${key}" has invalid "url" field: expected string, got ${typeof url}`);
      if (url === '') throw invalid(`package "${key}" has an empty "url" field`);
      let parsed, dir;
      try { parsed = new URL(url, new URL('./', pathToFileURL(file))); } catch (err) { throw invalid(`package "${key}" has invalid url "${url}"`, err); }
      if (parsed.protocol !== 'file:') throw invalid(`package "${key}" has unsupported URL scheme in url "${url}"; only file: URLs and relative URLs are currently supported`);
      try { dir = path.resolve(fileURLToPath(parsed)); } catch (err) { throw invalid(`package "${key}" has invalid file url "${url}"`, err); }
      this.packages.set(key, { path: dir, dependencies: new Map(Object.entries(entry.dependencies ?? {})) });
      if (this.byPath.has(dir)) throw invalid(`packages "${this.byPath.get(dir)}" and "${key}" have the same url "${url}"; this will be supported in the future`);
      this.byPath.set(dir, key);
    }
  }
  resolve(spec, parentPath) {
    let key;
    for (let p = path.resolve(parentPath); (key = this.byPath.get(p)) === undefined && p !== '/';) p = path.dirname(p);
    if (key === undefined) throw new ERR_PACKAGE_MAP_EXTERNAL_FILE(spec, parentPath, this.file);
    let slash = spec.indexOf('/');
    if (spec[0] === '@' && slash !== -1) slash = spec.indexOf('/', slash + 1);
    const name = slash === -1 ? spec : spec.slice(0, slash);
    const target = this.packages.get(key).dependencies.get(name);
    if (target === undefined) return undefined;
    if (!this.packages.has(target)) throw new ERR_PACKAGE_MAP_KEY_NOT_FOUND(target, this.file);
    return { packagePath: this.packages.get(target).path, subpath: slash === -1 ? '.' : `.${spec.slice(slash)}` };
  }
}
/** Looks a bare specifier up in the package map; undefined when the package does not list it. */
function packageMapResolve(spec, parentPath) {
  if (packageMap === undefined) {
    emitExperimentalWarning('Package maps');
    let file = path.resolve(getOption('--experimental-package-map'));
    const invalid = (message, cause) => setOwnProperty(new ERR_PACKAGE_MAP_INVALID(file, message), 'cause', cause);
    try {
      const fs = require('fs');
      let text, data;
      try { text = fs.readFileSync(file, 'utf8'); } catch (err) { throw invalid('failed to read', err); }
      file = fs.realpathSync(file);
      try { data = JSON.parse(text); } catch (err) { throw invalid('invalid JSON', err); }
      packageMap = new PackageMap(file, data);
    } catch (err) { packageMap = new PackageMap(file, { packages: {} }); throw err; }
  }
  return packageMap.resolve(spec, parentPath);
}

// ---- the default resolver of import

const isRelative = (s) => s === '.' || s === '..' || s.startsWith('./') || s.startsWith('../');

function finalize(url, base, preserveSymlinks) {
  if (encodedSeparator.test(url.pathname)) throw new ERR_INVALID_MODULE_SPECIFIER(url.pathname, 'must not include encoded "/" or "\\" characters', shown(base));
  let file;
  try { file = fileURLToPath(url); } catch (err) {
    setOwnProperty(err, 'input', `${url}`);
    setOwnProperty(err, 'module', `${base}`);
    throw err;
  }
  const kind = file.endsWith('/') ? 1 : statKind(file); // Node asks for nothing where a slash is last
  if (kind === 1) throw new ERR_UNSUPPORTED_DIR_IMPORT(file, shown(base), `${url}`);
  if (kind !== 0 && file) require('internal/watch_mode/report').required([file]);
  if (kind !== 0) throw new ERR_MODULE_NOT_FOUND(file || url.pathname, shown(base), url);
  if (preserveSymlinks) return url;
  const real = realpath(file);
  const out = pathToFileURL(real);
  if (out.pathname === url.pathname) return url;
  out.search = url.search;
  out.hash = url.hash;
  return out;
}
function moduleResolve(spec, base, conditions, preserveSymlinks) {
  const { protocol } = new URL(base);
  const unsupported = (cause) => setOwnProperty(new ERR_UNSUPPORTED_RESOLVE_REQUEST(spec, base), 'cause', cause);
  let url;
  if (spec[0] === '/' || isRelative(spec)) {
    try { url = new URL(spec, base); } catch (cause) { throw unsupported(cause); }
  } else if (protocol === 'file:' && spec[0] === '#') url = resolveImports(spec, base, conditions);
  else {
    url = parseURL(spec);
    if (url === null) {
      if (protocol === 'data:' && !isBuiltin(spec)) throw unsupported(new ERR_INVALID_URL(spec));
      url = packageResolve(spec, base, conditions);
    }
  }
  return url.protocol === 'file:' ? finalize(url, base, preserveSymlinks) : url;
}
/** What require() would have found for a specifier import cannot resolve. */
function asCommonJS(spec, parentURL) {
  try {
    const { Module } = require('internal/modules/cjs/loader');
    const parent = fileURLToPath(parentURL);
    const m = new Module(parent, null);
    m.paths = Module._nodeModulePaths(parent);
    let found = Module._resolveFilename(spec, m, false);
    if (isRelative(spec)) {
      found = path.posix.relative(parentURL.slice('file://'.length, parentURL.lastIndexOf('/')), pathToFileURL(found).pathname);
      if (!found.startsWith('../')) found = `./${found}`;
    } else if (spec[0] && spec[0] !== '/' && spec[0] !== '.') {
      const slash = spec.indexOf('/');
      const name = slash === -1 ? spec : spec.slice(0, slash);
      const needle = `/node_modules/${name}/`;
      const at = found.lastIndexOf(needle);
      found = at !== -1 ? `${name}/${found.slice(at + needle.length).split('/').map(encodeURIComponent).join('/')}` : `${pathToFileURL(found)}`;
    }
    return found;
  } catch { return undefined; }
}
function addCommonJSHint(error, spec, parentURL) {
  const found = asCommonJS(spec, parentURL);
  if (!found || found === spec) return;
  const hint = `Did you mean to import ${JSON.stringify(found)}?`;
  const { stack } = error;
  const end = stack.indexOf('\n');
  error.message += `\n${hint}`;
  error.stack = `${stack.slice(0, end)}\n${hint}${stack.slice(end)}`;
}

const cwdURL = () => { const u = pathToFileURL(process.cwd()); if (!u.pathname.endsWith('/')) u.pathname += '/'; return u.href; };
/** Resolves a specifier to { url, format }. */
function defaultResolve(spec, context = kEmptyObject) {
  let { parentURL } = context;
  if (parentURL !== undefined && typeof parentURL !== 'string' && !isURL(parentURL)) throw new ERR_INVALID_ARG_TYPE('parentURL', ['string', 'URL'], parentURL);
  spec = `${spec}`;
  if (spec.startsWith('node:')) return { __proto__: null, url: spec };
  if (/^[\0- ]*(?:node|data):/i.test(spec)) { const parsed = parseURL(spec); if (parsed !== null) return { __proto__: null, url: parsed.protocol === 'data:' ? parsed.href : spec }; }
  const isMain = parentURL === undefined;
  if (isMain) {
    parentURL = cwdURL();
    if (getOption('--input-type')) throw new ERR_INPUT_TYPE_NOT_ALLOWED();
  }
  parentURL = `${parentURL}`;
  let url;
  try {
    url = moduleResolve(spec, parentURL, conditionSet('import', context.conditions), getOption(isMain ? '--preserve-symlinks-main' : '--preserve-symlinks'));
  } catch (error) {
    if (error.code === 'ERR_MODULE_NOT_FOUND' || error.code === 'ERR_UNSUPPORTED_DIR_IMPORT') addCommonJSHint(error, spec.startsWith('file://') ? fileURLToPath(spec) : spec, parentURL);
    throw error;
  }
  return { __proto__: null, url: url.href, format: require('internal/modules/esm/loader').defaultFormat(url, context.importAttributes, true) };
}

function findPackageJSON(specifier, base = 'data:') {
  if (arguments.length === 0) throw new (require('internal/errors').codes.ERR_MISSING_ARGS)('specifier');
  const { validateString } = require('internal/validators');
  try { specifier = `${specifier}`; } catch { validateString(specifier, 'specifier'); }
  let parentURL = base;
  if (!isURL(base)) {
    validateString(base, 'base');
    parentURL = path.isAbsolute(base) ? pathToFileURL(base) : new URL(base);
  }
  if (specifier && specifier[0] !== '.' && specifier[0] !== '/' && parseURL(specifier) === null) {
    if (new URL('./node_modules', parentURL).protocol !== 'file:') fileURLToPath(parentURL);
    return findPackage(specifier, parentURL).jsonPath;
  }
  let target;
  try { target = defaultResolve(specifier, { parentURL: `${parentURL}` }).url; } catch (err) {
    if (err.code !== 'ERR_UNSUPPORTED_DIR_IMPORT') throw err;
    target = err.url;
  }
  return packageScope(fileURLToPath(target))?.jsonPath;
}

/** Forgets what is known of a file system that is gone. */
function purge(dir) { for (const map of [packages, realpaths, directories]) for (const p of map.keys()) if (p === dir || p.startsWith(`${dir}/`)) map.delete(p); }

module.exports = {
  purge, readText, statKind, realpath, readPackage, packageScope, packageType, rootPackage, resolveExports, resolveImports, splitPackageName, defaultConditions, conditionSet, hasPackageMap, packageMapResolve,
  defaultResolve, resolveMain, findPackageJSON, encodedSeparator, cwdURL, isRelative,
  enableWorkerCondition() { workerCondition = true; }, hasWorkerCondition: () => workerCondition,
};
