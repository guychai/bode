'use strict';
const fs = require('fs');
const EventEmitter = require('events');
const U = require('internal/fs_utils');
const { codes: { ERR_INVALID_ARG_VALUE, ERR_METHOD_NOT_IMPLEMENTED, ERR_INVALID_STATE }, AbortError, uvException } = require('internal/errors');
const { validateObject, validateBoolean, validateBuffer, validateInteger, validateAbortSignal } = require('internal/validators');
const { ops, whenAllowed, readWhole, writeWhole, writeOptions, fileData, writeArgs, doWrite, readvImpl, writevImpl, vecPos, opendirArgs, cpOptions, cpAsync, str } = fs._internals;
const loop = require('internal/loop');
const pathModule = require('path');

/** Runs an operation in the poll phase; its result as a promise. */
const later = (thunk, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) { reject(new AbortError(undefined, { cause: signal.reason })); return; }
  loop.queueRequest('FSREQPROMISE', () => {
    if (signal?.aborted) { reject(new AbortError(undefined, { cause: signal.reason })); return; }
    try { resolve(thunk()); } catch (err) { reject(err); }
  });
});
/** Taking the stack here, after waiting, names the asynchronous callers. */
function rethrow(err) {
  if (err instanceof Error) Error.captureStackTrace(err, rethrow);
  throw err;
}
const wrap = (op) => async (...args) => {
  const thunk = op(...args);
  try { return await later(thunk); } catch (err) { return rethrow(err); }
};

const kFd = Symbol('kFd'), kClose = Symbol('kClosePromise'), kRef = Symbol('kRefs'), kBusy = Symbol('kBusy'), kGone = Symbol('kGone');
const { markTransferMode, kTransfer, kDeserialize } = require('internal/worker/js_transferable');
const whileBusy = (h, p) => { h[kBusy]++; return p.finally(() => { h[kBusy]--; }); };
class FileHandle extends EventEmitter {
  constructor(fd) { super(); markTransferMode(this, false, true); Object.defineProperty(this, kFd, { value: fd, writable: true, enumerable: false }); this[kClose] = null; this[kRef] = 1; Object.defineProperty(this, kBusy, { value: 0, writable: true, enumerable: false }); Object.defineProperty(this, Symbol.for('bode.filehandle'), { value: true, enumerable: false }); }
  getAsyncId() { return -1; }
  [kTransfer]() {
    const { FdBox, cloneError } = require('internal/worker/messaging');
    if (this[kClose] || this[kBusy] > 0) throw cloneError('Cannot transfer FileHandle while in use');
    const handle = new FdBox(this[kFd]);
    this[kFd] = -1; this[kBusy] = -1;
    return { data: { handle }, deserializeInfo: 'internal/fs/promises:FileHandle' };
  }
  [kDeserialize]({ handle }) { this[kFd] = handle.take(); }
  get fd() { return this[kFd]; }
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
    if (length === 0) return { __proto__: null, bytesRead: 0, buffer };
    if (buffer.byteLength === 0) throw new ERR_INVALID_ARG_VALUE('buffer', buffer, 'is empty and cannot be written');
    U.validateOffsetLengthRead(offset, length, buffer.byteLength);
    if (position == null) position = -1; else U.validatePosition(position, 'position', length);
    const bytesRead = await later(() => { const n = sys.read(this.fd, buffer, offset, length, Number(position)); if (n < 0) throw uvException(n, 'read'); return n; });
    return { __proto__: null, bytesRead, buffer };
  }
  async readv(buffers, position) { U.validateBufferArray(buffers); const bytesRead = await later(() => readvImpl(this.fd, buffers, vecPos(position))); return { __proto__: null, bytesRead, buffers }; }
  async readFile(options) { options = U.getOptions(options, { flag: 'r' }); return whileBusy(this, later(() => { if (this.fd === -1) throw uvException(-9, 'fstat'); return readWhole(this.fd, options); }, options.signal)); }
  readLines(options) { return require('readline').createInterface({ input: this.createReadStream(options), crlfDelay: Infinity }); }
  stat(options) { return this.#run(ops.fstat, options); }
  truncate(len = 0) { return this.#run(ops.ftruncate, len); }
  utimes(atime, mtime) { return this.#run(ops.futimes, atime, mtime); }
  async write(buffer, offset, length, position) {
    if (this.fd === -1) throw uvException(-9, 'write');
    if (buffer?.byteLength === 0) return { __proto__: null, bytesWritten: 0, buffer };
    const a = writeArgs(this.fd, buffer, offset, length, position);
    return { __proto__: null, bytesWritten: await later(() => doWrite(a)), buffer };
  }
  async writev(buffers, position) { U.validateBufferArray(buffers); if (buffers.length === 0) return { __proto__: null, bytesWritten: 0, buffers }; const bytesWritten = await later(() => writevImpl(this.fd, buffers, vecPos(position))); return { __proto__: null, bytesWritten, buffers }; }
  async writeFile(data, options) { if (this.fd === -1) throw uvException(-9, 'write'); return writeFileTo(this.fd, data, options, 'w'); }
  close = () => {
    if (this[kFd] === -1) return Promise.resolve();
    if (this[kClose]) return this[kClose];
    const fd = this[kFd];
    this[kFd] = -1;
    this[kClose] = later(() => { const r = sys.close(fd); if (r < 0) throw uvException(r, 'close'); }).finally(() => { this[kClose] = null; });
    this.emit('close');
    return this[kClose];
  };
  async [Symbol.asyncDispose]() { await this.close(); }
  createReadStream(options) { return new fs.ReadStream(undefined, { ...options, fd: this }); }
  createWriteStream(options) { return new fs.WriteStream(undefined, { ...options, fd: this }); }
  readableWebStream(options = {}) {
    if (this.fd === -1) throw new ERR_INVALID_STATE('The FileHandle is closed');
    const { Readable } = require('stream');
    return Readable.toWeb(this.createReadStream(options), { type: 'bytes' });
  }
}
const isHandle = (h) => h instanceof FileHandle;
Object.defineProperty(FileHandle.prototype, 'close', { value() { return this.close(); }, writable: true, configurable: true });

async function writeFileTo(target, data, options, flag) {
  options = writeOptions(options, flag);
  validateAbortSignal(options.signal, 'options.signal');
  if (options.signal?.aborted) throw new AbortError(undefined, { cause: options.signal.reason });
  if (!ArrayBuffer.isView(data) && data !== null && typeof data === 'object' && (typeof data[Symbol.asyncIterator] === 'function' || typeof data[Symbol.iterator] === 'function') && typeof data !== 'string') {
    const own = typeof target !== 'number';
    const fd = own ? await later(ops.open(target, options.flag, options.mode)) : target;
    try {
      for await (const chunk of data) {
        if (options.signal?.aborted) throw new AbortError(undefined, { cause: options.signal.reason });
        const bytes = fileData(chunk, options);
        await later(() => writeWhole(fd, bytes, { flush: false }), options.signal);
      }
      if (options.signal?.aborted) throw new AbortError(undefined, { cause: options.signal.reason });
      if (options.flush) await later(ops.fsync(fd));
    } finally { if (own) sys.close(fd); }
    return;
  }
  const bytes = fileData(data, options);
  const thunk = typeof target === 'number' ? () => writeWhole(target, bytes, options) : whenAllowed(target, options.flag, () => writeWhole(target, bytes, options));
  try { await later(thunk, options.signal); } catch (err) { if (err.code === 'ERR_ACCESS_DENIED') throw err; rethrow(err); }
}
const target = (p) => (isHandle(p) ? p.fd : U.getValidatedPath(p));

const promises = {
  access: wrap(ops.access),
  copyFile: wrap(ops.copyFile),
  async cp(src, dest, options) { options = cpOptions(options); src = str(U.getValidatedPath(src, 'src')); dest = str(U.getValidatedPath(dest, 'dest')); return cpAsync(src, dest, options); },
  glob(pattern, options) { return (async function* () { yield* require('internal/glob').globSync(pattern, options); })(); },
  async open(path, flags, mode) { const thunk = ops.open(path, flags, mode); try { return new FileHandle(await later(thunk)); } catch (err) { return rethrow(err); } },
  opendir: wrap(opendirArgs),
  rename: wrap(ops.rename),
  truncate: wrap((path, len = 0) => ops.truncate(path, len)),
  rm: wrap(ops.rm), rmdir: wrap(ops.rmdir), mkdir: wrap(ops.mkdir), readdir: wrap(ops.readdir), readlink: wrap(ops.readlink), symlink: wrap(ops.symlink),
  lstat: wrap((path, options = { bigint: false }) => ops.lstat(path, options)),
  stat: wrap((path, options = { bigint: false }) => { const t = ops.stat(path, options); return () => { try { return t(); } catch (err) { if (options?.throwIfNoEntry === false && err.code === 'ENOENT') return undefined; throw err; } }; }),
  statfs: wrap(ops.statfs), link: wrap(ops.link), unlink: wrap(ops.unlink), chmod: wrap(ops.chmod),
  async lchmod() { throw new ERR_METHOD_NOT_IMPLEMENTED('lchmod()'); },
  lchown: wrap(ops.lchown), chown: wrap(ops.chown), utimes: wrap(ops.utimes), lutimes: wrap(ops.lutimes), realpath: wrap(ops.realpath),
  mkdtemp: wrap(ops.mkdtemp),
  async mkdtempDisposable(prefix, options) {
    const cwd = process.cwd();
    const path = await promises.mkdtemp(prefix, options);
    const full = pathModule.resolve(cwd, path);
    const remove = () => promises.rm(full, { maxRetries: 0, recursive: true, force: true, retryDelay: 100 });
    return { __proto__: null, path, remove, async [Symbol.asyncDispose]() { await remove(); } };
  },
  writeFile: async (path, data, options) => writeFileTo(target(path), data, options, 'w'),
  async appendFile(path, data, options) { options = U.copyObject(U.getOptions(options, { encoding: 'utf8', mode: 0o666, flag: 'a' })); return writeFileTo(target(path), data, options, 'a'); },
  async readFile(path, options) { options = U.getOptions(options, { flag: 'r' }); const t = target(path); const thunk = whenAllowed(t, options.flag || 'r', () => readWhole(t, options)); try { return await later(thunk, options.signal); } catch (err) { if (err.code === 'ERR_ACCESS_DENIED') throw err; return rethrow(err); } },
  watch(filename, options) { return require('internal/fs/watchers').watchAsync(filename, options); },
  constants: fs.constants,
};
for (const k of Object.keys(promises)) if (typeof promises[k] === 'function') Object.defineProperty(promises[k], 'name', { value: k });
Object.defineProperty(promises, '_FileHandle', { value: FileHandle, enumerable: false });
void validateBoolean;
module.exports = promises;
