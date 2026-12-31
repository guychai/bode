'use strict';
const {
  codes: { ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_INVALID_STATE, ERR_ZIP_ENTRY_CORRUPT, ERR_ZIP_ENTRY_TOO_LARGE, ERR_ZIP_UNSUPPORTED_FEATURE },
} = require('internal/errors');
const { validateInteger, validateString, validateUint32 } = require('internal/validators');
const { emitExperimentalWarning } = require('internal/util');
const { isAnyArrayBuffer, isDate, isUint8Array } = require('util/types');
const { kMaxLength } = require('buffer');
const { S_IFDIR, S_IFLNK, S_IFMT, S_IFREG } = require('internal/constants').fs;
const { compose } = require('stream');
const F = require('internal/zip/format');
const { sync, async, readFully } = require('internal/zip/io');
const { kMax16, kEncrypted, kDescriptor, kStore, kDeflate, kZstd, kUnix, kEmpty } = F;

const kFinish = Symbol('kFinish'), kAdopt = Symbol('kAdopt'), kOpen = Symbol('kOpen');
const kChunk = 4 * 1024 * 1024;
const warn = () => emitExperimentalWarning('The zlib ZIP archive API');
/** What programs see of `fn`: it warns that this is experimental. The runtime itself uses the function without. */
const warned = (fn, self) => function(...args) { warn(); return Reflect.apply(fn, self, args); };
/** The same for functions of a class. */
function withWarnings(Class, Base, names) {
  for (const name of names) Object.defineProperty(Class, name, { __proto__: null, configurable: true, writable: true, value: warned(Base[name], Base) });
  return Class;
}
let maxContentSize = 256 * 1024 * 1024;

function toBuffer(value, name) {
  if (Buffer.isBuffer(value)) return value;
  if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  if (isAnyArrayBuffer(value)) return Buffer.from(value);
  throw new ERR_INVALID_ARG_TYPE(name, ['Buffer', 'TypedArray', 'DataView', 'ArrayBuffer'], value);
}
/** The time in seconds for the extra field that holds it; null when the header's own steps of two seconds do. */
function fineSeconds(ms) {
  const seconds = Math.floor(ms / 1000);
  return ms % 2000 !== 0 && seconds >= -2147483648 && seconds <= 2147483647 ? seconds : null;
}
/** Text for the header; its length is stored in 16 bits. */
function encodeText(text, what) {
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.length > kMax16) throw new ERR_ZIP_ENTRY_TOO_LARGE(`the entry ${what} must not exceed 65535 bytes when encoded as UTF-8`);
  return bytes;
}
/** What the headers of a new entry say. */
function describe(filename, options, isSymlink = options?.symlink === true) {
  validateString(filename, 'filename');
  if (filename === '') throw new ERR_INVALID_ARG_VALUE('filename', filename, 'must not be empty');
  const nameBytes = encodeText(filename, 'name');
  let commentBytes = kEmpty;
  if (options?.comment !== undefined) {
    validateString(options.comment, 'options.comment');
    commentBytes = encodeText(options.comment, 'comment');
  }
  const isDirectory = !isSymlink && filename.endsWith('/');
  const mode = options?.mode ?? (isSymlink ? 0o777 : isDirectory ? 0o755 : 0o644);
  validateUint32(mode, 'options.mode');
  const modified = options?.modified ?? new Date(Math.floor(Date.now() / 2000) * 2000);
  if (!isDate(modified)) throw new ERR_INVALID_ARG_TYPE('options.modified', 'Date', modified);
  const method = isSymlink ? undefined : options?.method;
  if (method !== undefined && method !== 'deflate' && method !== 'store' && method !== 'zstd') throw new ERR_INVALID_ARG_VALUE('options.method', method, "must be 'deflate', 'store', or 'zstd'");
  const type = isSymlink ? S_IFLNK : isDirectory ? S_IFDIR : S_IFREG;
  return {
    nameBytes, commentBytes, extra: kEmpty, flags: F.kUtf8, method: method === 'store' ? kStore : method === 'zstd' ? kZstd : kDeflate,
    crc32: 0, compressedSize: 0, size: 0, modified, seconds: fineSeconds(modified.getTime()), internal: 0,
    external: ((type | mode & 0o7777) << 16 | (isDirectory ? 0x10 : 0)) >>> 0, madeBy: kUnix, pending: true,
  };
}

// ---- unpacking

/** Throws for what cannot be unpacked. `info` is { label, flags, method, crc32, size }. */
function checkMethod(info, maxSize) {
  if (info.flags & kEncrypted) throw new ERR_ZIP_UNSUPPORTED_FEATURE(`entry ${info.label} is encrypted`);
  if (info.method !== kStore && info.method !== kDeflate && info.method !== kZstd) throw new ERR_ZIP_UNSUPPORTED_FEATURE(`entry ${info.label} uses compression method ${info.method}`);
  if (maxSize !== undefined && info.size > maxSize) throw tooLarge(info.label, info.size, maxSize);
}
const tooLarge = (label, size, limit, kind = '') => new ERR_ZIP_ENTRY_TOO_LARGE(`entry ${label} declares ${size} ${kind}bytes, exceeding the ${limit} byte limit`);
function* unpack(io, packed, info, verify, maxSize) {
  checkMethod(info, maxSize);
  let data = packed;
  if (info.method !== kStore) {
    const deflated = info.method === kDeflate;
    // one byte more than there should be is enough to know
    const options = { maxOutputLength: Math.min(info.size + 1, maxSize ?? kMaxLength, kMaxLength) };
    try { data = yield deflated ? io.inflate(packed, options) : io.unzstd(packed, options); } catch (err) {
      if (err?.code === 'ERR_BUFFER_TOO_LARGE') throw new ERR_ZIP_ENTRY_CORRUPT(`entry ${info.label} ${deflated ? 'inflates' : 'decompresses'} beyond its declared size of ${info.size} bytes`);
      throw new ERR_ZIP_ENTRY_CORRUPT(`entry ${info.label} failed to ${deflated ? 'inflate' : 'decompress'}: ${err.message}`);
    }
  }
  if (data.length !== info.size) throw new ERR_ZIP_ENTRY_CORRUPT(`entry ${info.label} produced ${data.length} bytes, expected ${info.size}`);
  if (verify && sys.crc32(data, 0) !== info.crc32) throw new ERR_ZIP_ENTRY_CORRUPT(`entry ${info.label} failed CRC-32 verification`);
  return data;
}
async function* unpackStream(source, info, options) {
  checkMethod(info, options?.maxSize);
  const verify = options?.verify !== false, zlib = require('zlib');
  let size = 0, crc = 0;
  for await (const chunk of info.method === kDeflate ? compose(source, zlib.createInflateRaw()) : info.method === kZstd ? compose(source, zlib.createZstdDecompress()) : source) {
    size += chunk.length;
    if (size > info.size) throw new ERR_ZIP_ENTRY_CORRUPT(`entry ${info.label} inflates beyond its declared size of ${info.size} bytes`);
    if (verify) crc = sys.crc32(chunk, crc);
    yield chunk;
  }
  if (size !== info.size) throw new ERR_ZIP_ENTRY_CORRUPT(`entry ${info.label} is truncated: got ${size} of ${info.size} bytes`);
  if (verify && crc !== info.crc32) throw new ERR_ZIP_ENTRY_CORRUPT(`entry ${info.label} failed CRC-32 verification`);
}

// ---- entries

const closedError = () => new ERR_INVALID_STATE('cannot read a ZipEntry after its backing ZipFile has been closed');
/** An open archive file, shared by its entries: `reads` is how many of them read now, `drain` waits for none. */
class ArchiveHandle {
  closed = false; closing = false; reads = 0; drain = null;
  constructor(fd) { this.fd = fd; }
  live = () => { if (this.closed) throw closedError(); return this.fd; };
  begin() { if (this.closing) throw closedError(); this.reads++; }
  end() {
    if (--this.reads > 0 || this.drain === null) return;
    const { drain } = this;
    this.drain = null;
    drain();
  }
}

class ZipEntry {
  #central; #local; #content; // as read; #content is still packed, null while it is in a file
  #handle; #offset; #contentAt = -1; // in which file, and where the local header is
  #meta = null; // what will be written: of a new entry, or once one that was read has been written
  #source = null; #consumed = false; // of a streaming entry
  constructor(central, local, content, handle = null, offset = -1) {
    this.#central = central; this.#local = local; this.#content = content; this.#handle = handle; this.#offset = offset;
  }
  #header() { return this.#meta ?? this.#central; }
  #known() {
    if (this.#meta?.pending) throw new ERR_INVALID_STATE('this streaming entry has not finished serializing yet');
    return this.#header();
  }
  #unixMode() { const { madeBy, external } = this.#header(); return madeBy === kUnix ? external >>> 16 : 0; }
  get compressed() { return this.method !== kStore; }
  get method() { return this.#header().method; }
  get flags() { return (this.#meta ?? this.#local ?? this.#central).flags; }
  get crc32() { return this.#known().crc32; }
  get name() { return F.decodeName(this.#header()); }
  get nameBuffer() { return this.#header().nameBytes; }
  get comment() { const { commentBytes, flags } = this.#header(); return F.decodeText(commentBytes, flags); }
  get size() { return this.#known().size; }
  get compressedSize() { return this.#known().compressedSize; }
  get modified() {
    if (this.#meta) return this.#meta.modified;
    if (this.#handle !== null) try { sync.run(this.#findContent(sync)); } catch { /* then what the directory knows has to do */ }
    const { extra, time, date } = this.#central;
    return F.extraTime(extra, this.#local?.extra) ?? F.fromDosTime(time, date);
  }
  get mode() { return this.#unixMode() & 0o7777; }
  get isSymlink() { return (this.#unixMode() & S_IFMT) === S_IFLNK; }
  get isFile() { return !this.isDirectory && !this.isSymlink; }
  get isDirectory() { return this.name.endsWith('/'); }

  #finished() {
    if (this.#meta) return this.#known();
    const c = this.#central, { modified } = this, extra = F.withoutZip64(c.extra);
    return (this.#meta = {
      nameBytes: c.nameBytes, commentBytes: c.commentBytes, extra, flags: c.flags & ~kDescriptor, method: c.method, crc32: c.crc32,
      compressedSize: c.compressedSize, size: c.size, modified, seconds: F.extraTime(extra) === null ? fineSeconds(modified.getTime()) : null,
      external: c.external, internal: c.internal, madeBy: c.madeBy, pending: false,
    });
  }

  // ---- the packed content

  /** Reads the local header: only it knows where the content starts. */
  *#findContent(io) {
    if (this.#contentAt >= 0) return this.#contentAt;
    const { live } = this.#handle;
    const fixed = yield* readFully(io, live, Buffer.allocUnsafe(30), this.#offset);
    if (fixed.readUInt32LE(0) !== F.LOCAL) throw F.bad(`entry ${JSON.stringify(this.name)} has an invalid local file header`);
    const whole = Buffer.allocUnsafe(F.localLength(fixed, 0));
    fixed.copy(whole);
    yield* readFully(io, live, whole.subarray(30), this.#offset + 30);
    this.#local = F.readLocal(whole, 0, this.#central);
    return (this.#contentAt = this.#offset + whole.length);
  }
  #inMemory() {
    if (this.#content === null) throw new ERR_INVALID_STATE('the content of a streaming entry is not available for reading');
    return this.#content;
  }
  *#packed(io) {
    if (this.#handle === null) return this.#inMemory();
    const size = this.compressedSize;
    if (size >= kMaxLength) throw new ERR_ZIP_ENTRY_TOO_LARGE(`entry ${JSON.stringify(this.name)} is too large to buffer (${size} compressed bytes); use contentIterator() instead`);
    const at = yield* this.#findContent(io);
    return yield* readFully(io, this.#handle.live, Buffer.allocUnsafe(size), at);
  }
  #chunkAt(pos, left) { return [Buffer.allocUnsafe(Math.min(kChunk, left)), pos]; }
  *#chunksSync() {
    const { live } = this.#handle;
    live();
    let at = sync.run(this.#findContent(sync));
    for (let left = this.compressedSize; left > 0;) {
      const chunk = sync.run(readFully(sync, live, ...this.#chunkAt(at, left)));
      at += chunk.length;
      left -= chunk.length;
      yield chunk;
    }
  }
  /** The file may be closed between two chunks, but not while one is read. */
  async *#chunks() {
    const handle = this.#handle;
    let at = -1, left = 0;
    do {
      handle.begin();
      let chunk;
      try {
        handle.live();
        if (at < 0) { at = await async.run(this.#findContent(async)); left = this.compressedSize; }
        if (left === 0) return;
        chunk = await async.run(readFully(async, handle.live, ...this.#chunkAt(at, left)));
      } finally { handle.end(); }
      at += chunk.length;
      left -= chunk.length;
      yield chunk;
    } while (left > 0);
  }
  #packedStream() {
    if (this.#handle !== null) return this.#chunks();
    const content = this.#inMemory();
    return (async function*() { if (content.length > 0) yield content; })();
  }

  // ---- reading

  #info() { return { label: JSON.stringify(this.name), flags: this.flags, method: this.method, crc32: this.crc32, size: this.size }; }
  *#read(io, options, raw) {
    const maxSize = options?.maxSize ?? maxContentSize, size = raw ? this.compressedSize : this.size;
    if (size > maxSize) throw tooLarge(JSON.stringify(this.name), size, maxSize, raw ? 'compressed ' : '');
    const handle = this.#handle, holds = handle !== null && io === async;
    if (holds) handle.begin();
    try {
      const packed = yield* this.#packed(io);
      const data = raw ? packed : yield* unpack(io, packed, this.#info(), options?.verify !== false, maxSize);
      return data === packed && handle === null ? Buffer.from(data) : data;
    } finally { if (holds) handle.end(); }
  }
  async content(options) { return async.run(this.#read(async, options, false)); }
  contentSync(options) { return sync.run(this.#read(sync, options, false)); }
  contentIterator(options) { return unpackStream(this.#packedStream(), this.#info(), options); }
  async rawContent(options) { return async.run(this.#read(async, options, true)); }
  rawContentSync(options) { return sync.run(this.#read(sync, options, true)); }
  rawContentIterator(options) {
    if (options?.maxSize !== undefined && this.compressedSize > options.maxSize) throw tooLarge(JSON.stringify(this.name), this.compressedSize, options.maxSize, 'compressed ');
    return this.#packedStream();
  }

  // ---- writing: the entry's own bytes, then its header for the directory

  *[Symbol.iterator]() {
    if (this.#source) throw new ERR_INVALID_STATE('a streaming entry cannot be serialized synchronously');
    yield F.buildLocal(this.#finished());
    if (this.#handle !== null) yield* this.#chunksSync(); else if (this.#content?.length) yield this.#content;
  }
  async *[Symbol.asyncIterator]() {
    const source = this.#source;
    if (!source) {
      if (this.#handle === null) { yield* this[Symbol.iterator](); return; }
      yield F.buildLocal(this.#finished());
      yield* this.#chunks();
      return;
    }
    if (this.#consumed) throw new ERR_INVALID_STATE('a streaming entry can only be serialized once');
    this.#consumed = true;
    const meta = this.#meta;
    yield F.buildLocal(meta);
    let crc = 0, size = 0, compressedSize = 0;
    const counted = (async function*() {
      for await (const chunk of source) {
        if (!isUint8Array(chunk)) throw new ERR_INVALID_ARG_TYPE('chunk', 'Uint8Array', chunk);
        if (chunk.length === 0) continue;
        crc = sys.crc32(chunk, crc);
        size += chunk.length;
        yield chunk;
      }
    })();
    const zlib = require('zlib');
    for await (const chunk of meta.method === kDeflate ? compose(counted, zlib.createDeflateRaw()) : meta.method === kZstd ? compose(counted, zlib.createZstdCompress()) : counted) {
      compressedSize += chunk.length;
      yield chunk;
    }
    Object.assign(meta, { crc32: crc, size, compressedSize, pending: false });
    yield F.buildDescriptor(meta);
  }
  /** The header for the central directory. `asWritten`: the bytes at `offset` are those that were read. */
  [kFinish](offset, asWritten = false) {
    validateInteger(offset, 'localOffset', 0, Number.MAX_SAFE_INTEGER);
    const meta = this.#finished();
    return F.buildCentral(asWritten && this.#central !== null && this.#central.flags & kDescriptor ? { ...meta, flags: meta.flags | kDescriptor } : meta, offset);
  }
  /** A stream that was written to a file is read from there from now on. */
  [kAdopt](handle, offset) {
    if (this.#content !== null || this.#handle !== null) return;
    this.#handle = handle; this.#offset = offset; this.#contentAt = -1;
    this.#source = null; this.#consumed = false;
    this.#meta.flags &= ~kDescriptor;
  }
  #release() { const source = this.#source; this.#source = null; this.#consumed = true; return source; }
  [Symbol.dispose]() {
    const source = this.#release();
    if (typeof source?.destroy === 'function') source.destroy(); else if (typeof source?.return === 'function') source.return();
  }
  async [Symbol.asyncDispose]() {
    const source = this.#release();
    if (typeof source?.[Symbol.asyncDispose] === 'function') await source[Symbol.asyncDispose]();
    else if (typeof source?.destroy === 'function') source.destroy(); else if (typeof source?.return === 'function') await source.return();
  }

  static #make(meta, content, source = null) {
    const entry = new ZipEntry(null, null, content);
    entry.#meta = meta;
    entry.#source = source;
    return entry;
  }
  static *#create(io, filename, data, options) {
    const meta = describe(filename, options), content = toBuffer(data, 'data');
    if (filename.endsWith('/') && content.length > 0) throw new ERR_INVALID_ARG_VALUE('data', data, 'must be empty for a directory entry');
    if (content.length === 0) meta.method = kStore;
    meta.crc32 = sys.crc32(content, 0);
    meta.size = content.length;
    let packed = meta.method === kStore ? content : yield meta.method === kZstd ? io.zstd(content) : io.deflate(content);
    // what does not get smaller is stored
    if (packed.length >= content.length) { packed = content; meta.method = kStore; }
    meta.compressedSize = packed.length;
    meta.pending = false;
    return ZipEntry.#make(meta, packed);
  }
  static *read(buffer) { const b = toBuffer(buffer, 'buffer'); yield* ZipEntry[kOpen](b, F.findEnd(b)); }
  static async create(filename, data, options) { return async.run(ZipEntry.#create(async, filename, data, options)); }
  static createSync(filename, data, options) { return sync.run(ZipEntry.#create(sync, filename, data, options)); }
  static createStream(filename, source, options) {
    const meta = describe(filename, options);
    if (filename.endsWith('/')) throw new ERR_INVALID_ARG_VALUE('filename', filename, 'a directory entry cannot be streamed');
    meta.flags |= kDescriptor;
    return ZipEntry.#make(meta, null, source);
  }
  static createSymlink(filename, target, options) {
    validateString(target, 'target');
    const meta = describe(filename, options, true), content = Buffer.from(target, 'utf8');
    Object.assign(meta, { method: kStore, crc32: sys.crc32(content, 0), size: content.length, compressedSize: content.length, pending: false });
    return ZipEntry.#make(meta, content);
  }
  /** All entries of the archive in `b`; everything is checked before there is any. */
  static [kOpen](b, end) {
    const members = [], entries = [];
    for (const central of F.readDirectory(b, end.offset, end.offset + end.size, end.count)) {
      const at = central.offset + end.prefix, local = F.readLocal(b, at, central), dataEnd = local.end + central.compressedSize;
      if (dataEnd > b.length) throw F.bad('entry data is out of bounds');
      entries.push(new ZipEntry(central, local, b.subarray(local.end, dataEnd)));
      members.push([F.decodeName(central), at, dataEnd]);
    }
    F.checkOverlap(members, end.offset);
    return entries;
  }
}

class ExperimentalZipEntry extends ZipEntry {
  static [Symbol.hasInstance](instance) { return instance instanceof ZipEntry; }
}
Object.defineProperty(ExperimentalZipEntry, 'name', { __proto__: null, configurable: true, value: 'ZipEntry' });

module.exports = {
  ZipEntry, ArchiveHandle, toBuffer, warn, warned, withWarnings, kFinish, kAdopt, kOpen,
  experimental: {
    ZipEntry: withWarnings(ExperimentalZipEntry, ZipEntry, ['read', 'create', 'createSync', 'createStream', 'createSymlink']),
    getMaxZipContentSize: warned(() => maxContentSize),
    setMaxZipContentSize: warned((size) => { validateInteger(size, 'size', 0); maxContentSize = size; }),
  },
};
