'use strict';
// Files held in memory: a tree of entries, one Map per directory.
const { posix } = require('path');
const { codes: { ERR_INVALID_STATE }, uvException } = require('internal/errors');
const { VirtualProvider } = require('internal/vfs/provider');
const { MemoryFileHandle, decodeOpenFlags } = require('internal/vfs/file_handle');
const { createFileStats, createDirectoryStats, createSymlinkStats, newIno } = require('internal/vfs/stats');
const { Dirent } = require('internal/fs_utils');
const { UV_DIRENT_FILE, UV_DIRENT_DIR, UV_DIRENT_LINK } = require('internal/constants').fs;
const ENOENT = -2, EEXIST = -17, ENOTDIR = -20, EISDIR = -21, EINVAL = -22, EROFS = -30, ENOTEMPTY = -39, ELOOP = -40;
const kMaxSymlinkDepth = 40;
const kRoot = Symbol('kRoot');
const TYPE_FILE = 0, TYPE_DIR = 1, TYPE_SYMLINK = 2;
const direntTypes = [UV_DIRENT_FILE, UV_DIRENT_DIR, UV_DIRENT_LINK];

class MemoryEntry {
  constructor(type, options) {
    this.type = type;
    this.mode = options?.mode ?? (type === TYPE_DIR ? 0o755 : 0o644);
    this.content = type === TYPE_FILE ? Buffer.alloc(0) : null;
    this.contentProvider = null; // a function giving the content of a file at each read
    this.target = null;
    this.children = type === TYPE_DIR ? new Map() : null;
    this.populate = null; // a function that fills a directory when it is first looked into
    this.populated = true;
    this.nlink = 1;
    this.uid = this.gid = 0;
    this.atime = this.mtime = this.ctime = this.birthtime = Date.now();
  }
  getContentSync() {
    if (this.contentProvider === null) return this.content;
    const result = this.contentProvider();
    if (typeof result?.then === 'function') throw new ERR_INVALID_STATE('cannot use sync API with async content provider');
    return typeof result === 'string' ? Buffer.from(result) : result;
  }
  async getContentAsync() {
    if (this.contentProvider === null) return this.content;
    const result = await this.contentProvider();
    return typeof result === 'string' ? Buffer.from(result) : result;
  }
  isDynamic() { return this.contentProvider !== null; }
  isFile() { return this.type === TYPE_FILE; }
  isDirectory() { return this.type === TYPE_DIR; }
  isSymbolicLink() { return this.type === TYPE_SYMLINK; }
}

/** The children of a directory, filling it first if that was left for later. */
function childrenOf(dir) {
  if (dir.populated || !dir.populate) return dir.children;
  dir.populated = true;
  const add = (name, type, options, fields) => dir.children.set(name, Object.assign(new MemoryEntry(type, options), fields));
  try {
    dir.populate({
      addFile(name, content, options) {
        add(name, TYPE_FILE, options, typeof content === 'function' ? { contentProvider: content } : { content: typeof content === 'string' ? Buffer.from(content) : content });
      },
      addDirectory(name, populate, options) { add(name, TYPE_DIR, options, typeof populate === 'function' ? { populate, populated: false } : {}); },
      addSymlink(name, target, options) { add(name, TYPE_SYMLINK, options, { target }); },
    });
  } catch (err) { dir.populated = false; throw err; }
  return dir.children;
}
const below = (dir, name) => (dir === '/' ? `/${name}` : `${dir}/${name}`);
const touch = (...dirs) => { for (const d of dirs) d.mtime = d.ctime = Date.now(); };
const toMs = (time) => (typeof time === 'number' ? time * 1000 : typeof time === 'string' && +time == time ? +time * 1000 : typeof time === 'string' ? Date.now() : +time);

class MemoryProvider extends VirtualProvider {
  #readonly = false;
  #statWatchers = new Map();
  constructor() { super(); this[kRoot] = new MemoryEntry(TYPE_DIR); }
  get readonly() { return this.#readonly; }
  get supportsSymlinks() { return true; }
  get supportsWatch() { return true; }
  setReadOnly() { this.#readonly = true; }

  #normalize(path) { return posix.resolve('/', path.replaceAll('\\', '/')); }
  #checkWritable(syscall, path) { if (this.#readonly) throw uvException(EROFS, syscall, path); }
  /** Walks to a path: the entry and its path without links, or an error number. */
  #walk(path, follow = true, depth = 0) {
    let at = { entry: this[kRoot], path: '/' };
    for (const name of this.#normalize(path).split('/')) {
      if (name === '') continue;
      at = this.#child(at, name, depth);
      if (typeof at === 'number') return at;
    }
    return follow ? this.#through(at, depth) : at;
  }
  #child(at, name, depth = 0) {
    at = this.#through(at, depth);
    if (typeof at === 'number') return at;
    if (!at.entry.isDirectory()) return ENOTDIR;
    const entry = childrenOf(at.entry).get(name);
    return entry === undefined ? ENOENT : { entry, path: below(at.path, name) };
  }
  /** Where a symbolic link leads. */
  #through(at, depth = 0) {
    if (!at.entry.isSymbolicLink()) return at;
    if (depth >= kMaxSymlinkDepth) return ELOOP;
    return this.#walk(posix.resolve(posix.dirname(at.path), at.entry.target.replaceAll('\\', '/')), true, depth + 1);
  }
  /** The entry at a path; as in Node, a file used as a directory counts as missing here. */
  #get(path, syscall, follow) {
    const at = this.#walk(path, follow);
    if (typeof at === 'number') throw uvException(at === ENOTDIR ? ENOENT : at, syscall, path);
    return at.entry;
  }
  /** The directory a path is in, and its name there. */
  #parent(path, syscall) {
    const full = this.#normalize(path);
    const at = this.#walk(posix.dirname(full));
    const errno = typeof at === 'number' ? at : at.entry.isDirectory() ? 0 : ENOTDIR;
    if (errno !== 0) throw uvException(errno, syscall, path);
    return { dir: at.entry, children: childrenOf(at.entry), name: posix.basename(full), path: at.path };
  }
  #stats(entry, size, bigint) {
    const options = { mode: entry.mode, nlink: entry.nlink, uid: entry.uid, gid: entry.gid, ino: entry.ino ??= newIno(), atimeMs: entry.atime, mtimeMs: entry.mtime, ctimeMs: entry.ctime, birthtimeMs: entry.birthtime, bigint };
    if (entry.isDirectory()) return createDirectoryStats(options);
    if (entry.isSymbolicLink()) return createSymlinkStats(entry.target.length, options);
    return createFileStats(size ?? entry.getContentSync().length, options);
  }

  openSync(path, flags, mode) {
    const access = decodeOpenFlags(flags);
    if (access.writable || access.create) this.#checkWritable('open', path);
    const at = this.#walk(path);
    let entry = at.entry;
    if (entry === undefined) {
      if (at === ELOOP || !access.create) throw uvException(at === ELOOP ? ELOOP : ENOENT, 'open', path);
      const { dir, children, name } = this.#parent(path, 'open');
      entry = new MemoryEntry(TYPE_FILE, { mode });
      children.set(name, entry);
      touch(dir);
    } else if (access.create && access.exclusive) throw uvException(EEXIST, 'open', path);
    if (entry.isDirectory()) throw uvException(EISDIR, 'open', path);
    return new MemoryFileHandle(this.#normalize(path), flags, mode ?? entry.mode, entry.content, entry, (size, bigint) => this.#stats(entry, entry.isDynamic() ? undefined : size, bigint), () => this.#readonly);
  }
  statSync(path, options) { return this.#stats(this.#get(path, 'stat'), undefined, options?.bigint); }
  lstatSync(path, options) { return this.#stats(this.#get(path, 'lstat', false), undefined, options?.bigint); }
  readdirSync(path, options) {
    const top = this.#get(path, 'scandir');
    if (!top.isDirectory()) throw uvException(ENOTDIR, 'scandir', path);
    const full = this.#normalize(path);
    const out = [], within = new Set();
    // `within` holds the directories being listed, so that a link to one of them ends the descent
    const list = (dir, at, prefix) => {
      within.add(dir);
      for (const [name, child] of childrenOf(dir)) {
        out.push(options?.withFileTypes ? new Dirent(prefix + name, full, direntTypes[child.type]) : prefix + name);
        if (!options?.recursive) continue;
        const real = child.isSymbolicLink() ? this.#walk(below(at, name)).entry : child;
        if (real?.isDirectory() && !within.has(real)) list(real, below(at, name), `${prefix}${name}/`);
      }
      within.delete(dir);
    };
    list(top, full, '');
    return out;
  }
  mkdirSync(path, options) {
    this.#checkWritable('mkdir', path);
    const at = this.#walk(path);
    if (typeof at !== 'number') {
      if (options?.recursive && at.entry.isDirectory()) return undefined;
      throw uvException(EEXIST, 'mkdir', path);
    }
    if (!options?.recursive) {
      const { dir, children, name } = this.#parent(path, 'mkdir');
      children.set(name, new MemoryEntry(TYPE_DIR, options));
      touch(dir);
      return undefined;
    }
    let first, asked = '/', dir = { entry: this[kRoot], path: '/' };
    for (const name of this.#normalize(path).split('/').slice(1)) {
      asked = below(asked, name);
      let next = this.#child(dir, name);
      if (next === ENOENT) {
        childrenOf(dir.entry).set(name, new MemoryEntry(TYPE_DIR, options));
        touch(dir.entry);
        first ??= asked;
        next = this.#child(dir, name);
      }
      if (typeof next !== 'number') next = this.#through(next);
      if (typeof next === 'number' || !next.entry.isDirectory()) throw uvException(typeof next === 'number' ? next : ENOTDIR, 'mkdir', path);
      dir = next;
    }
    return first;
  }
  rmdirSync(path) {
    this.#checkWritable('rmdir', path);
    const entry = this.#get(path, 'rmdir', false);
    if (!entry.isDirectory()) throw uvException(ENOTDIR, 'rmdir', path);
    if (childrenOf(entry).size > 0) throw uvException(ENOTEMPTY, 'rmdir', path);
    const { dir, children, name } = this.#parent(path, 'rmdir');
    children.delete(name);
    touch(dir);
  }
  unlinkSync(path) {
    this.#checkWritable('unlink', path);
    const entry = this.#get(path, 'unlink', false);
    if (entry.isDirectory()) throw uvException(EISDIR, 'unlink', path);
    const { dir, children, name } = this.#parent(path, 'unlink');
    children.delete(name);
    entry.nlink--;
    entry.ctime = Date.now();
    touch(dir);
  }
  renameSync(oldPath, newPath) {
    this.#checkWritable('rename', oldPath);
    const entry = this.#get(oldPath, 'rename', false);
    const from = this.#parent(oldPath, 'rename'), to = this.#parent(newPath, 'rename');
    if (entry.isDirectory() && `${to.path}/`.startsWith(`${posix.join(from.path, from.name)}/`)) throw uvException(EINVAL, 'rename', oldPath);
    const old = to.children.get(to.name);
    if (old === entry) return;
    if (old !== undefined) {
      if (old.isDirectory() !== entry.isDirectory()) throw uvException(old.isDirectory() ? EISDIR : ENOTDIR, 'rename', newPath);
      if (old.isDirectory() && childrenOf(old).size > 0) throw uvException(ENOTEMPTY, 'rename', newPath);
      old.nlink--;
    }
    from.children.delete(from.name);
    to.children.set(to.name, entry);
    touch(from.dir, to.dir);
  }
  linkSync(existingPath, newPath) {
    this.#checkWritable('link', newPath);
    const entry = this.#get(existingPath, 'link');
    if (!entry.isFile()) throw uvException(EINVAL, 'link', existingPath);
    this.#add(newPath, 'link', entry);
    entry.nlink++;
  }
  symlinkSync(target, path, type) {
    this.#checkWritable('symlink', path);
    this.#add(path, 'symlink', Object.assign(new MemoryEntry(TYPE_SYMLINK), { target }));
  }
  #add(path, syscall, entry) {
    if (typeof this.#walk(path, false) !== 'number') throw uvException(EEXIST, syscall, path);
    const { dir, children, name } = this.#parent(path, syscall);
    children.set(name, entry);
    touch(dir);
  }
  readlinkSync(path, options) {
    const entry = this.#get(path, 'readlink', false);
    if (!entry.isSymbolicLink()) throw uvException(EINVAL, 'readlink', path);
    return entry.target;
  }
  realpathSync(path, options) {
    const at = this.#walk(path);
    if (typeof at === 'number') throw uvException(at === ELOOP ? ELOOP : ENOENT, 'realpath', path);
    return at.path;
  }
  #change(path, syscall, follow, fields) { Object.assign(this.#get(path, syscall, follow), fields, { ctime: Date.now() }); }
  chmodSync(path, mode) { this.#change(path, 'chmod', true, { mode: mode & 0o7777 }); }
  lchmodSync(path, mode) { this.#change(path, 'chmod', false, { mode: mode & 0o7777 }); }
  chownSync(path, uid, gid) { this.#change(path, 'chown', true, { ...(uid >= 0 && { uid }), ...(gid >= 0 && { gid }) }); }
  lchownSync(path, uid, gid) { this.#change(path, 'chown', false, { ...(uid >= 0 && { uid }), ...(gid >= 0 && { gid }) }); }
  utimesSync(path, atime, mtime) { this.#change(path, 'utime', true, { atime: toMs(atime), mtime: toMs(mtime) }); }
  lutimesSync(path, atime, mtime) { this.#change(path, 'utime', false, { atime: toMs(atime), mtime: toMs(mtime) }); }

  watch(path, options) { return new (require('internal/vfs/watcher').VFSWatcher)(this, this.#normalize(path), options); }
  watchAsync(path, options) { return require('internal/vfs/watcher').watchAsync(this, this.#normalize(path), options); }
  watchFile(path, options, listener) {
    path = this.#normalize(path);
    let watcher = this.#statWatchers.get(path);
    if (watcher === undefined) this.#statWatchers.set(path, watcher = new (require('internal/vfs/watcher').VFSStatWatcher)(this, path, options));
    if (listener) watcher.addListener('change', listener);
    return watcher;
  }
  unwatchFile(path, listener) {
    path = this.#normalize(path);
    const watcher = this.#statWatchers.get(path);
    if (watcher === undefined) return;
    if (listener) watcher.removeListener('change', listener); else watcher.removeAllListeners('change');
    if (watcher.listenerCount('change') === 0) { watcher.stop(); this.#statWatchers.delete(path); }
  }
}
// Nothing here waits for anything, so the asynchronous form is the synchronous one in a promise.
for (const name of ['open', 'stat', 'lstat', 'readdir', 'mkdir', 'rmdir', 'unlink', 'rename', 'link', 'symlink', 'readlink', 'realpath']) {
  const sync = `${name}Sync`;
  Object.defineProperty(MemoryProvider.prototype, name, { __proto__: null, value: { async [name](...args) { return this[sync](...args); } }[name], writable: true, configurable: true, enumerable: false });
}
/** A provider of files that nobody can change: `files` has a function giving the content for each path. */
function createReadOnly(files) {
  const provider = new MemoryProvider(), fileMode = { mode: 0o444 }, dirMode = { mode: 0o555 };
  const tree = { __proto__: null };
  for (const [name, content] of files) {
    const parts = posix.resolve('/', name.replaceAll('\\', '/')).split('/').filter(Boolean), last = parts.pop();
    let at = tree;
    for (const part of parts) { if (typeof at[part] !== 'object') at[part] = { __proto__: null }; at = at[part]; }
    if (last !== undefined) at[last] = content;
  }
  const fill = (children) => (dir) => {
    for (const name of Object.keys(children)) {
      const child = children[name];
      if (typeof child === 'function') dir.addFile(name, child, fileMode); else dir.addDirectory(name, fill(child), dirMode);
    }
  };
  provider[kRoot] = Object.assign(new MemoryEntry(TYPE_DIR, dirMode), { populate: fill(tree), populated: false });
  provider.setReadOnly();
  return provider;
}

module.exports = { MemoryProvider, createReadOnly };
