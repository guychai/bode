'use strict';
const pathModule = { ...require('path') }; // (a copy: what a program replaces there is not ours)
const C = require('internal/constants').fs;
const U = require('internal/fs_utils');
const { codes: { ERR_ACCESS_DENIED, ERR_FS_FILE_TOO_LARGE, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_OUT_OF_RANGE, ERR_FS_CP_DIR_TO_NON_DIR, ERR_FS_CP_EEXIST, ERR_FS_CP_EINVAL, ERR_FS_CP_FIFO_PIPE, ERR_FS_CP_NON_DIR_TO_DIR, ERR_FS_CP_SOCKET, ERR_FS_CP_SYMLINK_TO_SUBDIRECTORY, ERR_FS_EISDIR, ERR_FS_CP_UNKNOWN },
  AbortError, check, uvException, lateException, late, hideStackFrames } = require('internal/errors');
const { validateBoolean, validateBuffer, validateEncoding, validateFunction, validateInteger, validateInt32, validateObject, validateString, validateStringArray, validateOneOf, validateAbortSignal, parseFileMode, kValidateObjectAllowNullable } = require('internal/validators');
const { deprecate, defineLazyGetter, reserve, customPromisifyArgs, emitExperimentalWarning, randomBelow, kRealpathCache } = require('internal/util');
const loop = require('internal/loop');
const vfs = require('internal/vfs/state');
const { steady, textOfBytes, latin1OfBytes, copyBytes, bytesOfText, joinBytes, getValidatedPath, getValidatedFd, getNativeFd, getNativeMode, getOptions, stringToFlags, makeStats, Dirent, DirentFromStats, fromDType, toUnixTimestamp, splitTime, Stats, S_IFMT } = U;
const permission = require('internal/process/permission');
const { tracing, asynchronously } = require('internal/trace_events');
const { once, several, within, start, submit, request, requestSteps, drive, perform } = require('internal/pool');
const { toPathIfFileURL } = require('internal/url');
const unmanaged = require('internal/fs/unmanaged'), { kManaged } = unmanaged;

const kIoMaxLength = 2 ** 31 - 1;
const isFd = (path) => typeof path === 'number' && path === (path | 0);
const isUserFd = (path) => typeof path === 'number' && path === (path >>> 0);
const str = (path) => (typeof path === 'string' ? path : textOfBytes(path));
// Names of files are bytes, and not all of them are UTF-8. What a name of that kind is part of stays a Buffer on its way to the system, and is text for messages.
const isOdd = (text) => text.includes('\ufffd');
const exact = (path) => { const text = str(path); return typeof path !== 'string' && isOdd(text) ? copyBytes(path) : text; };
const slash = new Uint8Array([47]);
/** `name` in the directory `dir`. */
const below = (dir, name) => (typeof dir === 'string' && typeof name === 'string' ? pathModule.join(dir, name) : joinBytes(dir, slash, name));

// ---- running operations
//
// Every operation is a function returning a thunk: arguments are checked when it is called, the system calls happen when the
// thunk runs. The sync form runs it at once. For the callback and promise forms the thread pool does the system calls, see
// `once` and `several` in internal/pool; a thunk without what that takes is run in the loop's poll phase. While virtual file systems are
// mounted (node:vfs), `redirect` may put another thunk in its place; see lib/internal/vfs/mount.js.

/** The stack of a failed system call begins where `atCaller` or `run` is used, not in the helpers below. */
const atCaller = (err) => { if (err !== null && typeof err === 'object' && err.syscall) Error.captureStackTrace(err, atCaller); return err; };
const run = (thunk) => {
  try { return thunk(); } catch (err) { if (err !== null && typeof err === 'object' && err.syscall) Error.captureStackTrace(err, run); throw err; }
};
const aborted = (signal) => new AbortError(undefined, { cause: signal.reason });
/** Calls back at once if the signal has been given. */
function calledOff(signal, cb) {
  if (!signal?.aborted) return false;
  cb(aborted(signal));
  return true;
}
/** `cb`, or an abort if that comes first. */
function unlessAborted(signal, cb) {
  if (!signal) return cb;
  let over = false;
  const stop = () => { over = true; cb(aborted(signal)); };
  signal.addEventListener('abort', stop, { __proto__: null, once: true, [require('internal/event_target').kResistStop]: true });
  return (...args) => { signal.removeEventListener('abort', stop); if (!over) cb(...args); };
}
function later(thunk, cb, signal) {
  if (thunk.async) {
    const run = async () => { if (signal?.aborted) throw aborted(signal); return thunk.async(); };
    run().then((value) => process.nextTick(cb, null, ...(value === undefined ? [] : [value])), (err) => process.nextTick(cb, err));
    return;
  }
  start('FSREQCALLBACK', thunk, (err, value) => {
    if (signal?.aborted) err = aborted(signal);
    if (err !== undefined) cb(err); else if (value === undefined) cb(null); else cb(null, value);
  });
}
// What could wait for another process is watched for by the loop: a few of them would take all threads.

const O_NONBLOCK = 0o4000, ENXIO = -6, kRetryAfter = 5;
/** What the native functions for whole files give for something that may have to wait. */
const kWaits = -1000;
const isFifo = (path) => { const st = sys.stat(0, path); return typeof st !== 'number' && (st[1] & S_IFMT) === C.S_IFIFO; };
/** The opens that wait for a reader. */
const fifoWriters = new Set();
/** Opens a path, waiting for the other end of a FIFO that is opened for writing: `done(fd or errno)`, from the event loop. */
function openLater(path, flags, mode, done) {
  submit([sys.openPlain, path, flags | C_CLOEXEC, mode], (fd) => { if (fd === kWaits) openFifo(path, flags, mode, done); else done(fd); });
}
function openFifo(path, flags, mode, done) {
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
  const wrap = loop.beginRequest(type);
  const go = () => submit([sys.read, a.fd, a.buffer, a.offset, a.length, a.position], (n) => loop.endRequest(wrap, done, n));
  if (a.position === -1) loop.whenReadable(a.fd, go); else go();
}
const makeCallback = (cb) => { validateFunction(cb, 'cb'); return (...args) => Reflect.apply(cb, undefined, args); };
const maybeCallback = (cb) => { validateFunction(cb, 'cb'); return cb; };

const encodeOut = (buffer, encoding) => (encoding === 'buffer' ? Buffer.from(buffer) : Buffer.from(buffer).toString(encoding || 'utf8'));
const encodeText = (text, encoding) => (!encoding || encoding === 'utf8' || encoding === 'utf-8' ? str(text) : encoding === 'buffer' ? Buffer.from(text) : Buffer.from(text).toString(encoding));

const ENOENT = -2, ENOTDIR = -20, EINVAL = -22;
const ops = {
  access(path, mode) {
    path = getValidatedPath(path);
    mode = getNativeMode(mode, C.F_OK);
    return once((r) => { check(r, 'access', str(path)); }, sys.pathop, F_ACCESS, path, mode, 0);
  },
  open(path, flags, mode, by = undefined) {
    flags = stringToFlags(flags);
    mode = parseFileMode(mode, 'mode', 0o666);
    path = getValidatedPath(path);
    return once((r) => { check(r, 'open', str(path)); return by === kManaged ? r : unmanaged.opened(r); }, sys.open, path, flags | C_CLOEXEC, mode);
  },
  close(fd, by = undefined) { fd = getNativeFd(fd); if (by !== kManaged) unmanaged.closing(fd); return once((r) => { check(r, 'close'); }, sys.close, fd); },
  // `quiet`: nothing for a missing file, instead of an error that somebody would have to make and to catch
  stat(path, options, quiet = false) {
    path = getValidatedPath(path);
    const bigint = options?.bigint === true;
    return once((r) => (quiet && (r === ENOENT || r === ENOTDIR) ? undefined : makeStats(check(r, 'stat', str(path)), bigint)), sys.stat, 0, path);
  },
  lstat(path, options, quiet = false) {
    path = getValidatedPath(path);
    const bigint = options?.bigint === true;
    return once((r) => (quiet && r === ENOENT ? undefined : makeStats(check(r, 'lstat', str(path)), bigint)), sys.stat, 1, path);
  },
  fstat(fd, options) { fd = getNativeFd(fd); const bigint = options?.bigint === true; return once((r) => makeStats(check(r, 'fstat'), bigint), sys.stat, 2, fd); },
  /** `named`: how messages call the mode in the options; null is no mode there if they do not say "options". */
  mkdir(path, options, named = 'options.mode') {
    let mode = 0o777, recursive = false;
    if (typeof options === 'number' || typeof options === 'string') mode = parseFileMode(options, 'mode');
    else if (options) {
      if (options.recursive !== undefined) { recursive = options.recursive; validateBoolean(recursive, 'options.recursive'); }
      if (options.mode !== undefined && (options.mode !== null || named !== 'mode')) mode = parseFileMode(options.mode, named);
    }
    path = U.afterCallback(getValidatedPath, path);
    return recursive ? several(() => mkdirp(exact(path), mode)) : once((r) => { check(r, 'mkdir', str(path)); }, sys.pathop, 0, path, mode, 0);
  },
  rmdir(path, options) {
    path = getValidatedPath(path);
    if (options?.recursive !== undefined) throw new ERR_INVALID_ARG_VALUE('options.recursive', options.recursive, 'is no longer supported');
    if (options !== undefined) validateObject(options, 'options');
    return once((r) => { check(r, 'rmdir', str(path)); }, sys.pathop, 1, path, 0, 0);
  },
  unlink(path) { path = getValidatedPath(path); return once((r) => { check(r, 'unlink', str(path)); }, sys.pathop, 2, path, 0, 0); },
  rename(oldPath, newPath) { oldPath = getValidatedPath(oldPath, 'oldPath'); newPath = getValidatedPath(newPath, 'newPath'); return once((r) => { check(r, 'rename', str(oldPath), str(newPath)); }, sys.path2, 10, oldPath, newPath); },
  link(a, b) { a = getValidatedPath(a, 'existingPath'); b = getValidatedPath(b, 'newPath'); return once((r) => { check(r, 'link', str(a), str(b)); }, sys.path2, 11, a, b); },
  symlink(target, path, type) {
    U.validateSymlinkType(type);
    target = getValidatedPath(target, 'target'); path = getValidatedPath(path);
    return once((r) => { check(r, 'symlink', str(target), str(path)); }, sys.path2, 12, target, path);
  },
  readlink(path, options) { options = getOptions(options); path = getValidatedPath(path); return once((r) => encodeOut(check(r, 'readlink', str(path)), options.encoding), sys.readlink, path); },
  chmod(path, mode) { path = getValidatedPath(path); mode = parseFileMode(mode, 'mode'); return once((r) => { check(r, 'chmod', str(path)); }, sys.pathop, 4, path, mode, 0); },
  fchmod(fd, mode) { mode = parseFileMode(mode, 'mode'); fd = getNativeFd(fd); return once((r) => { check(r, 'fchmod'); }, sys.fdop, 1, fd, mode, 0); },
  chown(path, uid, gid) { path = getValidatedPath(path); ids(uid, gid); return once((r) => { check(r, 'chown', str(path)); }, sys.pathop, 5, path, uid, gid); },
  lchown(path, uid, gid) { path = getValidatedPath(path); ids(uid, gid); return once((r) => { check(r, 'lchown', str(path)); }, sys.pathop, 6, path, uid, gid); },
  fchown(fd, uid, gid) { ids(uid, gid); fd = getNativeFd(fd); return once((r) => { check(r, 'fchown'); }, sys.fdop, 2, fd, uid, gid); },
  ftruncate(fd, len = 0) { validateInteger(len, 'len'); fd = getNativeFd(fd); len = Math.max(0, len); return once((r) => { check(r, 'ftruncate'); }, sys.fdop, 3, fd, len, 0); },
  fsync(fd) { fd = getNativeFd(fd); return once((r) => { check(r, 'fsync'); }, sys.fdop, 4, fd, 0, 0); },
  fdatasync(fd) { fd = getNativeFd(fd); return once((r) => { check(r, 'fdatasync'); }, sys.fdop, 5, fd, 0, 0); },
  utimes(path, atime, mtime) { path = getValidatedPath(path); return times(path, atime, mtime, 'utime', false, str(path)); },
  lutimes(path, atime, mtime) { path = getValidatedPath(path); return times(path, atime, mtime, 'lutime', true, str(path)); },
  futimes(fd, atime, mtime) { return times(fd, atime, mtime, 'futime', false); },
  readdir(path, options) {
    options = getOptions(options);
    path = getValidatedPath(path);
    if (options.recursive != null) validateBoolean(options.recursive, 'options.recursive');
    const { encoding, withFileTypes, recursive } = options;
    return several(() => readdirImpl(path, { encoding, withFileTypes, recursive }));
  },
  realpath(path, options) { const known = options?.[kRealpathCache]; options = getOptions(options); path = getValidatedPath(path); return several(function* () { return encodeText(yield* realpathImpl(exact(path), known), options.encoding); }, 'realpath', true); },
  mkdtemp(prefix, options) {
    options = getOptions(options);
    prefix = getValidatedPath(prefix, 'prefix');
    warnOfTemplate(str(prefix));
    return several(function* () { return encodeText((yield* newName(exact(prefix), 'mkdtemp', (name) => [sys.pathop, 0, name, 0o700, 0])).name, options.encoding); }, 'mkdtemp');
  },
  mkstemp(prefix, options) {
    options = getOptions(options);
    const encoding = ArrayBuffer.isView(prefix) ? 'buffer' : options.encoding;
    prefix = getValidatedPath(prefix, 'prefix');
    warnOfTemplate(str(prefix));
    return several(function* () {
      const { name, result } = yield* newName(exact(prefix), 'mkstemp', (n) => [sys.open, n, C.O_RDWR | C.O_CREAT | C.O_EXCL | C_CLOEXEC, 0o600]);
      return { path: encodeText(name, encoding), fd: unmanaged.opened(result) };
    }, 'mkstemp');
  },
  copyFile(src, dest, mode) {
    src = getValidatedPath(src, 'src'); dest = getValidatedPath(dest, 'dest');
    mode = getNativeMode(mode, 0);
    return once((r) => { check(r, 'copyfile', str(src), str(dest)); }, sys.copyFile, src, dest, mode);
  },
  truncate(path, len, sync = false) {
    if (!sync) validateInteger(len, 'len');
    path = getValidatedPath(path);
    return several(function* () {
      const fd = check(yield [sys.open, path, C.O_RDWR | C_CLOEXEC, 0o666], 'open', str(path));
      try { if (sync) validateInteger(len, 'len'); check(yield [sys.fdop, 3, fd, Math.max(0, len), 0], 'ftruncate'); } finally { yield [sys.close, fd]; }
    }, undefined, true);
  },
  rm(path, options, sync = false) {
    path = getValidatedPath(path);
    if (options !== undefined) U.validateRmdirOptions(options, { recursive: false, force: false, retryDelay: 100, maxRetries: 0 });
    if (options?.force !== undefined) validateBoolean(options.force, 'options.force');
    return several(function* () {
      const r = U.validateRmOptions(path, options, false, yield [sys.stat, 1, path]);
      if (r.missing !== undefined) { if (r.options.force && (r.missing === -2 || (sync && r.options.recursive && r.missing === -20))) return; check(r.missing, 'lstat', str(path)); }
      const name = exact(path), text = str(path);
      // `link/` is the directory that the link leads to, which is nothing to remove by that name: what is in it stays
      if (r.isDir && !sync && text.endsWith('/') && !/^\/+$/.test(text)) { const st = yield [sys.stat, 1, typeof name === 'string' ? name.replace(/\/+$/, '') : bytesOfText(latin1OfBytes(name).replace(/\/+$/, ''), true)]; if (typeof st !== 'number' && (st[1] & S_IFMT) === C.S_IFLNK) return; }
      yield* rmTree(name, r.isDir);
    }, undefined, true);
  },
  statfs(path, options) {
    path = getValidatedPath(path);
    const bigint = options?.bigint === true;
    return once((r) => {
      check(r, 'statfs', str(path));
      const v = bigint ? r.map(BigInt) : r;
      return Object.assign(new StatFs(), { type: v[0], bsize: v[1], frsize: v[7] ?? v[1], blocks: v[2], bfree: v[3], bavail: v[4], files: v[5], ffree: v[6] });
    }, sys.statfs, path);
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
const guards = guardsOfOperations();
for (const [name, op] of Object.entries(ops)) {
  const guard = guards[name];
  // asked at each call: a heap that was made without the permission model may go on in a process with it
  ops[name] = (...args) => redirect(name, args, permission.enabled && guard !== undefined ? guardedCall(guard, op, args) : op(...args));
  Object.defineProperties(ops[name], { length: { value: op.length }, name: { value: name } });
}
const readBytes = (fd, buffer, offset, length, position) => redirect('read', [fd, buffer, offset, length, position], once((n) => check(n, 'read'), sys.read, fd, buffer, offset, length, position));
const writeBytes = (fd, buffer, offset, length, position) => redirect('write', [fd, buffer, offset, length, position], once((n) => check(n, 'write'), sys.write, fd, buffer, offset, length, position));

/** Tries names made of a prefix and six random characters until `make` accepts one. */
function* newName(prefix, syscall, make) {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  for (;;) {
    let random = '';
    for (let i = 0; i < 6; i++) random += chars[randomBelow(chars.length)];
    const name = typeof prefix === 'string' ? prefix + random : joinBytes(prefix, random);
    const result = yield make(name);
    if (result !== -17) return { name, result: check(result, syscall, syscall === 'mkdtemp' && late.on ? str(name) : `${prefix}XXXXXX`) };
  }
}

function parseMode(mode, min, max) { validateInteger(mode, 'mode', min, max); return mode; }
function ids(uid, gid) { validateInteger(uid, 'uid', -1, 2 ** 32 - 1); validateInteger(gid, 'gid', -1, 2 ** 32 - 1); }
function times(target, atime, mtime, syscall, nofollow, shown) {
  const [as, an] = splitTime(toUnixTimestamp(atime, shown === undefined ? 'atime' : 'time')), [ms, mn] = splitTime(toUnixTimestamp(mtime, shown === undefined ? 'mtime' : 'time'));
  if (shown === undefined) target = getNativeFd(target);
  return once((r) => { check(r, syscall, shown); }, sys.utimes, target, as, an, ms, mn, nofollow ? 1 : 0);
}
function* mkdirp(path, mode) {
  // (in bytes that are no UTF-8, a character is a byte)
  const odd = typeof path !== 'string', given = (text) => (odd ? bytesOfText(text, true) : text);
  if (odd) path = latin1OfBytes(path);
  const refused = (r) => check(r, 'mkdir', str(given(path)));
  // `a/../b` also makes `a`, so the path is not normalized
  const todo = [path];
  let first, left = path.length + 100;
  // others may make the same directories between two steps, or remove them, but not without end
  while (todo.length > 0) {
    const dir = todo.pop(), r = yield [sys.pathop, 0, given(dir), mode, 0];
    if (r === 0) { first ??= dir; continue; }
    if (r === -2) {
      const up = pathModule.dirname(dir);
      if (up === dir || left-- === 0) refused(r);
      todo.push(dir, up);
      continue;
    }
    if (r !== -17 && r !== -21) refused(r);
    const st = yield [sys.stat, 0, given(dir)];
    if (typeof st === 'number') refused(st); else if ((st[1] & S_IFMT) !== C.S_IFDIR) refused(todo.length > 0 ? -20 : r);
  }
  return first === undefined ? undefined : str(given(first));
}
function* readdirImpl(path, options) {
  const { encoding, withFileTypes, recursive } = options;
  const text = str(path);
  const out = [];
  // the directory of a nested entry is named the way the path or the names are
  const parentOf = (prefix, dir) => (typeof path === 'string' && encoding !== 'buffer' ? pathModule.join(text, typeof prefix === 'string' ? encodeText(prefix, encoding) : encodeOut(prefix, encoding)) : Buffer.from(typeof dir === 'string' ? pathModule.join(text, prefix) : dir));
  const queue = [['', exact(path)]];
  while (queue.length > 0) {
    const [prefix, dir] = queue.shift();
    permission.check('fs.read', str(dir));
    const wide = encoding === 'buffer' || (encoding && !/^utf-?8$/i.test(encoding)), raw = check(yield [sys.readdir, dir, wide], 'scandir', prefix === '' ? text : str(dir));
    let bytes;
    for (let i = 0; i < raw.length; i += 2) {
      let name = typeof raw[i] === 'string' ? raw[i] : encodeOut(raw[i], encoding);
      const nameText = typeof raw[i] === 'string' ? raw[i] : Buffer.from(raw[i]).toString();
      let type = fromDType[raw[i + 1]] ?? C.UV_DIRENT_UNKNOWN, full = nameText;
      if (recursive && isOdd(nameText)) {
        if (wide) full = Buffer.from(raw[i]);
        else {
          bytes ??= check(yield [sys.readdir, dir, true], 'scandir', str(dir));
          full = Buffer.from(bytes.find((b, k) => k % 2 === 0 && Buffer.from(b).toString() === nameText) ?? nameText);
        }
      }
      if (type === C.UV_DIRENT_UNKNOWN && (withFileTypes || recursive)) {
        const st = yield [sys.stat, 1, below(dir, full)];
        if (typeof st !== 'number') type = fromDType[(st[1] & S_IFMT) >> 12] ?? type;
      }
      if (withFileTypes) out.push(new Dirent(name, type, prefix === '' ? path : parentOf(prefix, dir)));
      else if (prefix === '') out.push(name);
      else { name = below(prefix, full); out.push(typeof raw[i] === 'string' ? str(name) : typeof name === 'string' ? encodeText(name, encoding) : encodeOut(name, encoding)); }
      let inside = recursive && type === C.UV_DIRENT_DIR;
      if (recursive && type === C.UV_DIRENT_LINK) { const st = yield [sys.stat, 0, below(dir, full)]; inside = typeof st !== 'number' && (st[1] & S_IFMT) === C.S_IFDIR; }
      if (inside) queue.push([prefix === '' ? full : below(prefix, full), below(dir, full)]);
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
/** The thunk with a check before it. */
function guarded(guard, thunk) {
  if (thunk.finish === undefined && thunk.steps === undefined) return () => { guard(); return thunk(); };
  return several(function* () { guard(); return yield* within(thunk); }, thunk.span, thunk.apart);
}
function guardedCall(guard, op, args) {
  // an object that looks like a URL is asked once: it could name another path when it is asked again
  args = args.map((a) => steady(toPathIfFileURL(a)));
  const thunk = op(...args);
  return guarded(() => guard(...args), thunk);
}
/** What the permission model checks before the operations: name -> function of their arguments. */
function guardsOfOperations() {
  const R = 'fs.read', W = 'fs.write';
  const needs = {
    access: [[R, 0]], stat: [[R, 0]], mkdir: [[W, 0]], rmdir: [[W, 0]], unlink: [[W, 0]], rename: [[R, 0], [W, 0], [W, 1]], link: [[R, 0], [W, 0], [W, 1]], readlink: [[R, 0]],
    chmod: [[W, 0]], chown: [[W, 0]], lchown: [[W, 0]], utimes: [[W, 0]], lutimes: [[W, 0]], copyFile: [[R, 0], [W, 1]], truncate: [[R, 0], [W, 0]], rm: [[W, 0]], statfs: [[R, 0]], realpath: [[R, 0]],
  };
  const all = { __proto__: null };
  const before = (name, guard) => { all[name] = guard; };
  for (const name of Object.keys(needs)) before(name, (...args) => { for (const [scope, i] of needs[name]) permission.check(scope, getValidatedPath(args[i])); });
  before('open', (path, flags) => mayOpen(getValidatedPath(path), stringToFlags(flags)));
  const template = (prefix) => `${str(getValidatedPath(prefix))}XXXXXX`;
  before('mkdtemp', (prefix) => permission.check(W, template(prefix)));
  before('mkstemp', (prefix) => { permission.check(R, template(prefix)); permission.check(W, template(prefix)); }); // opened for both
  before('lstat', (path) => { path = str(getValidatedPath(path)); if (!permission.allows(R, path) && !permission.audit) throw new ERR_ACCESS_DENIED('Access to this API has been restricted', 'FileSystemRead', path); });
  before('symlink', () => { if (!permission.allows('fs') && !permission.audit) throw new ERR_ACCESS_DENIED('fs.symlink API requires full fs.read and fs.write permissions.'); });
  for (const name of ['fsync', 'fdatasync', 'fchmod', 'fchown', 'futimes']) before(name, () => { throw new ERR_ACCESS_DENIED(`${name} API is disabled when Permission Model is enabled.`); });
  return all;
}
/** `known` is a Map whose keys are paths that no link is in, which the loader keeps. */
function* realpathImpl(path, known) {
  // names that are no UTF-8 are walked through with a character for each byte
  const odd = typeof path !== 'string', given = (text) => (odd ? bytesOfText(text, true) : text), shown = (text) => (odd ? str(given(text)) : text);
  let p = odd ? latin1OfBytes(path) : path;
  if (odd) known = undefined;
  if (!pathModule.isAbsolute(p)) { const here = permission.enabled ? permission.resolve('') : pathModule.resolve(); p = `${odd ? latin1OfBytes(bytesOfText(here)) : here}/${p}`; }
  // `..` leads to the parent of where a link before it points to, so it is only applied to what has been resolved
  const partsOf = (path) => path.split('/').filter((part) => part !== '' && part !== '.');
  let current = '', rest = partsOf(p), hops = 0;
  while (rest.length > 0) {
    const part = rest.shift();
    if (part === '..') { current = current.slice(0, Math.max(current.lastIndexOf('/'), 0)); continue; }
    const next = `${current}/${part}`;
    if (known?.has(next)) { current = next; continue; }
    const link = yield [sys.readlink, given(next)];
    if (typeof link === 'number') {
      if (link !== -22) { const st = yield [sys.stat, 1, given(next)]; check(typeof st === 'number' ? st : link, 'lstat', shown(next)); }
      known?.set(next, true);
      current = next;
      continue;
    }
    if (++hops > 100) check(-40, 'realpath', shown(p));
    const bytes = new Uint8Array(link), target = odd ? latin1OfBytes(bytes) : textOfBytes(bytes);
    if (!odd && isOdd(target)) return yield* realpathImpl(bytesOfText(path), known);
    const stat = yield [sys.stat, 0, given(next)];
    check(typeof stat === 'number' ? stat : 0, 'stat', shown(next));
    // pipes and sockets among descriptors have names, but not in the file system
    if ((stat[1] & S_IFMT) === C.S_IFIFO || (stat[1] & S_IFMT) === C.S_IFSOCK) return given(pathModule.resolve(current || '/', target));
    if (target[0] === '/') current = '';
    rest = [...partsOf(target), ...rest];
  }
  return given(current || '/');
}
const kTryAgain = new Set(['EBUSY', 'EMFILE', 'ENFILE', 'ENOTEMPTY', 'EPERM']);
function* rmTree(path, isDir) {
  const r = yield [sys.removeTree, path, isDir ? 1 : 0];
  // it was there when we looked: then someone else has removed it
  if (r === 0 || r[0] === -2) return;
  // the name of the call that failed, as the walk of Node makes them: unlink for files, rmdir for directories, unless they cannot be read
  const where = exact(new Uint8Array(r[1])), st = yield [sys.stat, 1, where];
  let syscall = 'unlink';
  if (typeof st !== 'number' && (st[1] & S_IFMT) === C.S_IFDIR) syscall = r[0] === -13 && (yield [sys.pathop, F_ACCESS, where, C.R_OK, 0]) === -13 ? 'scandir' : 'rmdir';
  check(r[0], syscall, str(where));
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
  return { fd: getNativeFd(fd), buffer, offset, length, position: Number(position) };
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
  if (thunk.async) { later(thunk, (err, n) => callback(err, n || 0, buffer)); return; }
  readLater('FSREQCALLBACK', a, (n) => { if (n < 0) callback(lateException(n, 'read'), 0, buffer); else callback(null, n, buffer); });
}
Object.defineProperty(read, customPromisifyArgs, { __proto__: null, value: ['bytesRead', 'buffer'], enumerable: false });
function readSync(fd, buffer, offsetOrOptions, length, position) { if (loop.traceSync) loop.noteSync(); return readThunk(readArgs(fd, buffer, offsetOrOptions, length, position, undefined, arguments.length))(); }

function writeArgs(fd, buffer, offsetOrOptions, length, position) {
  let offset = offsetOrOptions;
  if (ArrayBuffer.isView(buffer)) {
    if (typeof offset === 'object') { if (offset !== null) validateObject(offset, 'options'); ({ offset = 0, length = buffer.byteLength - offset, position = null } = offsetOrOptions ?? {}); }
    if (position === undefined) position = null;
    if (offset == null) offset = 0; else validateInteger(offset, 'offset', 0);
    if (typeof length !== 'number') length = buffer.byteLength - offset;
    U.validateOffsetLengthWrite(offset, length, buffer.byteLength);
    return { fd: getNativeFd(fd), buffer, offset, length, position: Number.isSafeInteger(position) ? position : -1 };
  }
  if (typeof buffer !== 'string') throw new ERR_INVALID_ARG_TYPE('buffer', ['Buffer', 'TypedArray', 'DataView', 'string'], buffer);
  validateEncoding(buffer, length);
  const bytes = Buffer.from(buffer, Buffer.isEncoding(length) ? length : 'utf8'); // (as Node: one that nobody knows is UTF-8)
  if (offset === undefined) offset = null;
  return { fd: getNativeFd(fd), buffer: bytes, offset: 0, length: bytes.byteLength, position: Number.isSafeInteger(offset) ? offset : -1, text: buffer };
}
const writeThunk = (a) => writeBytes(a.fd, a.buffer, a.offset, a.length, a.position);
function write(fd, buffer, offsetOrOptions, length, position, callback) {
  const args = [...arguments];
  fd = getValidatedFd(fd);
  let i = args.length - 1;
  while (i > 1 && args[i] === undefined) i--;
  const cb = maybeCallback(typeof args[i] === 'function' ? args[i] : callback || position || length || offsetOrOptions);
  const rest = args.slice(2, i);
  if (!ArrayBuffer.isView(buffer) && typeof buffer !== 'string') throw new ERR_INVALID_ARG_TYPE('buffer', ['Buffer', 'TypedArray', 'DataView', 'string'], buffer);
  const a = writeArgs(fd, buffer, ...rest);
  later(writeThunk(a), (err, n) => cb(err, n || 0, buffer));
}
Object.defineProperty(write, customPromisifyArgs, { __proto__: null, value: ['bytesWritten', 'buffer'], enumerable: false });
/** Errors of `writeSync`, unlike those of other functions, have the code behind the name of the call, which shows where they are printed. */
function codeLast(e) { const { code } = e; if (e.syscall === 'write' && delete e.code) e.code = code; return e; }
function writeSync(fd, buffer, offsetOrOptions, length, position) {
  if (loop.traceSync) loop.noteSync();
  const write = writeThunk(writeArgs(fd, buffer, offsetOrOptions, length, position));
  try { return write(); } catch (e) { throw codeLast(e); }
}

/** Reads into several buffers, or writes from them: `all` does it in one call, `one` is the same for a single buffer. */
const vector = (all, one, syscall) => (fd, buffers, position) => {
  if (vfs.hooks === null) return once((n) => check(n, syscall), sys[all], fd, buffers, position);
  return several(function* () {
    let total = 0;
    for (const b of buffers) {
      if (b.byteLength === 0) continue;
      const n = yield* within(one(fd, b, 0, b.byteLength, position < 0 ? -1 : position + total));
      total += n;
      if (n < b.byteLength) break;
    }
    return total;
  });
};
const readvImpl = vector('readv', readBytes, 'read'), writevImpl = vector('writev', writeBytes, 'write');
const vecPos = (p) => (Number.isSafeInteger(p) ? p : -1);
function makeVec(over, args, name) {
  // nothing to write is nothing to do, but nothing to read into is wrong
  const impl = (fd, buffers, position) => (buffers.length > 0 ? over(fd, buffers, position) : () => { if (name === 'readv') throw uvException(-22, 'read'); return 0; });
  const sync = function(fd, buffers, position) { U.validateBufferArray(buffers); if (name === 'writev' && buffers.length === 0) return 0; fd = getNativeFd(fd); return impl(fd, buffers, vecPos(position))(); };
  const async = function(fd, buffers, position, callback) {
    fd = getValidatedFd(fd); U.validateBufferArray(buffers);
    callback = maybeCallback(callback || position);
    if (name === 'readv' && buffers.length === 0) { callback(lateException(-22, 'read'), 0, buffers); return; }
    later(impl(fd, buffers, vecPos(position)), (err, n) => callback(err, n || 0, buffers));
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
/** An error of a native function for whole files, [which of its steps, errno]. */
const failedAt = hideStackFrames(([step, errno], steps, target) => uvException(errno, steps[step], step === 0 ? str(target) : undefined));
function decoded(out, encoding) {
  if (!encoding) return out;
  const text = out.toString(encoding);
  Reflect.apply(transfer, out.buffer, [0]); // nobody has seen the bytes: they need not wait for the collector
  return text;
}
/** What readFile() gives for the result of sys.readFile(). */
function readResult(r, target, options) {
  if (typeof r === 'string') return r;
  if (!Array.isArray(r)) return decoded(Buffer.from(r), options.encoding);
  throw r[0] === 3 ? new ERR_FS_FILE_TOO_LARGE(r[1]) : failedAt(r, ['open', 'fstat', 'read'], target);
}
const readFlags = (options) => stringToFlags(options.flag) | C_CLOEXEC;
const isText = ({ encoding }) => encoding === 'utf8' || encoding === 'utf-8';
/** Reads a file at once. */
function readWhole(target, options) {
  if (!tracing.on && options.buffer === undefined) {
    const r = sys.readFile(target, readFlags(options), isText(options));
    if (r !== kWaits) return readResult(r, target, options);
  }
  return perform(readSteps(target, options));
}
const kPiece = 512 * 1024;
const stopIf = (signal) => { if (signal?.aborted) throw aborted(signal); };
/** The same call by call: for pipes, traces, a buffer that the options give, and a signal that may come in between. */
function* readSteps(target, options) {
  const user = isUserFd(target), { signal } = options;
  const fd = user ? target : check(yield [sys.open, target, readFlags(options), 0o666], 'open', str(target));
  try {
    stopIf(signal);
    const st = check(yield [sys.stat, 2, fd], 'fstat');
    if ((st[1] & S_IFMT) === C.S_IFDIR) check(-21, 'read');
    const size = (st[1] & S_IFMT) === C.S_IFREG ? st[8] : 0;
    if (size > kIoMaxLength) throw new ERR_FS_FILE_TOO_LARGE(size);
    if (options.buffer !== undefined) return yield* readInto(fd, size, options);
    const chunks = [];
    let total = 0;
    let buf = Buffer.allocUnsafeSlow(size > 0 ? size : 65536), at = 0;
    for (;;) {
      if (at === buf.length) { if (size > 0 && total === size) break; chunks.push(buf); buf = Buffer.allocUnsafeSlow(65536); at = 0; }
      stopIf(signal);
      const n = yield [sys.read, fd, buf, at, Math.min(kPiece, buf.length - at), -1];
      if (n === -11) { sys.poll([fd, 1], -1); continue; }
      check(n, 'read');
      if (n === 0) break;
      at += n;
      total += n;
    }
    if (at < buf.length) buf = buf.subarray(0, at);
    return decoded(chunks.length === 0 ? buf : Buffer.concat([...chunks, buf], total), options.encoding);
  } finally { if (!user) yield [sys.close, fd]; }
}
/** Reads a file into the buffer that the options give, which has to be large enough. */
function* readInto(fd, size, options) {
  const { view, name } = U.readFileBuffer(options, size);
  let at = 0;
  for (;;) {
    const full = at === view.byteLength, spare = full ? Buffer.allocUnsafeSlow(1) : view;
    if (size > 0 && at === size) break;
    stopIf(options.signal);
    const n = yield [sys.read, fd, spare, full ? 0 : at, full ? 1 : view.byteLength - at, -1];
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
    if (n < 0 && n !== -11) { done(lateException(n, 'read')); return; }
    if (n > 0) chunks.push(buf.subarray(0, n));
    if (n !== 0) { loop.queuePending(next); return; }
    const out = Buffer.concat(chunks);
    done(null, options.encoding ? out.toString(options.encoding) : out);
  });
  next();
}
const mayWait = (st) => { const kind = st[1] & S_IFMT; return kind === C.S_IFIFO || kind === C.S_IFSOCK || kind === C.S_IFCHR; };
/** readFile() for a callback or promise: `done(err, data)`. */
function readWholeLater(type, target, options, done) {
  const { signal } = options, virtual = redirect('readFile', [target, options], null);
  if (virtual !== null) { later(virtual, done, signal); return; }
  const user = isUserFd(target);
  let wrap = loop.beginRequest(type);
  try {
    stopIf(signal);
    if (permission.enabled && !user) mayOpen(target, readFlags(options));
  } catch (err) { loop.completeRequest(wrap, done, err); return; }
  const end = (err, data) => loop.endRequest(wrap, done, err, data);
  const whenItComes = () => {
    const read = (fd) => {
      if (fd < 0) { end(lateException(fd, 'open', str(target))); return; }
      readStream(fd, options, (err, data) => { if (!user) sys.close(fd); end(err, data); });
    };
    if (user) read(target); else openLater(target, readFlags(options), 0o666, read);
  };
  if (tracing.on || signal !== undefined || options.buffer !== undefined) {
    drive(lookAndRead(target, options), (err, data) => { if (data === kWaits) whenItComes(); else end(err, data); });
    return;
  }
  // a large file takes several requests: to open it, for each piece and to close it
  const step = (call) => submit(call, (r) => {
    if (r === kWaits) { whenItComes(); return; }
    if (Array.isArray(r) && r[0] === 4) { loop.endRequest(wrap, () => { wrap = loop.beginRequest(type); step([sys.readOn, r[1]]); }); return; }
    let data;
    late.on = true;
    try { data = readResult(r, target, options); } catch (err) { end(user || err.syscall !== 'read' || err.errno === -21 ? err : lateException(err.errno, 'read', str(target))); return; } finally { late.on = false; }
    end(undefined, data);
  });
  step([sys.readFile, target, readFlags(options), isText(options), !user]);
}
function* lookAndRead(target, options) {
  const st = yield [sys.stat, isUserFd(target) ? 2 : 0, target];
  return typeof st !== 'number' && mayWait(st) && options.buffer === undefined ? kWaits : yield* readSteps(target, options);
}
sys.hideFrames(readResult);
sys.hideFrames(readWhole);
const kToRead = { __proto__: null, flag: 'r' };
function readFileSync(path, options) {
  options = getOptions(options, kToRead);
  U.validateReadBuffer(options);
  if (isFd(path)) path = getNativeFd(path);
  else {
    if (!isText(options) || options.buffer !== undefined) stringToFlags(options.flag);
    path = getValidatedPath(path);
  }
  if (loop.traceSync) loop.noteSync();
  try { return vfs.hooks === null && !permission.enabled ? readWhole(path, options) : readFileThunk(path, options)(); } catch (err) { throw atCaller(err); }
}
const readFileThunk = (path, options) => redirect('readFile', [path, options], whenAllowed(path, options.flag, () => readWhole(path, options)));
function abortable(options, cb, thunk) {
  if (options.signal?.aborted) process.nextTick(cb, aborted(options.signal)); else later(thunk, cb, options.signal);
}
function readFile(path, options, callback) {
  callback ||= options;
  validateFunction(callback, 'cb');
  options = getOptions(options, { flag: 'r' });
  U.validateReadBuffer(options);
  if (isFd(path)) path = getNativeFd(path);
  else {
    if (calledOff(options.signal, callback)) return;
    stringToFlags(options.flag, 'options.flag');
    path = getValidatedPath(path);
  }
  readWholeLater('FSREQCALLBACK', path, options, (err, data) => { if (err) callback(err); else callback(null, data); });
}
function fileData(data, options) {
  if (!ArrayBuffer.isView(data)) {
    if (typeof data !== 'string') throw new ERR_INVALID_ARG_TYPE('data', ['string', 'Buffer', 'TypedArray', 'DataView'], data);
    data = Buffer.from(data, options.encoding || 'utf8');
  }
  return data;
}
const writeFlags = (options) => stringToFlags(options.flag || 'w') | C_CLOEXEC;
/** Writes a file call by call: into pipes, for traces, for a signal that may come in between, and where fs.fsyncSync() itself has to be called. */
function* writeSteps(target, data, options) {
  const user = isUserFd(target), { signal } = options;
  const fd = user ? target : check(yield [sys.open, target, writeFlags(options), options.mode], 'open', str(target));
  try {
    for (let at = 0; at < data.byteLength;) {
      stopIf(signal);
      const n = yield [sys.write, fd, data, at, Math.min(kPiece, data.byteLength - at), -1];
      if (n === -11) { sys.poll([fd, 4], -1); continue; }
      at += check(n, 'write');
    }
    if (options.flush) { if (options.sync) fs.fsyncSync(fd); else check(yield [sys.fdop, 4, fd, 0, 0], 'fsync'); }
  } finally { if (!user) yield [sys.close, fd]; }
}
/** Writes a file: a thunk. */
function writeWhole(target, data, options) {
  const steps = () => writeSteps(target, data, options);
  if (tracing.on || options.signal !== undefined || (options.flush && options.sync)) return several(steps);
  return once((r) => { if (r === kWaits) perform(steps()); else if (r !== 0) throw failedAt(r, ['open', 'write', 'fsync'], target); },
    sys.writeFile, target, data, writeFlags(options), options.mode, options.flush ? 1 : 0);
}
function writeOptions(options, flag) {
  const givenMode = options?.mode;
  options = getOptions(options, { encoding: 'utf8', mode: 0o666, flag, flush: false });
  const flush = options.flush ?? false;
  validateBoolean(flush, 'options.flush');
  return { encoding: options.encoding, signal: options.signal, flush, flag: options.flag || flag, mode: parseFileMode(options.mode, 'mode', 0o666), givenMode };
}
const writeFileThunk = (path, data, options) => redirect('writeFile', [path, data, { flag: options.flag, mode: options.givenMode, flush: options.flush }], whenAllowed(path, options.flag, writeWhole(path, data, options)));
function writeFileSync(path, data, options) {
  options = writeOptions(options, 'w');
  const text = typeof data === 'string';
  data = fileData(data, options);
  if (!isUserFd(path)) { if (!text || !isText(options)) stringToFlags(options.flag); path = getValidatedPath(path); }
  if (loop.traceSync) loop.noteSync();
  try { run(writeFileThunk(path, data, { ...options, sync: true })); } catch (e) { throw text ? e : codeLast(e); }
}
function writeFile(path, data, options, callback) {
  callback ||= options;
  validateFunction(callback, 'cb');
  options = writeOptions(options, 'w');
  data = fileData(data, options);
  if (calledOff(options.signal, callback)) return;
  if (!isUserFd(path)) { if (options.flush) stringToFlags(options.flag); path = getValidatedPath(path); }
  // without `flush` all of it is one request, which a signal does not stop
  const thunk = writeFileThunk(path, data, options.flush ? options : { ...options, signal: undefined });
  if (options.flush && !thunk.async) writeAndFlush(path, data, options, callback); else writeWholeLater('FSREQCALLBACK', path, data, options, thunk, (err) => { if (err) callback(err); else callback(null); });
}
/** writeFile() for a callback or promise, with the thunk that writeFileThunk() gave: `done(err)`. */
function writeWholeLater(type, target, data, options, thunk, done) {
  const { signal } = options, inOne = typeof target === 'number' && (type === 'FSREQCALLBACK' || data.byteLength <= kPiece); // then it is too late to stop it
  const told = done;
  done = (err) => told(!err && !inOne && signal?.aborted ? aborted(signal) : err);
  if (thunk.task === undefined) { start(type, thunk, done); return; }
  const wrap = loop.beginRequest(type), end = (err) => loop.endRequest(wrap, done, err);
  const over = (r) => { late.on = true; try { thunk.finish(r); } catch (err) { end(err); return; } finally { late.on = false; } end(); };
  submit(thunk.task, (r) => {
    if (r !== kWaits) { over(r); return; }
    // a FIFO: opening waits for a reader, without a thread doing so
    openLater(target, writeFlags(options), options.mode, (fd) => {
      if (fd < 0) end(lateException(fd, 'open', str(target))); else submit([sys.writeFile, fd, data, 0, 0, 0], (r) => submit([sys.close, fd], () => over(r)));
    });
  });
}
/** Like Node, flushes with fs.fsync() itself, which a program may have replaced. */
function writeAndFlush(path, data, options, callback) {
  const user = isUserFd(path);
  const write = (fd) => abortable(options, (err) => {
    const end = (e) => { if (user) callback(e || null); else fs.close(fd, (e2) => callback(e || e2 || null)); };
    if (err) end(err); else fs.fsync(fd, end);
  }, writeWhole(fd, data, { signal: options.signal }));
  if (user) write(path); else fs.open(path, options.flag, options.mode, (err, fd) => { if (err) callback(err); else write(fd); });
}
function appendFile(path, data, options, callback) {
  callback = maybeCallback(callback || options);
  options = U.copyObject(getOptions(options, { encoding: 'utf8', mode: 0o666, flag: 'a' }));
  if (!options.flag || isUserFd(path)) options.flag = 'a';
  fs.writeFile(path, data, options, callback);
}
function appendFileSync(path, data, options) {
  options = U.copyObject(getOptions(options, { encoding: 'utf8', mode: 0o666, flag: 'a' }));
  if (!options.flag || isUserFd(path)) options.flag = 'a';
  fs.writeFileSync(path, data, options);
}

// ---- the module

let existsWarned = false;
function warnOfExists() {
  if (existsWarned) return;
  existsWarned = true;
  process.emitWarning('Passing invalid argument types to fs.existsSync is deprecated', 'DeprecationWarning', 'DEP0187');
}

const exists = (path) => vfs.hooks?.exists(path) ?? sys.pathop(F_ACCESS, path, 0, 0) === 0;
const fs = module.exports;
reserve(fs, 'appendFile appendFileSync access accessSync chown chownSync chmod chmodSync close closeSync copyFile copyFileSync cp cpSync createReadStream createWriteStream exists ' +
  'existsSync fchown fchownSync fchmod fchmodSync fdatasync fdatasyncSync fstat fstatSync fsync fsyncSync ftruncate ftruncateSync futimes futimesSync glob globSync lchown ' +
  'lchownSync lchmod lchmodSync link linkSync lstat lstatSync lutimes lutimesSync mkdir mkdirSync mkdtemp mkdtempSync mkdtempDisposableSync mkstemp mkstempSync open openSync ' +
  'openAsBlob openAsBlobSync readdir readdirSync read readSync readv readvSync readFile readFileSync readlink readlinkSync realpath realpathSync rename renameSync rm rmSync ' +
  'rmdir rmdirSync stat statfs statSync statfsSync symlink symlinkSync truncate truncateSync unwatchFile unlink unlinkSync utimes utimesSync watch watchFile writeFile ' +
  'writeFileSync write writeSync writev writevSync Dirent Stats ReadStream WriteStream FileReadStream FileWriteStream Utf8Stream _toUnixTimestamp Dir opendir opendirSync ' +
  'constants promises');
Object.assign(fs, {
  appendFile, appendFileSync, readFile, readFileSync, writeFile, writeFileSync, read, readSync, write, writeSync, readv, readvSync, writev, writevSync,
  existsSync(path) { try { path = getValidatedPath(path); } catch (err) { if (err?.code === 'ERR_INVALID_ARG_TYPE') warnOfExists(); return false; } permission.check('fs.read', path); return exists(path); },
  exists(path, callback) {
    validateFunction(callback, 'cb');
    try { fs.access(path, C.F_OK, (err) => { callback(!err); }); } catch { callback(false); }
  },
});
Object.defineProperty(fs.exists, Symbol.for('nodejs.util.promisify.custom'), { __proto__: null, value: { exists: (path) => new Promise((resolve) => fs.exists(path, resolve)) }.exists });

/** Runs `op`; the stack of a failure starts at the caller, not in the helpers below. */
function runSync(op, args) {
  if (loop.traceSync) loop.noteSync();
  try { return op(...args)(); } catch (err) {
    if (err.syscall !== undefined) Error.captureStackTrace(err, runSync);
    throw err;
  }
}

const kAllGiven = new Set(['link', 'unlink', 'chmod', 'fchmod', 'chown', 'lchown', 'fchown', 'fsync', 'fdatasync', 'utimes', 'lutimes', 'futimes']); // no argument may be left out before the callback
const kCallbackLast = new Set(['access', 'chmod', 'fchmod', 'fchown', 'futimes', 'mkdir', 'copyFile', 'ftruncate']); // the other arguments are looked at first
/** Adds name and nameSync. */
function define(name, op, { arity = op.length, length } = {}) {
  const syncName = `${name}Sync`, allGiven = kAllGiven.has(name), callbackLast = kCallbackLast.has(name);
  fs[name] = { [name](...args) {
    // (nothing here meets what a program has put on Array.prototype)
    const given = (i) => (i < args.length ? args[i] : undefined);
    const count = !allGiven && typeof given(arity - 1) === 'function' ? arity - 1 : arity;
    let cb = given(count);
    if (cb === undefined && name === 'symlink') cb = given(2);
    if (!callbackLast) maybeCallback(cb);
    if (args.length > count) args.length = count;
    let thunk;
    // what Node checks in C++ comes after the callback, and the path of a new directory
    try { thunk = op(...args); } catch (err) { if (callbackLast && U.isNative(err)) maybeCallback(cb); throw err; }
    if (callbackLast) maybeCallback(cb);
    later(thunk, cb);
  } }[name];
  fs[syncName] = { [syncName](...args) { return runSync(op, args); } }[syncName];
  Object.defineProperty(fs[name], 'length', { value: length ?? arity + 1, configurable: true });
  Object.defineProperty(fs[syncName], 'length', { value: length ?? arity, configurable: true });
}
for (const n of ['access', 'open', 'close', 'mkdir', 'rmdir', 'unlink', 'rename', 'link', 'symlink', 'readlink', 'chmod', 'fchmod', 'chown', 'lchown', 'fchown', 'ftruncate', 'fsync', 'fdatasync', 'utimes', 'lutimes', 'futimes', 'readdir', 'realpath', 'mkdtemp', 'mkstemp', 'copyFile', 'statfs']) define(n, ops[n], { arity: { ftruncate: 2, symlink: 3, copyFile: 3 }[n], length: { ftruncate: 1, statfs: 1 }[n] });
/** Removes for a callback, and again after a while if it is told to and something is in use, or new in a directory. */
function rmLater(run, options, done) {
  let i = 1;
  const go = () => run((err) => { if (err && kTryAgain.has(err.code) && i <= (options?.maxRetries ?? 0)) setTimeout(go, i++ * (options.retryDelay ?? 100)); else done(err); });
  go();
}
fs.rm = function rm(path, options, callback) {
  if (typeof options === 'function') { callback = options; options = undefined; }
  const op = ops.rm(path, options);
  rmLater((done) => later(op, done), options, (err) => callback(err)); // (without a callback this fails when all is done, as in Node)
};
/** What `throwIfNoEntry: false` makes nothing of where a mounted file system throws it; `ops` do so themselves. */
const isNoEntry = (name, err) => err.code === 'ENOENT' || (err.code === 'ENOTDIR' && name === 'stat');
for (const name of ['stat', 'lstat', 'fstat']) {
  const op = ops[name], syncName = `${name}Sync`, ofFd = name === 'fstat';
  fs[name] = { [name](target, options = undefined, callback) {
    if (typeof options === 'function') { callback = options; options = undefined; }
    options = options === null || typeof options !== 'object' ? {} : ofFd ? options : getOptions(options);
    callback = makeCallback(callback);
    if (!ofFd) target = getValidatedPath(target);
    const { signal } = options;
    if (signal !== undefined) validateAbortSignal(signal, 'options.signal');
    if (calledOff(signal, callback)) return;
    const quiet = name === 'stat' && options.throwIfNoEntry === false, thunk = op(target, options, quiet), done = unlessAborted(signal, callback);
    later(thunk, quiet ? (err, st) => { if (err && !isNoEntry(name, err)) done(err); else done(null, st); } : done);
  } }[name];
  fs[syncName] = { [syncName](target, options = undefined) {
    if (options === null) { if (!ofFd) getValidatedPath(target); void options.bigint; }
    const quiet = !ofFd && options?.throwIfNoEntry === false;
    try { return runSync(op, [target, options, quiet]); } catch (err) { if (quiet && isNoEntry(name, err)) return undefined; throw err; }
  } }[syncName];
}
for (const name of ['statfs', 'statfsSync']) {
  const real = fs[name];
  fs[name] = { [name](path, options = undefined, ...rest) { if (name === 'statfs') validateFunction(typeof options === 'function' ? options : rest[0], 'cb'); if (options === null) { getValidatedPath(path); void options.bigint; } return real(path, options, ...rest); } }[name];
}
/** realpathSync() of an absolute path in which there is no link, as most are, at once. `real` does it from where that ends, and knows what has been looked at. */
function plainRealpath(path, real) {
  const n = path.length;
  if (path[0] !== '/' || isOdd(path) || path.includes('\0')) return real(path);
  let current = '';
  for (let at = 1; at < n;) {
    const slash = path.indexOf('/', at), end = slash === -1 ? n : slash;
    if (end > at) {
      const next = `${current}/${path.slice(at, end)}`;
      if (next.endsWith('/.') || next.endsWith('/..') || sys.readlink(next) !== EINVAL) {
        const known = new Map();
        for (let i = current.indexOf('/', 1); i !== -1; i = current.indexOf('/', i + 1)) known.set(current.slice(0, i), true);
        if (current !== '') known.set(current, true);
        return real(path, { [kRealpathCache]: known });
      }
      current = next;
    }
    at = end + 1;
  }
  return current === '' ? '/' : current;
}
for (const name of ['realpath', 'realpathSync']) {
  const real = fs[name], textOf = (path) => { path = require('internal/url').toPathIfFileURL(path); if (typeof path === 'string' || (path instanceof Uint8Array && Buffer.isBuffer(path) && !path.includes(0))) return path; return path + ''; };
  fs[name] = { [name](path, options, callback) {
    if (name === 'realpathSync') {
      path = textOf(path);
      return options === undefined && typeof path === 'string' && !permission.enabled && vfs.hooks === null && !tracing.on && !loop.traceSync ? plainRealpath(path, real) : real(path, options);
    }
    if (typeof options === 'function') { callback = options; options = undefined; } else validateFunction(callback, 'cb');
    getOptions(options);
    return real(textOf(path), options, callback);
  } }[name];
  Object.defineProperty(fs[name], 'length', { value: real.length, configurable: true });
}
fs.rename = function rename(oldPath, newPath, callback) { callback = makeCallback(callback); later(ops.rename(oldPath, newPath), callback); };
fs.open = function open(path, flags, mode, callback) {
  if (arguments.length < 3) { callback = flags; flags = 'r'; } else if (typeof mode === 'function') { callback = mode; mode = undefined; } else mode = mode == null ? undefined : parseFileMode(mode, 'mode');
  flags = stringToFlags(flags);
  path = getValidatedPath(path);
  callback = makeCallback(callback);
  openPath('FSREQCALLBACK', path, flags, mode, unmanaged.state.inWorker ? (err, fd) => { if (err) callback(err); else callback(null, unmanaged.opened(fd)); } : callback);
};
/** open() for a callback or promise: `done(err, fd)`. */
function openPath(type, path, flags, mode, done) {
  const virtual = redirect('open', [path, flags, mode], null);
  if (virtual !== null) { later(virtual, done); return; }
  const wrap = loop.beginRequest(type);
  try { mayOpen(path, flags); } catch (err) { loop.completeRequest(wrap, done, err); return; }
  openLater(path, flags, mode ?? 0o666, (fd) => { if (fd < 0) loop.endRequest(wrap, done, lateException(fd, 'open', str(path))); else loop.endRequest(wrap, done, null, fd); });
}
fs.close = function close(fd, callback = (err) => { if (err) throw err; }) { fd = getNativeFd(fd); if (callback !== undefined) callback = makeCallback(callback); later(ops.close(fd), callback); };
fs.truncate = function truncate(path, len, callback) {
  if (typeof len === 'function') { callback = len; len = 0; } else if (len === undefined) len = 0;
  validateInteger(len, 'len');
  maybeCallback(callback);
  later(ops.truncate(path, len), callback);
};
fs.truncateSync = function truncateSync(path, len) { if (len === undefined) len = 0; run(ops.truncate(path, len, true)); };
// The system's realpath() fails as a whole, not at the part that is missing.
const nativeRealpath = (path, options) => {
  const find = ops.realpath(path, options);
  if (path === '') return several(() => { throw uvException(-2, 'realpath', ''); }, find.span);
  return several(function* () { try { return yield* within(find); } catch (err) { throw err.code === undefined || err.errno === undefined ? err : uvException(err.errno, 'realpath', getValidatedPath(path)); } }, find.span);
};
fs.realpath.native = (path, options, callback) => { callback = makeCallback(callback || options); later(nativeRealpath(path, options), callback); };
vfs.realpathSync = fs.realpathSync;
fs.realpathSync.native = (path, options) => run(nativeRealpath(path, options));
fs.mkdtempDisposableSync = function mkdtempDisposableSync(prefix, options) {
  const path = fs.mkdtempSync(prefix, options), full = pathModule.resolve(path);
  const remove = () => fs.rmSync(full, { maxRetries: 0, recursive: true, force: true, retryDelay: 100 });
  return { path, remove, [Symbol.dispose]() { remove(); } };
};
const O_SYMLINK = undefined;
fs.lchmod = O_SYMLINK; fs.lchmodSync = O_SYMLINK;

// ---- Dir

/** The entries of a directory, handed out `size` at a time. They are looked up with the first of them, not when it is opened. */
class Listing {
  #path; #encoding; #entries; #at = 0;
  constructor(path, encoding) { this.#path = path; this.#encoding = encoding; }
  /** The next ones, or null after the last. */
  * next(size) {
    if (this.#entries === undefined) {
      try { this.#entries = yield* readdirImpl(this.#path, { encoding: this.#encoding, withFileTypes: true }); } catch (err) {
        if (err.code !== 'ENOENT') throw err;
        this.#entries = []; // removed after it was opened
      }
    }
    if (this.#at >= this.#entries.length) return null;
    return this.#entries.slice(this.#at, this.#at += size);
  }
}
/** Whether a directory can be opened. */
function* tryDirectory(path) {
  permission.check('fs.read', str(path));
  yield [sys.close, check(yield [sys.open, exact(path), C.O_RDONLY | C.O_DIRECTORY | C.O_NONBLOCK | C_CLOEXEC, 0], 'opendir', str(path))];
}
const dirError = (code) => new (require('internal/errors').codes[code])();
class Dir {
  #listing; #path; #options; #closed = false;
  #found = []; // entries that were read, but not asked for yet
  #below = []; // the directories to go on in, if recursive
  #waiting = null; // what was asked for while something is being read
  constructor(path, options) {
    if (path === undefined || path === null) throw new (require('internal/errors').codes.ERR_MISSING_ARGS)('handle');
    this.#path = path;
    this.#options = checkSize(getOptions(options, { encoding: 'utf8' }));
    this.#listing = new Listing(path, this.#options.encoding);
  }
  get path() { if (!(#path in this)) throw new (require('internal/errors').codes.ERR_INVALID_THIS)('Dir'); return this.#path; }
  #add(entries) { for (const entry of entries) this.#found.push(entry); }
  /** Reads on below directories that were handed out. Whether there is an entry then. */
  #descend() {
    while (this.#below.length > 0) {
      const listing = this.#below.shift(), entries = perform(listing.next(this.#options.bufferSize));
      if (entries !== null) { this.#add(entries); this.#below.push(listing); }
      if (this.#found.length > 0) break;
    }
    return this.#found.length > 0;
  }
  #take() {
    const entry = this.#found.shift();
    if (this.#options.recursive && entry.isDirectory()) {
      const path = pathModule.join(entry.parentPath, entry.name);
      perform(tryDirectory(path));
      this.#below.push(new Listing(path, this.#options.encoding));
    }
    return entry;
  }
  /** Calls back with the next entry; `soon`: in the next tick, if it is there already. */
  #read(soon, callback) {
    if (this.#closed) throw dirError('ERR_DIR_CLOSED');
    if (callback === undefined) return this.#next();
    validateFunction(callback, 'callback');
    if (this.#waiting !== null) { this.#waiting.push(() => this.#read(soon, callback)); return undefined; }
    const give = () => { let entry; try { entry = this.#take(); } catch (err) { return callback(err); } return soon ? process.nextTick(callback, null, entry) : callback(null, entry); };
    if (this.#descend()) { give(); return undefined; }
    this.#waiting = [];
    later(several(() => this.#listing.next(this.#options.bufferSize)), (err, entries) => {
      process.nextTick(() => { const waiting = this.#waiting; this.#waiting = null; for (const go of waiting) go(); });
      if (err || entries === null) { callback(err, entries); return; }
      this.#add(entries);
      soon = false;
      give();
    });
    return undefined;
  }
  #next() { return new Promise((resolve, reject) => { this.#read(false, (err, entry) => (err ? reject(err) : resolve(entry))); }); }
  #end() { return new Promise((resolve, reject) => { this.close((err) => (err ? reject(err) : resolve())); }); }
  read(callback) { return arguments.length === 0 ? this.#next() : this.#read(true, callback); }
  #idle() {
    if (this.#closed) throw dirError('ERR_DIR_CLOSED');
    if (this.#waiting !== null) throw dirError('ERR_DIR_CONCURRENT_OPERATION');
  }
  readSync() {
    this.#idle();
    if (!this.#descend()) {
      const entries = perform(this.#listing.next(this.#options.bufferSize));
      if (entries === null) return null;
      this.#add(entries);
    }
    return this.#take();
  }
  close(callback) {
    if (callback === undefined) return this.#closed ? Promise.reject(dirError('ERR_DIR_CLOSED')) : this.#end();
    validateFunction(callback, 'callback');
    if (this.#closed) { process.nextTick(callback, dirError('ERR_DIR_CLOSED')); return undefined; }
    if (this.#waiting !== null) { this.#waiting.push(() => this.close(callback)); return undefined; }
    this.#closed = true;
    loop.queueRequest('FSREQCALLBACK', () => callback(null));
    return undefined;
  }
  closeSync() { this.#idle(); this.#closed = true; }
  async* entries() { try { for (let e; (e = await this.#next()) !== null;) yield e; } finally { await this.#end(); } }
  [Symbol.dispose]() { if (!this.#closed) this.closeSync(); }
  async [Symbol.asyncDispose]() { if (!this.#closed) await this.#end(); }
}
Object.defineProperty(Dir, 'length', { __proto__: null, value: 3, configurable: true });
Object.defineProperty(Dir.prototype, Symbol.asyncIterator, { __proto__: null, value: Dir.prototype.entries, enumerable: false, writable: true, configurable: true });
const checkSize = (options) => { options = { bufferSize: 32, ...options }; validateInteger(options.bufferSize, 'options.bufferSize', 1, 4294967295); return options; };
function opendirArgs(path, options, checked = true) {
  path = getValidatedPath(path);
  options = getOptions(options, { encoding: 'utf8' });
  if (checked) options = checkSize(options); // else only once it is open
  return redirect('opendir', [path, options], several(function* () { yield* tryDirectory(path); return new Dir(path, options); }, 'opendir'));
}
fs.opendir = function opendir(path, options, callback) { callback = typeof options === 'function' ? options : callback; validateFunction(callback, 'callback'); later(opendirArgs(path, typeof options === 'function' ? undefined : options), callback); };
fs.opendirSync = function opendirSync(path, options) {
  // (unlike the other forms, it does not name the directory)
  return run(() => { try { return opendirArgs(path, options, false)(); } catch (err) { if (err.syscall === 'opendir') throw uvException(err.errno, 'opendir'); throw err; } });
};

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
function* checkParents(src, s, dest) {
  const from = pathModule.dirname(pathModule.resolve(src));
  for (let dir = pathModule.dirname(pathModule.resolve(dest)); dir !== from && dir !== '/'; dir = pathModule.dirname(dir)) {
    let st;
    try { st = yield* within(ops.stat(dir)); } catch (err) { if (err.code === 'ENOENT') return; throw err; }
    if (sameFile(s, st)) throw cpError(ERR_FS_CP_EINVAL, `cannot copy ${src} to a subdirectory of self ${dest}`, dest, 22, 'EINVAL');
  }
}
const isInside = (a, b) => { const x = pathModule.resolve(a).split('/').filter(Boolean), y = pathModule.resolve(b).split('/').filter(Boolean); return x.every((p, i) => y[i] === p); };
const kRmTexts = { __proto__: null, EPERM: 'Operation not permitted', ENOTEMPTY: 'Directory not empty', ENOTDIR: 'Not a directory', EACCES: 'Permission denied' };
const kNativeTexts = { ...kRmTexts, __proto__: null, EEXIST: 'File exists', EINVAL: 'Invalid argument', EISDIR: 'Is a directory', ELOOP: 'Too many levels of symbolic links', ENAMETOOLONG: 'File name too long', ENOENT: 'No such file or directory', ENOSPC: 'No space left on device', EROFS: 'Read-only file system', EXDEV: 'Invalid cross-device link', EIO: 'Input/output error', EMFILE: 'Too many open files', ETXTBSY: 'Text file busy', EDQUOT: 'Disk quota exceeded', EFBIG: 'File too large' };
/** An error as the C++ library's functions for files give it to Node: "CODE, Text 'path'", with a positive number. */
const nativeError = (code, errno, syscall, path) => Object.assign(new Error(`${code}, ${kNativeTexts[code] ?? code} '${path}'`), { errno, code, path, syscall });
/** Runs a step whose failure is such an error, for `path`. */
function native(path, step, syscall = 'cp') {
  try { return step(); } catch (err) { throw err.errno === undefined ? err : nativeError(err.code, -err.errno, syscall, path); }
}
const lookAt = (path, follow) => { try { return (follow ? ops.stat : ops.lstat)(path)(); } catch { return undefined; } };
/** The path up to its last slash: that of `a/` is `a`. */
const parentOf = (path) => { const at = path.lastIndexOf('/'); return at < 0 ? '' : path.slice(0, at).replace(/\/+$/, '') || '/'; };
/** What cpSync() asks of its two paths first. Node does this in C++, whose errors have nothing but a code, and links that lead to one file count as the same. */
function checkCpSync(src, dest, o) {
  permission.check('fs.read', src); permission.check('fs.write', dest);
  const refuse = (code, message) => { throw Object.assign(new Error(message), { code }); };
  const s = (o.dereference ? ops.stat : ops.lstat)(src)(), d = lookAt(dest, o.dereference), isDir = s.isDirectory(), real = lookAt(src, true);
  const leadsTo = (path) => { const st = real && lookAt(path, true); return st !== undefined && sameFile(real, st); };
  if (d) {
    if (leadsTo(dest)) refuse('ERR_FS_CP_EINVAL', `src and dest cannot be the same ${dest}`);
    if (isDir && !d.isDirectory()) refuse('ERR_FS_CP_DIR_TO_NON_DIR', `Cannot overwrite non-directory ${dest} with directory ${src}`);
    if (!isDir && d.isDirectory()) refuse('ERR_FS_CP_NON_DIR_TO_DIR', `Cannot overwrite directory ${dest} with non-directory ${src}`);
  }
  const from = src.endsWith('/') ? src : `${src}/`, self = () => refuse('ERR_FS_CP_EINVAL', `Cannot copy ${from} to a subdirectory of self ${dest}`);
  const parent = parentOf(dest), grand = parentOf(parent);
  if ((isDir && dest.startsWith(from)) || (parentOf(src) !== parent && grand !== '' && grand !== parent && leadsTo(parent))) self();
  if (isDir && !o.recursive) refuse('ERR_FS_EISDIR', `Recursive option not enabled, cannot copy a directory: ${from}`);
  // (Node looks at the nearest folder alone, and not where the path is a short one: it then copies a folder into itself until the names are too long)
  if (isDir) for (let dir = pathModule.dirname(pathModule.resolve(dest)), up = pathModule.dirname(pathModule.resolve(src)); dir !== up && dir !== '/'; dir = pathModule.dirname(dir)) if (leadsTo(dir)) self();
  if (s.isSocket()) refuse('ERR_FS_CP_SOCKET', `Cannot copy a socket file: ${dest}`);
  if (s.isFIFO()) refuse('ERR_FS_CP_FIFO_PIPE', `Cannot copy a FIFO pipe: ${dest}`);
  if (parent !== '' && !lookAt(parent, true)) try { ops.mkdir(parent, { recursive: true })(); } catch { /* what comes next tells why */ }
}
/** The steps of a copy, see internal/pool; it also yields { filter: [src, dest] } to have them filtered, and { rest: steps }
 *  for a directory without a filter: the checks are over, and what remains is one request. */
function* cpSteps(src, dest, o, nested = false, from = src, to = dest) {
  if (!nested) { permission.check('fs.read', src); permission.check('fs.write', dest); }
  if (o.filter && !(yield { filter: [src, dest] })) return;
  const stat = o.dereference ? ops.stat : ops.lstat;
  const s = yield* within(stat(from));
  let d = null;
  try { d = yield* within(stat(to)); } catch (err) { if (err.code !== 'ENOENT') throw err; }
  if (d) {
    if (sameFile(d, s)) throw cpError(ERR_FS_CP_EINVAL, 'src and dest cannot be the same', dest, 22, 'EINVAL');
    if (s.isDirectory() && !d.isDirectory()) throw cpError(ERR_FS_CP_DIR_TO_NON_DIR, `cannot overwrite non-directory ${dest} with directory ${src}`, dest, 21, 'EISDIR');
    if (!s.isDirectory() && d.isDirectory()) throw cpError(ERR_FS_CP_NON_DIR_TO_DIR, `cannot overwrite directory ${dest} with non-directory ${src}`, dest, 20, 'ENOTDIR');
  }
  if (s.isDirectory() && isInside(src, dest)) throw cpError(ERR_FS_CP_EINVAL, `cannot copy ${src} to a subdirectory of self ${dest}`, dest, 22, 'EINVAL');
  if (!nested) yield* checkParents(src, s, dest);
  if (s.isDirectory() && !o.recursive) throw cpError(ERR_FS_EISDIR, `${src} is a directory (not copied)`, src, 21, 'EISDIR');
  if (!nested) yield* within(ops.mkdir(pathModule.dirname(to), { recursive: true }));
  if (!nested && !o.filter && s.isDirectory()) yield { rest: copyChecked(src, dest, o, nested, s, d, from, to) }; else yield* copyChecked(src, dest, o, nested, s, d, from, to);
}
function* copyChecked(src, dest, o, nested, s, d, from, to) {
  if (s.isDirectory()) {
    if (d && o.errorOnExist && !o.force) throw cpError(ERR_FS_CP_EEXIST, `${dest} already exists`, dest, 17, 'EEXIST');
    if (!d) {
      yield* within(ops.mkdir(to));
      if (!nested && !permission.enabled && !o.filter && !o.dereference) o = { ...o, fresh: true };
      if (!permission.enabled && o.filter === undefined && !o.dereference && !o.preserveTimestamps && typeof from === 'string') {
        // what is new and has nothing to be asked about, neither the program nor the permissions: all files of a directory are one job
        const raw = yield [sys.readdir, from, false], files = [];
        if (Array.isArray(raw) && !raw.some((v) => typeof v === 'string' && isOdd(v))) {
          for (let i = 0; i < raw.length; i += 2) if (raw[i + 1] === 8) files.push(raw[i]);
          // the one that fails tells why
          for (let at = 0; at < files.length; at++) {
            at += yield [sys.copyFiles, from, to, at === 0 ? files : files.slice(at), o.mode];
            if (at < files.length) yield* cpSteps(pathModule.join(src, files[at]), pathModule.join(dest, files[at]), o, true, below(from, files[at]), below(to, files[at]));
          }
          for (let i = 0; i < raw.length; i += 2) if (raw[i + 1] !== 8) yield* cpSteps(pathModule.join(src, raw[i]), pathModule.join(dest, raw[i]), o, true, below(from, raw[i]), below(to, raw[i]));
          yield* within(ops.chmod(to, s.mode & 0o7777));
          return;
        }
      }
    }
    let names;
    try { names = yield* within(ops.readdir(from)); } catch (err) { throw o.fresh ? nativeError(err.code, -err.errno, 'cp', src) : uvException(err.errno, 'opendir', src); }
    if (names.some(isOdd)) names = (yield* within(ops.readdir(from, 'buffer'))).map(exact);
    for (const name of names) yield* cpSteps(pathModule.join(src, str(name)), pathModule.join(dest, str(name)), o, true, below(from, name), below(to, name));
    if (o.preserveTimestamps) { const now = yield* within(ops.stat(from)); yield* within(ops.utimes(to, now.atimeMs / 1000, now.mtimeMs / 1000)); }
    if (!d) yield* within(ops.chmod(to, s.mode & 0o7777));
  } else if (s.isFile() || s.isCharacterDevice() || s.isBlockDevice()) {
    if (d) {
      if (o.force) { try { yield* within(ops.unlink(to)); } catch { /* the copy will tell */ } }
      else if (o.errorOnExist) throw cpError(ERR_FS_CP_EEXIST, `${dest} already exists`, dest, 17, 'EEXIST');
      else return;
    }
    check(yield [sys.copyFile, from, to, o.mode], 'copyfile', ...(o.fresh ? [dest] : [src, dest])); // Node copies a new folder natively, and names one path then
    if (o.preserveTimestamps) yield* within(ops.utimes(to, s.atimeMs / 1000, s.mtimeMs / 1000));
    if (s.mode & 0o6000) yield* within(ops.chmod(to, s.mode & 0o7777)); // which writing has taken away
  } else if (s.isSymbolicLink()) {
    let target = yield* within(ops.readlink(from));
    const relative = !o.verbatimSymlinks && !pathModule.isAbsolute(target);
    let leads = isOdd(target) ? exact(yield* within(ops.readlink(from, 'buffer'))) : undefined; // its bytes, if it has to be bytes
    if (relative) target = pathModule.resolve(pathModule.dirname(src), target);
    if (relative && (leads !== undefined || typeof from !== 'string')) {
      const folder = typeof from === 'string' ? pathModule.resolve(pathModule.dirname(from)) : from.subarray(0, from.lastIndexOf(47));
      leads = below(folder[0] === '/' || folder[0] === 47 ? folder : below(pathModule.resolve(), folder), leads ?? (yield* within(ops.readlink(from))));
    }
    leads ??= target;
    if (d) {
      if (!d.isSymbolicLink()) yield* within(ops.symlink(leads, to)); // which fails
      let was = yield* within(ops.readlink(to));
      if (!pathModule.isAbsolute(was)) was = pathModule.resolve(pathModule.dirname(dest), was);
      const st = yield [sys.stat, 0, from];
      if (typeof st !== 'number' && (st[1] & S_IFMT) === C.S_IFDIR && isInside(target, was)) throw cpError(ERR_FS_CP_EINVAL, `cannot copy ${target} to a subdirectory of self ${was}`, dest, 22, 'EINVAL');
      if ((yield* within(ops.stat(from))).isDirectory() && isInside(was, target)) throw cpError(ERR_FS_CP_SYMLINK_TO_SUBDIRECTORY, `cannot overwrite ${was} with ${target}`, dest, 22, 'EINVAL');
      yield* within(ops.unlink(to));
    }
    yield* within(ops.symlink(leads, to));
  } else if (s.isSocket()) throw cpError(ERR_FS_CP_SOCKET, `cannot copy a socket file: ${dest}`, dest, 22, 'EINVAL');
  else if (s.isFIFO()) throw cpError(ERR_FS_CP_FIFO_PIPE, `cannot copy a FIFO pipe: ${dest}`, dest, 22, 'EINVAL');
  else throw cpError(ERR_FS_CP_UNKNOWN, `cannot copy an unknown file type: ${dest}`, dest, 22, 'EINVAL');
}
/** Removes what is there, a folder too if it is empty. */
function removeOne(path) { try { ops.unlink(path)(); } catch (err) { if (err.code !== 'EISDIR' && err.code !== 'EPERM') throw err; ops.rmdir(path)(); } }
/** The names in a folder; those that are no UTF-8 as bytes. */
function namesIn(dir) { const names = ops.readdir(dir)(); return names.some(isOdd) ? ops.readdir(dir, 'buffer')().map(exact) : names; }
function copyTimes(from, to) { const now = ops.stat(from)(); ops.utimes(to, now.atimeMs / 1000, now.mtimeMs / 1000)(); }
function asksFor(o, src, dest) {
  const ok = o.filter(src, dest);
  if (sys.kindOf(Object(ok)) === 'Promise') throw new (require('internal/errors').codes.ERR_INVALID_RETURN_VALUE)('boolean', 'filter', ok);
  return ok;
}
function cpSync(src, dest, options) {
  const o = cpOptions(options);
  src = str(getValidatedPath(src, 'src')); dest = str(getValidatedPath(dest, 'dest'));
  if (o.filter && !asksFor(o, src, dest)) return;
  checkCpSync(src, dest, o);
  copyOne(src, dest, o, src, dest);
}
/** Copies what one path leads to: `from` and `to` are `src` and `dest`, as bytes where they are no UTF-8. */
function copyOne(src, dest, o, from, to) {
  const look = o.dereference ? ops.stat : ops.lstat, s = look(from)();
  let d;
  try { d = look(to)(); } catch (err) { if (err.code !== 'ENOENT' && !(o.dereference && err.code === 'ENOTDIR')) throw err; }
  const there = () => cpError(ERR_FS_CP_EEXIST, `${dest} already exists`, dest, 17, 'EEXIST');
  if (s.isDirectory()) {
    if (d && o.errorOnExist && !o.force) throw there();
    if (!o.filter) { mergeTop(src, dest, o, from, to, s, d); return; }
    if (!d) ops.mkdir(to)();
    try {
      for (const name of namesIn(from)) {
        const a = pathModule.join(src, str(name)), b = pathModule.join(dest, str(name));
        if (asksFor(o, a, b)) copyOne(a, b, o, below(from, name), below(to, name));
      }
    } finally {
      if (o.preserveTimestamps) copyTimes(from, to);
      if (!d) ops.chmod(to, s.mode & 0o7777)();
    }
  } else if (s.isFile() || s.isCharacterDevice() || s.isBlockDevice()) {
    if (!d) {
      ops.copyFile(from, to, o.mode)();
      if (o.preserveTimestamps && !(s.mode & 0o200)) ops.chmod(to, (s.mode & 0o7777) | 0o200)();
      if (o.preserveTimestamps) copyTimes(from, to);
      ops.chmod(to, s.mode & 0o7777)();
    } else if (o.force) {
      native(dest, () => removeOne(to), 'unlink');
      if (o.mode === 0) native(dest, () => ops.copyFile(from, to)()); else check(sys.copyFile(from, to, o.mode), 'cp', src, dest);
      if (o.preserveTimestamps) copyTimes(from, to);
    } else if (o.errorOnExist) throw there();
  } else if (s.isSymbolicLink()) {
    const target = linkTarget(src, o, from), text = str(target);
    if (d?.isSymbolicLink()) {
      let was = ops.readlink(to)();
      if (!pathModule.isAbsolute(was)) was = pathModule.resolve(pathModule.dirname(dest), was);
      if (lookAt(from, true)?.isDirectory() && isInside(text, was)) throw cpError(ERR_FS_CP_EINVAL, `cannot copy ${text} to a subdirectory of self ${was}`, dest, 22, 'EINVAL');
      if (ops.stat(to)().isDirectory() && isInside(was, text)) throw cpError(ERR_FS_CP_SYMLINK_TO_SUBDIRECTORY, `cannot overwrite ${was} with ${text}`, dest, 22, 'EINVAL');
      ops.unlink(to)();
    }
    ops.symlink(target, to)();
  } else if (s.isSocket()) throw cpError(ERR_FS_CP_SOCKET, `cannot copy a socket file: ${dest}`, dest, 22, 'EINVAL');
  else if (s.isFIFO()) throw cpError(ERR_FS_CP_FIFO_PIPE, `cannot copy a FIFO pipe: ${dest}`, dest, 22, 'EINVAL');
  else throw cpError(ERR_FS_CP_UNKNOWN, `cannot copy an unknown file type: ${dest}`, dest, 22, 'EINVAL');
}
function mergeTop(src, dest, o, from, to, s, d) {
  mergeInto(src, dest, o, from, to, !d);
  if (!d) native(dest, () => ops.chmod(to, s.mode & 0o7777)());
  if (o.preserveTimestamps) copyTimes(from, to);
}
/** Where the copy of a link leads: as it is written, or from the folder of `src` if that is relative; as bytes where it is no UTF-8. */
function linkTarget(src, o, from) {
  const target = exact(ops.readlink(from, 'buffer')());
  if (o.verbatimSymlinks || pathModule.isAbsolute(str(target))) return target;
  if (typeof target === 'string' && typeof from === 'string') return pathModule.resolve(pathModule.dirname(src), target);
  const folder = typeof from === 'string' ? pathModule.resolve(pathModule.dirname(from)) : from.subarray(0, from.lastIndexOf(47));
  return below(folder[0] === '/' || folder[0] === 47 ? folder : below(pathModule.resolve(), folder), target);
}
/** The same path without links, as far as there is something. */
function withoutLinks(path) {
  for (let known = path, rest = ''; ; rest = `/${pathModule.basename(known)}${rest}`, known = pathModule.dirname(known)) {
    try { return pathModule.join(run(nativeRealpath(known)), rest); } catch (err) { if (err.code !== 'ENOENT' && err.code !== 'ENOTDIR') throw err; }
  }
}
const isWithin = (a, b) => { const parts = (p) => (p[0] === '/' ? p : `${process.cwd()}/${p}`).split('/').filter(Boolean), y = parts(b); return parts(a).every((p, i) => y[i] === p); };
/** Copies a folder without asking the program: files that are there are written into, and sockets and the like passed over. Node has the C++ library do it. */
function mergeInto(src, dest, o, from, to, isNew) {
  if (dest === '') throw nativeError('EINVAL', 22, 'cp', dest);
  if (isNew) native(dest, () => ops.mkdir(to)());
  let names = native(src, () => namesIn(from));
  if (isNew && !permission.enabled && !o.dereference && !o.preserveTimestamps && typeof from === 'string' && !names.some((v) => typeof v !== 'string')) {
    // all files of a new folder at once; the one that fails tells why below
    const raw = sys.readdir(from, false), files = [];
    if (Array.isArray(raw)) for (let i = 0; i < raw.length; i += 2) if (raw[i + 1] === 8) files.push(raw[i]);
    const done = new Set(files.slice(0, files.length === 0 ? 0 : sys.copyFiles(from, to, files, 0)));
    if (done.size > 0) names = names.filter((v) => !done.has(v));
  }
  for (const name of names) {
    const a = below(from, name), b = below(to, name), src2 = pathModule.join(src, str(name)), dest2 = pathModule.join(dest, str(name));
    const entry = ops.lstat(a)(), isLink = entry.isSymbolicLink(), s = isLink && o.dereference ? ops.stat(a)() : entry, mode = s.mode & 0o7777;
    if (s.isSymbolicLink()) mergeLink(src, dest, o, a, b, dest2);
    else if (s.isDirectory()) {
      const made = !lookAt(b, true)?.isDirectory() && !(isLink && lookAt(b, true));
      mergeInto(src2, dest2, o, a, b, made);
      if (made) native(dest2, () => ops.chmod(b, mode)());
      if (o.preserveTimestamps) copyTimes(a, b);
    } else if (s.isFile()) {
      const old = lookAt(b, true);
      if (old && isLink) { if (!o.force) continue; native(dest2, () => removeOne(b)); } else if (old) {
        if (!old.isFile()) throw nativeError('EINVAL', 22, 'cp', dest);
        if (sameFile(old, s)) throw Object.assign(new Error(`[ERR_FS_CP_EEXIST]: Target already exists: cp returned EEXIST (${dest2} already exists)`), { code: 'ERR_FS_CP_EEXIST' });
        if (!o.force) continue;
      } else if (!o.force && lookAt(b, false)) continue; // a link that leads nowhere
      native(dest, () => ops.copyFile(a, b)());
      if (o.preserveTimestamps) copyTimes(a, b);
      if (mode & 0o6000) native(dest2, () => ops.chmod(b, mode)());
    }
  }
}
function mergeLink(src, dest, o, a, b, dest2) {
  const target = exact(ops.readlink(a, 'buffer')()), there = o.verbatimSymlinks ? undefined : lookAt(b, true);
  if (there && lookAt(b, false).isSymbolicLink()) {
    const was = ops.readlink(b)(), text = str(target);
    if (lookAt(target, true)?.isDirectory() && isWithin(text, was)) throw Object.assign(new Error(`Cannot copy ${text} to a subdirectory of self ${was}`), { code: 'ERR_FS_CP_EINVAL' });
    if (there.isDirectory() && isWithin(was, text)) throw Object.assign(new Error(`cannot overwrite ${was} with ${text}`), { code: 'ERR_FS_CP_SYMLINK_TO_SUBDIRECTORY' });
    native(dest, () => removeOne(b));
  } else if (there?.isFile()) throw nativeError('EEXIST', 17, 'cp', dest2);
  const leads = o.verbatimSymlinks ? target : typeof target === 'string' && typeof a === 'string' ? native(dest, () => withoutLinks(pathModule.resolve(src, target))) : linkTarget(src, o, a);
  native(dest, () => ops.symlink(leads, b)());
}
async function cpAsync(src, dest, options) {
  const it = cpSteps(src, dest, options);
  for (let r = it.next(); !r.done;) {
    const { value } = r;
    if (value.rest) await new Promise((resolve, reject) => { requestSteps('FSREQCALLBACK', value.rest, (err) => { if (err) reject(err); else resolve(); }); });
    r = it.next(Array.isArray(value) ? await new Promise((resolve) => { request('FSREQPROMISE', value, resolve); }) : value.rest ? undefined : await options.filter(...value.filter));
  }
}
fs.cp = function cp(src, dest, options, callback) {
  if (typeof options === 'function') { callback = options; options = undefined; }
  callback = makeCallback(callback);
  options = cpOptions(options);
  src = str(getValidatedPath(src, 'src')); dest = str(getValidatedPath(dest, 'dest'));
  cpAsync(src, dest, options).then(() => process.nextTick(callback, null, undefined), (err) => process.nextTick(callback, err));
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
  filename = exact(getValidatedPath(filename));
  const mounted = vfs.hooks?.find(str(filename));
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
fs.openAsBlob = function openAsBlob(path, options = undefined) { return Promise.resolve(blobThunk(path, options)()); }; // (as in Node, a file that is not there is an error at once)
fs.openAsBlobSync = function openAsBlobSync(path, options = undefined) { return blobThunk(path, options)(); };
Object.assign(fs, { Dirent, Stats, Dir });
fs.Stats = deprecate(Stats, 'fs.Stats constructor is deprecated.', 'DEP0180');
fs._toUnixTimestamp = toUnixTimestamp;
for (const n of ['ReadStream', 'WriteStream']) {
  for (const alias of [n, `File${n}`]) {
    const accessors = { get [alias]() { return require('internal/fs_streams')[n]; }, set [alias](v) { Object.defineProperty(fs, alias, { value: v, writable: true, configurable: true, enumerable: true }); } };
    Object.defineProperty(fs, alias, Object.getOwnPropertyDescriptor(accessors, alias));
  }
}
fs.createReadStream = function createReadStream(path, options) { return new fs.ReadStream(path, options); };
fs.createWriteStream = function createWriteStream(path, options) { return new fs.WriteStream(path, options); };
for (const k of ['F_OK', 'R_OK', 'W_OK', 'X_OK']) void k;
Object.defineProperty(fs, 'constants', { __proto__: null, configurable: false, writable: false, enumerable: true, value: require('internal/util').fixedValues(C) });
defineLazyGetter(fs, 'promises', () => require('fs/promises'), 'get');
defineLazyGetter(fs, 'Utf8Stream', () => require('internal/streams/fast-utf8-stream'));
fs.promises_ = undefined; delete fs.promises_;
require('internal/fs_utils').internals = { ops, readLater, openPath, readWholeLater, redirect, watchable, writeFileThunk, writeWholeLater, writeOptions, fileData, readBytes, writeArgs, writeThunk, readvImpl, writevImpl, vecPos, unlessAborted, opendirArgs, cpOptions, cpAsync, abortable, isUserFd, str, rmLater, nativeRealpath }; // for fs/promises
fs.rmSync = function rmSync(path, options) {
  const op = ops.rm(path, options, true);
  for (let i = 1; ; i++) {
    try { run(op); return; } catch (err) {
      if (kRmTexts[err.code] === undefined || !(err.syscall === 'unlink' || err.syscall === 'rmdir' || err.syscall === 'scandir')) throw err;
      if (kTryAgain.has(err.code) && i <= (options?.maxRetries ?? 0)) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, i * (options.retryDelay ?? 100)); continue; }
      // a failure is reported for the path given, wherever in the tree it happened, and in the form that Node's C++ has
      path = str(getValidatedPath(path));
      throw Object.assign(new Error(`${err.code}, ${kRmTexts[err.code]}: '${path}'`), { errno: -err.errno, code: err.code, path, syscall: 'rm' });
    }
  }
};
void kIoMaxLength; void DirentFromStats; void ERR_OUT_OF_RANGE; void validateInt32; void validateStringArray; void validateOneOf; void validateAbortSignal; void emitExperimentalWarning;
