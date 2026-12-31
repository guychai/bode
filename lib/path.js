'use strict';
const { validateObject, validateString } = require('internal/validators');

const isPosixSep = (c) => c === 47;
const isWinSep = (c) => c === 47 || c === 92;
const isDriveLetter = (c) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122);

/** Resolves "." and ".." segments. */
function normalizeString(path, allowAboveRoot, sep, isSep) {
  const out = [];
  let start = 0;
  for (let i = 0; i <= path.length; i++) {
    if (i < path.length && !isSep(path.charCodeAt(i))) continue;
    const part = path.slice(start, i);
    start = i + 1;
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (out.length > 0 && out[out.length - 1] !== '..') out.pop();
      else if (allowAboveRoot) out.push('..');
    } else out.push(part);
  }
  return out.join(sep);
}

const formatExt = (ext) => (ext ? `${ext[0] === '.' ? '' : '.'}${ext}` : '');
function _format(sep, pathObject) {
  validateObject(pathObject, 'pathObject');
  const dir = pathObject.dir || pathObject.root;
  const base = pathObject.base || `${pathObject.name || ''}${formatExt(pathObject.ext)}`;
  if (!dir) return base;
  return dir === pathObject.root ? `${dir}${base}` : `${dir}${sep}${base}`;
}

function basenameOf(path, suffix, start, isSep) {
  let end = path.length;
  while (end > start && isSep(path.charCodeAt(end - 1))) end--;
  let from = end;
  while (from > start && !isSep(path.charCodeAt(from - 1))) from--;
  const base = path.slice(from, end);
  // as in Node, what is only a part of the suffix keeps the slashes behind it
  if (suffix !== undefined && suffix.length > base.length && suffix.length <= path.length && path !== suffix && suffix.endsWith(base)) return path.slice(from);
  if (suffix !== undefined && suffix.length > 0 && (base !== suffix || path === suffix) && base.endsWith(suffix)) return base.slice(0, -suffix.length);
  return base;
}
function extnameOf(base) {
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || base === '..') return '';
  return base.slice(dot);
}

/** basename() of a POSIX path. */
function lastOf(path) {
  const slash = path.lastIndexOf('/');
  return slash === path.length - 1 && slash !== -1 ? basenameOf(path, undefined, 0, isPosixSep) : path.slice(slash + 1);
}

const lazyGlob = (...a) => require('internal/glob').matchGlobPattern(...a);

const posix = {
  resolve(...args) {
    let resolved = '', absolute = false;
    for (let i = args.length - 1; i >= -1 && !absolute; i--) {
      const path = i >= 0 ? args[i] : process.cwd();
      if (i >= 0) validateString(path, `paths[${i}]`);
      if (path.length === 0) continue;
      resolved = resolved === '' ? path : `${path}/${resolved}`;
      absolute = path.charCodeAt(0) === 47;
    }
    return sys.normalPath(resolved, false);
  },
  normalize(path) {
    validateString(path, 'path');
    return sys.normalPath(path, true);
  },
  isAbsolute(path) {
    validateString(path, 'path');
    return path.length > 0 && path.charCodeAt(0) === 47;
  },
  join(...args) {
    if (args.length === 0) return '.';
    const parts = [];
    for (let i = 0; i < args.length; ++i) {
      validateString(args[i], 'path');
      if (args[i].length > 0) parts.push(args[i]);
    }
    return parts.length === 0 ? '.' : posix.normalize(parts.join('/'));
  },
  relative(from, to) {
    validateString(from, 'from');
    validateString(to, 'to');
    if (from === to) return '';
    from = posix.resolve(from);
    to = posix.resolve(to);
    if (from === to) return '';
    const a = from === '/' ? [] : from.slice(1).split('/');
    const b = to === '/' ? [] : to.slice(1).split('/');
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++;
    return [...a.slice(i).map(() => '..'), ...b.slice(i)].join('/');
  },
  toNamespacedPath(path) { return path; },
  dirname(path) {
    validateString(path, 'path');
    let end = path.length;
    const slash = path.lastIndexOf('/');
    if (slash === -1) return '.';
    if (slash > 1 && slash !== end - 1) return path.slice(0, slash);
    while (end > 1 && path.charCodeAt(end - 1) === 47) end--;
    while (end > 0 && path.charCodeAt(end - 1) !== 47) end--;
    if (end === 0) return '.';
    if (end === 1) return '/';
    // "//a" keeps its double slash
    if (end === 2 && path.charCodeAt(0) === 47) return '//';
    end--;
    return path.slice(0, end);
  },
  basename(path, suffix) {
    if (suffix !== undefined) validateString(suffix, 'suffix');
    validateString(path, 'path');
    return suffix === undefined ? lastOf(path) : basenameOf(path, suffix, 0, isPosixSep);
  },
  extname(path) {
    validateString(path, 'path');
    return extnameOf(lastOf(path));
  },
  format: _format.bind(null, '/'),
  parse(path) {
    validateString(path, 'path');
    const ret = { root: '', dir: '', base: '', ext: '', name: '' };
    if (path.length === 0) return ret;
    const absolute = path.charCodeAt(0) === 47;
    if (absolute) ret.root = '/';
    ret.base = lastOf(path);
    ret.ext = extnameOf(ret.base);
    let end = path.length;
    while (end > 0 && path.charCodeAt(end - 1) === 47) end--;
    // Node counts from the start of the path here and takes the second dot for an extension
    if (absolute && end === 3 && ret.base === '..') ret.ext = '.';
    ret.name = ret.ext ? ret.base.slice(0, -ret.ext.length) : ret.base;
    end -= ret.base.length;
    if (end > 1) ret.dir = path.slice(0, end - 1);
    else if (absolute) ret.dir = '/';
    return ret;
  },
  matchesGlob(path, pattern) { return lazyGlob(path, pattern, false); },
  sep: '/', delimiter: ':', win32: null, posix: null,
};

/** {device, isAbsolute, rootEnd} of a Windows path. */
function winRoot(path) {
  const len = path.length;
  if (len === 0) return { device: '', absolute: false, rootEnd: 0 };
  const code = path.charCodeAt(0);
  if (isWinSep(code)) {
    if (len > 1 && isWinSep(path.charCodeAt(1))) {
      let j = 2, last = 2;
      while (j < len && !isWinSep(path.charCodeAt(j))) j++;
      if (j < len && j !== last) {
        const first = path.slice(last, j);
        last = j;
        while (j < len && isWinSep(path.charCodeAt(j))) j++;
        if (j < len && j !== last) {
          last = j;
          while (j < len && !isWinSep(path.charCodeAt(j))) j++;
          if (first === '.' || first === '?') {
            // \\.\device and \\?\ prefixes
            return { device: `\\\\${first}\\${path.slice(last, j)}`, absolute: true, rootEnd: j, unc: true, whole: j === len, devicePath: true };
          }
          if (j === len || j !== last) return { device: `\\\\${first}\\${path.slice(last, j)}`, absolute: true, rootEnd: j, unc: true, whole: j === len };
        }
      }
    }
    return { device: '', absolute: true, rootEnd: 1 };
  }
  if (isDriveLetter(code) && len > 1 && path.charCodeAt(1) === 58) {
    const absolute = len > 2 && isWinSep(path.charCodeAt(2));
    return { device: path.slice(0, 2), absolute, rootEnd: absolute ? 3 : 2, drive: true };
  }
  return { device: '', absolute: false, rootEnd: 0 };
}
const reserved = /^(CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])$/i;
const isReservedName = (path, colon) => reserved.test(path.slice(0, colon));

const win32 = {
  resolve(...args) {
    let device = '', tail = '', absolute = false;
    for (let i = args.length - 1; i >= -1; i--) {
      let path;
      if (i >= 0) {
        path = args[i];
        validateString(path, `paths[${i}]`);
        if (path.length === 0) continue;
      } else if (device.length === 0) {
        path = process.cwd();
        if (args.length === 0 || ((args.length === 1 && (args[0] === '' || args[0] === '.')) && isWinSep(path.charCodeAt(0)))) return path.replaceAll('/', '\\');
      } else {
        path = process.env[`=${device}`] || process.cwd();
        if (path === undefined || (path.slice(0, 2).toLowerCase() !== device.toLowerCase() && path.charCodeAt(2) === 92)) path = `${device}\\`;
      }
      const r = winRoot(path);
      if (r.device.length > 0) {
        if (device.length > 0) { if (r.device.toLowerCase() !== device.toLowerCase()) continue; } else device = r.device;
      }
      if (absolute) { if (device.length > 0) break; } else {
        // a device such as \\.\PHYSICALDRIVE0 is its own root
        if (r.devicePath) { device = r.device.slice(0, 3); r.rootEnd = 4; }
        tail = `${path.slice(r.rootEnd)}\\${tail}`;
        absolute = r.absolute;
        if (absolute && device.length > 0) break;
      }
    }
    tail = normalizeString(tail, !absolute, '\\', isWinSep);
    return absolute ? `${device}\\${tail}` : `${device}${tail}` || '.';
  },
  normalize(path) {
    validateString(path, 'path');
    const len = path.length;
    if (len === 0) return '.';
    if (len === 1) return path.charCodeAt(0) === 47 ? '\\' : path;
    let { device, absolute, rootEnd } = winRoot(path);
    const { unc, whole, devicePath } = winRoot(path);
    if (unc && whole && !devicePath) return `${device}\\`;
    if (devicePath) {
      // \\?\COM1: and the like
      const name = path.slice(4, path.indexOf(':') + 1), named = isReservedName(name, name.length - 1);
      device = named ? `\\\\?\\${name}` : device.slice(0, 3);
      rootEnd = named ? 4 + name.length : 4;
    } else if (device === '' && !absolute && path.indexOf(':') > 1 && isReservedName(path, path.indexOf(':'))) {
      rootEnd = path.indexOf(':') + 1;
      device = path.slice(0, rootEnd);
    }
    let tail = rootEnd < len ? normalizeString(path.slice(rootEnd), !absolute, '\\', isWinSep) : '';
    if (tail.length === 0 && !absolute) tail = '.';
    if (tail.length > 0 && isWinSep(path.charCodeAt(len - 1))) tail += '\\';
    if (!absolute && device === '' && path.includes(':')) {
      if (tail.length >= 2 && isDriveLetter(tail.charCodeAt(0)) && tail.charCodeAt(1) === 58) return `.\\${tail}`;
      let index = path.indexOf(':');
      do {
        if (index === len - 1 || isWinSep(path.charCodeAt(index + 1))) return `.\\${tail}`;
      } while ((index = path.indexOf(':', index + 1)) !== -1);
    }
    // without a colon, -1: all but the last character, so `CON\` is found too
    if (isReservedName(path, path.indexOf(':'))) return `.\\${device}${tail}`;
    if (device === '') return absolute ? `\\${tail}` : tail;
    return absolute ? `${device}\\${tail}` : `${device}${tail}`;
  },
  isAbsolute(path) {
    validateString(path, 'path');
    if (path.length === 0) return false;
    const code = path.charCodeAt(0);
    return isWinSep(code) || (path.length > 2 && isDriveLetter(code) && path.charCodeAt(1) === 58 && isWinSep(path.charCodeAt(2)));
  },
  join(...args) {
    if (args.length === 0) return '.';
    let joined, firstPart;
    for (let i = 0; i < args.length; ++i) {
      validateString(args[i], 'path');
      if (args[i].length > 0) { if (joined === undefined) joined = firstPart = args[i]; else joined += `\\${args[i]}`; }
    }
    if (joined === undefined) return '.';
    // a join must not create a UNC path unless the first part starts one
    let needsReplace = true, slashCount = 0;
    if (isWinSep(firstPart.charCodeAt(0))) {
      ++slashCount;
      if (firstPart.length > 1 && isWinSep(firstPart.charCodeAt(1))) {
        ++slashCount;
        if (firstPart.length > 2) { if (isWinSep(firstPart.charCodeAt(2))) ++slashCount; else needsReplace = false; }
      }
    }
    if (needsReplace) {
      while (slashCount < joined.length && isWinSep(joined.charCodeAt(slashCount))) slashCount++;
      if (slashCount >= 2) joined = `\\${joined.slice(slashCount)}`;
    }
    // nothing is resolved in a path with a reserved device name
    if (joined.split(/\\+/).some((p) => /^[^:]+:/.test(p) && reserved.test(p.slice(0, p.indexOf(':'))))) return joined.replace(/\//g, '\\');
    return win32.normalize(joined);
  },
  relative(from, to) {
    validateString(from, 'from');
    validateString(to, 'to');
    if (from === to) return '';
    const fromOrig = win32.resolve(from), toOrig = win32.resolve(to);
    if (fromOrig === toOrig) return '';
    from = fromOrig.toLowerCase();
    to = toOrig.toLowerCase();
    if (from === to) return '';
    if (from.length !== fromOrig.length || to.length !== toOrig.length) { // letters that become two in lower case
      const split = (s) => (s.endsWith('\\') ? s.slice(0, -1) : s).split('\\'), a = split(fromOrig), b = split(toOrig);
      let i = 0;
      while (i < a.length && i < b.length && a[i].toLowerCase() === b[i].toLowerCase()) i++;
      return i === 0 ? toOrig : [...a.slice(i).map(() => '..'), ...b.slice(i)].join('\\');
    }
    // By characters, not by parts: where one path is the beginning of the other within its first name, Node's answer is odd, and this one the same (from \a to \ab: "..ab").
    const start = (s) => { let i = 0; while (s.charCodeAt(i) === 92) i++; return i; };
    const end = (s, from) => { let e = s.length; while (e - 1 > from && s.charCodeAt(e - 1) === 92) e--; return e; };
    const a = start(from), aEnd = end(from, a), b = start(to), bEnd = end(to, b), n = Math.min(aEnd - a, bEnd - b);
    let i = 0, common = -1;
    for (; i < n && from.charCodeAt(a + i) === to.charCodeAt(b + i); i++) if (from.charCodeAt(a + i) === 92) common = i;
    if (i < n) {
      if (common === -1) return toOrig;
    } else {
      if (bEnd - b > n) {
        if (to.charCodeAt(b + n) === 92) return toOrig.slice(b + n + 1);
        if (n === 2) return toOrig.slice(b + n); // `from` is all of a drive
      }
      if (aEnd - a > n) {
        if (from.charCodeAt(a + n) === 92) common = n;
        else if (n === 2) common = 3; // `to` is all of a drive
      }
      if (common === -1) common = 0;
    }
    const up = a + common + 1, rest = b + common;
    if (up <= aEnd) return from.slice(up, aEnd).split('\\').map(() => '..').join('\\') + toOrig.slice(rest, bEnd);
    return toOrig.slice(toOrig.charCodeAt(rest) === 92 ? rest + 1 : rest, bEnd);
  },
  toNamespacedPath(path) {
    if (typeof path !== 'string' || path.length === 0) return path;
    const resolved = win32.resolve(path);
    if (resolved.length <= 2) return path;
    if (resolved.charCodeAt(0) === 92) {
      if (resolved.charCodeAt(1) === 92) {
        const code = resolved.charCodeAt(2);
        if (code !== 63 && code !== 46) return `\\\\?\\UNC\\${resolved.slice(2)}`;
      }
    } else if (isDriveLetter(resolved.charCodeAt(0)) && resolved.charCodeAt(1) === 58 && resolved.charCodeAt(2) === 92) return `\\\\?\\${resolved}`;
    return resolved;
  },
  dirname(path) {
    validateString(path, 'path');
    const len = path.length;
    if (len === 0) return '.';
    if (len === 1) return isWinSep(path.charCodeAt(0)) ? path : '.';
    const { rootEnd, unc, whole } = winRoot(path);
    if (unc && whole) return path;
    const root = unc && isWinSep(path.charCodeAt(rootEnd)) ? rootEnd + 1 : rootEnd;
    let end = len;
    while (end > root && isWinSep(path.charCodeAt(end - 1))) end--;
    while (end > root && !isWinSep(path.charCodeAt(end - 1))) end--;
    if (end <= root) return root === 0 ? '.' : path.slice(0, root);
    return path.slice(0, end - 1);
  },
  basename(path, suffix) {
    if (suffix !== undefined) validateString(suffix, 'suffix');
    validateString(path, 'path');
    const start = path.length >= 2 && isDriveLetter(path.charCodeAt(0)) && path.charCodeAt(1) === 58 ? 2 : 0;
    return basenameOf(path, suffix, start, isWinSep);
  },
  extname(path) {
    validateString(path, 'path');
    return extnameOf(win32.basename(path));
  },
  format: _format.bind(null, '\\'),
  parse(path) {
    validateString(path, 'path');
    const ret = { root: '', dir: '', base: '', ext: '', name: '' };
    const len = path.length;
    if (len === 0) return ret;
    const { rootEnd, unc } = winRoot(path);
    let root = rootEnd;
    if (unc && root < len && isWinSep(path.charCodeAt(root))) root++;
    if (root > 0) ret.root = path.slice(0, root);
    if (root >= len) { ret.dir = ret.root = path; if (len === 1 && !isWinSep(path.charCodeAt(0))) { ret.root = ret.dir = ''; ret.base = ret.name = path; } return ret; }
    ret.base = basenameOf(path, undefined, root, isWinSep);
    ret.ext = extnameOf(ret.base);
    ret.name = ret.ext ? ret.base.slice(0, -ret.ext.length) : ret.base;
    let end = len;
    while (end > root && isWinSep(path.charCodeAt(end - 1))) end--;
    end -= ret.base.length;
    ret.dir = end > root ? path.slice(0, end - 1) : ret.root;
    return ret;
  },
  matchesGlob(path, pattern) { return lazyGlob(path, pattern, true); },
  sep: '\\', delimiter: ';', win32: null, posix: null,
};
posix.win32 = win32.win32 = win32;
posix.posix = win32.posix = posix;
win32._makeLong = win32.toNamespacedPath;
posix._makeLong = posix.toNamespacedPath;
module.exports = posix;
