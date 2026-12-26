'use strict';
const pathModule = require('path');
const C = require('internal/constants').fs;
const U = require('internal/fs_utils');
const { codes: { ERR_ACCESS_DENIED, ERR_FS_FILE_TOO_LARGE, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_OUT_OF_RANGE, ERR_FS_CP_DIR_TO_NON_DIR, ERR_FS_CP_EEXIST, ERR_FS_CP_EINVAL, ERR_FS_CP_FIFO_PIPE, ERR_FS_CP_NON_DIR_TO_DIR, ERR_FS_CP_SOCKET, ERR_FS_CP_SYMLINK_TO_SUBDIRECTORY, ERR_FS_EISDIR, ERR_FS_CP_UNKNOWN },
  AbortError, check, uvException } = require('internal/errors');
const { validateBoolean, validateBuffer, validateEncoding, validateFunction, validateInteger, validateInt32, validateObject, validateString, validateStringArray, validateOneOf, validateAbortSignal, parseFileMode, kValidateObjectAllowNullable } = require('internal/validators');
const { deprecate, defineLazyGetter, customPromisifyArgs, emitExperimentalWarning, kRealpathCache } = require('internal/util');
const loop = require('internal/loop');
const vfs = require('internal/vfs/state');
const { steady, getValidatedPath, getValidatedFd, getOptions, stringToFlags, makeStats, Dirent, DirentFromStats, fromDType, toUnixTimestamp, splitTime, Stats, S_IFMT } = U;
const permission = require('internal/process/permission');
const { asynchronously, fileSpan } = require('internal/trace_events');

const kIoMaxLength = 2 ** 31 - 1;
const isUserFd = (path) => typeof path === 'number' && path === (path >>> 0);
const str = (path) => (typeof path === 'string' ? path : Buffer.from(path.buffer, path.byteOffset, path.byteLength).toString());

// ---- running operations
//
// Every operation is a function returning a thunk: arguments are checked when it is called,
// the system call happens when the thunk runs. The sync form runs it at once, the callback
// and promise forms run it in the loop's poll phase. While virtual file systems are mounted
// (node:vfs), `redirect` may put another thunk in its place; see lib/internal/vfs/mount.js.

const run = (thunk) => {
  try { return thunk(); } catch (err) { if (err !== null && typeof err === 'object' && err.syscall) Error.captureStackTrace(err, run); throw err; }
};
function later(thunk, cb, signal) {
  if (thunk.async) {
    const run = async () => { if (signal?.aborted) throw new AbortError(undefined, { cause: signal.reason }); return thunk.async(); };
    run().then((value) => process.nextTick(cb, null, ...(value === undefined ? [] : [value])), (err) => process.nextTick(cb, err));
    return;
  }
  loop.queueRequest('FSREQCALLBACK', () => {
    let value;
    try { if (signal?.aborted) throw new AbortError(undefined, { cause: signal.reason }); value = asynchronously(thunk); } catch (err) { cb(err); return; }
    if (value === undefined) cb(null); else cb(null, value);
  });
}
// There are no helper threads: what could wait for another process is watched for instead.

const O_NONBLOCK = 0o4000, ENXIO = -6, kRetryAfter = 5;
const isFifo = (path) => { const st = sys.stat(0, path); return typeof st !== 'number' && (st[1] & S_IFMT) === C.S_IFIFO; };
/** The opens that wait for a reader. */
const fifoWriters = new Set();
/** Opens a path, waiting for the other end of a FIFO that is opened for writing: `done(fd or errno)`. */
function openLater(path, flags, mode, done) {
  if (!isFifo(path) || flags & O_NONBLOCK) { done(asynchronously(() => sys.open(path, flags | C_CLOEXEC, mode))); return; }
  const fd = sys.open(path, flags | C_CLOEXEC | O_NONBLOCK, mode);
  if (fd === ENXIO) {
    const retry = () => { clearTimeout(timer); fifoWriters.delete(retry); openLater(path, flags, mode, done); };
    const timer = setTimeout(retry, kRetryAfter);
    fifoWriters.add(retry);
    return;
  }
  if (fd >= 0) sys.nonblock(fd, false);
  // a reader of ours may be gone again before the next try
  if (fd >= 0 && (flags & 3) === C.O_RDONLY) for (const retry of [...fifoWriters]) retry();
  done(fd);
}
/** Reads for a callback or promise: `done(bytes read or errno)`. */
function readLater(type, a, done) {
  const finish = loop.startRequest(type);
  const go = () => finish(() => done(asynchronously(() => sys.read(a.fd, a.buffer, a.offset, a.length, a.position))));
  if (a.position === -1) loop.whenReadable(a.fd, go); else go();
}
const makeCallback = (cb) => { validateFunction(cb, 'cb'); return (...args) => Reflect.apply(cb, undefined, args); };
const maybeCallback = (cb) => { validateFunction(cb, 'cb'); return cb; };

const encodeOut = (buffer, encoding) => (encoding === 'buffer' ? Buffer.from(buffer) : Buffer.from(buffer).toString(encoding || 'utf8'));
const encodeText = (text, encoding) => (!encoding || encoding === 'utf8' || encoding === 'utf-8' ? text : encoding === 'buffer' ? Buffer.from(text) : Buffer.from(text).toString(encoding));

const ops = {
  access(path, mode) {
    path = getValidatedPath(path);
    mode = mode === undefined || mode === null ? C.F_OK : parseMode(mode, 0, 7);
    return () => { check(sys.pathop(F_ACCESS, path, mode, 0), 'access', str(path)); };
  },
  open(path, flags, mode) {
    path = getValidatedPath(path);
    flags = stringToFlags(flags);
    mode = parseFileMode(mode, 'mode', 0o666);
    return () => check(sys.open(path, flags | C_CLOEXEC, mode), 'open', str(path));
  },
  close(fd) { fd = getValidatedFd(fd); return () => { check(sys.close(fd), 'close'); }; },
  stat(path, options) { path = getValidatedPath(path); statSignal(options); return () => makeStats(check(sys.stat(0, path), 'stat', str(path)), options?.bigint); },
  lstat(path, options) { statSignal(options); path = getValidatedPath(path); return () => makeStats(check(sys.stat(1, path), 'lstat', str(path)), options?.bigint); },
  fstat(fd, options) { statSignal(options); fd = getValidatedFd(fd); return () => makeStats(check(sys.stat(2, fd), 'fstat'), options?.bigint); },
  mkdir(path, options) {
    let mode = 0o777, recursive = false;
    if (typeof options === 'number' || typeof options === 'string') mode = parseFileMode(options, 'mode');
    else if (options) {
      if (options.recursive !== undefined) { recursive = options.recursive; validateBoolean(recursive, 'options.recursive'); }
      if (options.mode !== undefined) mode = parseFileMode(options.mode, 'options.mode');
    }
    path = getValidatedPath(path);
    return () => (recursive ? mkdirp(str(path), mode) : void check(sys.pathop(0, path, mode, 0), 'mkdir', str(path)));
  },
  rmdir(path, options) {
    path = getValidatedPath(path);
    if (options?.recursive !== undefined) throw new ERR_INVALID_ARG_VALUE('options.recursive', options.recursive, 'is no longer supported');
    U.validateRmdirOptions(options);
    return () => { check(sys.pathop(1, path, 0, 0), 'rmdir', str(path)); };
  },
  unlink(path) { path = getValidatedPath(path); return () => { check(sys.pathop(2, path, 0, 0), 'unlink', str(path)); }; },
  rename(oldPath, newPath) { oldPath = getValidatedPath(oldPath, 'oldPath'); newPath = getValidatedPath(newPath, 'newPath'); return () => { check(sys.path2(10, oldPath, newPath), 'rename', str(oldPath), str(newPath)); }; },
  link(a, b) { a = getValidatedPath(a, 'existingPath'); b = getValidatedPath(b, 'newPath'); return () => { check(sys.path2(11, a, b), 'link', str(a), str(b)); }; },
  symlink(target, path, type) {
    U.validateSymlinkType(type);
    target = getValidatedPath(target, 'target'); path = getValidatedPath(path);
    return () => { check(sys.path2(12, target, path), 'symlink', str(target), str(path)); };
  },
  readlink(path, options) { options = getOptions(options); path = getValidatedPath(path); return () => encodeOut(check(sys.readlink(path), 'readlink', str(path)), options.encoding); },
  chmod(path, mode) { path = getValidatedPath(path); mode = parseFileMode(mode, 'mode'); return () => { check(sys.pathop(4, path, mode, 0), 'chmod', str(path)); }; },
  fchmod(fd, mode) { fd = getValidatedFd(fd); mode = parseFileMode(mode, 'mode'); return () => { check(sys.fdop(1, fd, mode, 0), 'fchmod'); }; },
  chown(path, uid, gid) { path = getValidatedPath(path); ids(uid, gid); return () => { check(sys.pathop(5, path, uid, gid), 'chown', str(path)); }; },
  lchown(path, uid, gid) { path = getValidatedPath(path); ids(uid, gid); return () => { check(sys.pathop(6, path, uid, gid), 'lchown', str(path)); }; },
  fchown(fd, uid, gid) { fd = getValidatedFd(fd); ids(uid, gid); return () => { check(sys.fdop(2, fd, uid, gid), 'fchown'); }; },
  ftruncate(fd, len = 0) { fd = getValidatedFd(fd); validateInteger(len, 'len'); len = Math.max(0, len); return () => { check(sys.fdop(3, fd, len, 0), 'ftruncate'); }; },
  fsync(fd) { fd = getValidatedFd(fd); return () => { check(sys.fdop(4, fd, 0, 0), 'fsync'); }; },
  fdatasync(fd) { fd = getValidatedFd(fd); return () => { check(sys.fdop(5, fd, 0, 0), 'fdatasync'); }; },
  utimes(path, atime, mtime) { path = getValidatedPath(path); return times(path, atime, mtime, 'utime', false, str(path)); },
  lutimes(path, atime, mtime) { path = getValidatedPath(path); return times(path, atime, mtime, 'lutime', true, str(path)); },
  futimes(fd, atime, mtime) { fd = getValidatedFd(fd); return times(fd, atime, mtime, 'futime', false); },
  readdir(path, options) {
    options = getOptions(options);
    path = getValidatedPath(path);
    if (options.recursive != null) validateBoolean(options.recursive, 'options.recursive');
    const { encoding, withFileTypes, recursive } = options;
    return () => readdirImpl(path, { encoding, withFileTypes, recursive });
  },
  realpath(path, options) { const known = options?.[kRealpathCache]; options = getOptions(options); path = getValidatedPath(path); return () => encodeText(fileSpan('realpath', () => realpathImpl(str(path), known)), options.encoding); },
  mkdtemp(prefix, options) {
    options = getOptions(options);
    prefix = getValidatedPath(prefix, 'prefix');
    warnOfTemplate(str(prefix));
    return () => encodeText(newName(str(prefix), 'mkdtemp', (name) => fileSpan('mkdtemp', () => sys.pathop(0, name, 0o700, 0))).name, options.encoding);
  },
  mkstemp(prefix, options) {
    options = getOptions(options);
    const encoding = typeof prefix === 'object' && !(prefix instanceof URL) ? 'buffer' : options.encoding;
    prefix = getValidatedPath(prefix, 'prefix');
    warnOfTemplate(str(prefix));
    return () => {
      const { name, result } = newName(str(prefix), 'mkstemp', (n) => fileSpan('mkstemp', () => sys.open(n, C.O_RDWR | C.O_CREAT | C.O_EXCL | C_CLOEXEC, 0o600)));
      return { path: encodeText(name, encoding), fd: result };
    };
  },
  copyFile(src, dest, mode) {
    src = getValidatedPath(src, 'src'); dest = getValidatedPath(dest, 'dest');
    mode = mode === undefined || mode === null ? 0 : parseMode(mode, 0, 7);
    return () => fileSpan('copyfile', () => copyFileImpl(src, dest, mode));
  },
  truncate(path, len) {
    validateInteger(len, 'len');
    path = getValidatedPath(path);
    return () => { const fd = check(sys.open(path, C.O_RDWR | C_CLOEXEC, 0o666), 'open', str(path)); try { check(sys.fdop(3, fd, Math.max(0, len), 0), 'ftruncate'); } finally { sys.close(fd); } };
  },
  rm(path, options) {
    path = getValidatedPath(path);
    if (options != null) U.validateRmdirOptions(options, { recursive: false, force: false, retryDelay: 100, maxRetries: 0 });
    if (options?.force !== undefined) validateBoolean(options.force, 'options.force');
    return () => {
      const r = U.validateRmOptions(path, options ?? undefined, false);
      if (r.missing !== undefined) { if (r.options.force && (r.missing === -2 || r.missing === -20)) return; check(r.missing, 'lstat', str(path)); }
      rmTree(str(path), r.isDir);
    };
  },
  statfs(path, options) {
    path = getValidatedPath(path);
    return () => {
      const r = check(sys.statfs ? sys.statfs(path) : -38, 'statfs', str(path));
      const v = options?.bigint ? r.map(BigInt) : r;
      return Object.assign(new StatFs(), { type: v[0], bsize: v[1], frsize: v[7] ?? v[1], blocks: v[2], bfree: v[3], bavail: v[4], files: v[5], ffree: v[6] });
    };
  },
};
let templateWarned = false;
function warnOfTemplate(prefix) {
  if (templateWarned || !prefix.endsWith('X')) return;
  templateWarned = true;
  process.emitWarning('mkdtemp() and mkstemp() templates ending with X are not portable. For details see: https://nodejs.org/api/fs.html');
}
class StatFs {}
const C_CLOEXEC = 0o2000000;
const F_ACCESS = 3;
/** `real`, or what a mounted file system puts in its place. */
const redirect = (name, args, real) => (vfs.hooks === null ? real : vfs.hooks.redirect(name, args) ?? real);
if (permission.enabled) guardOperations();
for (const [name, op] of Object.entries(ops)) {
  ops[name] = (...args) => redirect(name, args, op(...args));
  Object.defineProperties(ops[name], { length: { value: op.length }, name: { value: name } });
}
const readBytes = (fd, buffer, offset, length, position) => redirect('read', [fd, buffer, offset, length, position], () => check(sys.read(fd, buffer, offset, length, position), 'read'));
const writeBytes = (fd, buffer, offset, length, position) => redirect('write', [fd, buffer, offset, length, position], () => check(sys.write(fd, buffer, offset, length, position), 'write'));

/** Tries names made of a prefix and six random characters until `make` accepts one. */
function newName(prefix, syscall, make) {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  for (;;) {
    let name = prefix;
    for (let i = 0; i < 6; i++) name += chars[Math.floor(Math.random() * chars.length)];
    const result = make(name);
    if (result !== -17) return { name, result: check(result, syscall, `${prefix}XXXXXX`) };
  }
}

function statSignal(options) { if (options?.signal !== undefined) validateAbortSignal(options.signal, 'options.signal'); }
function parseMode(mode, min, max) { validateInteger(mode, 'mode', min, max); return mode; }
function ids(uid, gid) { validateInteger(uid, 'uid', -1, 2 ** 32 - 1); validateInteger(gid, 'gid', -1, 2 ** 32 - 1); }
function times(target, atime, mtime, syscall, nofollow, shown) {
  const [as, an] = splitTime(toUnixTimestamp(atime, 'atime')), [ms, mn] = splitTime(toUnixTimestamp(mtime, 'mtime'));
  return () => { check(sys.utimes(target, as, an, ms, mn, nofollow ? 1 : 0), syscall, shown); };
}
function mkdirp(path, mode) {
  // `a/../b` also makes `a`, so the path is not normalized; only the result is
  const todo = [];
  let dir = path;
  for (;;) {
    const r = sys.pathop(0, dir, mode, 0);
    if (r === 0) break;
    if (r === -2) { todo.push(dir); const up = pathModule.dirname(dir); if (up === dir) check(r, 'mkdir', path); dir = up; continue; }
    if (r === -17 || r === -21) {
      const st = sys.stat(0, dir);
      if (typeof st !== 'number' && (st[1] & S_IFMT) === C.S_IFDIR) { if (todo.length === 0) return undefined; dir = todo.pop(); check(sys.pathop(0, dir, mode, 0), 'mkdir', path); break; }
      check(todo.length > 0 ? -20 : r, 'mkdir', path);
    }
    check(r, 'mkdir', path);
  }
  const first = pathModule.resolve(dir);
  while (todo.length > 0) { const r = sys.pathop(0, todo.pop(), mode, 0); if (r !== -17) check(r, 'mkdir', path); }
  return first;
}
const isDirectory = (path) => { const st = sys.stat(0, path); return typeof st !== 'number' && (st[1] & S_IFMT) === C.S_IFDIR; };
function readdirImpl(path, options) {
  const { encoding, withFileTypes, recursive } = options;
  const text = str(path);
  const out = [];
  // the directory of a nested entry is named the way the path or the names are
  const parentOf = (prefix) => { const dir = pathModule.join(text, prefix); return typeof path !== 'string' || encoding === 'buffer' ? Buffer.from(dir) : dir; };
  const queue = [['', text]];
  while (queue.length > 0) {
    const [prefix, dir] = queue.shift();
    permission.check('fs.read', dir);
    const raw = check(sys.readdir(dir, encoding === 'buffer' || (encoding && !/^utf-?8$/i.test(encoding))), 'scandir', prefix === '' ? text : dir);
    for (let i = 0; i < raw.length; i += 2) {
      let name = typeof raw[i] === 'string' ? raw[i] : encodeOut(raw[i], encoding);
      const nameText = typeof raw[i] === 'string' ? raw[i] : Buffer.from(raw[i]).toString();
      let type = fromDType[raw[i + 1]] ?? C.UV_DIRENT_UNKNOWN;
      if (type === C.UV_DIRENT_UNKNOWN && (withFileTypes || recursive)) {
        const st = sys.stat(1, `${dir}/${nameText}`);
        if (typeof st !== 'number') type = fromDType[(st[1] & S_IFMT) >> 12] ?? type;
      }
      if (withFileTypes) out.push(new Dirent(name, prefix === '' ? path : parentOf(prefix), type));
      else if (prefix === '') out.push(name);
      else { name = pathModule.join(prefix, nameText); out.push(typeof raw[i] === 'string' ? name : encodeText(name, encoding)); }
      if (recursive && (type === C.UV_DIRENT_DIR || (type === C.UV_DIRENT_LINK && isDirectory(`${dir}/${nameText}`)))) queue.push([prefix === '' ? nameText : pathModule.join(prefix, nameText), pathModule.join(dir, nameText)]);
    }
  }
  return out;
}
/** What opening a file with these flags takes. */
function mayOpen(path, flags) {
  if (!permission.enabled) return;
  const mode = flags & 3;
  if (mode !== C.O_WRONLY) permission.check('fs.read', path);
  if (mode !== C.O_RDONLY || (flags & (C.O_APPEND | C.O_CREAT | C.O_TRUNC))) permission.check('fs.write', path);
}
/** Puts the checks of the permission model before the operations. */
function guardOperations() {
  const R = 'fs.read', W = 'fs.write';
  const needs = {
    access: [[R, 0]], stat: [[R, 0]], mkdir: [[W, 0]], rmdir: [[W, 0]], unlink: [[W, 0]], rename: [[R, 0], [W, 0], [W, 1]], link: [[R, 0], [W, 0], [W, 1]], readlink: [[R, 0]],
    chmod: [[W, 0]], chown: [[W, 0]], lchown: [[W, 0]], utimes: [[W, 0]], lutimes: [[W, 0]], copyFile: [[R, 0], [W, 1]], truncate: [[R, 0], [W, 0]], rm: [[W, 0]], statfs: [[R, 0]], realpath: [[R, 0]],
  };
  const before = (name, guard) => {
    const op = ops[name];
    ops[name] = (...args) => { args = args.map(steady); const thunk = op(...args); return () => { guard(...args); return thunk(); }; };
    Object.defineProperty(ops[name], 'length', { value: op.length });
  };
  for (const name of Object.keys(needs)) before(name, (...args) => { for (const [scope, i] of needs[name]) permission.check(scope, getValidatedPath(args[i])); });
  before('open', (path, flags) => mayOpen(getValidatedPath(path), stringToFlags(flags)));
  const template = (prefix) => `${str(getValidatedPath(prefix))}XXXXXX`;
  before('mkdtemp', (prefix) => permission.check(W, template(prefix)));
  before('mkstemp', (prefix) => { permission.check(R, template(prefix)); permission.check(W, template(prefix)); }); // opened for both
  before('lstat', (path) => { path = str(getValidatedPath(path)); if (!permission.allows(R, path) && !permission.audit) throw new ERR_ACCESS_DENIED('Access to this API has been restricted', 'FileSystemRead', path); });
  before('symlink', () => { if (!permission.allows('fs') && !permission.audit) throw new ERR_ACCESS_DENIED('fs.symlink API requires full fs.read and fs.write permissions.'); });
  for (const name of ['fsync', 'fdatasync', 'fchmod', 'fchown', 'futimes']) before(name, () => { throw new ERR_ACCESS_DENIED(`${name} API is disabled when Permission Model is enabled.`); });
}
/** `known` is a Map whose keys are paths that no link is in, which the loader keeps. */
function realpathImpl(p, known) {
  if (!pathModule.isAbsolute(p)) p = `${pathModule.resolve()}/${p}`;
  // `..` leads to the parent of where a link before it points to, so it is only applied to what has been resolved
  const partsOf = (path) => path.split('/').filter((part) => part !== '' && part !== '.');
  let current = '', rest = partsOf(p), hops = 0;
  while (rest.length > 0) {
    const part = rest.shift();
    if (part === '..') { current = current.slice(0, Math.max(current.lastIndexOf('/'), 0)); continue; }
    const next = `${current}/${part}`;
    if (known?.has(next)) { current = next; continue; }
    const link = sys.readlink(next);
    if (typeof link === 'number') {
      if (link !== -22) check(typeof sys.stat(1, next) === 'number' ? sys.stat(1, next) : link, 'lstat', next);
      known?.set(next, true);
      current = next;
      continue;
    }
    if (++hops > 100) check(-40, 'realpath', p);
    const target = Buffer.from(link).toString();
    const stat = sys.stat(0, next);
    check(typeof stat === 'number' ? stat : 0, 'stat', next);
    // pipes and sockets among descriptors have names, but not in the file system
    if ((stat[1] & S_IFMT) === C.S_IFIFO || (stat[1] & S_IFMT) === C.S_IFSOCK) return pathModule.resolve(current || '/', target);
    if (target[0] === '/') current = '';
    rest = [...partsOf(target), ...rest];
  }
  return current || '/';
}
function copyFileImpl(src, dest, mode) {
  const s = str(src), d = str(dest);
  const fail = (r) => check(r, 'copyfile', s, d);
  const from = fail(sys.open(src, C.O_RDONLY | C_CLOEXEC, 0));
  try {
    const st = fail(sys.stat(2, from));
    if ((st[1] & S_IFMT) === C.S_IFDIR) fail(-21);
    if (mode & C.COPYFILE_FICLONE_FORCE) fail(-95);
    const ds = sys.stat(0, dest);
    if (typeof ds !== 'number' && ds[0] === st[0] && ds[7] === st[7] && !(mode & C.COPYFILE_EXCL)) return;
    const to = fail(sys.open(dest, C.O_WRONLY | C.O_CREAT | C_CLOEXEC | (mode & C.COPYFILE_EXCL ? C.O_EXCL : C.O_TRUNC), st[1] & 0o7777));
    try {
      sys.fdop(1, to, st[1] & 0o7777, 0); // not every file system has permissions to set
      const buf = new Uint8Array(Math.min(1 << 20, Math.max(65536, st[8])));
      for (;;) {
        const n = fail(sys.read(from, buf, 0, buf.length, -1));
        if (n === 0) break;
        fail(writeFully(to, buf, 0, n, -1));
      }
    } finally { sys.close(to); }
  } finally { sys.close(from); }
}
function rmTree(path, isDir) {
  if (!isDir) { check(sys.pathop(2, path, 0, 0), 'rm', path); return; }
  const list = sys.readdir(path, true);
  if (typeof list === 'number') { if (list !== -2) check(list, 'rm', path); return; }
  for (let i = 0; i < list.length; i += 2) {
    const child = Buffer.concat([Buffer.from(`${path}/`), Buffer.from(list[i])]);
    let dir = list[i + 1] === 4;
    if (list[i + 1] === 0) { const st = sys.stat(1, child); dir = typeof st !== 'number' && (st[1] & S_IFMT) === C.S_IFDIR; }
    if (dir) rmTree(child.toString(), true); else { const r = sys.pathop(2, child, 0, 0); if (r !== -2) check(r, 'rm', child.toString()); }
  }
  const r = sys.pathop(1, path, 0, 0);
  if (r !== -2) check(r, 'rm', path);
}
function writeFully(fd, view, offset, length, position) {
  let done = 0;
  while (done < length) {
    const n = sys.write(fd, view, offset + done, length - done, position < 0 ? -1 : position + done);
    if (n === -11) { sys.poll([fd, 4], -1); continue; }
    if (n < 0) return n;
    done += n;
  }
  return done;
}

// ---- read and write

function readArgs(fd, buffer, offsetOrOptions, length, position, sync, count = 5) {
  fd = getValidatedFd(fd);
  validateBuffer(buffer);
  let offset = offsetOrOptions;
  if (offset === null || typeof offset === 'object' || (sync === undefined && count <= 3)) {
    if (offset !== null && offset !== undefined) validateObject(offset, 'options', kValidateObjectAllowNullable);
    ({ offset = 0, length = buffer.byteLength - offset, position = null } = offsetOrOptions ?? {});
  }
  if (offset === undefined) offset = 0; else validateInteger(offset, 'offset', 0);
  if (length === undefined && sync === undefined) length = buffer.byteLength - offset;
  length |= 0;
  if (position == null) position = -1; else U.validatePosition(position, 'position', length);
  if (length === 0) return { fd, buffer, offset, length: 0, position: -1 };
  if (buffer.byteLength === 0) throw new ERR_INVALID_ARG_VALUE('buffer', buffer, 'is empty and cannot be written');
  U.validateOffsetLengthRead(offset, length, buffer.byteLength);
  return { fd, buffer, offset, length, position: Number(position) };
}
const readThunk = (a) => (a.length === 0 ? () => 0 : readBytes(a.fd, a.buffer, a.offset, a.length, a.position));

function read(fd, buffer, offsetOrOptions, length, position, callback) {
  fd = getValidatedFd(fd);
  let offset = offsetOrOptions, params = null;
  if (arguments.length <= 4) {
    if (arguments.length === 4) { validateObject(offsetOrOptions, 'options', 7 & 1 ? 1 : 0); callback = length; params = offsetOrOptions; } else if (arguments.length === 3) {
      if (!ArrayBuffer.isView(buffer)) { params = buffer; ({ buffer = Buffer.alloc(16384) } = params ?? {}); }
      callback = offsetOrOptions;
    } else { callback = buffer; buffer = Buffer.alloc(16384); }
    if (params !== undefined) validateObject(params ?? {}, 'options', 1);
    ({ offset = 0, length = buffer?.byteLength - offset, position = null } = params ?? {});
  }
  validateBuffer(buffer);
  callback = maybeCallback(callback);
  if (offset == null) offset = 0;
  const a = readArgs(fd, buffer, offset, length, position, true);
  if (a.length === 0) { process.nextTick(() => callback(null, 0, buffer)); return; }
  const thunk = readThunk(a);
  if (thunk.async) { later(thunk, (err, n) => { if (err) callback(err); else callback(null, n, buffer); }); return; }
  readLater('FSREQCALLBACK', a, (n) => { if (n < 0) callback(uvException(n, 'read')); else callback(null, n, buffer); });
}
Object.defineProperty(read, customPromisifyArgs, { __proto__: null, value: ['bytesRead', 'buffer'], enumerable: false });
function readSync(fd, buffer, offsetOrOptions, length, position) { return readThunk(readArgs(fd, buffer, offsetOrOptions, length, position, undefined, arguments.length))(); }

function writeArgs(fd, buffer, offsetOrOptions, length, position) {
  fd = getValidatedFd(fd);
  let offset = offsetOrOptions;
  if (ArrayBuffer.isView(buffer)) {
    if (typeof offset === 'object') { if (offset !== null) validateObject(offset, 'options'); ({ offset = 0, length = buffer.byteLength - offset, position = null } = offsetOrOptions ?? {}); }
    if (position === undefined) position = null;
    if (offset == null) offset = 0; else validateInteger(offset, 'offset', 0);
    if (typeof length !== 'number') length = buffer.byteLength - offset;
    U.validateOffsetLengthWrite(offset, length, buffer.byteLength);
    return { fd, buffer, offset, length, position: typeof position === 'number' || typeof position === 'bigint' ? Number(position) : -1 };
  }
  if (typeof buffer !== 'string') throw new ERR_INVALID_ARG_TYPE('buffer', ['Buffer', 'TypedArray', 'DataView', 'string'], buffer);
  validateEncoding(buffer, length);
  const bytes = Buffer.from(buffer, length || undefined);
  if (offset === undefined) offset = null;
  return { fd, buffer: bytes, offset: 0, length: bytes.length, position: typeof offset === 'number' ? offset : -1, text: buffer };
}
const writeThunk = (a) => (a.length === 0 ? () => 0 : writeBytes(a.fd, a.buffer, a.offset, a.length, a.position));
function write(fd, buffer, offsetOrOptions, length, position, callback) {
  const args = [...arguments];
  fd = getValidatedFd(fd);
  let i = args.length - 1;
  while (i > 1 && args[i] === undefined) i--;
  const cb = maybeCallback(typeof args[i] === 'function' ? args[i] : callback || position || length || offsetOrOptions);
  const rest = args.slice(2, i);
  if (!ArrayBuffer.isView(buffer) && typeof buffer !== 'string') throw new ERR_INVALID_ARG_TYPE('buffer', ['Buffer', 'TypedArray', 'DataView', 'string'], buffer);
  const a = writeArgs(fd, buffer, ...rest);
  later(writeThunk(a), (err, n) => { if (err) cb(err); else cb(null, n, buffer); });
}
Object.defineProperty(write, customPromisifyArgs, { __proto__: null, value: ['bytesWritten', 'buffer'], enumerable: false });
function writeSync(fd, buffer, offsetOrOptions, length, position) { return writeThunk(writeArgs(fd, buffer, offsetOrOptions, length, position))(); }

function vector(op) {
  return (fd, buffers, position) => {
    let total = 0;
    for (const b of buffers) {
      if (b.byteLength === 0) continue;
      const n = op(fd, b, 0, b.byteLength, position < 0 ? -1 : position + total)();
      total += n;
      if (n < b.byteLength) break;
    }
    return total;
  };
}
const readvImpl = vector(readBytes), writevImpl = vector(writeBytes);
const vecPos = (p) => (typeof p === 'number' ? p : -1);
function makeVec(impl, args, name) {
  const sync = function(fd, buffers, position) { fd = getValidatedFd(fd); U.validateBufferArray(buffers); return impl(fd, buffers, vecPos(position)); };
  const async = function(fd, buffers, position, callback) {
    fd = getValidatedFd(fd); U.validateBufferArray(buffers);
    callback = maybeCallback(callback || position);
    loop.queueRequest('FSREQCALLBACK', () => { let n; try { n = impl(fd, buffers, vecPos(position)); } catch (err) { callback(err); return; } callback(null, n, buffers); });
  };
  Object.defineProperty(async, customPromisifyArgs, { __proto__: null, value: args, enumerable: false });
  Object.defineProperty(async, 'name', { __proto__: null, value: name });
  Object.defineProperty(sync, 'name', { __proto__: null, value: `${name}Sync` });
  return [async, sync];
}
const [readv, readvSync] = makeVec(readvImpl, ['bytesRead', 'buffers'], 'readv');
const [writev, writevSync] = makeVec(writevImpl, ['bytesWritten', 'buffer'], 'writev');

// ---- whole files

/** Checks permission for a whole-file operation now, for the operation to fail with later. */
function whenAllowed(target, flag, thunk) {
  if (!permission.enabled || isUserFd(target)) return thunk;
  try { mayOpen(target, stringToFlags(flag)); } catch (err) { return () => { throw err; }; }
  return thunk;
}
const { transfer } = ArrayBuffer.prototype;
function readWhole(target, options) {
  const user = isUserFd(target);
  const fd = user ? target : check(sys.open(target, stringToFlags(options.flag || 'r') | C_CLOEXEC, 0o666), 'open', str(target));
  try {
    const st = check(sys.stat(2, fd), 'fstat');
    if ((st[1] & S_IFMT) === C.S_IFDIR) check(-21, 'read');
    const size = (st[1] & S_IFMT) === C.S_IFREG ? st[8] : 0;
    if (size > kIoMaxLength) throw new ERR_FS_FILE_TOO_LARGE(size);
    if (options.buffer !== undefined) return readInto(fd, size, options);
    const chunks = [];
    let total = 0;
    let buf = Buffer.allocUnsafeSlow(size > 0 ? size : 65536), at = 0;
    for (;;) {
      if (at === buf.length) { if (size > 0 && total === size) break; chunks.push(buf); buf = Buffer.allocUnsafeSlow(65536); at = 0; }
      const n = sys.read(fd, buf, at, buf.length - at, -1);
      if (n === -11) { sys.poll([fd, 1], -1); continue; }
      check(n, 'read');
      if (n === 0) break;
      at += n;
      total += n;
    }
    if (at < buf.length) buf = buf.subarray(0, at);
    const out = chunks.length === 0 ? buf : Buffer.concat([...chunks, buf], total);
    if (!options.encoding) return out;
    const text = out.toString(options.encoding);
    Reflect.apply(transfer, out.buffer, [0]); // nobody has seen the bytes: they need not wait for the collector
    return text;
  } finally { if (!user) sys.close(fd); }
}
/** Reads a file into the buffer that the options give, which has to be large enough. */
function readInto(fd, size, options) {
  const { view, name } = U.readFileBuffer(options, size);
  let at = 0;
  for (;;) {
    const full = at === view.byteLength, spare = full ? Buffer.allocUnsafeSlow(1) : view;
    if (size > 0 && at === size) break;
    const n = sys.read(fd, spare, full ? 0 : at, full ? 1 : view.byteLength - at, -1);
    if (n === -11) { sys.poll([fd, 1], -1); continue; }
    check(n, 'read');
    if (n === 0) break;
    if (full) throw new ERR_INVALID_ARG_VALUE(name, view.byteLength, 'is too small to contain the entire file');
    at += n;
  }
  const out = view.subarray(0, at);
  return options.encoding ? out.toString(options.encoding) : out;
}
/** Reads what a pipe, terminal or the like delivers, as it comes: `done(err, data)`. */
function readStream(fd, options, done) {
  const chunks = [];
  const next = () => loop.whenReadable(fd, () => {
    if (options.signal?.aborted) { done(new AbortError(undefined, { cause: options.signal.reason })); return; }
    const buf = Buffer.allocUnsafeSlow(65536), n = sys.read(fd, buf, 0, buf.length, -1);
    if (n < 0 && n !== -11) { done(uvException(n, 'read')); return; }
    if (n > 0) chunks.push(buf.subarray(0, n));
    if (n !== 0) { loop.queuePending(next); return; }
    const out = Buffer.concat(chunks);
    done(null, options.encoding ? out.toString(options.encoding) : out);
  });
  next();
}
const mayWait = (st) => { const kind = st[1] & S_IFMT; return kind === C.S_IFIFO || kind === C.S_IFSOCK || kind === C.S_IFCHR; };
const kReadChunk = 512 * 1024;
/** Reads a large file in steps between which the event loop goes on, each a request of its own, as in Node. `finish` ends the one before. */
function readInChunks(type, fd, size, options, user, finish, done) {
  const { signal, encoding } = options, buf = Buffer.allocUnsafeSlow(size);
  let at = 0;
  const end = (err) => {
    const deliver = () => {
      if (err) { done(err); return; }
      let data = at < size ? buf.subarray(0, at) : buf;
      if (encoding) try { data = data.toString(encoding); } catch (err) { done(err); return; }
      done(null, data);
    };
    if (user) { process.nextTick(deliver); return; }
    const closed = loop.startRequest(type);
    sys.close(fd);
    closed(deliver);
  };
  const next = () => {
    if (signal?.aborted) { end(new AbortError(undefined, { cause: signal.reason })); return; }
    const read = loop.startRequest(type), n = sys.read(fd, buf, at, Math.min(kReadChunk, size - at), -1);
    read(() => {
      if (n < 0) { end(uvException(n, 'read')); return; }
      at += n;
      if (n === 0 || at === size) end(); else next();
    });
  };
  finish(next);
}
/** readFile() for a callback or promise: `done(err, data)`. */
function readWholeLater(type, target, options, done) {
  const { signal } = options, virtual = redirect('readFile', [target, options], null);
  if (virtual !== null) { later(virtual, done, signal); return; }
  const finish = loop.startRequest(type);
  const complete = (err, data) => finish(() => done(err, data));
  const allowed = whenAllowed(target, options.flag || 'r', () => {});
  const start = () => {
    let r;
    try {
      if (signal?.aborted) throw new AbortError(undefined, { cause: signal.reason });
      const user = isUserFd(target), st = sys.stat(user ? 2 : 0, target), flags = stringToFlags(options.flag || 'r');
      allowed();
      if (typeof st !== 'number' && mayWait(st) && options.buffer === undefined) {
        const read = (fd) => {
          if (fd < 0) { complete(uvException(fd, 'open', str(target))); return; }
          readStream(fd, options, (err, data) => { if (!user) sys.close(fd); complete(err, data); });
        };
        if (user) read(target); else openLater(target, flags, 0o666, read);
        return;
      }
      if (typeof st !== 'number' && (st[1] & S_IFMT) === C.S_IFREG && st[8] > kReadChunk && st[8] <= kIoMaxLength && options.buffer === undefined) {
        const fd = user ? target : check(sys.open(target, flags | C_CLOEXEC, 0o666), 'open', str(target));
        readInChunks(type, fd, st[8], options, user, finish, done);
        return;
      }
      r = readWhole(target, options);
      if (signal?.aborted) throw new AbortError(undefined, { cause: signal.reason });
    } catch (err) { complete(err); return; }
    complete(null, r);
  };
  if (signal?.aborted) complete(new AbortError(undefined, { cause: signal.reason })); else loop.queuePending(() => asynchronously(start));
}
sys.hideFrames(readWhole);
function readFileSync(path, options) {
  options = getOptions(options, { flag: 'r' });
  if (!isUserFd(path)) path = getValidatedPath(path);
  return readFileThunk(path, options)();
}
const readFileThunk = (path, options) => redirect('readFile', [path, options], whenAllowed(path, options.flag || 'r', () => readWhole(path, options)));
function abortable(options, cb, thunk) {
  if (options.signal?.aborted) { process.nextTick(cb, new AbortError(undefined, { cause: options.signal.reason })); return; }
  if (thunk.async) { later(thunk, cb); return; }
  loop.queueRequest('FSREQCALLBACK', () => {
    if (options.signal?.aborted) { cb(new AbortError(undefined, { cause: options.signal.reason })); return; }
    let r;
    try { r = asynchronously(thunk); } catch (err) { cb(err); return; }
    if (r === undefined) cb(null); else cb(null, r);
  });
}
function readFile(path, options, callback) {
  callback ||= options;
  validateFunction(callback, 'cb');
  options = getOptions(options, { flag: 'r' });
  if (!isUserFd(path)) path = getValidatedPath(path);
  stringToFlags(options.flag || 'r');
  readWholeLater('FSREQCALLBACK', path, options, (err, data) => { if (err) callback(err); else callback(null, data); });
}
function fileData(data, options) {
  if (!ArrayBuffer.isView(data)) {
    if (typeof data !== 'string') throw new ERR_INVALID_ARG_TYPE('data', ['string', 'Buffer', 'TypedArray', 'DataView'], data);
    data = Buffer.from(data, options.encoding || 'utf8');
  }
  return data;
}
function writeWhole(target, data, options) {
  const user = isUserFd(target);
  const fd = user ? target : check(sys.open(target, stringToFlags(options.flag || 'w') | C_CLOEXEC, options.mode), 'open', str(target));
  try {
    check(writeFully(fd, data, 0, data.byteLength, -1), 'write');
    if (options.flush) { if (options.sync) fs.fsyncSync(fd); else check(sys.fdop(4, fd, 0, 0), 'fsync'); }
  } finally { if (!user) sys.close(fd); }
}
function writeOptions(options, flag) {
  const givenMode = options?.mode;
  options = getOptions(options, { encoding: 'utf8', mode: 0o666, flag, flush: false });
  const flush = options.flush ?? false;
  validateBoolean(flush, 'options.flush');
  return { ...options, flush, flag: options.flag || flag, mode: parseFileMode(options.mode, 'mode', 0o666), givenMode };
}
const writeFileThunk = (path, data, options) => redirect('writeFile', [path, data, { flag: options.flag, mode: options.givenMode, flush: options.flush }], whenAllowed(path, options.flag, () => writeWhole(path, data, options)));
function writeFileSync(path, data, options) {
  options = writeOptions(options, 'w');
  data = fileData(data, options);
  if (!isUserFd(path)) path = getValidatedPath(path);
  writeFileThunk(path, data, { ...options, sync: true })();
}
function writeFile(path, data, options, callback) {
  callback ||= options;
  validateFunction(callback, 'cb');
  options = writeOptions(options, 'w');
  data = fileData(data, options);
  if (!isUserFd(path)) path = getValidatedPath(path);
  // what is written is the data as it is now
  data = Uint8Array.prototype.slice.call(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  const thunk = writeFileThunk(path, data, options);
  if (!thunk.async && !isUserFd(path) && isFifo(path)) writeToFifo(path, data, options, callback);
  else if (options.flush && !thunk.async) writeAndFlush(path, data, options, callback); else abortable(options, callback, thunk);
}
/** Opening waits for a reader, without the event loop doing so. */
function writeToFifo(path, data, options, callback) {
  whenAllowed(path, options.flag, () => {})();
  loop.queuePending(openLater, path, stringToFlags(options.flag), options.mode, (fd) => abortable(options, (err) => {
    if (fd >= 0) sys.close(fd);
    callback(err);
  }, () => { check(fd, 'open', str(path)); writeWhole(fd, data, options); }));
}
/** Like Node, flushes with fs.fsync() itself, which a program may have replaced. */
function writeAndFlush(path, data, options, callback) {
  const user = isUserFd(path);
  const write = (fd) => abortable(options, (err) => {
    const end = (e) => { if (user) callback(e || null); else fs.close(fd, (e2) => callback(e || e2 || null)); };
    if (err) end(err); else fs.fsync(fd, end);
  }, () => writeWhole(fd, data, { flush: false }));
  if (user) write(path); else fs.open(path, options.flag, options.mode, (err, fd) => { if (err) callback(err); else write(fd); });
}
function appendFile(path, data, options, callback) {
  callback = maybeCallback(callback || options);
  options = U.copyObject(getOptions(options, { encoding: 'utf8', mode: 0o666, flag: 'a' }));
  if (!options.flag || isUserFd(path)) options.flag = 'a';
  writeFile(path, data, options, callback);
}
function appendFileSync(path, data, options) {
  options = U.copyObject(getOptions(options, { encoding: 'utf8', mode: 0o666, flag: 'a' }));
  if (!options.flag || isUserFd(path)) options.flag = 'a';
  writeFileSync(path, data, options);
}

// ---- the module

let existsWarned = false;
function warnOfExists() {
  if (existsWarned) return;
  existsWarned = true;
  process.emitWarning('Passing invalid argument types to fs.existsSync is deprecated', 'DeprecationWarning', 'DEP0187');
}

const exists = (path) => vfs.hooks?.exists(path) ?? (permission.allows('fs.read', path) && sys.pathop(F_ACCESS, path, 0, 0) === 0);
const fs = module.exports = {
  appendFile, appendFileSync, readFile, readFileSync, writeFile, writeFileSync, read, readSync, write, writeSync, readv, readvSync, writev, writevSync,
  existsSync(path) { try { path = getValidatedPath(path); } catch (err) { if (err?.code === 'ERR_INVALID_ARG_TYPE') warnOfExists(); return false; } permission.check('fs.read', path); return exists(path); },
  exists(path, callback) {
    validateFunction(callback, 'cb');
    let ok = true;
    try { path = getValidatedPath(path); } catch { ok = false; }
    if (!ok) { callback(false); return; }
    loop.queueRequest('FSREQCALLBACK', () => callback(exists(path)));
  },
};
Object.defineProperty(fs.exists, Symbol.for('nodejs.util.promisify.custom'), { __proto__: null, value: { exists: (path) => new Promise((resolve) => fs.exists(path, resolve)) }.exists });

/** Runs `op`; the stack of a failure starts at the caller, not in the helpers below. */
function runSync(op, args) {
  if (loop.traceSync) loop.noteSync();
  try { return op(...args)(); } catch (err) {
    if (err.syscall !== undefined) Error.captureStackTrace(err, runSync);
    throw err;
  }
}

/** Adds name and nameSync. `optional` arguments may be left out before the callback. */
function define(name, op, { arity = op.length, length, throwIfNoEntry = false, stats = false } = {}) {
  const syncName = `${name}Sync`;
  fs[name] = { [name](...args) {
    const i = args.findLastIndex((a) => a !== undefined);
    const own = args.slice(0, typeof args[i] === 'function' ? i : arity);
    const thunk = op(...own);
    const cb = maybeCallback(typeof args[i] === 'function' && i > 0 ? args[i] : args[arity] ?? (i < 0 ? undefined : args[i]));
    const quiet = throwIfNoEntry && own[1]?.throwIfNoEntry === false;
    later(thunk, quiet ? (err, st) => { if (err && err.code !== 'ENOENT' && err.code !== 'ENOTDIR') cb(err); else cb(null, st); } : cb, stats ? own[1]?.signal : undefined);
  } }[name];
  fs[syncName] = { [syncName](...args) {
    if (throwIfNoEntry && args[1]?.throwIfNoEntry === false) {
      try { return runSync(op, args); } catch (err) { if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return undefined; throw err; }
    }
    return runSync(op, args);
  } }[syncName];
  Object.defineProperty(fs[name], 'length', { value: length ?? arity + 1, configurable: true });
  Object.defineProperty(fs[syncName], 'length', { value: length ?? arity, configurable: true });
}
for (const n of ['access', 'open', 'close', 'mkdir', 'rmdir', 'unlink', 'rename', 'link', 'symlink', 'readlink', 'chmod', 'fchmod', 'chown', 'lchown', 'fchown', 'ftruncate', 'fsync', 'fdatasync', 'utimes', 'lutimes', 'futimes', 'readdir', 'realpath', 'mkdtemp', 'mkstemp', 'copyFile', 'rm', 'statfs']) define(n, ops[n], { arity: { ftruncate: 2, symlink: 3, copyFile: 3 }[n], length: { ftruncate: 1, statfs: 1 }[n] });
define('stat', ops.stat, { throwIfNoEntry: true, stats: true, length: 1 });
define('lstat', ops.lstat, { throwIfNoEntry: true, stats: true, length: 1 });
define('fstat', ops.fstat, { stats: true, length: 1 });
fs.rename = function rename(oldPath, newPath, callback) { callback = makeCallback(callback); later(ops.rename(oldPath, newPath), callback); };
fs.open = function open(path, flags, mode, callback) {
  path = getValidatedPath(path);
  if (arguments.length < 3) { callback = flags; flags = 'r'; } else if (typeof mode === 'function') { callback = mode; mode = undefined; } else mode = mode == null ? undefined : parseFileMode(mode, 'mode');
  flags = stringToFlags(flags);
  callback = makeCallback(callback);
  openPath('FSREQCALLBACK', path, flags, mode, callback);
};
/** open() for a callback or promise: `done(err, fd)`. */
function openPath(type, path, flags, mode, done) {
  const virtual = redirect('open', [path, flags, mode], null);
  if (virtual !== null) { later(virtual, done); return; }
  const finish = loop.startRequest(type);
  let refused = null;
  try { mayOpen(path, flags); } catch (err) { refused = err; }
  if (refused) finish(() => done(refused));
  else loop.queuePending(openLater, path, flags, mode ?? 0o666, (fd) => finish(() => { if (fd < 0) done(uvException(fd, 'open', str(path))); else done(null, fd); }));
}
fs.close = function close(fd, callback = (err) => { if (err) throw err; }) { fd = getValidatedFd(fd); if (callback !== undefined) callback = makeCallback(callback); later(ops.close(fd), callback); };
fs.truncate = function truncate(path, len, callback) {
  if (typeof len === 'function') { callback = len; len = 0; } else if (len === undefined) len = 0;
  const thunk = ops.truncate(path, len);
  later(thunk, maybeCallback(callback));
};
fs.truncateSync = function truncateSync(path, len) { if (len === undefined) len = 0; ops.truncate(path, len)(); };
// The system's realpath() fails as a whole, not at the part that is missing.
const nativeRealpath = (path, options) => {
  const find = ops.realpath(path, options);
  return () => { try { return find(); } catch (err) { throw err.code === undefined || err.errno === undefined ? err : uvException(err.errno, 'realpath', getValidatedPath(path)); } };
};
fs.realpath.native = function native(path, options, callback) { callback = makeCallback(callback || options); later(nativeRealpath(path, options), callback); };
fs.realpathSync.native = function native(path, options) { return nativeRealpath(path, options)(); };
fs.mkdtempDisposableSync = function mkdtempDisposableSync(prefix, options) {
  const path = fs.mkdtempSync(prefix, options), full = pathModule.resolve(path);
  const remove = () => fs.rmSync(full, { maxRetries: 0, recursive: true, force: true, retryDelay: 100 });
  return { path, remove, [Symbol.dispose]() { remove(); } };
};
const O_SYMLINK = undefined;
fs.lchmod = O_SYMLINK; fs.lchmodSync = O_SYMLINK;

// ---- Dir

class Dir {
  #entries; #path; #i = 0; #closed = false; #pending = 0;
  constructor(path, options, entries) {
    if (path === undefined) throw new (require('internal/errors').codes.ERR_MISSING_ARGS)('handle');
    this.#path = path;
    this.#entries = entries ?? fileSpan('opendir', () => readdirImpl(path, { ...options, withFileTypes: true }));
  }
  get path() { if (!(#path in this)) throw new (require('internal/errors').codes.ERR_INVALID_THIS)('Dir'); return str(this.#path); }
  #open() { const { codes: { ERR_DIR_CLOSED } } = require('internal/errors'); if (this.#closed) throw new ERR_DIR_CLOSED(); }
  read(callback) {
    if (callback === undefined) { try { this.#open(); } catch (e) { return Promise.reject(e); } return new Promise((resolve, reject) => this.read((e, v) => (e ? reject(e) : resolve(v)))); }
    validateFunction(callback, 'callback');
    this.#open();
    this.#pending++;
    loop.queueRequest('FSREQCALLBACK', () => { this.#pending--; callback(null, this.#entries[this.#i++] ?? null); });
    return undefined;
  }
  readSync() {
    this.#open();
    if (this.#pending > 0) throw new (require('internal/errors').codes.ERR_DIR_CONCURRENT_OPERATION)();
    return this.#entries[this.#i++] ?? null;
  }
  close(callback) {
    if (callback === undefined) { try { this.#open(); } catch (e) { return Promise.reject(e); } return new Promise((resolve) => this.close(resolve)).then(() => undefined); }
    validateFunction(callback, 'callback');
    if (this.#closed) { process.nextTick(callback, new (require('internal/errors').codes.ERR_DIR_CLOSED)()); return undefined; }
    this.#closed = true;
    loop.queueRequest('FSREQCALLBACK', () => callback(null));
    return undefined;
  }
  closeSync() {
    this.#open();
    if (this.#pending > 0) throw new (require('internal/errors').codes.ERR_DIR_CONCURRENT_OPERATION)();
    this.#closed = true;
  }
  async* entries() { try { for (let e; (e = await this.read()) !== null;) yield e; } finally { if (!this.#closed) await this.close(); } }
  [Symbol.dispose]() { if (!this.#closed) this.closeSync(); }
  async [Symbol.asyncDispose]() { if (!this.#closed) await this.close(); }
}
Object.defineProperty(Dir.prototype, Symbol.asyncIterator, { __proto__: null, value: Dir.prototype.entries, enumerable: false, writable: true, configurable: true });
function opendirArgs(path, options) {
  path = getValidatedPath(path);
  options = getOptions(options, { encoding: 'utf8' });
  options = { bufferSize: 32, ...options };
  validateInteger(options.bufferSize, 'options.bufferSize', 1, 4294967295);
  return redirect('opendir', [path, options], () => { try { return new Dir(path, options); } catch (err) { if (err.syscall === 'scandir') throw uvException(err.errno, 'opendir', str(path)); throw err; } });
}
fs.opendir = function opendir(path, options, callback) { callback = typeof options === 'function' ? options : callback; validateFunction(callback, 'callback'); later(opendirArgs(path, typeof options === 'function' ? undefined : options), callback); };
fs.opendirSync = function opendirSync(path, options) { return opendirArgs(path, options)(); };

// ---- cp

function cpOptions(options) {
  if (options === undefined) return { dereference: false, errorOnExist: false, filter: undefined, force: true, preserveTimestamps: false, recursive: false, verbatimSymlinks: false, mode: 0 };
  validateObject(options, 'options');
  options = { dereference: false, errorOnExist: false, filter: undefined, force: true, preserveTimestamps: false, recursive: false, verbatimSymlinks: false, mode: 0, ...options };
  for (const k of ['dereference', 'errorOnExist', 'force', 'preserveTimestamps', 'recursive', 'verbatimSymlinks']) validateBoolean(options[k], `options.${k}`);
  options.mode = options.mode == null ? 0 : parseMode(options.mode, 0, 7);
  if (options.dereference === true && options.verbatimSymlinks === true) throw new (require('internal/errors').codes.ERR_INCOMPATIBLE_OPTION_PAIR)('dereference', 'verbatimSymlinks');
  if (options.filter !== undefined) validateFunction(options.filter, 'options.filter');
  return options;
}
const cpError = (Ctor, message, path, errno, code) => new Ctor({ message, path, syscall: 'cp', errno, code });
/** Directories by identity, for telling whether a copy would land inside its source. */
const sameFile = (a, b) => a.ino === b.ino && a.dev === b.dev;
function checkParents(src, s, dest) {
  const from = pathModule.dirname(pathModule.resolve(src));
  for (let dir = pathModule.dirname(pathModule.resolve(dest)); dir !== from && dir !== '/'; dir = pathModule.dirname(dir)) {
    let st;
    try { st = ops.stat(dir)(); } catch (err) { if (err.code === 'ENOENT') return; throw err; }
    if (sameFile(s, st)) throw cpError(ERR_FS_CP_EINVAL, `cannot copy ${src} to a subdirectory of self ${dest}`, dest, 22, 'EINVAL');
  }
}
const kStep = Symbol('a request of its own');
/** The steps of a copy. It yields [src, dest] to have them filtered, and kStep where other work may go on. */
function* cpSteps(src, dest, o, nested = false) {
  if (!nested) { permission.check('fs.read', src); permission.check('fs.write', dest); }
  if (o.filter && !(yield [src, dest])) return;
  const stat = o.dereference ? ops.stat : ops.lstat;
  const s = stat(src)();
  let d = null;
  try { d = stat(dest)(); } catch (err) { if (err.code !== 'ENOENT') throw err; }
  if (d) {
    if (sameFile(d, s)) throw cpError(ERR_FS_CP_EINVAL, 'src and dest cannot be the same', dest, 22, 'EINVAL');
    if (nested && o.dereference && s.isDirectory() !== d.isDirectory() && ops.lstat(src)().isSymbolicLink()) {
      // the directory a link leads to is made right away, which is what fails; a file it leads to replaces a directory
      if (s.isDirectory()) throw uvException(-17, 'mkdir', dest);
      if (o.force) { ops.rm(dest, { recursive: true, force: true })(); d = null; } else if (o.errorOnExist) throw cpError(ERR_FS_CP_EEXIST, `${dest} already exists`, dest, 17, 'EEXIST'); else return;
    }
  }
  if (d) {
    if (s.isDirectory() && !d.isDirectory()) throw cpError(ERR_FS_CP_DIR_TO_NON_DIR, `cannot overwrite non-directory ${dest} with directory ${src}`, dest, 21, 'EISDIR');
    if (!s.isDirectory() && d.isDirectory()) throw cpError(ERR_FS_CP_NON_DIR_TO_DIR, `cannot overwrite directory ${dest} with non-directory ${src}`, dest, 20, 'ENOTDIR');
  }
  const inside = (a, b) => { const x = pathModule.resolve(a).split('/').filter(Boolean), y = pathModule.resolve(b).split('/').filter(Boolean); return x.every((p, i) => y[i] === p); };
  if (s.isDirectory() && inside(src, dest)) throw cpError(ERR_FS_CP_EINVAL, `cannot copy ${src} to a subdirectory of self ${dest}`, dest, 22, 'EINVAL');
  if (!nested) checkParents(src, s, dest);
  if (s.isDirectory() && !o.recursive) throw new ERR_FS_EISDIR({ message: `Recursive option not enabled, cannot copy a directory: ${src}`, path: src, syscall: 'cp', errno: 22, code: 'EINVAL' });
  ops.mkdir(pathModule.dirname(dest), { recursive: true })();
  if (s.isDirectory()) {
    if (d && o.errorOnExist && !o.force) throw cpError(ERR_FS_CP_EEXIST, `${dest} already exists`, dest, 17, 'EEXIST');
    yield kStep;
    if (!d) ops.mkdir(dest)();
    for (const name of ops.readdir(src)()) yield* cpSteps(pathModule.join(src, name), pathModule.join(dest, name), o, true);
    if (o.preserveTimestamps) { const now = ops.stat(src)(); ops.utimes(dest, now.atimeMs / 1000, now.mtimeMs / 1000)(); }
    if (!d) ops.chmod(dest, s.mode & 0o7777)();
  } else if (s.isFile() || s.isCharacterDevice() || s.isBlockDevice()) {
    if (d) {
      if (o.force) { try { ops.unlink(dest)(); } catch { /* the copy will tell */ } }
      else if (o.errorOnExist) throw cpError(ERR_FS_CP_EEXIST, `${dest} already exists`, dest, 17, 'EEXIST');
      else return;
    }
    ops.copyFile(src, dest, o.mode)();
    if (o.preserveTimestamps) ops.utimes(dest, s.atimeMs / 1000, s.mtimeMs / 1000)();
  } else if (s.isSymbolicLink()) {
    let target = ops.readlink(src)();
    if (!o.verbatimSymlinks && !pathModule.isAbsolute(target)) target = pathModule.resolve(pathModule.dirname(src), target);
    if (d) {
      if (!d.isSymbolicLink()) ops.symlink(target, dest)(); // which fails
      let to = ops.readlink(dest)();
      if (!pathModule.isAbsolute(to)) to = pathModule.resolve(pathModule.dirname(dest), to);
      const isDirectory = (p) => { try { return ops.stat(p)().isDirectory(); } catch { return false; } };
      if (isDirectory(src) && inside(target, to)) throw cpError(ERR_FS_CP_EINVAL, `cannot copy ${target} to a subdirectory of self ${to}`, dest, 22, 'EINVAL');
      if (isDirectory(dest) && inside(to, target)) throw cpError(ERR_FS_CP_SYMLINK_TO_SUBDIRECTORY, `cannot overwrite ${to} with ${target}`, dest, 22, 'EINVAL');
      ops.unlink(dest)();
    }
    ops.symlink(target, dest)();
  } else if (nested && o.skipSpecial) return;
  else if (s.isSocket()) throw cpError(ERR_FS_CP_SOCKET, `cannot copy a socket file: ${dest}`, dest, 22, 'EINVAL');
  else if (s.isFIFO()) throw cpError(ERR_FS_CP_FIFO_PIPE, `cannot copy a FIFO pipe: ${dest}`, dest, 22, 'EINVAL');
  else throw cpError(ERR_FS_CP_UNKNOWN, `cannot copy an unknown file type: ${dest}`, dest, 22, 'EINVAL');
}
function cpSync(src, dest, options) {
  options = cpOptions(options);
  src = str(getValidatedPath(src, 'src')); dest = str(getValidatedPath(dest, 'dest'));
  // without a filter the tree is copied in one go, which passes over sockets and the like
  const it = cpSteps(src, dest, { ...options, skipSpecial: options.filter === undefined });
  for (let r = it.next(); !r.done;) {
    if (r.value === kStep) { r = it.next(); continue; }
    const ok = options.filter(...r.value);
    if (typeof ok === 'object' && ok !== null && typeof ok.then === 'function') throw new (require('internal/errors').codes.ERR_INVALID_RETURN_VALUE)('boolean', 'filter', ok);
    r = it.next(ok);
  }
}
async function cpAsync(src, dest, options) { const it = cpSteps(src, dest, options); for (let r = it.next(); !r.done;) r = it.next(await (r.value === kStep ? new Promise((resolve) => later(() => undefined, resolve)) : options.filter(...r.value))); }
fs.cp = function cp(src, dest, options, callback) {
  if (typeof options === 'function') { callback = options; options = undefined; }
  callback = makeCallback(callback);
  options = cpOptions(options);
  src = str(getValidatedPath(src, 'src')); dest = str(getValidatedPath(dest, 'dest'));
  loop.queueRequest('FSREQCALLBACK', () => cpAsync(src, dest, options).then(() => process.nextTick(callback, null), (err) => process.nextTick(callback, err)));
};
fs.cpSync = cpSync;

// ---- watching

const statWatchers = new Map();
fs.watchFile = function watchFile(filename, options, listener) {
  filename = pathModule.resolve(str(getValidatedPath(filename)));
  if (options === null || typeof options !== 'object') { listener = options; options = null; }
  options = { interval: 5007, persistent: true, ...options };
  validateFunction(listener, 'listener');
  const mounted = vfs.hooks?.find(filename);
  if (mounted) return mounted.watchFile(filename, options, listener);
  let w = statWatchers.get(filename);
  if (w === undefined) {
    w = new (require('internal/fs/watchers').StatWatcher)(options.bigint);
    w._begin(filename, options.persistent, options.interval);
    statWatchers.set(filename, w);
  } else w._addRef();
  w.addListener('change', listener);
  return w;
};
fs.unwatchFile = function unwatchFile(filename, listener) {
  filename = pathModule.resolve(str(getValidatedPath(filename)));
  const mounted = vfs.hooks?.find(filename);
  if (mounted) { mounted.unwatchFile(filename, listener); return; }
  const w = statWatchers.get(filename);
  if (w === undefined) return;
  if (typeof listener === 'function') {
    const before = w.listenerCount('change');
    w.removeListener('change', listener);
    if (w.listenerCount('change') < before) w._dropRef();
  } else { w.removeAllListeners('change'); w._dropRefs(); }
  if (w.listenerCount('change') === 0) { w.stop(); statWatchers.delete(filename); }
};
const watchable = (mounted, path) => { if (!mounted.existsSync(path)) throw uvException(-2, 'watch', path); };
fs.watch = function watch(filename, options, listener) {
  if (typeof options === 'function') { listener = options; options = undefined; }
  options = getOptions(options);
  filename = str(getValidatedPath(filename));
  const mounted = vfs.hooks?.find(filename);
  if (mounted) { watchable(mounted, filename); return mounted.watch(filename, options, listener); }
  return require('internal/fs/watchers').watch(filename, options, listener);
};
fs.glob = function glob(pattern, options, callback) {
  if (typeof options === 'function') { callback = options; options = undefined; }
  callback = makeCallback(callback);
  Array.fromAsync(require('internal/glob').glob(pattern, options)).then((found) => callback(null, found), callback);
};
fs.globSync = function globSync(pattern, options) { return require('internal/glob').globSync(pattern, options); };

function blobThunk(path, options = {}) {
  validateObject(options, 'options');
  const { type = '' } = options;
  validateString(type, 'options.type');
  path = getValidatedPath(path);
  const mounted = vfs.hooks?.find(str(path));
  if (!mounted) permission.check('fs.read', path);
  return () => { if (!mounted) return require('internal/blob').blobFromFile(path, type); fs.statSync(path); return mounted.openAsBlob(str(path), { type }); };
}
fs.openAsBlob = function openAsBlob(path, options = undefined) { const open = blobThunk(path, options); try { return Promise.resolve(open()); } catch (err) { return Promise.reject(err); } };
fs.openAsBlobSync = function openAsBlobSync(path, options = undefined) { return blobThunk(path, options)(); };
Object.assign(fs, { Dirent, Stats, Dir });
fs.Stats = deprecate(Stats, 'fs.Stats constructor is deprecated.', 'DEP0180');
fs._toUnixTimestamp = toUnixTimestamp;
for (const n of ['ReadStream', 'WriteStream']) {
  for (const alias of [n, `File${n}`]) Object.defineProperty(fs, alias, { __proto__: null, configurable: true, enumerable: true, get() { return require('internal/fs_streams')[n]; }, set(v) { Object.defineProperty(fs, alias, { value: v, writable: true, configurable: true, enumerable: true }); } });
}
fs.createReadStream = function createReadStream(path, options) { return new fs.ReadStream(path, options); };
fs.createWriteStream = function createWriteStream(path, options) { return new fs.WriteStream(path, options); };
for (const k of ['F_OK', 'R_OK', 'W_OK', 'X_OK']) void k;
Object.defineProperty(fs, 'constants', { __proto__: null, configurable: false, enumerable: true, value: Object.freeze({ __proto__: null, ...C }) });
defineLazyGetter(fs, 'promises', () => require('fs/promises'), 'get');
defineLazyGetter(fs, 'Utf8Stream', () => require('internal/streams/fast-utf8-stream'));
fs.promises_ = undefined; delete fs.promises_;
Object.defineProperty(module.exports, '_internals', { __proto__: null, enumerable: false, value: { ops, readLater, openPath, readWholeLater, redirect, watchable, writeFileThunk, writeOptions, fileData, readBytes, writeArgs, writeThunk, readvImpl, writevImpl, vecPos, opendirArgs, cpOptions, cpAsync, abortable, isUserFd, str } });
fs.rmSync = function rmSync(path, options) {
  // a failure is reported for the path given, wherever in the tree it happened
  try { ops.rm(path, options)(); } catch (err) { throw err.syscall === 'rm' && err.errno < 0 && err.path !== undefined ? uvException(err.errno, 'rm', str(getValidatedPath(path))) : err; }
};
void kIoMaxLength; void run; void DirentFromStats; void ERR_OUT_OF_RANGE; void validateInt32; void validateStringArray; void validateOneOf; void validateAbortSignal; void emitExperimentalWarning;
