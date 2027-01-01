'use strict';
const fs = require('fs');
const EventEmitter = require('events');
const U = require('internal/fs_utils');
const { codes: { ERR_INTERNAL_ASSERTION, ERR_INVALID_ARG_VALUE, ERR_METHOD_NOT_IMPLEMENTED, ERR_INVALID_STATE }, AbortError, uvException, lateException } = require('internal/errors');
const { validateObject, validateBoolean, validateBuffer, validateInteger, validateAbortSignal } = require('internal/validators');
const { kManaged, managed } = require('internal/fs/unmanaged');
const { ops, readLater, openPath, readWholeLater, writeWholeLater, redirect, watchable, writeFileThunk, writeOptions, fileData, readBytes, writeArgs, writeThunk, readvImpl, writevImpl, vecPos, unlessAborted, opendirArgs, cpOptions, cpAsync, str, rmLater, nativeRealpath } = U.internals;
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
/** Errors that say nothing by where they were made, only by who waited. */
const isRemote = (err) => err instanceof Error && (err.syscall !== undefined || err instanceof AbortError);
/** Waits in a frame of its own, so that the stack of a failure begins with "at async" and the function called. */
async function settled(promise) {
  try { return await promise; } catch (err) { if (isRemote(err)) Error.captureStackTrace(err, settled); throw err; }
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
  return promised((type, done) => readLater(type, { fd, buffer, offset, length, position }, (n) => { if (n < 0) done(lateException(n, 'read')); else done(null, n); }));
}

const kHandle = Symbol('kHandle'), kFd = Symbol('kFd'), kRefs = Symbol('kRefs'), kClose = Symbol('kClosePromise'), kReason = Symbol('kCloseReason'), kSettle = Symbol('kSettle'), kLocked = Symbol('kLocked');
const ids = new WeakMap(); // what getAsyncId() gave
const { markTransferMode, kTransfer, kDeserialize } = require('internal/worker/js_transferable');
/** What stands for the descriptor when a handle is printed. */
const native = new (class FileHandle {})();
/** Runs an operation on a handle, which is not closed before it is over. `name` is what a closed one is refused with. */
async function using(h, name, run) {
  if (h[kRefs] === undefined) throw new ERR_INTERNAL_ASSERTION('handle must be an instance of FileHandle');
  if (h[kFd] === -1) throw Object.assign(new Error(h[kReason] ?? 'file closed'), { code: 'EBADF', syscall: name });
  h[kRefs]++;
  try { return await run(h[kFd]); } catch (err) { if (isRemote(err)) Error.captureStackTrace(err, using); throw err; } finally { h[U.kUnref](); }
}
/** Handles that nobody closed: the descriptor is closed, and the program has an error of it. */
const forgotten = new FinalizationRegistry(({ fd, name }) => {
  ops.close(managed(fd), kManaged)();
  const err = new Error(`A FileHandle object was closed during garbage collection. This used to be allowed with a deprecation warning but is now considered an error. Please close FileHandle objects explicitly. File descriptor: ${fd}${name === undefined ? '' : ` (${name})`}`);
  err.code = 'ERR_INVALID_STATE';
  throw err;
});
const run = (h, op, ...args) => using(h, op.name, (fd) => later(op(fd, ...args)));
class FileHandle extends EventEmitter {
  constructor(fd, name = undefined) {
    super();
    markTransferMode(this, false, true);
    this[kHandle] = native; this[kFd] = fd ?? -1; this[kRefs] = 1; this[kClose] = null;
    if (fd !== undefined) forgotten.register(this, { fd, name }, this);
  }
  static isFileHandle(value) { return isHandle(value); }
  getAsyncId() {
    if (!ids.has(this)) ids.set(this, require('internal/async_hooks').newAsyncId());
    return ids.get(this);
  }
  [kTransfer]() {
    const { FdBox, cloneError } = require('internal/worker/messaging');
    if (this[kClose] || this[kRefs] > 1) throw cloneError('Cannot transfer FileHandle while in use');
    const handle = new FdBox(this[kFd]);
    forgotten.unregister(this);
    this[kFd] = -1; this[kReason] = 'The FileHandle has been transferred'; this[kHandle] = null; this[kRefs] = 0;
    return { data: { handle }, deserializeInfo: 'internal/fs/promises:FileHandle' };
  }
  [kDeserialize]({ handle }) { const fd = handle.take(); this[kFd] = fd; forgotten.register(this, { fd, name: undefined }, this); }
  get fd() { return this[kFd]; }
  // Streams hold the handle as long as they use it.
  [U.kRef]() { this[kRefs]++; }
  [U.kUnref]() {
    if (--this[kRefs] !== 0) return;
    const fd = this[kFd], settle = this[kSettle];
    this[kFd] = -1;
    forgotten.unregister(this);
    later(ops.close(fd, kManaged)).then(settle?.resolve, settle?.reject);
  }
  appendFile(data, options) { return this.writeFile(data, options); }
  chmod(mode) { return run(this, ops.fchmod, mode); }
  chown(uid, gid) { return run(this, ops.fchown, uid, gid); }
  datasync() { return run(this, ops.fdatasync); }
  sync() { return run(this, ops.fsync); }
  read(buffer, offset, length, position) {
    return using(this, 'read', async (fd) => {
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
      const bytesRead = await readAsync(fd, buffer, offset, length, Number(position));
      return { __proto__: null, bytesRead, buffer };
    });
  }
  readv(buffers, position) { return using(this, 'readv', async (fd) => { U.validateBufferArray(buffers); if (buffers.length === 0) throw uvException(-22, 'read'); const bytesRead = await later(readvImpl(fd, buffers, vecPos(position))); return { __proto__: null, bytesRead, buffers }; }); }
  readFile(options) { return using(this, 'readFile', async (fd) => { options = U.getOptions(options, { flag: 'r' }); U.validateReadBuffer(options); return await promised(readWholeLater, fd, { ...options, flag: 'r' }); }); }
  readLines(options) { return require('readline').createInterface({ input: this.createReadStream(options), crlfDelay: Infinity }); }
  stat(options = undefined) { return using(this, 'fstat', async (fd) => { const signal = signalOf(options); return await raced(later(ops.fstat(fd, options)), signal); }); }
  truncate(len = 0) { return run(this, ops.ftruncate, len); }
  utimes(atime, mtime) { return run(this, ops.futimes, atime, mtime); }
  write(buffer, offset, length, position) {
    return using(this, 'write', async (fd) => {
      if (buffer?.byteLength === 0) return { __proto__: null, bytesWritten: 0, buffer };
      return { __proto__: null, bytesWritten: await later(writeThunk(writeArgs(fd, buffer, offset, length, position))), buffer };
    });
  }
  writev(buffers, position) {
    return using(this, 'writev', async (fd) => {
      U.validateBufferArray(buffers);
      return { __proto__: null, bytesWritten: buffers.length === 0 ? 0 : await later(writevImpl(fd, buffers, vecPos(position))), buffers };
    });
  }
  writeFile(data, options) { return using(this, 'writeFile', (fd) => writeFileTo(fd, data, options, 'w')); }
  /** Closes the file once nothing uses it any more; from the call on it counts as closing. */
  close = () => {
    if (this[kFd] === -1) return Promise.resolve();
    if (this[kClose]) return this[kClose];
    let settle;
    const over = new Promise((resolve, reject) => { settle = { resolve, reject }; });
    this[kClose] = over.finally(() => { this[kClose] = undefined; });
    Object.defineProperty(this, kSettle, { __proto__: null, value: settle, configurable: true });
    this[U.kUnref]();
    this.emit('close');
    return this[kClose];
  };
  async [Symbol.asyncDispose]() { await this.close(); }
  createReadStream(options) { return new fs.ReadStream(undefined, { ...options, fd: this }); }
  createWriteStream(options) { return new fs.WriteStream(undefined, { ...options, fd: this }); }
  readableWebStream(options = {}) {
    if (this[kFd] === -1) throw new ERR_INVALID_STATE('The FileHandle is closed');
    if (this[kClose]) throw new ERR_INVALID_STATE('The FileHandle is closing');
    if (this[kLocked]) throw new ERR_INVALID_STATE('The FileHandle is locked');
    this[kLocked] = true;
    validateObject(options, 'options');
    const { type = 'bytes', autoClose = false } = options;
    validateBoolean(autoClose, 'options.autoClose');
    if (type !== 'bytes') process.emitWarning('A non-"bytes" options.type has no effect. A byte-oriented steam is always created.', 'ExperimentalWarning');
    const read = this.read.bind(this), done = async () => { this[U.kUnref](); if (autoClose) await this.close(); };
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
    this[U.kRef]();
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
    forgotten.unregister(handle);
    handle.emit('close');
    ops.close(fd, kManaged)();
  };
  require('internal/fs/iter')(FileHandle, { kFd, kClose, kLocked, later, readAsync, readBytes, writevImpl, closeSync });
}
Object.defineProperty(FileHandle.prototype, Symbol.for('bode.filehandle'), { __proto__: null, value: true });

/** `named`: the target is what a program gave, and no descriptor. */
async function writeFileTo(target, data, options, flag, named = false) {
  options = writeOptions(options, flag);
  const isIterable = !ArrayBuffer.isView(data) && data !== null && typeof data === 'object' && (typeof data[Symbol.asyncIterator] === 'function' || typeof data[Symbol.iterator] === 'function');
  if (!isIterable) data = fileData(data, options);
  validateAbortSignal(options.signal, 'options.signal');
  if (options.signal?.aborted) throw new AbortError(undefined, { cause: options.signal.reason });
  if (named) target = targetOf(target);
  if (isIterable) {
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
  // what is short is one request, which a signal does not stop
  const bytes = data, thunk = writeFileThunk(target, bytes, options.flush || bytes.byteLength > 0x80000 ? options : { ...options, signal: undefined });
  if (thunk.async) { await settled(later(thunk, options.signal)); return; }
  await settled(promisedAs(typeof target === 'number' ? 'FSREQPROMISE' : kWhole, (type, done) => writeWholeLater(type, target, bytes, options, thunk, done)));
}
const targetOf = (p) => (isHandle(p) ? p.fd : U.getValidatedPath(p));

/** The signal in the options of stat() and its like, which must be an object and not have been given up. */
function signalOf(options) {
  if (options === undefined) return undefined;
  validateObject(options, 'options');
  const { signal } = options;
  if (signal !== undefined) validateAbortSignal(signal, 'options.signal');
  if (signal?.aborted) throw new AbortError(undefined, { cause: signal.reason });
  return signal;
}
/** The promise, or an abort if that comes first. */
const raced = (promise, signal) => (signal ? new Promise((resolve, reject) => { const done = unlessAborted(signal, (err, value) => { if (err) reject(err); else resolve(value); }); promise.then((value) => done(null, value), done); }) : promise);

const promises = {
  access: wrap(ops.access),
  copyFile: wrap(ops.copyFile),
  async cp(src, dest, options) { options = cpOptions(options); src = str(U.getValidatedPath(src, 'src')); dest = str(U.getValidatedPath(dest, 'dest')); return cpAsync(src, dest, options); },
  async *glob(pattern, options) { yield* require('internal/glob').glob(pattern, options); },
  async open(path, flags, mode) { path = U.getValidatedPath(path); return new FileHandle(await settled(promised(openPath, path, U.stringToFlags(flags), mode == null ? undefined : U.parseFileMode(mode, 'mode'))), str(path)); },
  opendir: wrap(opendirArgs),
  rename: wrap(ops.rename),
  truncate: wrap((path, len = 0) => ops.truncate(path, len, true)),
  async rm(path, options) { const op = ops.rm(path, options); return await checked(new Promise((resolve, reject) => { rmLater((done) => { later(op, undefined, kWhole).then(() => done(null), done); }, options, (err) => { if (err) reject(err); else resolve(); }); })); },
  rmdir: wrap(ops.rmdir), mkdir: wrap((path, options) => ops.mkdir(path, options, 'mode')), readdir: wrap((path, options) => ops.readdir(path, U.copyObject(U.getOptions(options)))), readlink: wrap((path, options) => { options = U.getOptions(options); return ops.readlink(U.getValidatedPath(path, 'oldPath'), options); }), symlink: wrap(ops.symlink),
  async lstat(path, options = undefined) { const signal = signalOf(options), thunk = ops.lstat(path, options); return await checked(raced(later(thunk), signal)); },
  async stat(path, options = undefined) {
    const signal = signalOf(options), thunk = ops.stat(path, options), quiet = options?.throwIfNoEntry === false;
    try { return await checked(raced(later(thunk), signal)); } catch (err) { if (quiet && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return undefined; throw err; }
  },
  statfs: wrap((path, options = undefined) => { if (options === null) { U.getValidatedPath(path); void options.bigint; } return ops.statfs(path, options); }), link: wrap(ops.link), unlink: wrap(ops.unlink), chmod: wrap(ops.chmod),
  async lchmod(path, mode) { return later(redirect('lchmod', [U.getValidatedPath(path), mode], () => { throw new ERR_METHOD_NOT_IMPLEMENTED('lchmod()'); })); },
  lchown: wrap(ops.lchown), chown: wrap(ops.chown), utimes: wrap(ops.utimes), lutimes: wrap(ops.lutimes), realpath: wrap(nativeRealpath),
  mkdtemp: wrap(ops.mkdtemp),
  async mkdtempDisposable(prefix, options) {
    const cwd = process.cwd();
    const path = await promises.mkdtemp(prefix, options);
    const full = pathModule.resolve(cwd, path);
    const remove = () => promises.rm(full, { maxRetries: 0, recursive: true, force: true, retryDelay: 100 });
    return { __proto__: null, path, remove, async [Symbol.asyncDispose]() { await remove(); } };
  },
  async mkstemp(prefix, options) { const { path, fd } = await later(ops.mkstemp(prefix, options)); return { __proto__: null, path, handle: new FileHandle(managed(fd)) }; },
  writeFile: async (path, data, options) => writeFileTo(path, data, options, 'w', true),
  async appendFile(path, data, options) { options = U.copyObject(U.getOptions(options, { encoding: 'utf8', mode: 0o666, flag: 'a' })); return writeFileTo(path, data, options, 'a', true); },
  async readFile(path, options) {
    options = U.getOptions(options, { flag: 'r' });
    U.validateReadBuffer(options);
    if (!isHandle(path) && options.signal?.aborted) throw new AbortError(undefined, { cause: options.signal.reason });
    const t = targetOf(path);
    options = { ...options, flag: options.flag || 'r' };
    if (!isHandle(path)) U.stringToFlags(options.flag);
    return await settled(promisedAs(isHandle(path) ? 'FSREQPROMISE' : kWhole, readWholeLater, t, options));
  },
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
