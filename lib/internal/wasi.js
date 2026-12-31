'use strict';
// The system calls of WASI preview 1, on the memory of the program that makes them.
//
// A program reaches files only through the directories it was given. Paths are walked here, link
// by link, so that neither ".." nor a symbolic link leads out of such a directory. Each step opens
// a directory in the one before, and what is done in the end is done to a name in the last one: no
// path of the host is used, as the program could have put something else there meanwhile.
const { codes: { ERR_WASI_NOT_STARTED } } = require('internal/errors');
const permission = require('internal/process/permission');
const { fs: C } = require('internal/constants');

const memoryBuffer = typeof WebAssembly === 'undefined' ? undefined : Object.getOwnPropertyDescriptor(WebAssembly.Memory.prototype, 'buffer').get; // (--jitless)

// ---- errors

const errorNames = ('E2BIG EACCES EADDRINUSE EADDRNOTAVAIL EAFNOSUPPORT EAGAIN EALREADY EBADF EBADMSG EBUSY ECANCELED ECHILD ECONNABORTED ECONNREFUSED ECONNRESET EDEADLK EDESTADDRREQ EDOM EDQUOT EEXIST ' +
  'EFAULT EFBIG EHOSTUNREACH EIDRM EILSEQ EINPROGRESS EINTR EINVAL EIO EISCONN EISDIR ELOOP EMFILE EMLINK EMSGSIZE EMULTIHOP ENAMETOOLONG ENETDOWN ENETRESET ENETUNREACH ENFILE ENOBUFS ENODEV ENOENT ' +
  'ENOEXEC ENOLCK ENOLINK ENOMEM ENOMSG ENOPROTOOPT ENOSPC ENOSYS ENOTCONN ENOTDIR ENOTEMPTY ENOTRECOVERABLE ENOTSOCK ENOTSUP ENOTTY ENXIO EOVERFLOW EOWNERDEAD EPERM EPIPE EPROTO EPROTONOSUPPORT ' +
  'EPROTOTYPE ERANGE EROFS ESPIPE ESRCH ESTALE ETIMEDOUT ETXTBSY EXDEV ENOTCAPABLE').split(' ');
/** Error numbers of WASI by name; 0 is success. */
const E = { __proto__: null };
errorNames.forEach((name, i) => { E[name] = i + 1; });
/** Those of Linux, in WASI's order; ENOTCAPABLE exists only in WASI. */
const linuxErrors = [7, 13, 98, 99, 97, 11, 114, 9, 74, 16, 125, 10, 103, 111, 104, 35, 89, 33, 122, 17, 14, 27, 113, 43, 84, 115, 4, 22, 5, 106, 21, 40, 24, 31, 90, 72, 36, 100, 102, 101, 23, 105, 19, 2,
  8, 37, 67, 12, 42, 92, 28, 38, 107, 20, 39, 131, 88, 95, 25, 6, 75, 130, 1, 32, 71, 93, 91, 34, 30, 29, 3, 116, 110, 26, 18];
const fromLinux = new Map(linuxErrors.map((n, i) => [-n, i + 1]));
/** The WASI error for the result of a system call: 0 when it worked. */
const errnoOf = (result) => (typeof result !== 'number' || result >= 0 ? 0 : fromLinux.get(result) ?? E.ENOSYS);

// ---- rights and types

const rights = {
  __proto__: null, FD_DATASYNC: 0, FD_READ: 1, FD_SEEK: 2, FD_FDSTAT_SET_FLAGS: 3, FD_SYNC: 4, FD_TELL: 5, FD_WRITE: 6, FD_ADVISE: 7, FD_ALLOCATE: 8, PATH_CREATE_DIRECTORY: 9,
  PATH_CREATE_FILE: 10, PATH_LINK_SOURCE: 11, PATH_LINK_TARGET: 12, PATH_OPEN: 13, FD_READDIR: 14, PATH_READLINK: 15, PATH_RENAME_SOURCE: 16, PATH_RENAME_TARGET: 17, PATH_FILESTAT_GET: 18,
  PATH_FILESTAT_SET_SIZE: 19, PATH_FILESTAT_SET_TIMES: 20, FD_FILESTAT_GET: 21, FD_FILESTAT_SET_SIZE: 22, FD_FILESTAT_SET_TIMES: 23, PATH_SYMLINK: 24, PATH_REMOVE_DIRECTORY: 25,
  PATH_UNLINK_FILE: 26, POLL_FD_READWRITE: 27,
};
const R = { __proto__: null };
for (const name in rights) R[name] = 1n << BigInt(rights[name]);
const ALL = 0x3fffffffn, FILE_RIGHTS = 0x8e001ffn, DIRECTORY_RIGHTS = 0xfbffe98n, DIRECTORY_INHERITS = 0xfffffffn, TTY_RIGHTS = 0x820004an, SOCKET_RIGHTS = 0x3820004an;
const READS = R.FD_READ | R.FD_READDIR, WRITES = R.FD_WRITE | R.FD_DATASYNC | R.FD_ALLOCATE | R.FD_FILESTAT_SET_SIZE;

const T_BLOCK = 1, T_CHARACTER = 2, T_DIRECTORY = 3, T_FILE = 4, T_STREAM = 6, T_LINK = 7;
const typesByMode = { __proto__: null, [C.S_IFBLK]: T_BLOCK, [C.S_IFCHR]: T_CHARACTER, [C.S_IFDIR]: T_DIRECTORY, [C.S_IFREG]: T_FILE, [C.S_IFIFO]: T_STREAM, [C.S_IFSOCK]: T_STREAM, [C.S_IFLNK]: T_LINK };
const typeOf = (st) => typesByMode[st[1] & C.S_IFMT] ?? 0;
/** The type of an open file and all that can be done with one: [type, rights, rights of what is opened under it]. */
function capabilities(fd, st) {
  const type = typeOf(st);
  switch (type) {
    case T_FILE: return [type, FILE_RIGHTS, 0n];
    case T_DIRECTORY: return [type, DIRECTORY_RIGHTS, DIRECTORY_INHERITS];
    case T_STREAM: return [type, SOCKET_RIGHTS, ALL];
    case T_CHARACTER: return sys.isatty(fd) ? [type, TTY_RIGHTS, 0n] : [type, ALL, ALL];
    default: return [type, ALL, ALL];
  }
}

// ---- system calls that only WASI needs

const SEEK = 0, GET_FLAGS = 1, SET_FLAGS = 2, ALLOCATE = 3, ADVISE = 4, RANDOM = 5, CLOCK = 6;
/** Those that take an open directory and a name in it, and follow no link. */
const OPEN = 7, READLINK = 8, STAT = 9, MKDIR = 10, UNLINK = 11, RMDIR = 12, UTIMES = 13, RENAME = 14, LINK = 15, SYMLINK = 16, READDIR = 17;
const O_PATH = 0x200000;
const call = sys.wasiCall;
/** A clock's time, or what it can tell apart, in nanoseconds; undefined for an unknown clock. */
function clock(id, resolution) {
  if (id > 3) return undefined;
  const t = call(CLOCK, id, resolution ? 1 : 0);
  return BigInt(t[0]) * 1000000000n + BigInt(t[1]);
}

// ---- paths

// Paths are bytes. They are handled as strings with a character for each byte.
const toBytes = (text) => Buffer.from(text, 'latin1');
const MAX_LINKS = 32;

/** The parts of a path without "." and "..", or null when it leads above its start. The root of a program has nothing above it. */
function normalize(path, isRoot) {
  const parts = [];
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue;
    if (part !== '..') parts.push(part);
    else if (parts.length > 0) parts.pop();
    else if (!isRoot) return null;
  }
  return parts;
}

/** Where a path led: a name in an open directory, which close() lets go. "." stands for the directory itself. */
class Place {
  constructor(dir) { this.fds = [dir.fd]; this.names = []; this.name = '.'; }
  get dir() { return this.fds.at(-1); }
  /** The parts of the way from where it began. */
  get inside() { return this.name === '.' ? this.names : [...this.names, this.name]; }
  /** Goes on to a directory; an error of Linux, or 0. */
  enter(name) {
    const fd = call(OPEN, this.dir, toBytes(name), O_PATH | C.O_DIRECTORY, 0);
    if (fd < 0) return fd;
    this.fds.push(fd); this.names.push(name);
    return 0;
  }
  /** Goes back; false where it began. */
  leave() {
    if (this.names.length === 0) return false;
    sys.close(this.fds.pop()); this.names.pop();
    return true;
  }
  /** One of the calls above on the name. */
  call(op, ...args) { return call(op, this.dir, toBytes(this.name), ...args); }
  close() { while (this.leave()); }
}

/** Where `path` leads from the open directory `dir`. The name in the end may be that of a link only when `follow` is false. Or an error number. */
function resolve(dir, path, follow) {
  if (path === '' || path.includes('\0')) return E.EINVAL;
  if (path[0] === '/') return E.ENOTCAPABLE;
  const todo = normalize(path, dir.name === '/');
  if (todo === null) return E.ENOTCAPABLE;
  const place = new Place(dir);
  let error = walk(place, dir, todo, follow || path.endsWith('/'));
  if (error === 0 && path.endsWith('/') && place.name !== '.') {
    // it has to be a directory, if there is something
    const st = place.call(STAT);
    if (typeof st === 'number' ? st !== -2 : typeOf(st) !== T_DIRECTORY) error = typeof st === 'number' ? errnoOf(st) : E.ENOTDIR;
  }
  if (error === 0) return place;
  place.close();
  return error;
}
function walk(place, dir, todo, follow) {
  const isRoot = dir.name === '/';
  for (let links = 0; todo.length > 0;) {
    const part = todo.shift();
    if (part === '' || part === '.') continue;
    if (part === '..') { if (!place.leave() && !isRoot) return E.ENOTCAPABLE; continue; }
    const isLast = todo.length === 0;
    if (isLast && !follow) { place.name = part; return 0; }
    const entered = isLast ? 0 : place.enter(part);
    if (!isLast && entered === 0) continue;
    if (!isLast && entered !== -20 && entered !== -40) return errnoOf(entered);
    const link = call(READLINK, place.dir, toBytes(part));
    if (typeof link === 'number') {
      if (!isLast) return errnoOf(entered);
      place.name = part; // not a link; if it does not exist, the caller will find out
      return 0;
    }
    if (++links > MAX_LINKS) return E.ELOOP;
    const target = Buffer.from(link).toString('latin1');
    if (target[0] !== '/') { todo = [...target.split('/'), ...todo]; continue; }
    // an absolute link means the program's view of the files
    place.close();
    const home = normalize(dir.name, true), parts = normalize(target, true);
    if (dir.name[0] !== '/' || home.some((p, i) => p !== parts[i])) return E.ENOTCAPABLE;
    todo = [...parts.slice(home.length), ...todo];
  }
  return 0;
}

// ---- the interface

const states = new WeakMap();
/** What a program has open and sees of the world. */
class State {
  memory = undefined; // the buffer getter's object
  buffer = undefined; bytes = undefined; view = undefined;
  files = [];

  constructor(args, env, preopens, stdio) {
    this.args = args.map((a) => Buffer.from(`${a}\0`));
    this.env = env.map((a) => Buffer.from(`${a}\0`));
    stdio.forEach((fd) => {
      const st = sys.stat(2, fd);
      if (typeof st === 'number') throw initError(errnoOf(st));
      const [type, base, inheriting] = capabilities(fd, st);
      this.files.push({ fd, type, base, inheriting, name: undefined, preopen: undefined, entries: undefined, stdio: true });
    });
    for (const [name, host] of preopens) {
      const fd = sys.open(host, C.O_RDONLY | C.O_DIRECTORY | 0x80000, 0);
      if (fd < 0) throw initError(errnoOf(fd));
      const mapped = Buffer.from(name);
      this.files.push({ fd, type: T_DIRECTORY, base: DIRECTORY_RIGHTS, inheriting: DIRECTORY_INHERITS, name: mapped.toString('latin1'), preopen: mapped, entries: undefined });
    }
  }

  /** The memory may have grown since the last call, or another thread may have made it grow. */
  refresh() {
    const buffer = memoryBuffer.call(this.memory);
    if (buffer === this.buffer) return;
    this.buffer = buffer;
    this.bytes = new Uint8Array(buffer);
    this.view = new DataView(buffer);
  }
  has(at, size) { return at + size <= this.bytes.length; }
  u32(at) { return this.view.getUint32(at, true); }
  setU32(at, v) { this.view.setUint32(at, v, true); }
  setU64(at, v) { this.view.setBigUint64(at, BigInt.asUintN(64, BigInt(v)), true); }
  text(at, len) { return Buffer.from(this.bytes.slice(at, at + len)).toString('latin1'); }

  /** An open file that has all of `needed`, or an error number. */
  file(fd, needed, inheriting = 0n) {
    const f = this.files[fd];
    if (f === undefined) return E.EBADF;
    return (needed & ~f.base) !== 0n || (inheriting & ~f.inheriting) !== 0n ? E.ENOTCAPABLE : f;
  }
  /** Where a path from an open directory leads, or an error number. */
  place(fd, needed, at, len, follow) {
    if (!this.has(at, len)) return E.EOVERFLOW;
    const dir = this.file(fd, needed);
    if (typeof dir === 'number') return dir;
    return dir.name === undefined ? E.ENOTDIR : resolve(dir, this.text(at, len), follow);
  }
  add(file) {
    let n = 0;
    while (this.files[n] !== undefined) n++;
    this.files[n] = file;
    return n;
  }
  /** The buffers that a vector of the program names, or an error number. */
  vectors(at, count) {
    if (!this.has(at, count * 8)) return E.EOVERFLOW;
    const list = [];
    let total = 0;
    for (let i = 0; i < count; i++) {
      const start = this.u32(at + i * 8), len = this.u32(at + i * 8 + 4);
      if (!this.has(start, len)) return E.EOVERFLOW;
      if (len > 0) list.push([start, len]);
      total += len;
    }
    if (total > 0x7fffffff) return E.EINVAL;
    list.total = total;
    return list;
  }
  /** Fills the buffers from a file. All of them are one read, which waits at most once. */
  read(f, list, offset, out) {
    let n;
    if (list.length <= 1) n = sys.read(f.fd, this.bytes, list[0]?.[0] ?? 0, list[0]?.[1] ?? 0, offset);
    else {
      const all = new Uint8Array(Math.min(list.total, 1 << 24));
      n = sys.read(f.fd, all, 0, all.length, offset);
      for (let done = 0, i = 0; done < n; i++) { const [at, len] = list[i]; this.bytes.set(all.subarray(done, Math.min(done + len, n)), at); done += len; }
    }
    if (n < 0) return errnoOf(n);
    this.setU32(out, n);
  }
  write(f, list, offset, out) {
    let n;
    if (list.length <= 1) n = sys.write(f.fd, this.bytes, list[0]?.[0] ?? 0, list[0]?.[1] ?? 0, offset);
    else {
      const all = new Uint8Array(list.total);
      let done = 0;
      for (const [at, len] of list) { all.set(this.bytes.subarray(at, at + len), done); done += len; }
      n = sys.write(f.fd, all, 0, all.length, offset);
    }
    if (n < 0) return errnoOf(n);
    this.setU32(out, n);
  }
  putStat(at, st) {
    this.bytes.fill(0, at, at + 64);
    this.setU64(at, st[0]);
    this.setU64(at + 8, st[7]);
    this.view.setUint8(at + 16, typeOf(st));
    this.setU64(at + 24, st[2]);
    this.setU64(at + 32, st[8]);
    for (let i = 0; i < 3; i++) this.setU64(at + 40 + i * 8, BigInt(st[10 + i * 2]) * 1000000000n + BigInt(st[11 + i * 2]));
  }
  /** Lists of strings: the arguments and the environment. */
  sizes(list, count, size) {
    if (!this.has(count, 4) || !this.has(size, 4)) return E.EOVERFLOW;
    this.setU32(count, list.length);
    this.setU32(size, list.reduce((n, s) => n + s.length, 0));
  }
  strings(list, table, at) {
    if (!this.has(table, list.length * 4) || !this.has(at, list.reduce((n, s) => n + s.length, 0))) return E.EOVERFLOW;
    list.forEach((s, i) => { this.setU32(table + i * 4, at); this.bytes.set(s, at); at += s.length; });
  }
}

function initError(errno) {
  const code = `UVWASI_${errorNames[errno - 1]}`;
  const err = new Error(`${code}, uvwasi_init`);
  err.errno = errno;
  err.code = code;
  err.syscall = 'uvwasi_init';
  return err;
}

class WASI {
  constructor(args, env, preopens, stdio) {
    permission.check('wasi');
    states.set(this, new State(args, env, preopens, stdio));
  }
}

/** Adds a call to the class: `types` has a letter for each argument, n for 32 bits and N for 64. */
function add(name, types, run) {
  const count = types.length;
  const method = { [name](...args) {
    const state = states.get(this);
    if (state === undefined) throw new TypeError('Illegal invocation');
    if (args.length !== count) return E.EINVAL;
    for (let i = 0; i < count; i++) {
      const a = args[i];
      if (types[i] === 'N') {
        if (typeof a !== 'bigint') return E.EINVAL;
        args[i] = BigInt.asUintN(64, a);
      } else {
        // the numbers of a program arrive as signed ones
        if (typeof a !== 'number' || (a !== a >>> 0 && a !== (a | 0))) return E.EINVAL;
        args[i] = a >>> 0;
      }
    }
    if (state.memory === undefined) throw new ERR_WASI_NOT_STARTED();
    state.refresh();
    return run(state, ...args) ?? 0;
  } }[name];
  Object.defineProperty(method, 'length', { __proto__: null, value: 0, configurable: true });
  WASI.prototype[name] = method;
}
/** The same for a call on an open file that needs some rights to it. */
const addFor = (name, types, needed, run) => add(name, types, (s, fd, ...rest) => {
  const f = s.file(fd, needed);
  return typeof f === 'number' ? f : run(s, f, ...rest);
});
const signed = (v) => Number(BigInt.asIntN(64, v));

add('args_get', 'nn', (s, table, at) => s.strings(s.args, table, at));
add('args_sizes_get', 'nn', (s, count, size) => s.sizes(s.args, count, size));
for (const [name, resolution] of [['clock_res_get', true], ['clock_time_get', false]]) {
  const run = (s, id, at) => {
    if (!s.has(at, 8)) return E.EOVERFLOW;
    const t = clock(id, resolution);
    if (t === undefined) return E.EINVAL;
    s.setU64(at, t);
  };
  // the second argument of clock_time_get is how exact the time should be: it always is
  add(name, resolution ? 'nn' : 'nNn', resolution ? run : (s, id, lag, at) => run(s, id, at));
}
add('environ_get', 'nn', (s, table, at) => s.strings(s.env, table, at));
add('environ_sizes_get', 'nn', (s, count, size) => s.sizes(s.env, count, size));

addFor('fd_advise', 'nNNn', R.FD_ADVISE, (s, f, offset, len, advice) => {
  if (advice > 5) return E.EINVAL;
  if (f.type === T_DIRECTORY) return E.EBADF;
  // Linux's order is normal, random, sequential, will need, don't need, no reuse
  return errnoOf(call(ADVISE, f.fd, signed(offset), signed(len), [0, 2, 1, 3, 4, 5][advice]));
});
addFor('fd_allocate', 'nNN', R.FD_ALLOCATE, (s, f, offset, len) => (len === 0n ? 0 : errnoOf(call(ALLOCATE, f.fd, signed(offset), signed(len)))));
add('fd_close', 'n', (s, fd) => {
  const f = s.file(fd, 0n);
  if (typeof f === 'number') return f;
  s.files[fd] = undefined;
  // the streams that the program was given belong to whoever gave them
  return f.stdio ? 0 : errnoOf(sys.close(f.fd));
});
addFor('fd_datasync', 'n', R.FD_DATASYNC, (s, f) => errnoOf(sys.fdop(5, f.fd, 0, 0)));
add('fd_fdstat_get', 'nn', (s, fd, at) => {
  if (!s.has(at, 24)) return E.EOVERFLOW;
  const f = s.file(fd, 0n);
  if (typeof f === 'number') return f;
  const flags = call(GET_FLAGS, f.fd);
  if (flags < 0) return errnoOf(flags);
  s.view.setUint8(at, f.type);
  s.view.setUint16(at + 2, flags & 0xffff, true);
  s.setU64(at + 8, f.base);
  s.setU64(at + 16, f.inheriting);
});
const FDFLAG_APPEND = 1, FDFLAG_DSYNC = 2, FDFLAG_NONBLOCK = 4, FDFLAG_RSYNC = 8, FDFLAG_SYNC = 16;
const hostFlags = (flags) => (flags & FDFLAG_APPEND ? C.O_APPEND : 0) | (flags & FDFLAG_DSYNC ? C.O_DSYNC : 0) | (flags & FDFLAG_NONBLOCK ? C.O_NONBLOCK : 0) | (flags & (FDFLAG_RSYNC | FDFLAG_SYNC) ? C.O_SYNC : 0);
addFor('fd_fdstat_set_flags', 'nn', R.FD_FDSTAT_SET_FLAGS, (s, f, flags) => errnoOf(call(SET_FLAGS, f.fd, hostFlags(flags))));
add('fd_fdstat_set_rights', 'nNN', (s, fd, base, inheriting) => {
  const f = s.file(fd, base, inheriting);
  if (typeof f === 'number') return f;
  f.base = base;
  f.inheriting = inheriting;
});
add('fd_filestat_get', 'nn', (s, fd, at) => {
  if (!s.has(at, 64)) return E.EOVERFLOW;
  const f = s.file(fd, R.FD_FILESTAT_GET);
  if (typeof f === 'number') return f;
  const st = sys.stat(2, f.fd);
  if (typeof st === 'number') return errnoOf(st);
  s.putStat(at, st);
});
addFor('fd_filestat_set_size', 'nN', R.FD_FILESTAT_SET_SIZE, (s, f, size) => errnoOf(sys.fdop(3, f.fd, signed(size), 0)));

/** Sets times as the flags say: each stays, becomes the one given, or the present one. */
function setTimes(set, atime, mtime, flags) {
  const ATIME = 1, ATIME_NOW = 2, MTIME = 4, MTIME_NOW = 8, NOW = 0x3fffffff, OMIT = 0x3ffffffe;
  if (flags > 15 || (flags & 3) === 3 || (flags & 12) === 12) return E.EINVAL;
  const parts = (t, given, now) => (flags & given ? [Number(t / 1000000000n), Number(t % 1000000000n)] : [0, flags & now ? NOW : OMIT]);
  return errnoOf(set(...parts(atime, ATIME, ATIME_NOW), ...parts(mtime, MTIME, MTIME_NOW)));
}
addFor('fd_filestat_set_times', 'nNNn', R.FD_FILESTAT_SET_TIMES, (s, f, atime, mtime, flags) => setTimes((...times) => sys.utimes(f.fd, ...times, 0), atime, mtime, flags));

for (const [name, isRead, isPositioned] of [['fd_pread', true, true], ['fd_pwrite', false, true], ['fd_read', true, false], ['fd_write', false, false]]) {
  const needed = (isRead ? R.FD_READ : R.FD_WRITE) | (isPositioned ? R.FD_SEEK : 0n);
  const run = (s, fd, at, count, offset, out) => {
    const list = s.vectors(at, count);
    if (typeof list === 'number') return list;
    if (!s.has(out, 4)) return E.EOVERFLOW;
    const f = s.file(fd, needed);
    if (typeof f === 'number') return f;
    if (offset < 0 && isPositioned) return E.EINVAL;
    return isRead ? s.read(f, list, offset, out) : s.write(f, list, offset, out);
  };
  add(name, isPositioned ? 'nnnNn' : 'nnnn', isPositioned ? (s, fd, at, count, offset, out) => run(s, fd, at, count, signed(offset), out) : (s, fd, at, count, out) => run(s, fd, at, count, -1, out));
}

add('fd_prestat_get', 'nn', (s, fd, at) => {
  if (!s.has(at, 8)) return E.EOVERFLOW;
  const f = s.file(fd, 0n);
  if (typeof f === 'number') return f;
  if (f.preopen === undefined) return E.EINVAL;
  s.setU32(at, 0); // a directory, the only kind there is
  s.setU32(at + 4, f.preopen.length);
});
add('fd_prestat_dir_name', 'nnn', (s, fd, at, len) => {
  if (!s.has(at, len)) return E.EOVERFLOW;
  const f = s.file(fd, 0n);
  if (typeof f === 'number') return f;
  if (f.preopen === undefined) return E.EBADF;
  if (len < f.preopen.length) return E.ENOBUFS;
  s.bytes.set(f.preopen, at);
});

add('fd_readdir', 'nnnNn', (s, fd, at, size, cookie, out) => {
  if (!s.has(at, size) || !s.has(out, 4)) return E.EOVERFLOW;
  const f = s.file(fd, R.FD_READDIR);
  if (typeof f === 'number') return f;
  if (f.name === undefined) return E.ENOTDIR;
  if (cookie === 0n || f.entries === undefined) {
    const list = call(READDIR, f.fd);
    if (typeof list === 'number') return errnoOf(list);
    f.entries = list;
  }
  // entries are written until one does not fit: a buffer that is full tells that there are more
  let used = 0;
  for (let i = Number(cookie); i * 2 < f.entries.length && used < size; i++) {
    const name = new Uint8Array(f.entries[i * 2]), entry = new Uint8Array(24 + name.length), view = new DataView(entry.buffer);
    view.setBigUint64(0, BigInt(i + 1), true);
    view.setUint32(16, name.length, true);
    view.setUint8(20, typesByMode[f.entries[i * 2 + 1] << 12] ?? 0);
    entry.set(name, 24);
    const part = entry.subarray(0, size - used);
    s.bytes.set(part, at + used);
    used += part.length;
  }
  s.setU32(out, used);
});
add('fd_renumber', 'nn', (s, from, to) => {
  const f = s.file(from, 0n), old = s.file(to, 0n);
  if (typeof f === 'number') return f;
  if (typeof old === 'number') return old;
  if (from === to) return 0;
  s.files[to] = f;
  s.files[from] = undefined;
  if (!old.stdio) return errnoOf(sys.close(old.fd));
});
add('fd_seek', 'nNnn', (s, fd, offset, whence, out) => {
  if (!s.has(out, 8)) return E.EOVERFLOW;
  const f = s.file(fd, R.FD_SEEK);
  if (typeof f === 'number') return f;
  if (whence > 2) return E.EINVAL;
  const r = call(SEEK, f.fd, signed(offset), whence);
  if (r < 0) return errnoOf(r);
  s.setU64(out, r);
});
addFor('fd_sync', 'n', R.FD_SYNC, (s, f) => errnoOf(sys.fdop(4, f.fd, 0, 0)));
add('fd_tell', 'nn', (s, fd, out) => {
  if (!s.has(out, 8)) return E.EOVERFLOW;
  const f = s.file(fd, R.FD_TELL);
  if (typeof f === 'number') return f;
  const r = call(SEEK, f.fd, 0, 1);
  if (r < 0) return errnoOf(r);
  s.setU64(out, r);
});

/** A call on one path: it runs with the place where that leads. */
const onPath = (s, fd, needed, at, len, follow, run) => {
  const place = s.place(fd, needed, at, len, follow);
  if (typeof place === 'number') return place;
  try { return run(place); } finally { place.close(); }
};
add('path_create_directory', 'nnn', (s, fd, at, len) => onPath(s, fd, R.PATH_CREATE_DIRECTORY, at, len, false, (place) => errnoOf(place.call(MKDIR, 0o777))));
add('path_filestat_get', 'nnnnn', (s, fd, flags, at, len, out) => {
  if (!s.has(out, 64)) return E.EOVERFLOW;
  return onPath(s, fd, R.PATH_FILESTAT_GET, at, len, (flags & 1) === 1, (place) => {
    const st = place.call(STAT);
    if (typeof st === 'number') return errnoOf(st);
    s.putStat(out, st);
  });
});
add('path_filestat_set_times', 'nnnnNNn', (s, fd, flags, at, len, atime, mtime, which) =>
  onPath(s, fd, R.PATH_FILESTAT_SET_TIMES, at, len, (flags & 1) === 1, (place) => setTimes((...times) => place.call(UTIMES, ...times), atime, mtime, which)));
/** A call on two paths, of which the second is not followed. */
const onPaths = (s, fromFd, fromNeeded, fromAt, fromLen, follow, toFd, toNeeded, toAt, toLen, op) =>
  onPath(s, fromFd, fromNeeded, fromAt, fromLen, follow, (from) => onPath(s, toFd, toNeeded, toAt, toLen, false, (to) => errnoOf(from.call(op, to.dir, toBytes(to.name)))));
add('path_link', 'nnnnnnn', (s, fromFd, flags, fromAt, fromLen, toFd, toAt, toLen) =>
  onPaths(s, fromFd, R.PATH_LINK_SOURCE, fromAt, fromLen, (flags & 1) === 1, toFd, R.PATH_LINK_TARGET, toAt, toLen, LINK));
add('path_open', 'nnnnnNNnn', (s, dirFd, dirFlags, at, len, how, base, inheriting, flags, out) => {
  const CREATE = 1, DIRECTORY = 2, EXCLUSIVE = 4, TRUNCATE = 8;
  if (!s.has(at, len) || !s.has(out, 4)) return E.EOVERFLOW;
  let needed = R.PATH_OPEN;
  if (how & CREATE) needed |= R.PATH_CREATE_FILE;
  if (how & TRUNCATE) needed |= R.PATH_FILESTAT_SET_SIZE;
  const dir = s.file(dirFd, needed, base | inheriting);
  if (typeof dir === 'number') return dir;
  if ((how & CREATE) && (how & DIRECTORY)) return E.EINVAL;
  // Node follows links also when told not to; here that never leads out of the directory
  return onPath(s, dirFd, needed, at, len, !((how & CREATE) && (how & EXCLUSIVE)), (place) => {
    if ((how & CREATE) && s.bytes[at + len - 1] === 47) return E.EISDIR;
    const reads = (base & READS) !== 0n, writes = (base & WRITES) !== 0n;
    const open = (reads && writes ? C.O_RDWR : writes ? C.O_WRONLY : C.O_RDONLY) | hostFlags(flags) | (how & CREATE ? C.O_CREAT : 0) | (how & DIRECTORY ? C.O_DIRECTORY : 0) |
      (how & EXCLUSIVE ? C.O_EXCL : 0) | (how & TRUNCATE ? C.O_TRUNC : 0);
    const fd = place.call(OPEN, open, 0o666);
    if (fd < 0) return errnoOf(fd);
    const [type, most, mostInheriting] = capabilities(fd, sys.stat(2, fd)), { inside } = place;
    const name = type === T_DIRECTORY ? [dir.name === '/' ? '' : dir.name, ...inside].join('/') || '/' : undefined;
    s.setU32(out, s.add({ fd, type, base: base & most, inheriting: inheriting & mostInheriting, name, preopen: undefined, entries: undefined }));
  });
});
add('path_readlink', 'nnnnnn', (s, fd, at, len, to, size, out) => {
  if (!s.has(to, size) || !s.has(out, 4)) return E.EOVERFLOW;
  return onPath(s, fd, R.PATH_READLINK, at, len, false, (place) => {
    const link = place.call(READLINK);
    if (typeof link === 'number') return errnoOf(link);
    // as in Node, there must be room for a zero after it
    if (link.byteLength >= size) return E.ENOBUFS;
    s.bytes.set(new Uint8Array(link), to);
    s.bytes[to + link.byteLength] = 0;
    s.setU32(out, link.byteLength);
  });
});
add('path_remove_directory', 'nnn', (s, fd, at, len) => onPath(s, fd, R.PATH_REMOVE_DIRECTORY, at, len, false, (place) => errnoOf(place.call(RMDIR))));
add('path_rename', 'nnnnnn', (s, fromFd, fromAt, fromLen, toFd, toAt, toLen) =>
  onPaths(s, fromFd, R.PATH_RENAME_SOURCE, fromAt, fromLen, false, toFd, R.PATH_RENAME_TARGET, toAt, toLen, RENAME));
add('path_symlink', 'nnnnn', (s, textAt, textLen, fd, at, len) => {
  if (!s.has(textAt, textLen)) return E.EOVERFLOW;
  const text = s.text(textAt, textLen);
  if (text === '' || text.includes('\0')) return E.EINVAL;
  if (text[0] === '/') return E.EPERM;
  return onPath(s, fd, R.PATH_SYMLINK, at, len, false, (place) => {
    // a link that leads out would be of no use here, and a trap for others
    if (normalize([...place.names, text].join('/'), s.files[fd].name === '/') === null) return E.ENOTCAPABLE;
    return errnoOf(place.call(SYMLINK, 0, toBytes(text)));
  });
});
add('path_unlink_file', 'nnn', (s, fd, at, len) => onPath(s, fd, R.PATH_UNLINK_FILE, at, len, false, (place) => errnoOf(place.call(UNLINK))));

add('poll_oneoff', 'nnnn', (s, subs, events, count, out) => {
  const POLLIN = 1, POLLOUT = 4, POLLERR = 8, POLLHUP = 16, POLLNVAL = 32;
  if (!s.has(subs, count * 48) || !s.has(events, count * 32) || !s.has(out, 4)) return E.EOVERFLOW;
  if (count === 0) return E.EINVAL;
  const ready = [], clocks = [], waits = [], fds = [];
  for (let i = 0; i < count; i++) {
    const at = subs + i * 48, type = s.view.getUint8(at + 8), sub = { user: s.view.getBigUint64(at, true), type, error: 0, hangup: false };
    if (type === 0) {
      const now = clock(s.u32(at + 16), false), timeout = s.view.getBigUint64(at + 24, true);
      if (now === undefined) { sub.error = E.EINVAL; ready.push(sub); continue; }
      const absolute = (s.view.getUint16(at + 40, true) & 1) === 1;
      sub.wait = absolute ? (timeout > now ? timeout - now : 0n) : timeout;
      clocks.push(sub);
    } else if (type === 1 || type === 2) {
      const f = s.file(s.u32(at + 16), R.POLL_FD_READWRITE);
      if (typeof f === 'number') { sub.error = f; ready.push(sub); continue; }
      waits.push(sub);
      fds.push(f.fd, type === 1 ? POLLIN : POLLOUT);
    } else return E.EINVAL;
  }
  const start = clock(1, false), shortest = clocks.reduce((least, c) => (least === undefined || c.wait < least ? c.wait : least), undefined);
  while (true) {
    const elapsed = clock(1, false) - start;
    let timeout = -1;
    if (ready.length > 0) timeout = 0;
    else if (shortest !== undefined) timeout = shortest <= elapsed ? 0 : Number((shortest - elapsed + 999999n) / 1000000n);
    const found = sys.poll(fds, Math.min(timeout, 0x7fffffff));
    if (typeof found === 'number') { if (found === -4) continue; return errnoOf(found); }
    waits.forEach((sub, i) => {
      if (found[i] === 0) return;
      if (found[i] & POLLNVAL) sub.error = E.EBADF;
      else if (found[i] & POLLERR) sub.error = E.EIO;
      sub.hangup = (found[i] & POLLHUP) !== 0;
      ready.push(sub);
    });
    const passed = clock(1, false) - start;
    if (ready.length === 0 || clocks.some((c) => c.wait <= passed)) for (const c of clocks) if (c.wait <= passed) ready.push(c);
    if (ready.length > 0) break;
  }
  ready.forEach((sub, i) => {
    const at = events + i * 32;
    s.bytes.fill(0, at, at + 32);
    s.setU64(at, sub.user);
    s.view.setUint16(at + 8, sub.error, true);
    s.view.setUint8(at + 10, sub.type);
    s.view.setUint16(at + 24, sub.hangup ? 1 : 0, true);
  });
  s.setU32(out, ready.length);
});
add('proc_exit', 'n', (s, code) => { process.reallyExit(code); });
// signals of WASI by number, as numbers of Linux
const signals = [undefined, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31];
add('proc_raise', 'n', (s, signal) => (signals[signal] === undefined ? E.ENOSYS : errnoOf(sys.kill(process.pid, signals[signal]))));
add('random_get', 'nn', (s, at, len) => {
  if (!s.has(at, len)) return E.EOVERFLOW;
  return errnoOf(call(RANDOM, s.bytes, at, len));
});
add('sched_yield', '', () => 0);
// programs get no sockets from Node, except as one of the three streams
add('sock_accept', 'nnn', (s, fd, flags, out) => (!s.has(out, 4) ? E.EOVERFLOW : s.files[fd] === undefined ? E.EBADF : E.ENOTSOCK));
add('sock_recv', 'nnnnnn', (s, fd, at, count, flags, out, outFlags) => {
  const list = s.vectors(at, count);
  if (typeof list === 'number') return list;
  if (!s.has(out, 4) || !s.has(outFlags, 2)) return E.EOVERFLOW;
  return s.files[fd] === undefined ? E.EBADF : E.ENOTSOCK;
});
add('sock_send', 'nnnnn', (s, fd, at, count, flags, out) => {
  const list = s.vectors(at, count);
  if (typeof list === 'number') return list;
  if (!s.has(out, 4)) return E.EOVERFLOW;
  return s.files[fd] === undefined ? E.EBADF : E.ENOTSOCK;
});
add('sock_shutdown', 'nn', () => E.ENOTSUP);

WASI.prototype._setMemory = function _setMemory(memory) {
  try { memoryBuffer.call(memory); } catch { throw Object.assign(new TypeError('"instance.exports.memory" property must be a WebAssembly.Memory object'), { code: 'ERR_INVALID_ARG_TYPE' }); }
  states.get(this).memory = memory;
};

module.exports = { WASI };
