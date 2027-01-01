'use strict';
// A file system held by a provider, with the API of fs. Paths are those of the provider ("/a/b")
// until it is mounted; then they are the ones fs and the module loaders see
// ("/dev/null/vfs/<id>/a/b").
//
// Every operation is one row of `operations`, from which the synchronous, callback and promise
// forms are made. The composite ones are generators that yield the operations they need, so that
// they too are written once.
const path = require('path');
const { codes: { ERR_DIR_CLOSED, ERR_INVALID_ARG_TYPE, ERR_INVALID_STATE }, uvException } = require('internal/errors');
const { validateBoolean } = require('internal/validators');
const { emitExperimentalWarning } = require('internal/util');
const { getOptions } = require('internal/fs_utils');
const { getLayerRoot, getRelativePath, getVfsRoot } = require('internal/vfs/router');
const { openVirtualFd, getVirtualFd, closeVirtualFd } = require('internal/vfs/fd');
const ENOENT = -2, EBADF = -9, EBUSY = -16, EISDIR = -21, EROFS = -30;
const kReservedRoot = Symbol('kReservedRoot'), kLoadLayer = Symbol('kLoadLayer');
let nextLayerId = 1; // 0 is what --vfs-load mounts, so that its paths are the same in every thread

const kTempChars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const randomSuffix = () => Array.from({ length: 6 }, () => kTempChars[Math.floor(Math.random() * kTempChars.length)]).join('');
/** Text in the encoding the caller asked for. */
function encode(text, options) {
  const { encoding } = getOptions(options);
  return !encoding || encoding === 'utf8' ? text : encoding === 'buffer' ? Buffer.from(text) : Buffer.from(text).toString(encoding);
}

let toProvider, toMounted, providerOf; // access to the private state of a VirtualFileSystem
const at0 = (fs, [p, ...rest]) => [toProvider(fs, p), ...rest];
const at01 = (fs, [a, b, ...rest]) => [toProvider(fs, a), toProvider(fs, b), ...rest];
const notRoot = (syscall, provided, given) => { if (provided === '/') throw uvException(EBUSY, syscall, given); };

/** Entries come from the provider with their whole path as the name; split that. */
function placeDirents(fs, dir, result, options) {
  if (!options?.withFileTypes) return result;
  for (const e of result) {
    const slash = options.recursive ? e.name.lastIndexOf('/') : -1;
    e.parentPath = slash === -1 ? dir : path.join(dir, e.name.slice(0, slash));
    e.name = e.name.slice(slash + 1);
  }
  return result;
}

// name -> how its arguments go to the provider, and how the result comes back
const operations = {
  __proto__: null,
  stat: {}, lstat: {}, readFile: {}, writeFile: {}, appendFile: {}, unlink: {}, access: {},
  chmod: {}, lchmod: {}, chown: {}, lchown: {}, utimes: {}, lutimes: {},
  copyFile: { in: at01 }, link: { in: at01 },
  readdir: { out: (fs, r, [dir, options]) => placeDirents(fs, dir, r, options) },
  mkdir: { out: (fs, r) => (r === undefined ? undefined : toMounted(fs, r)) },
  rmdir: { in(fs, args) { const a = at0(fs, args); notRoot('rmdir', a[0], args[0]); return a; } },
  rename: { in(fs, args) { const a = at01(fs, args); notRoot('rename', a[0], args[0]); notRoot('rename', a[1], args[1]); return a; } },
  symlink: { in: (fs, [target, p, type]) => [target, toProvider(fs, p), type] },
  readlink: { in: (fs, [p]) => [toProvider(fs, p)], out: (fs, r, [, options]) => encode(r, options) },
  realpath: { in: (fs, [p]) => [toProvider(fs, p)], out: (fs, r, [, options]) => encode(toMounted(fs, r), options) },
};
const composites = {
  __proto__: null,
  * rm(fs, target, options) {
    let stats;
    try { stats = yield ['lstat', target]; } catch (err) { if (options?.force && err?.code === 'ENOENT') return; throw err; }
    if (!stats.isDirectory()) { yield ['unlink', target]; return; }
    if (providerOf(fs) instanceof require('internal/vfs/providers/root').ReservedRootProvider) throw uvException(EROFS, 'rm', target);
    if (!options?.recursive) throw uvException(EISDIR, 'rm', target);
    for (const name of yield ['readdir', target]) yield* composites.rm(fs, path.join(target, name), options);
    yield ['rmdir', target];
  },
  * truncate(fs, target, len = 0) {
    const fd = yield ['open', target, 'r+'];
    try { getVirtualFd(fd).entry.truncateSync(Math.max(0, len)); } finally { closeFd(fd); }
  },
  * mkdtemp(fs, prefix, options) { toProvider(fs, prefix); const dir = prefix + randomSuffix(); yield ['mkdir', dir]; return encode(toMounted(fs, toProvider(fs, dir)), options); },
  * mkstemp(fs, prefix) { toProvider(fs, prefix); const file = prefix + randomSuffix(); return { path: toMounted(fs, toProvider(fs, file)), fd: yield ['open', file, 'wx+', 0o600] }; },
};
function driveSync(fs, steps) {
  let r = steps.next();
  while (!r.done) {
    let value;
    try { value = fs[`${r.value[0]}Sync`](...r.value.slice(1)); } catch (err) { r = steps.throw(err); continue; }
    r = steps.next(value);
  }
  return r.value;
}
async function driveAsync(fs, steps) {
  let r = steps.next();
  while (!r.done) {
    let value;
    try { value = await fs.promises[r.value[0]](...r.value.slice(1)); } catch (err) { r = steps.throw(err); continue; }
    r = steps.next(value);
  }
  return r.value;
}
function handleOf(fd, syscall) {
  const vfd = getVirtualFd(fd);
  if (vfd === undefined) throw uvException(EBADF, syscall);
  return vfd.entry;
}
function closeFd(fd) { handleOf(fd, 'close').closeSync(); closeVirtualFd(fd); }

/** Streams over a descriptor that is already open say so too, unlike those of fs. */
function announce(stream, options) {
  if (options?.fd != null) process.nextTick(() => { if (stream.destroyed) return; stream.emit('open', stream.fd); stream.emit('ready'); });
  return stream;
}
class VirtualDir {
  #path; #entries; #at = 0; #closed = false;
  constructor(path, entries) { this.#path = path; this.#entries = entries; }
  get path() { return this.#path; }
  #check() { if (this.#closed) throw new ERR_DIR_CLOSED(); }
  readSync() { this.#check(); return this.#entries[this.#at++] ?? null; }
  async read(callback) {
    if (typeof callback !== 'function') return this.readSync();
    try { process.nextTick(callback, null, this.readSync()); } catch (err) { process.nextTick(callback, err); }
    return undefined;
  }
  closeSync() { this.#check(); this.#closed = true; }
  async close(callback) { this.closeSync(); if (typeof callback === 'function') process.nextTick(callback, null); }
  async* entries() { this.#check(); try { for (let e; (e = this.readSync()) !== null;) yield e; } finally { this[Symbol.dispose](); } }
  [Symbol.dispose]() { if (!this.#closed) this.closeSync(); }
  async [Symbol.asyncDispose]() { this[Symbol.dispose](); }
}
VirtualDir.prototype[Symbol.asyncIterator] = VirtualDir.prototype.entries;

class VirtualFileSystem {
  #provider; #id; #mountPoint = null; #promises;
  static {
    providerOf = (fs) => fs.#provider;
    toProvider = (fs, p) => {
      if (fs.#mountPoint === null) return path.posix.normalize(p);
      const full = path.resolve(p);
      if (!fs.owns(full)) throw uvException(ENOENT, 'open', p);
      return getRelativePath(full, fs.#mountPoint);
    };
    toMounted = (fs, p) => (fs.#mountPoint === null ? p : p === '/' ? fs.#mountPoint : path.join(fs.#mountPoint, p));
  }
  constructor(provider, options) {
    if (provider != null && typeof provider.openSync !== 'function') { if (typeof provider === 'object') options = provider; provider = undefined; }
    options ??= {};
    if (options.emitExperimentalWarning !== undefined) validateBoolean(options.emitExperimentalWarning, 'options.emitExperimentalWarning');
    if (options.emitExperimentalWarning !== false) emitExperimentalWarning('VirtualFileSystem');
    this.#provider = provider ?? new (require('internal/vfs/providers/memory').MemoryProvider)();
    if (options[kReservedRoot]) { this.#mountPoint = getVfsRoot(); this.#id = -1; } else this.#id = options[kLoadLayer] ? 0 : nextLayerId++;
  }
  get provider() { return this.#provider; }
  get mountPoint() { return this.#mountPoint; }
  get mountPointURL() { return this.#mountPoint === null ? null : require('internal/url').pathToFileURL(this.#mountPoint).href; }
  get mounted() { return this.#mountPoint !== null; }
  get readonly() { return this.#provider.readonly; }
  /** Whether a resolved path is inside the mount point. */
  owns(full) { return this.#mountPoint !== null && (full === this.#mountPoint || full.startsWith(`${this.#mountPoint}/`)); }
  mount() {
    if (this.mounted) throw new ERR_INVALID_STATE('VFS is already mounted');
    require('internal/vfs/mount').register(this.#id, this);
    return this.#mountPoint = getLayerRoot(this.#id);
  }
  unmount() {
    require('internal/vfs/mount').deregister(this.#id, this.#mountPoint);
    this.#mountPoint = null;
  }
  [Symbol.dispose]() { if (this.mounted) this.unmount(); }

  existsSync(p) { try { return this.#provider.existsSync(toProvider(this, p)); } catch { return false; } }
  openSync(p, flags = 'r', mode) { return openVirtualFd(this.#provider.openSync(toProvider(this, p), flags, mode)); }
  opendirSync(dir, options) { return new VirtualDir(dir, this.readdirSync(dir, { withFileTypes: true, recursive: options?.recursive })); }
  openAsBlob(p, options) { return new (require('buffer').Blob)([this.readFileSync(p)], { type: options?.type || '' }); }

  closeSync(fd) { closeFd(fd); }
  readSync(fd, buffer, offset, length, position) { return handleOf(fd, 'read').readSync(buffer, offset, length, position); }
  writeSync(fd, buffer, offset, length, position) { return handleOf(fd, 'write').writeSync(buffer, offset, length, position); }
  fstatSync(fd, options) { return handleOf(fd, 'fstat').statSync(options); }
  ftruncateSync(fd, len = 0) { handleOf(fd, 'ftruncate').truncateSync(len); }

  createReadStream(p, options) { return announce(new (require('fs').ReadStream)(p, { ...options, fs: this }), options); }
  createWriteStream(p, options) { return announce(new (require('fs').WriteStream)(p, { ...options, fs: this }), options); }
  watch(p, options, listener) {
    if (typeof options === 'function') { listener = options; options = undefined; }
    const watcher = this.#provider.watch(toProvider(this, p), options ?? {});
    if (listener) watcher.on('change', listener);
    return watcher;
  }
  watchFile(p, options, listener) {
    if (typeof options === 'function') { listener = options; options = undefined; }
    return this.#provider.watchFile(toProvider(this, p), options ?? {}, listener);
  }
  unwatchFile(p, listener) { this.#provider.unwatchFile(toProvider(this, p), listener); }

  get promises() { return this.#promises ??= Object.freeze(promisesFor(this)); }
}

const hidden = (value) => ({ __proto__: null, value, writable: true, configurable: true, enumerable: false });
const method = (name, fn) => Object.defineProperty(VirtualFileSystem.prototype, name, hidden(Object.defineProperty(fn, 'name', { value: name })));
for (const [name, op] of Object.entries(operations)) {
  const sync = `${name}Sync`;
  method(sync, function(...args) {
    const r = providerOf(this)[sync](...(op.in ?? at0)(this, args));
    return op.out ? op.out(this, r, args) : r;
  });
}
for (const [name, steps] of Object.entries(composites)) method(`${name}Sync`, function(...args) { return driveSync(this, steps(this, ...args)); });

function promisesFor(fs) {
  const provider = fs.provider;
  const api = {
    async open(p, flags = 'r', mode) { return openVirtualFd(await provider.open(toProvider(fs, p), flags, mode)); },
    watch: (p, options) => provider.watchAsync(toProvider(fs, p), options ?? {}),
  };
  for (const [name, op] of Object.entries(operations)) {
    // the attribute changes only have a synchronous form
    const call = typeof provider[name] === 'function' ? name : `${name}Sync`;
    api[name] = { async [name](...args) {
      const r = await provider[call](...(op.in ?? at0)(fs, args));
      return op.out ? op.out(fs, r, args) : r;
    } }[name];
  }
  for (const [name, steps] of Object.entries(composites)) api[name] = { [name]: async (...args) => driveAsync(fs, steps(fs, ...args)) }[name];
  return api;
}

// The callback forms.
const callbackForms = {
  __proto__: null,
  opendir: async (fs, dir, options) => fs.opendirSync(dir, options),
  async close(fs, fd) { await handleOf(fd, 'close').close(); closeVirtualFd(fd); },
  async read(fs, fd, buffer, ...rest) { return [(await handleOf(fd, 'read').read(buffer, ...rest)).bytesRead, buffer]; },
  async write(fs, fd, buffer, ...rest) { return [(await handleOf(fd, 'write').write(buffer, ...rest)).bytesWritten, buffer]; },
  fstat: async (fs, fd, options) => handleOf(fd, 'fstat').stat(options),
  ftruncate: async (fs, fd, len = 0) => handleOf(fd, 'ftruncate').truncate(len),
};
for (const name of ['open', 'readFile', 'writeFile', 'stat', 'lstat', 'readdir', 'realpath', 'readlink', 'access', 'link', ...Object.keys(composites)]) callbackForms[name] = (fs, ...args) => fs.promises[name](...args);
const telling = new Set(['open', 'readFile', 'writeFile', 'stat', 'lstat', 'readdir', 'realpath', 'readlink', 'access']); // these throw when the path is wrong; the others hand that to the callback
for (const [name, form] of Object.entries(callbackForms)) {
  method(name, function(...args) {
    const callback = typeof args.at(-1) === 'function' ? args.pop() : undefined;
    if (telling.has(name)) toProvider(this, args[0]);
    if (callback === undefined) throw new ERR_INVALID_ARG_TYPE('callback', 'Function', undefined);
    form(this, ...args).then(
      (r) => { if (r === undefined) process.nextTick(callback, null); else if (name === 'read' || name === 'write') process.nextTick(callback, null, ...r); else process.nextTick(callback, null, r); },
      (err) => process.nextTick(callback, err));
  });
}
module.exports = { VirtualFileSystem, kReservedRoot, kLoadLayer, encode };
