'use strict';
// Module resolution shared by require() and import: package.json lookup, "exports" and "imports".
const path = require('path');
const { codes: { ERR_INVALID_MODULE_SPECIFIER, ERR_INVALID_PACKAGE_CONFIG, ERR_INVALID_PACKAGE_TARGET, ERR_PACKAGE_IMPORT_NOT_DEFINED, ERR_PACKAGE_PATH_NOT_EXPORTED } } = require('internal/errors');
const { getOption } = require('internal/options');
const vfs = require('internal/vfs/state');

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
function realpath(p) { return require('fs').realpathSync(p); }

const packages = new Map(); // package.json path -> contents or undefined
function readPackage(jsonPath, base) {
  if (packages.has(jsonPath)) return packages.get(jsonPath);
  const text = readText(jsonPath);
  let result;
  if (typeof text === 'number' && ![-2, -20, -21].includes(text)) {
    throw new ERR_INVALID_PACKAGE_CONFIG(jsonPath, base, `Cannot read package config ${jsonPath}: ${require('internal/errors').uvException(text, 'open').message}`);
  }
  if (typeof text === 'string') {
    let data;
    try { data = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text); } catch (err) {
      throw new ERR_INVALID_PACKAGE_CONFIG(jsonPath, base, err.message);
    }
    if (data === null || typeof data !== 'object' || Array.isArray(data)) throw new ERR_INVALID_PACKAGE_CONFIG(jsonPath, base);
    const own = (k) => (Object.hasOwn(data, k) ? data[k] : undefined);
    const name = own('name'), main = own('main'), type = own('type'), imports = own('imports');
    result = {
      jsonPath, dir: path.dirname(jsonPath), data,
      name: typeof name === 'string' ? name : undefined,
      main: typeof main === 'string' ? main : undefined,
      type: type === 'module' || type === 'commonjs' ? type : 'none',
      exports: own('exports'), imports: imports !== null && typeof imports === 'object' ? imports : undefined,
    };
  }
  packages.set(jsonPath, result);
  return result;
}
/** The package.json that governs a file. */
function packageScope(file) {
  const top = vfs.hooks?.boundary(file);
  let dir = path.dirname(file);
  for (;;) {
    if (dir.endsWith('/node_modules')) return undefined;
    const pkg = readPackage(dir === '/' ? '/package.json' : `${dir}/package.json`);
    if (pkg) return pkg;
    const up = path.dirname(dir);
    if (up === dir || dir === top) return undefined;
    dir = up;
  }
}

let cjsConditions, esmConditions;
const userConditions = () => getOption('--conditions') ?? [];
const addons = () => (getOption('--addons') === false || (getOption('--permission') && !getOption('--allow-addons')) ? [] : ['node-addons']);
const conditionsFor = (kind) => (kind === 'require' ?
  (cjsConditions ??= new Set(['require', 'node', 'module-sync', ...addons(), ...userConditions()])) :
  (esmConditions ??= new Set(['node', 'import', 'module-sync', ...addons(), ...userConditions()])));

const invalidSegment = /(^|\\|\/)((\.|%2e)(\.|%2e)?|(n|%6e|%4e)(o|%6f|%4f)(d|%64|%44)(e|%65|%45)(_|%5f)(m|%6d|%4d)(o|%6f|%4f)(d|%64|%44)(u|%75|%55)(l|%6c|%4c)(e|%65|%45)(s|%73|%53))?(\\|\/|$)/i;

function patternCompare(a, b) {
  const ai = a.indexOf('*'), bi = b.indexOf('*');
  const al = ai === -1 ? a.length : ai + 1, bl = bi === -1 ? b.length : bi + 1;
  if (al > bl) return -1;
  if (bl > al) return 1;
  if (ai === -1) return 1;
  if (bi === -1) return -1;
  return b.length - a.length;
}

/** Resolves a target of "exports"/"imports" to a path, null (excluded) or undefined (no match). */
function resolveTarget(pkg, target, subpath, matched, pattern, internal, conditions, base, resolveBare) {
  if (typeof target === 'string') {
    if (subpath !== '' && !pattern && !target.endsWith('/')) throw invalidTarget(matched, target, pkg, internal, base);
    if (!target.startsWith('./')) {
      if (internal && !target.startsWith('../') && !target.startsWith('/')) {
        let isUrl = false;
        try { new (require('internal/url').URL)(target); isUrl = true; } catch { /* a package name */ }
        if (!isUrl) return resolveBare(pattern ? target.replaceAll('*', () => subpath) : target + subpath, pkg.jsonPath);
        if (target.startsWith('node:')) return target;
      }
      throw invalidTarget(matched, target, pkg, internal, base);
    }
    if (invalidSegment.test(target.slice(2))) {
      const shown = target.slice(2).replaceAll('*', () => subpath);
      if (/(^|\\|\/)(\.\.?|node_modules)(\\|\/|$)/i.test(shown.replace(/%2e/gi, '.')) || !pattern) throw invalidTarget(matched, target, pkg, internal, base);
    }
    const resolved = path.posix.join(pkg.dir, target);
    if (resolved !== pkg.dir && !resolved.startsWith(pkg.dir === '/' ? '/' : `${pkg.dir}/`)) throw invalidTarget(matched, target, pkg, internal, base);
    if (subpath === '') return resolved + (target.endsWith('/') && !resolved.endsWith('/') ? '/' : '');
    if (/(^|\\|\/)(\.\.?|node_modules)(\\|\/|$)/i.test(subpath.replace(/%2e/gi, '.'))) {
      const request = pattern ? matched.replace('*', () => subpath) : matched + subpath;
      throw new ERR_INVALID_MODULE_SPECIFIER(request, `request is not a valid match in pattern "${matched}" for the "${internal ? 'imports' : 'exports'}" resolution of ${pkg.jsonPath}`, base);
    }
    return pattern ? resolved.replaceAll('*', () => subpath) : path.posix.join(resolved, subpath);
  }
  if (Array.isArray(target)) {
    if (target.length === 0) return null;
    let last;
    for (const item of target) {
      let r;
      try { r = resolveTarget(pkg, item, subpath, matched, pattern, internal, conditions, base, resolveBare); } catch (e) {
        last = e;
        if (e.code !== 'ERR_INVALID_PACKAGE_TARGET') throw e;
        continue;
      }
      if (r === undefined) continue;
      if (r === null) { last = null; continue; }
      return r;
    }
    if (last === undefined || last === null) return last;
    throw last;
  }
  if (typeof target === 'object' && target !== null) {
    const keys = Object.getOwnPropertyNames(target);
    for (const key of keys) if (`${+key}` === key && +key >= 0) throw new ERR_INVALID_PACKAGE_CONFIG(pkg.jsonPath, base, '"exports" cannot contain numeric property keys.');
    for (const key of keys) {
      if (key !== 'default' && !conditions.has(key)) continue;
      const r = resolveTarget(pkg, target[key], subpath, matched, pattern, internal, conditions, base, resolveBare);
      if (r !== undefined) return r;
    }
    return undefined;
  }
  if (target === null) return null;
  throw invalidTarget(matched, target, pkg, internal, base);
}
const invalidTarget = (key, target, pkg, internal, base) => new ERR_INVALID_PACKAGE_TARGET(pkg.dir, key, target !== null && typeof target === 'object' ? JSON.stringify(target, null, '') : target, internal, base);

function matchPattern(keys, name) {
  let best = '', rest;
  for (const key of keys) {
    const star = key.indexOf('*');
    if (star === -1 || !name.startsWith(key.slice(0, star))) continue;
    const trailer = key.slice(star + 1);
    if (name.length >= key.length && name.endsWith(trailer) && (best === '' || patternCompare(best, key) === 1) && key.lastIndexOf('*') === star) {
      best = key;
      rest = name.slice(star, name.length - trailer.length);
    }
  }
  return best === '' ? undefined : [best, rest];
}

function resolveExports(pkg, subpath, kind, base, resolveBare) {
  let { exports } = pkg;
  const conditions = typeof kind === 'string' ? conditionsFor(kind) : kind;
  if (typeof exports === 'string' || Array.isArray(exports)) exports = { '.': exports };
  else if (typeof exports === 'object' && exports !== null) {
    const keys = Object.keys(exports);
    let sugar, i = 0;
    for (const key of keys) {
      const cur = key === '' || key[0] !== '.';
      if (i++ === 0) sugar = cur;
      else if (sugar !== cur) throw new ERR_INVALID_PACKAGE_CONFIG(pkg.jsonPath, base, '"exports" cannot contain some keys starting with \'.\' and some not. The exports object must either be an object of package subpath keys or an object of main entry condition name keys only.');
    }
    if (sugar) exports = { '.': exports };
  } else throw new ERR_PACKAGE_PATH_NOT_EXPORTED(pkg.dir, subpath, base);
  if (Object.hasOwn(exports, subpath) && !subpath.includes('*') && !subpath.endsWith('/')) {
    const r = resolveTarget(pkg, exports[subpath], '', subpath, false, false, conditions, base, resolveBare);
    if (r == null) throw new ERR_PACKAGE_PATH_NOT_EXPORTED(pkg.dir, subpath, base);
    return r;
  }
  const m = matchPattern(Object.keys(exports), subpath);
  if (m) {
    const r = resolveTarget(pkg, exports[m[0]], m[1], m[0], true, false, conditions, base, resolveBare);
    if (r != null) return r;
  }
  throw new ERR_PACKAGE_PATH_NOT_EXPORTED(pkg.dir, subpath, base);
}
function resolveImports(name, file, kind, base, resolveBare) {
  if (name === '#' || name.startsWith('#/') || name.endsWith('/')) throw new ERR_INVALID_MODULE_SPECIFIER(name, 'is not a valid internal imports specifier name', base);
  const conditions = typeof kind === 'string' ? conditionsFor(kind) : kind;
  const pkg = packageScope(file);
  if (pkg?.imports) {
    if (Object.hasOwn(pkg.imports, name) && !name.includes('*')) {
      const r = resolveTarget(pkg, pkg.imports[name], '', name, false, true, conditions, base, resolveBare);
      if (r != null) return r;
    } else {
      const m = matchPattern(Object.keys(pkg.imports).filter((k) => k[0] === '#'), name);
      if (m) {
        const r = resolveTarget(pkg, pkg.imports[m[0]], m[1], m[0], true, true, conditions, base, resolveBare);
        if (r != null) return r;
      }
    }
  }
  throw new ERR_PACKAGE_IMPORT_NOT_DEFINED(name, pkg?.dir, base);
}

/** Splits "@scope/name/sub" into name and "./sub"; undefined when it is not a package name. */
function splitPackageName(spec) {
  let sep = spec.indexOf('/');
  if (spec[0] === '@') { if (sep === -1 || spec.length === 0) return undefined; sep = spec.indexOf('/', sep + 1); }
  const name = sep === -1 ? spec : spec.slice(0, sep);
  if (name === '' || /^\.|\\|%/.test(name)) return undefined;
  return { name, subpath: `.${sep === -1 ? '' : spec.slice(sep)}` };
}

/** Forgets the package.json files of a file system that is gone. */
function purge(dir) { for (const p of packages.keys()) if (p.startsWith(`${dir}/`)) packages.delete(p); }
module.exports = { purge, readText, statKind, realpath, readPackage, packageScope, resolveExports, resolveImports, splitPackageName, conditionsFor, packages };
