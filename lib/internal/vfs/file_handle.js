'use strict';
// Open files of a virtual file system. VirtualFileHandle is the interface a provider fills in;
// MemoryFileHandle works directly on an entry of the memory provider, so every handle on a file
// sees what the others write.
const { codes: { ERR_INVALID_STATE, ERR_METHOD_NOT_IMPLEMENTED }, uvException } = require('internal/errors');
const { stringToFlags, toUnixTimestamp } = require('internal/fs_utils');
const { parseFileMode } = require('internal/validators');
const { O_APPEND, O_CREAT, O_EXCL, O_RDONLY, O_RDWR, O_TRUNC, O_WRONLY } = require('internal/constants').fs;
const EBADF = -9, EROFS = -30;
const kAccess = Symbol('kAccess');

function decodeOpenFlags(flags) {
  const bits = stringToFlags(flags), access = bits & (O_WRONLY | O_RDWR);
  return {
    __proto__: null, readable: access !== O_WRONLY, writable: access !== O_RDONLY,
    create: (bits & O_CREAT) !== 0, exclusive: (bits & O_EXCL) !== 0, truncate: (bits & O_TRUNC) !== 0, append: (bits & O_APPEND) !== 0,
  };
}
function flagsToString(flags) {
  if (typeof flags !== 'number') return flags;
  const { readable, writable, exclusive, truncate, append } = decodeOpenFlags(flags);
  if (!append && !truncate) return writable ? 'r+' : 'r';
  return `${append ? 'a' : 'w'}${exclusive ? 'x' : ''}${readable && writable ? '+' : ''}`;
}
const notImplemented = (name) => { throw new ERR_METHOD_NOT_IMPLEMENTED(name); };
const toBuffer = (data, options) => (typeof data === 'string' ? Buffer.from(data, typeof options === 'string' ? options : options?.encoding) : Buffer.from(data.buffer, data.byteOffset, data.byteLength));
const decode = (buffer, options) => {
  const encoding = typeof options === 'string' ? options : options?.encoding;
  return encoding && encoding !== 'buffer' ? buffer.toString(encoding) : buffer;
};

class VirtualFileHandle {
  #path; #flags; #mode; #closed = false;
  position = 0;
  constructor(path, flags, mode) {
    this.#path = path;
    this[kAccess] = decodeOpenFlags(flags);
    this.#flags = flagsToString(flags);
    this.#mode = mode ?? 0o644;
    Object.defineProperty(this, 'position', { enumerable: false });
  }
  get path() { return this.#path; }
  get flags() { return this.#flags; }
  get mode() { return this.#mode; }
  get closed() { return this.#closed; }
  _check(syscall) { if (this.#closed) throw uvException(EBADF, syscall); }

  chmodSync(mode) {}
  async chmod(mode) { this.chmodSync(mode); }
  async chown() {}
  utimesSync(atime, mtime) {}
  async utimes(atime, mtime) { this.utimesSync(atime, mtime); }
  async datasync() {}
  async sync() {}
  async readv(buffers, position) {
    this._check('readv');
    let bytesRead = 0;
    for (const b of buffers) {
      const r = await this.read(b, 0, b.byteLength, position == null ? null : position + bytesRead);
      bytesRead += r.bytesRead;
      if (r.bytesRead < b.byteLength) break;
    }
    return { __proto__: null, bytesRead, buffers };
  }
  async writev(buffers, position) {
    this._check('writev');
    let bytesWritten = 0;
    for (const b of buffers) {
      const r = await this.write(b, 0, b.byteLength, position == null ? null : position + bytesWritten);
      bytesWritten += r.bytesWritten;
      if (r.bytesWritten < b.byteLength) break;
    }
    return { __proto__: null, bytesWritten, buffers };
  }
  async appendFile(data, options) { this._check('appendFile'); const b = toBuffer(data, options); await this.write(b, 0, b.length, null); }
  async close() { this.#closed = true; }
  closeSync() { this.#closed = true; }
}
const hidden = (value) => ({ __proto__: null, value, writable: true, configurable: true, enumerable: false });
const proto = VirtualFileHandle.prototype;
// The part a provider has to write; each comes as name() and nameSync().
for (const [name, syscall] of [['read', 'read'], ['write', 'write'], ['readFile', 'read'], ['writeFile', 'write'], ['stat', 'fstat'], ['truncate', 'ftruncate']]) {
  Object.defineProperty(proto, name, hidden({ async [name]() { this._check(syscall); notImplemented(name); } }[name]));
  Object.defineProperty(proto, `${name}Sync`, hidden({ [`${name}Sync`]() { this._check(syscall); notImplemented(`${name}Sync`); } }[`${name}Sync`]));
}
for (const name of ['readableWebStream', 'readLines', 'createReadStream', 'createWriteStream']) Object.defineProperty(proto, name, hidden({ [name]() { notImplemented(name); } }[name]));
Object.defineProperty(proto, Symbol.asyncDispose, hidden(proto.close));
Object.defineProperty(proto, Symbol.dispose, hidden(proto.closeSync));

const kStore = Symbol('kStore');
class MemoryFileHandle extends VirtualFileHandle {
  #file; #getStats; #isReadOnly;
  /** `entry` holds the content; without one the handle keeps its own. */
  constructor(path, flags, mode, content, entry, getStats, isReadOnly) {
    super(path, flags, mode);
    this.#file = entry ?? { content };
    this.#getStats = getStats;
    this.#isReadOnly = isReadOnly;
    if (this[kAccess].truncate) this.#file.content = Buffer.alloc(0);
  }
  #writable(syscall) {
    this._check(syscall);
    if (!this[kAccess].writable) throw uvException(EBADF, syscall);
    if (this.#isReadOnly?.()) throw uvException(EROFS, syscall, this.path);
  }
  #readable() { this._check('read'); if (!this[kAccess].readable) throw uvException(EBADF, 'read'); }
  /** Changes the size of the file; new bytes are zero. Room is kept so that appending stays cheap. */
  #resize(size) {
    const file = this.#file, old = file.content;
    if (size < old.length) old.fill(0, size);
    let store = file[kStore];
    if (store === undefined || store.buffer !== old.buffer || store.length < size) {
      store = Buffer.alloc(size <= old.length ? size : Math.max(size, old.length * 2));
      old.copy(store);
      Object.defineProperty(file, kStore, { value: store, writable: true, configurable: true, enumerable: false });
    }
    file.content = store.subarray(0, size);
  }
  #touch() { this.#file.mtime = this.#file.ctime = Date.now(); }

  get content() { return this.#file.isDynamic?.() ? this.#file.getContentSync() : this.#file.content; }
  async getContentAsync() { return this.#file.getContentAsync ? this.#file.getContentAsync() : this.#file.content; }
  readSync(buffer, offset, length, position) {
    this.#readable();
    const { content } = this, current = position == null || Number(position) === -1;
    const from = current ? this.position : Number(position);
    const n = Math.min(length, content.length - from);
    if (n <= 0) return 0;
    toBuffer(buffer).set(content.subarray(from, from + n), offset);
    if (current) this.position = from + n;
    return n;
  }
  async read(buffer, offset, length, position) { return { __proto__: null, bytesRead: this.readSync(buffer, offset, length, position), buffer }; }
  writeSync(buffer, offset, length, position) {
    this.#writable('write');
    const current = position == null || Number(position) === -1;
    const { content } = this.#file;
    const at = this[kAccess].append ? content.length : current ? this.position : Number(position);
    if (at + length > content.length) this.#resize(at + length);
    this.#file.content.set(toBuffer(buffer).subarray(offset, offset + length), at);
    this.#touch();
    if (current) this.position = at + length;
    return length;
  }
  async write(buffer, offset, length, position) { return { __proto__: null, bytesWritten: this.writeSync(buffer, offset, length, position), buffer }; }
  readFileSync(options) { this.#readable(); return decode(Buffer.from(this.content), options); }
  async readFile(options) { this.#readable(); return decode(Buffer.from(await this.getContentAsync()), options); }
  writeFileSync(data, options) { const b = toBuffer(data, options); this.writeSync(b, 0, b.length, null); }
  async writeFile(data, options) { this.writeFileSync(data, options); }
  statSync(options) {
    this._check('fstat');
    if (!this.#getStats) throw new ERR_INVALID_STATE('stats not available');
    return this.#getStats(this.#file.content.length, options?.bigint);
  }
  async stat(options) { return this.statSync(options); }
  truncateSync(len = 0) { this.#writable('ftruncate'); if (len !== this.#file.content.length) this.#resize(len); this.#touch(); }
  async truncate(len) { this.truncateSync(len); }
  chmodSync(mode) {
    this._check('fchmod');
    this.#file.mode = parseFileMode(mode, 'mode') & 0o7777;
    this.#file.ctime = Date.now();
  }
  utimesSync(atime, mtime) {
    this._check('futimes');
    this.#file.atime = toUnixTimestamp(atime, 'atime') * 1000;
    this.#file.mtime = toUnixTimestamp(mtime, 'mtime') * 1000;
    this.#file.ctime = Date.now();
  }
}
module.exports = { VirtualFileHandle, MemoryFileHandle, decodeOpenFlags, toBuffer, decode, kAccess };
