'use strict';
// Several providers seen as one, the first on top. Only the first is written to: whatever a
// change needs is copied up to it, and what is deleted below is remembered as gone ("whiteout").
const { posix } = require('path');
const { codes: { ERR_INVALID_ARG_TYPE, ERR_OUT_OF_RANGE }, uvException } = require('internal/errors');
const { VirtualProvider } = require('internal/vfs/provider');
const { decodeOpenFlags } = require('internal/vfs/file_handle');
const { Dirent } = require('internal/fs_utils');
const C = require('internal/constants').fs;
const ENOENT = -2, EEXIST = -17, EXDEV = -18, ENOTDIR = -20, EISDIR = -21, EROFS = -30, ENOTEMPTY = -39;
const kinds = [['isDirectory', C.UV_DIRENT_DIR], ['isFile', C.UV_DIRENT_FILE], ['isSymbolicLink', C.UV_DIRENT_LINK], ['isBlockDevice', C.UV_DIRENT_BLOCK], ['isCharacterDevice', C.UV_DIRENT_CHAR], ['isFIFO', C.UV_DIRENT_FIFO], ['isSocket', C.UV_DIRENT_SOCKET]];
const direntType = (entry) => kinds.find(([is]) => entry[is]())?.[1] ?? C.UV_DIRENT_UNKNOWN;
const normalize = (path) => posix.resolve('/', path);
/** What lstat finds at exactly this path, or undefined. */
function statAt(provider, path) {
  try { return provider.lstatSync(path); } catch (err) { if (err?.code === 'ENOENT' || err?.code === 'ENOTDIR') return undefined; throw err; }
}

class ComposableProvider extends VirtualProvider {
  #providers; #top; #gone = new Set();
  constructor(providers) {
    super();
    if (!Array.isArray(providers)) throw new ERR_INVALID_ARG_TYPE('providers', 'Array', providers);
    if (providers.length === 0) throw new ERR_OUT_OF_RANGE('providers.length', '>= 1', 0);
    providers.forEach((p, i) => { if (!(p instanceof VirtualProvider)) throw new ERR_INVALID_ARG_TYPE(`providers[${i}]`, 'VirtualProvider', p); });
    this.#providers = [...providers];
    this.#top = providers[0];
  }
  get providers() { return [...this.#providers]; }
  get readonly() { return this.#top.readonly; }
  get supportsSymlinks() { return this.#top.supportsSymlinks; }
  get supportsWatch() { return this.#top.supportsWatch; }

  #isGone(path) {
    for (; path !== '/'; path = posix.dirname(path)) if (this.#gone.has(path)) return true;
    return false;
  }
  /** The first provider that has the path. Each directory on the way must be one in the whole. */
  #find(path, syscall = 'stat') {
    if (path !== '/' && !this.#find(posix.dirname(path), syscall).stats.isDirectory()) throw uvException(ENOTDIR, syscall, path);
    for (const provider of this.#providers) {
      if (provider !== this.#top && this.#isGone(path)) break;
      const stats = statAt(provider, path);
      if (stats) return { provider, stats };
    }
    throw uvException(ENOENT, syscall, path);
  }
  #lookup(path) { try { return this.#find(path); } catch (err) { if (err?.code === 'ENOENT') return undefined; throw err; } }
  #checkWritable(syscall, path) { if (this.readonly) throw uvException(EROFS, syscall, path); }
  #inTop(path) { return statAt(this.#top, path) !== undefined; }
  /** Makes the directory a path is in exist on top. */
  #ensureParent(path) {
    const dir = posix.dirname(path);
    if (dir === '/') return;
    if (!this.#find(dir, 'open').stats.isDirectory()) throw uvException(ENOTDIR, 'open', path);
    if (this.#inTop(dir)) return;
    this.#ensureParent(dir);
    this.#top.mkdirSync(dir);
  }
  #copyUp(path, deep = false) {
    const { provider, stats } = this.#find(path, 'open');
    if (provider !== this.#top) {
      this.#ensureParent(path);
      if (stats.isDirectory()) this.#top.mkdirSync(path);
      else if (stats.isSymbolicLink()) this.#top.symlinkSync(provider.readlinkSync(path), path);
      else this.#top.writeFileSync(path, provider.readFileSync(path), { mode: stats.mode });
    }
    if (deep && stats.isDirectory()) for (const name of this.readdirSync(path)) this.#copyUp(posix.join(path, name), true);
  }
  _forOpen(path, flags) {
    const access = decodeOpenFlags(flags), found = this.#lookup(path);
    if (found && access.create && access.exclusive) throw uvException(EEXIST, 'open', path);
    if (found && !access.writable) return found.provider;
    if (!found && !access.create) throw uvException(ENOENT, 'open', path);
    this.#checkWritable('open', path);
    // a file about to be replaced need not be copied
    if (found && found.provider !== this.#top && !(access.truncate && access.create)) this.#copyUp(path); else this.#ensureParent(path);
    return this.#top;
  }
  _for(path, syscall) { return this.#find(path, syscall).provider; }
  openSync(path, flags = 'r', mode) { path = normalize(path); return this._forOpen(path, flags).openSync(path, flags, mode); }
  async open(path, flags = 'r', mode) { path = normalize(path); return this._forOpen(path, flags).open(path, flags, mode); }

  readdirSync(path, options) {
    path = normalize(path);
    if (!this.#find(path, 'scandir').stats.isDirectory()) throw uvException(ENOTDIR, 'scandir', path);
    const seen = new Map();
    for (const provider of this.#providers) {
      const isTop = provider === this.#top;
      if (!isTop && this.#isGone(path)) break;
      if (!statAt(provider, path)?.isDirectory()) continue;
      for (const e of provider.readdirSync(path, { withFileTypes: true })) {
        if (!seen.has(e.name) && (isTop || !this.#isGone(posix.join(path, e.name)))) seen.set(e.name, new Dirent(e.name, direntType(e), path));
      }
    }
    const out = [];
    for (const [name, e] of seen) {
      out.push(e);
      if (options?.recursive && e.isDirectory()) for (const below of this.readdirSync(posix.join(path, name), { recursive: true, withFileTypes: true })) out.push(new Dirent(`${name}/${below.name}`, direntType(below), path));
    }
    return options?.withFileTypes ? out : out.map((e) => e.name);
  }
  mkdirSync(path, options) {
    path = normalize(path);
    this.#checkWritable('mkdir', path);
    const found = this.#lookup(path);
    if (found) { if (options?.recursive && found.stats.isDirectory()) return undefined; throw uvException(EEXIST, 'mkdir', path); }
    const first = options?.recursive && posix.dirname(path) !== '/' ? this.mkdirSync(posix.dirname(path), options) : undefined;
    this.#ensureParent(path);
    const made = this.#top.mkdirSync(path, options);
    return first ?? made;
  }
  unlinkSync(path) {
    path = normalize(path);
    this.#checkWritable('unlink', path);
    if (this.#find(path, 'unlink').stats.isDirectory()) throw uvException(EISDIR, 'unlink', path);
    if (this.#inTop(path)) this.#top.unlinkSync(path);
    this.#gone.add(path);
  }
  rmdirSync(path) {
    path = normalize(path);
    this.#checkWritable('rmdir', path);
    this.#find(path, 'rmdir');
    if (this.readdirSync(path).length !== 0) throw uvException(ENOTEMPTY, 'rmdir', path);
    if (this.#inTop(path)) this.#top.rmdirSync(path);
    this.#gone.add(path);
  }
  renameSync(from, to) {
    from = normalize(from);
    to = normalize(to);
    this.#checkWritable('rename', from);
    const source = this.#find(from, 'rename');
    if (from === to) return;
    const old = this.#lookup(to), isDirectory = source.stats.isDirectory();
    if (old) {
      if (isDirectory !== old.stats.isDirectory()) throw uvException(isDirectory ? ENOTDIR : EISDIR, 'rename', to);
      if (isDirectory && this.readdirSync(to).length !== 0) throw uvException(ENOTEMPTY, 'rename', to);
      if (isDirectory && !this.#inTop(to)) throw uvException(EXDEV, 'rename', to);
    }
    this.#copyUp(from, true);
    this.#ensureParent(to);
    this.#top.renameSync(from, to);
    this.#gone.add(from).add(to);
  }
  copyFileSync(src, dest, mode) {
    dest = normalize(dest);
    this.#checkWritable('copyfile', dest);
    const old = this.#lookup(dest);
    if (old && mode & C.COPYFILE_EXCL) throw uvException(EEXIST, 'copyfile', dest);
    if (old?.stats.isDirectory()) throw uvException(EISDIR, 'copyfile', dest);
    const data = this.readFileSync(normalize(src));
    this.#ensureParent(dest);
    this.#top.writeFileSync(dest, data);
  }
  #checkNew(path, syscall) {
    this.#checkWritable(syscall, path);
    if (this.#lookup(path)) throw uvException(EEXIST, syscall, path);
  }
  linkSync(existing, path) {
    path = normalize(path);
    this.#checkNew(path, 'link');
    this.#copyUp(normalize(existing));
    this.#ensureParent(path);
    this.#top.linkSync(normalize(existing), path);
  }
  symlinkSync(target, path, type) {
    path = normalize(path);
    this.#checkNew(path, 'symlink');
    this.#ensureParent(path);
    this.#top.symlinkSync(target, path, type);
  }
  /** Changes of attributes happen on top. */
  _onTop(path, method, args) {
    this.#checkWritable(method.slice(0, -4), path);
    this.#copyUp(path);
    return this.#top[method](path, ...args);
  }
}
const define = (name, fn) => Object.defineProperty(ComposableProvider.prototype, name, { __proto__: null, value: Object.defineProperty(fn, 'name', { value: name }), writable: true, configurable: true, enumerable: false });
const forward = (method, syscall) => define(method, function(path, ...args) { path = normalize(path); return this._for(path, syscall)[method](path, ...args); });
for (const [name, syscall = 'stat'] of [['stat'], ['lstat'], ['readlink', 'readlink'], ['realpath', 'realpath'], ['access', 'access']]) {
  forward(`${name}Sync`, syscall);
  define(name, async function(path, ...args) { path = normalize(path); return this._for(path, syscall)[name](path, ...args); });
}
for (const name of ['watch', 'watchAsync', 'watchFile', 'unwatchFile']) forward(name, 'watch');
for (const name of ['chmod', 'lchmod', 'chown', 'lchown', 'utimes', 'lutimes']) define(`${name}Sync`, function(path, ...args) { return this._onTop(normalize(path), `${name}Sync`, args); });
for (const name of ['readdir', 'mkdir', 'unlink', 'rmdir', 'rename', 'copyFile', 'link', 'symlink']) define(name, async function(...args) { return this[`${name}Sync`](...args); });
module.exports = { ComposableProvider };
