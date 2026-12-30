'use strict';
const fs = require('fs');
const EventEmitter = require('events');
const U = require('internal/fs_utils');
const { codes: { ERR_INTERNAL_ASSERTION, ERR_INVALID_ARG_VALUE, ERR_METHOD_NOT_IMPLEMENTED, ERR_INVALID_STATE }, AbortError, uvException } = require('internal/errors');
const { validateObject, validateBoolean, validateBuffer, validateInteger, validateAbortSignal } = require('internal/validators');
const { kManaged, managed } = require('internal/fs/unmanaged');
const { ops, nativeRealpath, readLater, openPath, readWholeLater, writeWholeLater, redirect, watchable, writeFileThunk, writeOptions, fileData, readBytes, writeArgs, writeThunk, readvImpl, writevImpl, vecPos, opendirArgs, cpOptions, cpAsync, str } = U.internals;
const { start } = require('internal/pool');
const pathModule = require('path');

/** Runs an operation; its result as a promise. */
const later = (thunk, signal, type = 'FSREQPROMISE') => new Promise((resolve, reject) => {
  if (signal?.aborted) { reject(new AbortError(undefined, { cause: signal.reason })); return; }
  if (thunk.async) { resolve(thunk.async()); return; }
  start(type, thunk, (err, value) => {
    if (signal?.aborted) reject(new AbortError(undefined, { cause: signal.reason })); else if (err !== undefined) reject(err); else resolve(value);
  });
});
/** Waits in a frame of its own, so that the stack of a failure begins with "at async" and the function called. */
async function settled(promise) {
  try { return await promise; } catch (err) { if (err instanceof Error && err.syscall !== undefined) Error.captureStackTrace(err, settled); throw err; }
}
const wrap = (op) => async function(...args) { return await checked(later(op(...args))); };
/** The same for operations whose permissions are checked when they begin, in the loop. */
async function checked(promise) {
  try { return await promise; } catch (err) { if (err instanceof Error && (err.syscall !== undefined || err.code === 'ERR_ACCESS_DENIED')) Error.captureStackTrace(err, checked); throw err; }
}
/** A promise for what `start(type, ...args, done)` delivers. */
const promisedAs = (type, start, ...args) => new Promise((resolve, reject) => { start(type, ...args, (err, value) => { if (err) reject(err); else resolve(value); }); });
const promised = (start, ...args) => promisedAs('FSREQPROMISE', start, ...args);
// a file as a whole is one request, of the type that calls with a callback have
const kWhole = 'FSREQCALLBACK';
/** A read of `length` bytes that does not hold up the loop: a promise for how many there were. */
function readAsync(fd, buffer, offset, length, position) {
  const thunk = readBytes(fd, buffer, offset, length, position);
  if (thunk.async) return later(thunk);
  return promised((type, done) => readLater(type, { fd, buffer, offset, length, position }, (n) => { if (n < 0) done(uvException(n, 'read')); else done(null, n); }));
}

const kFd = Symbol('kFd'), kClose = Symbol('kClosePromise'), kRef = Symbol('kRefs'), kBusy = Symbol('kBusy'), kGone = Symbol('kGone'), kLocked = Symbol('kLocked');
const { markTransferMode, kTransfer, kDeserialize } = require('internal/worker/js_transferable');
const whileBusy = (h, p) => { h[kBusy]++; return p.finally(() => { h[kBusy]--; }); };
class FileHandle extends EventEmitter {
  constructor(fd) { super(); markTransferMode(this, false, true); Object.defineProperty(this, kFd, { value: fd, writable: true, enumerable: false }); this[kClose] = null; this[kRef] = 1; this[kLocked] = false; Object.defineProperty(this, kBusy, { value: 0, writable: true, enumerable: false }); Object.defineProperty(this, Symbol.for('bode.filehandle'), { value: true, enumerable: false }); }
  getAsyncId() { return -1; }
  [kTransfer]() {
    const { FdBox, cloneError } = require('internal/worker/messaging');
    if (this[kClose] || this[kBusy] > 0 || this[kLocked] || U.streamed.has(this)) throw cloneError('Cannot transfer FileHandle while in use');
    const handle = new FdBox(this[kFd]);
    this[kFd] = -1; this[kBusy] = -1;
    return { data: { handle }, deserializeInfo: 'internal/fs/promises:FileHandle' };
  }
  [kDeserialize]({ handle }) { this[kFd] = handle.take(); }
  get fd() { return this[kFd]; }
  static #check(h) { if (!(#run in h)) throw new ERR_INTERNAL_ASSERTION('handle must be an instance of FileHandle'); return h; }
  #run(op, ...args) { if (this.fd === -1) return Promise.reject(this[kGone](op.name || 'read')); return whileBusy(this, later(op(this.fd, ...args))); }
  [kGone](syscall) { const e = uvException(-9, syscall); if (this[kBusy] < 0) e.message = 'The FileHandle has been transferred'; return e; }
  appendFile(data, options) { return this.writeFile(data, options); }
  chmod(mode) { return this.#run(ops.fchmod, mode); }
  chown(uid, gid) { return this.#run(ops.fchown, uid, gid); }
  datasync() { return this.#run(ops.fdatasync); }
  sync() { return this.#run(ops.fsync); }
  async read(buffer, offset, length, position) {
    if (this.fd === -1) throw this[kGone]('read');
    if (!ArrayBuffer.isView(buffer)) {
      if (buffer != null) validateObject(buffer, 'options', 1);
      ({ buffer = Buffer.alloc(16384), offset = 0, length = buffer.byteLength - offset, position = null } = buffer ?? {});
    } else if (offset !== null && typeof offset === 'object') ({ offset = 0, length = buffer.byteLength - offset, position = null } = offset);
    validateBuffer(buffer);
    if (offset == null) offset = 0; else validateInteger(offset, 'offset', 0);
    length ??= buffer.byteLength - offset;
    length |= 0;
    if (position == null) position = -1; else U.validatePosition(position, 'position', length);
    if (length === 0) return { __proto__: null, bytesRead: 0, buffer };
    if (buffer.byteLength === 0) throw new ERR_INVALID_ARG_VALUE('buffer', buffer, 'is empty and cannot be written');
    U.validateOffsetLengthRead(offset, length, buffer.byteLength);
    const bytesRead = await whileBusy(this, readAsync(this.fd, buffer, offset, length, Number(position)));
    return { __proto__: null, bytesRead, buffer };
  }
  async readv(buffers, position) { U.validateBufferArray(buffers); const bytesRead = await later(readvImpl(this.fd, buffers, vecPos(position))); return { __proto__: null, bytesRead, buffers }; }
  async readFile(options) { options = U.getOptions(options, { flag: 'r' }); if (this.fd === -1) throw uvException(-9, 'fstat'); return whileBusy(this, promised(readWholeLater, this.fd, options)); }
  readLines(options) { return require('readline').createInterface({ input: this.createReadStream(options), crlfDelay: Infinity }); }
  async stat(options) {
    FileHandle.#check(this);
    if (this.fd === -1) throw this[kGone]('fstat');
    return whileBusy(this, later(ops.fstat(this.fd, options), options?.signal));
  }
  truncate(len = 0) { return this.#run(ops.ftruncate, len); }
  utimes(atime, mtime) { return this.#run(ops.futimes, atime, mtime); }
  async write(buffer, offset, length, position) {
    if (this.fd === -1) throw uvException(-9, 'write');
    if (buffer?.byteLength === 0) return { __proto__: null, bytesWritten: 0, buffer };
    const a = writeArgs(this.fd, buffer, offset, length, position);
    return { __proto__: null, bytesWritten: await later(writeThunk(a)), buffer };
  }
  async writev(buffers, position) { U.validateBufferArray(buffers); if (buffers.length === 0) return { __proto__: null, bytesWritten: 0, buffers }; const bytesWritten = await later(writevImpl(this.fd, buffers, vecPos(position))); return { __proto__: null, bytesWritten, buffers }; }
  async writeFile(data, options) { if (this.fd === -1) throw uvException(-9, 'write'); return writeFileTo(this.fd, data, options, 'w'); }
  close = () => {
    if (this[kFd] === -1) return Promise.resolve();
    if (this[kClose]) return this[kClose];
    const fd = this[kFd];
    this[kFd] = -1;
    this[kClose] = later(ops.close(fd, kManaged)).finally(() => { this[kClose] = null; });
    this.emit('close');
    return this[kClose];
  };
  async [Symbol.asyncDispose]() { await this.close(); }
  createReadStream(options) { return new fs.ReadStream(undefined, { ...options, fd: this }); }
  createWriteStream(options) { return new fs.WriteStream(undefined, { ...options, fd: this }); }
  readableWebStream(options = {}) {
    if (this[kClose]) throw new ERR_INVALID_STATE('The FileHandle is closing');
    if (this.fd === -1) throw new ERR_INVALID_STATE('The FileHandle is closed');
    if (this[kLocked]) throw new ERR_INVALID_STATE('The FileHandle is locked');
    this[kLocked] = true;
    validateObject(options, 'options');
    const { type = 'bytes', autoClose = false } = options;
    validateBoolean(autoClose, 'options.autoClose');
    if (type !== 'bytes') process.emitWarning('A non-"bytes" options.type has no effect. A byte-oriented steam is always created.', 'ExperimentalWarning');
    const read = this.read.bind(this), done = async () => { if (autoClose) await this.close(); };
    const stream = new (require('stream/web').ReadableStream)({
      type: 'bytes',
      autoAllocateChunkSize: 16384,
      async pull(c) {
        const { view } = c.byobRequest;
        const { bytesRead } = await read(view, 0, view.byteLength);
        if (bytesRead === 0) { c.close(); await done(); }
        c.byobRequest.respond(bytesRead);
      },
      cancel: done,
    });
    const R = require('internal/webstreams/readable');
    this.once('close', () => { R.cancelStream(R.readableState(stream)); });
    return stream;
  }
}
const isHandle = (h) => h instanceof FileHandle;
if (require('internal/options').getOption('--experimental-stream-iter')) {
  const closeSync = (handle) => {
    if (handle[kFd] === -1) return;
    const fd = handle[kFd];
    handle[kFd] = -1;
    handle.emit('close');
    ops.close(fd, kManaged)();
  };
  require('internal/fs/iter')(FileHandle, { kFd, kClose, kLocked, later, readAsync, readBytes, writevImpl, closeSync });
}
Object.defineProperty(FileHandle.prototype, 'close', { value() { return this.close(); }, writable: true, configurable: true });

async function writeFileTo(target, data, options, flag) {
  options = writeOptions(options, flag);
  validateAbortSignal(options.signal, 'options.signal');
  if (options.signal?.aborted) throw new AbortError(undefined, { cause: options.signal.reason });
  if (!ArrayBuffer.isView(data) && data !== null && typeof data === 'object' && (typeof data[Symbol.asyncIterator] === 'function' || typeof data[Symbol.iterator] === 'function') && typeof data !== 'string') {
    const own = typeof target !== 'number';
    const fd = own ? await later(ops.open(target, options.flag, options.mode, kManaged)) : target;
    try {
      if (options.signal?.aborted) throw new AbortError(undefined, { cause: options.signal.reason });
      for await (const chunk of data) {
        if (options.signal?.aborted) throw new AbortError(undefined, { cause: options.signal.reason });
        const bytes = ArrayBuffer.isView(chunk) ? chunk : Buffer.from(chunk, options.encoding || 'utf8');
        await later(writeFileThunk(fd, bytes, { flush: false }), options.signal);
        if (options.signal?.aborted) throw new AbortError(undefined, { cause: options.signal.reason });
      }
      if (options.signal?.aborted) throw new AbortError(undefined, { cause: options.signal.reason });
      if (options.flush) await later(ops.fsync(fd));
    } finally { if (own) ops.close(fd, kManaged)(); }
    return;
  }
  const bytes = fileData(data, options), thunk = writeFileThunk(target, bytes, options);
  if (thunk.async) { await settled(later(thunk, options.signal)); return; }
  await settled(promisedAs(typeof target === 'number' ? 'FSREQPROMISE' : kWhole, (type, done) => writeWholeLater(type, target, bytes, options, thunk, done)));
}
const target = (p) => (isHandle(p) ? p.fd : U.getValidatedPath(p));

const promises = {
  access: wrap(ops.access),
  copyFile: wrap(ops.copyFile),
  async cp(src, dest, options) { options = cpOptions(options); src = str(U.getValidatedPath(src, 'src')); dest = str(U.getValidatedPath(dest, 'dest')); return cpAsync(src, dest, options); },
  glob(pattern, options) { return (async function* () { yield* require('internal/glob').globSync(pattern, options); })(); },
  async open(path, flags, mode) { path = U.getValidatedPath(path); return new FileHandle(await settled(promised(openPath, path, U.stringToFlags(flags), mode == null ? undefined : U.parseFileMode(mode, 'mode')))); },
  opendir: wrap(opendirArgs),
  rename: wrap(ops.rename),
  truncate: wrap((path, len = 0) => ops.truncate(path, len)),
  async rm(path, options) { return await checked(later(ops.rm(path, options), undefined, kWhole)); },
  rmdir: wrap(ops.rmdir), mkdir: wrap(ops.mkdir), readdir: wrap(ops.readdir), readlink: wrap(ops.readlink), symlink: wrap(ops.symlink),
  async lstat(path, options) { const thunk = ops.lstat(path, options); return await checked(later(thunk, options?.signal)); },
  async stat(path, options) {
    const thunk = ops.stat(path, options);
    try { return await checked(later(thunk, options?.signal)); } catch (err) { if (options?.throwIfNoEntry === false && err.code === 'ENOENT') return undefined; throw err; }
  },
  statfs: wrap(ops.statfs), link: wrap(ops.link), unlink: wrap(ops.unlink), chmod: wrap(ops.chmod),
  async lchmod(path, mode) { return later(redirect('lchmod', [U.getValidatedPath(path), mode], () => { throw new ERR_METHOD_NOT_IMPLEMENTED('lchmod()'); })); },
  lchown: wrap(ops.lchown), chown: wrap(ops.chown), utimes: wrap(ops.utimes), lutimes: wrap(ops.lutimes), realpath: wrap(nativeRealpath),
  mkdtemp: wrap(ops.mkdtemp),
  async mkstemp(prefix, options) { const { path, fd } = await later(ops.mkstemp(prefix, options)); return { __proto__: null, path, handle: new FileHandle(managed(fd)) }; },
  async mkdtempDisposable(prefix, options) {
    const cwd = process.cwd();
    const path = await promises.mkdtemp(prefix, options);
    const full = pathModule.resolve(cwd, path);
    const remove = () => promises.rm(full, { maxRetries: 0, recursive: true, force: true, retryDelay: 100 });
    return { __proto__: null, path, remove, async [Symbol.asyncDispose]() { await remove(); } };
  },
  writeFile: async (path, data, options) => writeFileTo(target(path), data, options, 'w'),
  async appendFile(path, data, options) { options = U.copyObject(U.getOptions(options, { encoding: 'utf8', mode: 0o666, flag: 'a' })); return writeFileTo(target(path), data, options, 'a'); },
  async readFile(path, options) { options = U.getOptions(options, { flag: 'r' }); const t = target(path); U.stringToFlags(options.flag || 'r'); return await settled(promisedAs(isHandle(path) ? 'FSREQPROMISE' : kWhole, readWholeLater, t, options)); },
  watch(filename, options) {
    const path = str(U.getValidatedPath(filename)), mounted = require('internal/vfs/state').hooks?.find(path);
    if (mounted) { watchable(mounted, path); return mounted.promises.watch(path, options); }
    return require('internal/fs/watchers').watchAsync(filename, options);
  },
  constants: fs.constants,
};
const lengths = { __proto__: null, copyFile: 3, opendir: 3, mkdir: 2, mkdtemp: 2, readdir: 2, readlink: 2, realpath: 2, rename: 2, rm: 2, rmdir: 2, symlink: 3, chmod: 2, chown: 3, lchown: 3, link: 2, lutimes: 3, utimes: 3, access: 1, lstat: 1, stat: 1, statfs: 1, truncate: 1, unlink: 1, watch: 1 };
for (const k of Object.keys(promises)) {
  if (typeof promises[k] !== 'function') continue;
  Object.defineProperty(promises[k], 'name', { value: k });
  if (k in lengths) Object.defineProperty(promises[k], 'length', { value: lengths[k] });
}
Object.defineProperty(promises, '_writeFileTo', { value: writeFileTo, enumerable: false });
Object.defineProperty(promises, '_FileHandle', { value: FileHandle, enumerable: false });
module.exports = promises;
