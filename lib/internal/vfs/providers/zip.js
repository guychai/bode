'use strict';
// A ZIP archive as a file system. A file is unpacked when it is opened, and packed again when it is closed.
const { codes: { ERR_INVALID_ARG_TYPE }, uvException } = require('internal/errors');
const { VirtualProvider } = require('internal/vfs/provider');
const { VirtualFileHandle, decodeOpenFlags, kAccess, toBuffer, decode } = require('internal/vfs/file_handle');
const { createFileStats, createDirectoryStats } = require('internal/vfs/stats');
const { Dirent } = require('internal/fs_utils');
const { UV_DIRENT_DIR, UV_DIRENT_FILE } = require('internal/constants').fs;
const { ZipBuffer, ZipFile } = require('internal/zip/archive');
const { sync, async } = require('internal/zip/io');
const kEmpty = Buffer.alloc(0);
const ENOENT = -2, EBADF = -9, EEXIST = -17, ENOTDIR = -20, EISDIR = -21, EINVAL = -22, EROFS = -30, ENOTEMPTY = -39;
const nameOf = (path) => (path[0] === '/' ? path.slice(1) : path);

// A ZipBuffer has no separate methods where nothing has to be waited for.
const kSync = {
  run: sync.run,
  get: (zip, name) => (zip.getSync ? zip.getSync(name) : zip.get(name)), content: (entry) => entry.contentSync(),
  add: (zip, ...args) => zip.addSync(...args), remove: (zip, name) => (zip.deleteSync ? zip.deleteSync(name) : zip.delete(name)),
};
const kAsync = {
  run: async.run,
  get: (zip, name) => zip.get(name), content: (entry) => entry.content(),
  add: (zip, ...args) => zip.add(...args), remove: (zip, name) => zip.delete(name),
};

class ZipFileHandle extends VirtualFileHandle {
  #zip; #name; #bytes; #size; #dirty; #entryMode; #modified;
  constructor(path, flags, mode, zip, name, content, entry, dirty) {
    super(path, flags, mode);
    this.#zip = zip; this.#name = name; this.#bytes = content; this.#size = content.length; this.#dirty = dirty;
    this.#entryMode = entry === null ? this.mode : entry.mode || 0o644;
    this.#modified = entry?.modified ?? null;
  }
  #resize(size) {
    if (!(size <= this.#bytes.length)) { // also what is no number, which alloc() refuses
      const grown = Buffer.alloc(Math.max(size, this.#bytes.length * 2));
      this.#bytes.copy(grown, 0, 0, this.#size);
      this.#bytes = grown;
    } else if (size > this.#size) this.#bytes.fill(0, this.#size, size);
    this.#size = size;
  }
  #check(kind) { if (!this[kAccess][kind === 'read' ? 'readable' : 'writable']) throw uvException(EBADF, kind); }
  readSync(buffer, offset, length, position) {
    this.#check('read');
    const current = position == null || position === -1, from = current ? this.position : Number(position);
    const n = Math.min(length, Math.max(0, this.#size - from));
    if (n > 0) this.#bytes.copy(buffer, offset, from, from + n);
    if (current) this.position = from + n;
    return n;
  }
  async read(buffer, ...rest) { return { __proto__: null, bytesRead: this.readSync(buffer, ...rest), buffer }; }
  writeSync(buffer, offset, length, position) {
    this.#check('write');
    const current = position == null || position === -1;
    const at = this[kAccess].append ? this.#size : current ? this.position : Number(position);
    if (!(at + length <= this.#size)) this.#resize(at + length);
    buffer.copy(this.#bytes, at, offset, offset + length);
    this.#dirty = true;
    if (current) this.position = at + length;
    return length;
  }
  async write(buffer, ...rest) { return { __proto__: null, bytesWritten: this.writeSync(buffer, ...rest), buffer }; }
  readFileSync(options) { this.#check('read'); return decode(Buffer.from(this.#bytes.subarray(0, this.#size)), options); }
  async readFile(options) { return this.readFileSync(options); }
  writeFileSync(data, options) { const b = toBuffer(data, options); this.writeSync(b, 0, b.length, null); }
  async writeFile(data, options) { this.writeFileSync(data, options); }
  statSync() { return createFileStats(this.#size, { __proto__: null, mode: this.#entryMode, mtimeMs: this.#dirty || this.#modified === null ? undefined : this.#modified.getTime() }); }
  async stat() { return this.statSync(); }
  truncateSync(size = 0) { this.#check('write'); this.#resize(size); this.#dirty = true; }
  async truncate(size) { this.truncateSync(size); }
  *#save(ops) {
    if (this.#dirty && this[kAccess].writable) yield ops.add(this.#zip, this.#name, this.#bytes.subarray(0, this.#size), { __proto__: null, mode: this.#entryMode });
  }
  async close() { await kAsync.run(this.#save(kAsync)); await super.close(); }
  closeSync() { kSync.run(this.#save(kSync)); super.closeSync(); }
}

class ZipProvider extends VirtualProvider {
  #zip;
  constructor(source) {
    super();
    if (!(source instanceof ZipBuffer) && !(source instanceof ZipFile)) throw new ERR_INVALID_ARG_TYPE('source', ['ZipBuffer', 'ZipFile'], source);
    this.#zip = source;
  }
  get readonly() { return !this.#zip.writable; }
  #checkWritable(syscall, path) { if (this.readonly) throw uvException(EROFS, syscall, path); }
  *#get(ops, name) { return this.#zip.has(name) ? yield ops.get(this.#zip, name) : null; }
  #below(name) { return this.#zip.keys().filter((key) => key.startsWith(`${name}/`)); }
  /** Directories need no entry of their own. */
  #isDirectory(name) { return this.#below(name).next().done !== true; }
  #checkParents(name, syscall, path) {
    for (let at = name.indexOf('/'); at !== -1; at = name.indexOf('/', at + 1)) if (this.#zip.has(name.slice(0, at))) throw uvException(ENOTDIR, syscall, path);
  }

  *#open(ops, path, flags, mode) {
    const name = nameOf(path), entry = yield* this.#get(ops, name);
    if (entry === null && this.#isDirectory(name)) throw uvException(EISDIR, 'open', path);
    const { writable, create, exclusive, truncate } = decodeOpenFlags(flags);
    if (writable || create) this.#checkWritable('open', path);
    if (create && exclusive && entry !== null) throw uvException(EEXIST, 'open', path);
    if (entry === null) {
      if (!create) throw uvException(ENOENT, 'open', path);
      this.#checkParents(name, 'open', path);
    }
    const isEmpty = entry === null || truncate;
    return new ZipFileHandle(path, flags, mode, this.#zip, name, isEmpty ? kEmpty : yield ops.content(entry), entry, isEmpty);
  }
  *#stat(ops, path) {
    const name = nameOf(path);
    if (name === '') return createDirectoryStats({ mode: 0o755 });
    const entry = (yield* this.#get(ops, name)) ?? (yield* this.#get(ops, `${name}/`));
    if (entry === null) {
      if (this.#isDirectory(name)) return createDirectoryStats({ mode: 0o755 });
      throw uvException(ENOENT, 'stat', path);
    }
    const mtimeMs = entry.modified.getTime();
    return entry.isDirectory ? createDirectoryStats({ mode: entry.mode || 0o755, mtimeMs }) : createFileStats(entry.size, { mode: entry.mode || 0o644, mtimeMs });
  }
  *#readdir(ops, path, options) {
    if (!(yield* this.#stat(ops, path)).isDirectory()) throw uvException(ENOTDIR, 'scandir', path);
    const name = nameOf(path), prefix = name === '' ? '' : `${name}/`, children = new Map(); // name to whether it is a directory
    for (const key of this.#zip.keys()) {
      if (!key.startsWith(prefix)) continue;
      const rest = key.slice(prefix.length);
      let start = 0, slash = rest.indexOf('/');
      while (slash !== -1) {
        children.set(rest.slice(0, slash), true);
        if (options?.recursive !== true) break;
        start = slash + 1;
        slash = rest.indexOf('/', start);
      }
      if (slash === -1 && start < rest.length && !children.has(rest)) children.set(rest, false);
    }
    return Array.from(children, ([child, isDirectory]) => (options?.withFileTypes === true ? new Dirent(child, isDirectory ? UV_DIRENT_DIR : UV_DIRENT_FILE, name) : child));
  }
  *#mkdir(ops, path, options) {
    this.#checkWritable('mkdir', path);
    const name = nameOf(path);
    this.#checkParents(name, 'mkdir', path);
    if (name === '' || this.#zip.has(name) || this.#isDirectory(name)) {
      if (options?.recursive && this.#isDirectory(name)) return;
      throw uvException(EEXIST, 'mkdir', path);
    }
    yield ops.add(this.#zip, `${name}/`, kEmpty, { mode: options?.mode });
  }
  *#rmdir(ops, path) {
    this.#checkWritable('rmdir', path);
    const own = `${nameOf(path)}/`;
    if (!(yield* this.#stat(ops, path)).isDirectory()) throw uvException(ENOTDIR, 'rmdir', path);
    if (this.#below(nameOf(path)).some((key) => key !== own)) throw uvException(ENOTEMPTY, 'rmdir', path);
    if (!this.#zip.has(own)) throw uvException(ENOENT, 'rmdir', path);
    yield ops.remove(this.#zip, own);
  }
  *#unlink(ops, path) {
    this.#checkWritable('unlink', path);
    const name = nameOf(path);
    if (!this.#zip.has(name)) throw uvException(this.#isDirectory(name) ? EISDIR : ENOENT, 'unlink', path);
    yield ops.remove(this.#zip, name);
  }
  *#rename(ops, oldPath, newPath) {
    this.#checkWritable('rename', oldPath);
    const from = nameOf(oldPath), to = nameOf(newPath);
    let names = [from];
    if (!this.#zip.has(from)) {
      names = [...this.#below(from)];
      if (names.length === 0) throw uvException(ENOENT, 'rename', oldPath);
      if (to.startsWith(`${from}/`)) throw uvException(EINVAL, 'rename', oldPath);
    } else if (this.#isDirectory(to)) throw uvException(EISDIR, 'rename', newPath);
    if (from === to) return;
    this.#checkParents(to, 'rename', newPath);
    // all are there under the new name before any is gone
    for (const name of names) {
      const entry = yield* this.#get(ops, name);
      yield ops.add(this.#zip, to + name.slice(from.length), yield ops.content(entry), { mode: entry.mode || undefined, modified: entry.modified, method: entry.method === 0 ? 'store' : entry.method === 93 ? 'zstd' : 'deflate' });
    }
    for (const name of names) yield ops.remove(this.#zip, name);
  }

  async open(...args) { return kAsync.run(this.#open(kAsync, ...args)); }
  openSync(...args) { return kSync.run(this.#open(kSync, ...args)); }
  async stat(path) { return kAsync.run(this.#stat(kAsync, path)); }
  statSync(path) { return kSync.run(this.#stat(kSync, path)); }
  async readdir(path, options) { return kAsync.run(this.#readdir(kAsync, path, options)); }
  readdirSync(path, options) { return kSync.run(this.#readdir(kSync, path, options)); }
  async mkdir(path, options) { return kAsync.run(this.#mkdir(kAsync, path, options)); }
  mkdirSync(path, options) { return kSync.run(this.#mkdir(kSync, path, options)); }
  async rmdir(path) { return kAsync.run(this.#rmdir(kAsync, path)); }
  rmdirSync(path) { return kSync.run(this.#rmdir(kSync, path)); }
  async unlink(path) { return kAsync.run(this.#unlink(kAsync, path)); }
  unlinkSync(path) { return kSync.run(this.#unlink(kSync, path)); }
  async rename(from, to) { return kAsync.run(this.#rename(kAsync, from, to)); }
  renameSync(from, to) { return kSync.run(this.#rename(kSync, from, to)); }
  async close() { await this.#zip.close?.(); }
  closeSync() { this.#zip.closeSync?.(); }
}
Object.defineProperty(ZipProvider.prototype, Symbol.asyncDispose, { __proto__: null, value: ZipProvider.prototype.close, writable: true, configurable: true, enumerable: false });
Object.defineProperty(ZipProvider.prototype, Symbol.dispose, { __proto__: null, value: ZipProvider.prototype.closeSync, writable: true, configurable: true, enumerable: false });

module.exports = { ZipProvider };
