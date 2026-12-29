'use strict';
// A directory of the real file system. Nothing outside it can be reached: neither by "..", nor
// through a symbolic link that leads out.
const fs = require('fs');
const path = require('path');
const { promisify } = require('util');
const { VirtualProvider } = require('internal/vfs/provider');
const { VirtualFileHandle, decode } = require('internal/vfs/file_handle');
const { getValidatedPath } = require('internal/fs_utils');
const { codes: { ERR_METHOD_NOT_IMPLEMENTED }, uvException, AbortError } = require('internal/errors');
const ENOENT = -2, EACCES = -13;
const kChunk = 8192, kWriteChunk = 512 * 1024;
const isIterable = (x) => x !== null && typeof x === 'object' && !ArrayBuffer.isView(x) && (typeof x[Symbol.asyncIterator] === 'function' || typeof x[Symbol.iterator] === 'function');
const inside = (root, p) => p === root || p.startsWith(root === '/' ? root : `${root}/`);

/** Through `fs` as it is now: programs may have put functions of their own there. */
const [fstat, ftruncate, fclose, fread, fwrite, fsync] = ['fstat', 'ftruncate', 'close', 'read', 'write', 'fsync'].map((name) => (...args) => new Promise((resolve, reject) => { fs[name](...args, (err, result) => { if (err) reject(err); else resolve(result); }); }));
class RealFileHandle extends VirtualFileHandle {
  #fd;
  constructor(path, flags, mode, fd) { super(path, flags, mode); this.#fd = fd; }
  readSync(buffer, offset, length, position) { this._check('read'); return fs.readSync(this.#fd, buffer, offset, length, position); }
  async read(buffer, offset, length, position) { this._check('read'); const bytesRead = await fread(this.#fd, buffer, offset, length, position); return { __proto__: null, bytesRead, buffer }; }
  writeSync(buffer, offset, length, position) { this._check('write'); return fs.writeSync(this.#fd, buffer, offset, length, position); }
  async write(buffer, offset, length, position) { this._check('write'); const bytesWritten = await fwrite(this.#fd, buffer, offset, length, position); return { __proto__: null, bytesWritten, buffer }; }
  // The whole file, wherever the descriptor stands. Files that say they are empty may not be (/proc).
  readFileSync(options) {
    this._check('read');
    const { size } = fs.fstatSync(this.#fd), chunks = [];
    for (let at = 0, n; size === 0 || at < size; at += n) {
      const chunk = Buffer.allocUnsafe(size === 0 ? kChunk : size - at);
      n = fs.readSync(this.#fd, chunk, 0, chunk.length, at);
      if (n === 0) break;
      chunks.push(chunk.subarray(0, n));
    }
    return decode(chunks.length === 1 ? chunks[0] : Buffer.concat(chunks), options);
  }
  async readFile(options) {
    this._check('read');
    const { size } = await this.stat(), chunks = [];
    for (let at = 0, n; size === 0 || at < size; at += n) {
      const chunk = Buffer.allocUnsafe(size === 0 ? kChunk : size - at);
      n = (await this.read(chunk, 0, chunk.length, at)).bytesRead;
      if (n === 0) break;
      chunks.push(chunk.subarray(0, n));
    }
    return decode(chunks.length === 1 ? chunks[0] : Buffer.concat(chunks), options);
  }
  writeFileSync(data, options) { this._check('write'); fs.writeFileSync(this.#fd, data, options); }
  async writeFile(data, options) {
    this._check('write');
    const flush = options?.flush === true;
    if (!isIterable(data)) await fs.promises._writeFileTo(this.#fd, data, flush ? { ...options, flush: false } : options, 'w');
    else {
      const { encoding, signal } = require('internal/fs_utils').internals.writeOptions(options, 'w');
      const check = () => { if (signal?.aborted) throw new AbortError(undefined, { cause: signal.reason }); };
      check();
      for await (const chunk of data) {
        const bytes = ArrayBuffer.isView(chunk) ? chunk : Buffer.from(chunk, encoding || 'utf8');
        for (let at = 0; at < bytes.byteLength;) { check(); at += (await this.write(bytes, at, Math.min(kWriteChunk, bytes.byteLength - at), null)).bytesWritten; }
        check(); // before the source is asked for more
      }
    }
    if (flush) { this._check('fsync'); await fsync(this.#fd); }
  }
  statSync(options) { this._check('fstat'); return fs.fstatSync(this.#fd, options); }
  async stat(options) { this._check('fstat'); return fstat(this.#fd, options); }
  truncateSync(len = 0) { this._check('ftruncate'); fs.ftruncateSync(this.#fd, len); }
  async truncate(len = 0) { this._check('ftruncate'); await ftruncate(this.#fd, len); }
  chmodSync(mode) { this._check('fchmod'); fs.fchmodSync(this.#fd, mode); }
  utimesSync(atime, mtime) { this._check('futimes'); fs.futimesSync(this.#fd, atime, mtime); }
  closeSync() { if (this.closed) return; fs.closeSync(this.#fd); super.closeSync(); }
  async close() { if (this.closed) return; await fclose(this.#fd); super.closeSync(); }
}

class RealFSProvider extends VirtualProvider {
  #root;
  constructor(rootPath) {
    super();
    this.#root = path.resolve(getValidatedPath(rootPath, 'rootPath'));
    for (const [name, value] of [['readonly', false], ['supportsSymlinks', true]]) Object.defineProperty(this, name, { __proto__: null, value, writable: true, configurable: true, enumerable: true });
  }
  get rootPath() { return this.#root; }
  get supportsWatch() { return true; }
  /** The real path of a provider path, or ENOENT when it leads out of the root. */
  _resolve(given, follow = true) {
    const real = path.resolve(this.#root, given.replace(/^\/+/, ''));
    const check = (p) => { if (!inside(this.#root, p)) throw uvException(ENOENT, 'open', given); return p; };
    check(real);
    // Without the last link, or when there is nothing there yet, the nearest existing directory decides.
    for (let p = follow ? real : path.dirname(real); inside(this.#root, p); p = path.dirname(p)) {
      let resolved;
      try { resolved = fs.realpathSync(p); } catch (err) { if (err?.code !== 'ENOENT') throw err; continue; }
      check(resolved);
      return follow && p === real ? resolved : real;
    }
    return real;
  }
  _fromReal(resolved, given, syscall) {
    if (!inside(this.#root, resolved)) throw uvException(EACCES, syscall, given);
    return `/${path.relative(this.#root, resolved)}`;
  }
  /** Links stay inside the root as well. */
  _checkTarget(target, link, given) {
    if (path.isAbsolute(target) || !inside(this.#root, path.resolve(path.dirname(link), target))) throw uvException(EACCES, 'symlink', given);
  }
  openSync(p, flags, mode) { return new RealFileHandle(p, flags, mode, fs.openSync(this._resolve(p), flags, mode)); }
  async open(p, flags, mode) { return new RealFileHandle(p, flags, mode, await promisify(fs.open)(this._resolve(p), flags ?? 'r', mode)); }
  watch(p, options) { return fs.watch(this._resolve(p), options); }
  watchAsync(p, options) { return fs.promises.watch(this._resolve(p), options); }
  watchFile(p, options, listener) { return fs.watchFile(this._resolve(p), options, listener); }
  unwatchFile(p, listener) { fs.unwatchFile(this._resolve(p), listener); }
  lchmodSync() { throw new ERR_METHOD_NOT_IMPLEMENTED('lchmodSync'); }
}
const first = (follow) => (self, [p, ...rest]) => [self._resolve(p, follow), ...rest];
const operations = {
  __proto__: null,
  stat: {}, readdir: {}, access: {}, chmod: {}, chown: {}, utimes: {},
  lstat: { in: first(false) }, unlink: { in: first(false) }, rmdir: { in: first(false) }, lchown: { in: first(false) }, lutimes: { in: first(false) },
  mkdir: { out: (self, r, p) => (r === undefined ? undefined : self._fromReal(r, p, 'mkdir')) },
  realpath: { in: (self, [p]) => [self._resolve(p, false)], out: (self, r, p) => self._fromReal(r, p, 'realpath') },
  // an absolute link into the root is shown as the path it has here
  readlink: { in: first(false), out: (self, r) => (typeof r === 'string' && path.isAbsolute(r) && inside(self.rootPath, r) ? self._fromReal(r) : r) },
  rename: { in: (self, [a, b]) => [self._resolve(a, false), self._resolve(b, false)] },
  link: { in: (self, [a, b]) => [self._resolve(a), self._resolve(b, false)] },
  copyFile: { in: (self, [a, b, mode]) => [self._resolve(a), self._resolve(b), mode] },
  symlink: { in(self, [target, p, type]) { const link = self._resolve(p, false); self._checkTarget(target, link, p); return [target, link, type]; } },
};
const define = (name, value) => Object.defineProperty(RealFSProvider.prototype, name, { __proto__: null, value, writable: true, configurable: true, enumerable: false });
for (const [name, op] of Object.entries(operations)) {
  const sync = `${name}Sync`, arrange = op.in ?? first(true);
  define(sync, { [sync](...args) { const r = fs[sync](...arrange(this, args)); return op.out ? op.out(this, r, args[0]) : r; } }[sync]);
  define(name, { async [name](...args) { const r = await fs.promises[name](...arrange(this, args)); return op.out ? op.out(this, r, args[0]) : r; } }[name]);
}
module.exports = { RealFSProvider, RealFileHandle };
