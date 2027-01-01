'use strict';
// Whole archives: written as a stream, held in memory, or open in a file.
const {
  codes: { ERR_INVALID_ARG_TYPE, ERR_INVALID_STATE, ERR_ZIP_ARCHIVE_TOO_LARGE, ERR_ZIP_ENTRY_NOT_FOUND, ERR_ZIP_NOT_WRITABLE, ERR_ZIP_UNSUPPORTED_FEATURE },
} = require('internal/errors');
const { validateBoolean, validateFunction, validateInteger, validateObject, validateString } = require('internal/validators');
const { isUint8Array } = require('util/types');
const { kMaxLength } = require('buffer');
const { Readable } = require('stream');
const fs = require('fs');
const F = require('internal/zip/format');
const { sync, async, promised, readFully, writeFully } = require('internal/zip/io');
const { ZipEntry, ArchiveHandle, toBuffer, warn, warned, withWarnings, kFinish, kAdopt, kOpen } = require('internal/zip/entry');

// ---- writing

function archiveOptions(options) {
  if (options === undefined) return { comment: undefined, baseOffset: 0 };
  if (typeof options === 'string') return { comment: options, baseOffset: 0 };
  validateObject(options, 'options');
  const { comment, baseOffset = 0 } = options;
  if (comment !== undefined && !isUint8Array(comment)) validateString(comment, 'options.comment');
  validateInteger(baseOffset, 'options.baseOffset', 0, Number.MAX_SAFE_INTEGER);
  return { comment, baseOffset };
}
/** Collects the headers of the entries that were written, and makes the end of the archive from them. */
class Directory {
  #comment; #headers = [];
  constructor(options) {
    const { comment, baseOffset } = archiveOptions(options);
    this.pos = baseOffset;
    this.#comment = comment === undefined ? F.kEmpty : isUint8Array(comment) ? comment : Buffer.from(comment, 'utf8');
    if (this.#comment.length > F.kMax16) throw new ERR_ZIP_ARCHIVE_TOO_LARGE('the archive comment must not exceed 65535 bytes when encoded as UTF-8');
  }
  add(entry, start) { this.#headers.push(entry[kFinish](start)); }
  end() {
    const size = this.#headers.reduce((sum, h) => sum + h.length, 0);
    return [...this.#headers, ...F.buildEnd(this.#headers.length, size, this.pos, this.#comment)];
  }
}
async function* archive(entries, options) {
  const directory = new Directory(options);
  const isAsync = entries[Symbol.asyncIterator] !== undefined, iterator = isAsync ? entries[Symbol.asyncIterator]() : entries[Symbol.iterator]();
  let done = false;
  try {
    for (;;) {
      const next = isAsync ? await iterator.next() : iterator.next();
      if (next.done) break;
      const start = directory.pos;
      for await (const chunk of next.value) { yield chunk; directory.pos += chunk.length; }
      directory.add(next.value, start);
    }
    yield* directory.end();
    done = true;
  } finally {
    if (!done) {
      // The streams of entries that will not be written any more are closed.
      if (isAsync) await iterator.return?.();
      else for (let next = iterator.next(); !next.done; next = iterator.next()) await next.value?.[Symbol.asyncDispose]?.();
    }
  }
}
function* archiveSync(entries, options) {
  const directory = new Directory(options), iterator = entries[Symbol.iterator]();
  let done = false, current = null;
  try {
    for (let next = iterator.next(); !next.done; next = iterator.next()) {
      current = next.value;
      const start = directory.pos;
      for (const chunk of current) { yield chunk; directory.pos += chunk.length; }
      directory.add(current, start);
      current = null;
    }
    yield* directory.end();
    done = true;
  } finally {
    if (!done) {
      current?.[Symbol.dispose]?.();
      for (let next = iterator.next(); !next.done; next = iterator.next()) next.value?.[Symbol.dispose]?.();
    }
  }
}
const stream = (entries, options) => Readable.from(archive(entries, options), { objectMode: false });

/** `files` are pairs of a path and the name in the archive. */
function zipFiles(files, options) {
  const follow = options?.followSymlinks ?? true;
  validateBoolean(follow, 'options.followSymlinks');
  return stream(fileEntries(files, follow), options);
}
async function* fileEntries(files, follow) {
  const { O_RDONLY, O_NOFOLLOW = 0, O_NONBLOCK = 0 } = fs.constants;
  for await (const { 0: path, 1: name } of files) {
    validateString(path, 'sourcePath');
    validateString(name, 'name');
    const stats = await promised(follow ? fs.stat : fs.lstat)(path);
    const options = { __proto__: null, mode: stats.mode & 0o7777, modified: stats.mtime };
    if (stats.isSymbolicLink()) { yield ZipEntry.createSymlink(name, await promised(fs.readlink)(path, 'utf8'), options); continue; }
    if (stats.isDirectory()) { yield await ZipEntry.create(name.endsWith('/') ? name : `${name}/`, F.kEmpty, options); continue; }
    // It may be something else by now: a pipe would hang, and a link lead elsewhere.
    const handle = await fs.promises.open(path, O_RDONLY | O_NONBLOCK | (follow ? 0 : O_NOFOLLOW));
    let source = null, taken = false;
    try {
      const now = await handle.stat();
      if (!now.isFile()) throw new ERR_ZIP_UNSUPPORTED_FEATURE(`cannot archive ${JSON.stringify(path)}: not a regular file`);
      source = fs.createReadStream(undefined, { fd: handle });
      yield ZipEntry.createStream(name, source, { __proto__: null, mode: now.mode & 0o7777, modified: now.mtime });
      taken = true;
    } finally { if (source === null) await handle.close(); else if (!taken) source.destroy(); }
  }
}

// ---- reading and changing

function checkEntry(entry) { if (!(entry instanceof ZipEntry)) throw new ERR_INVALID_ARG_TYPE('entry', 'ZipEntry', entry); }

/** The members by their names, and whether some are in a folder, for which not each time all names are looked through. */
class Members extends Map {
  #sorted = null; // the names, once somebody has asked
  /** Where `name` is among them, or would be. */
  #find(name) {
    let from = 0, to = this.#sorted.length;
    while (from < to) { const middle = (from + to) >>> 1; if (this.#sorted[middle] < name) from = middle + 1; else to = middle; }
    return from;
  }
  set(name, value) {
    if (this.#sorted !== null && !this.has(name)) this.#sorted.splice(this.#find(name), 0, name);
    return super.set(name, value);
  }
  delete(name) {
    if (this.#sorted !== null && this.has(name)) this.#sorted.splice(this.#find(name), 1);
    return super.delete(name);
  }
  clear() { this.#sorted = null; super.clear(); }
  hasFolder(name) {
    this.#sorted ??= Array.from(this.keys()).sort();
    return this.#sorted[this.#find(`${name}/`)]?.startsWith(`${name}/`) === true;
  }
}

/** Whether some member of an archive is in the folder `name`. */
const hasFolder = (zip, name) => (zip instanceof ZipFile ? fileHasFolder : bufferHasFolder)(zip, name);
let fileHasFolder, bufferHasFolder;

class ZipBuffer {
  static { bufferHasFolder = (zip, name) => zip.#entries.hasFolder(name); }
  #entries = new Members();
  #comment;
  constructor(buffer) {
    const b = toBuffer(buffer, 'buffer'), end = F.findEnd(b);
    this.#comment = end.comment;
    for (const entry of ZipEntry[kOpen](b, end)) this.#entries.set(entry.name, entry);
  }
  get writable() { return true; }
  get comment() { return F.decodeText(this.#comment, 0); }
  has(name) { validateString(name, 'name'); return this.#entries.has(name); }
  get(name) {
    validateString(name, 'name');
    const entry = this.#entries.get(name);
    if (entry === undefined) throw new ERR_ZIP_ENTRY_NOT_FOUND(name);
    return entry;
  }
  addEntry(entry) { checkEntry(entry); this.#entries.set(entry.name, entry); return entry; }
  async add(filename, data, options) { return this.addEntry(await ZipEntry.create(filename, data, options)); }
  addSync(filename, data, options) { return this.addEntry(ZipEntry.createSync(filename, data, options)); }
  delete(name) { validateString(name, 'name'); return this.#entries.delete(name); }
  clear() { this.#entries.clear(); }
  keys() { return this.#entries.keys(); }
  *values() { for (const name of this.keys()) yield this.get(name); }
  *entries() { for (const name of this.keys()) yield [name, this.get(name)]; }
  get size() { return this.#entries.size; }
  forEach(callback, thisArg) {
    validateFunction(callback, 'callback');
    for (const { 0: name, 1: entry } of this.#entries) Reflect.apply(callback, thisArg === undefined ? this : thisArg, [entry, name, this]);
  }
  async toBuffer(options) {
    const chunks = [];
    for await (const chunk of stream(this.values(), this.#options(options))) chunks.push(chunk);
    return Buffer.concat(chunks);
  }
  toBufferSync(options) { return Buffer.concat([...archiveSync(this.values(), this.#options(options))]); }
  #options(options) { const { comment, baseOffset } = archiveOptions(options); return { comment: comment ?? this.#comment, baseOffset }; }
  [Symbol.iterator]() { return this.entries(); }
  get [Symbol.toStringTag]() { return 'ZipBuffer'; }
  [Symbol.dispose]() { this.#entries.clear(); }
}

/**
 * New entries are written over the central directory, which then follows them. The bytes of entries that were
 * deleted or replaced stay in the file until compact().
 */
class ZipFile {
  static { fileHasFolder = (zip, name) => { zip.#checkOpen(); return zip.#entries.hasFolder(name); }; }
  #handle; #writable; #comment;
  #end; // where the entries stop and the directory starts
  #entries = new Members(); // name to { central, entry, at }; `entry` is made when asked for
  #queue = Promise.resolve(); #pending = 0; #closed = null;
  constructor(fd, headers, end, writable) {
    this.#handle = new ArchiveHandle(fd);
    this.#writable = writable;
    this.#comment = end.comment;
    this.#end = end.offset;
    for (const central of headers) this.#entries.set(F.decodeName(central), { central, entry: undefined, at: central.offset + end.prefix });
  }
  get writable() { return this.#writable; }
  get comment() { return F.decodeText(this.#comment, 0); }

  has(name) { this.#checkOpen(); validateString(name, 'name'); return this.#entries.has(name); }
  #checkWritable() { if (!this.#writable) throw new ERR_ZIP_NOT_WRITABLE(); }
  #checkOpen() { if (this.#handle.closing) throw new ERR_INVALID_STATE('the ZipFile has been closed'); }
  #checkIdle() { if (this.#pending > 0) throw new ERR_INVALID_STATE('cannot call a synchronous ZipFile method while an asynchronous add(), addEntry(), delete(), or close() call has not settled yet'); }
  /** Changes of the file happen one after another. */
  #enqueue(fn) {
    this.#pending++;
    const run = async () => { try { return await fn(); } finally { this.#pending--; } };
    const result = this.#queue.then(run, run);
    this.#queue = result.then(() => {}, () => {});
    return result;
  }
  async get(name) { this.#checkOpen(); return this.#entry(name); }
  #entry(name) {
    validateString(name, 'name');
    const item = this.#entries.get(name);
    if (item === undefined) throw new ERR_ZIP_ENTRY_NOT_FOUND(name);
    return this.#entryOf(item);
  }
  #entryOf(item) { return (item.entry ??= new ZipEntry(item.central, null, null, this.#handle, item.at)); }
  getSync(name) { this.#checkOpen(); this.#checkIdle(); return this.#entry(name); }
  async stream(name, options) { return Readable.from((await this.get(name)).contentIterator(options), { objectMode: false }); }
  async addEntry(entry) {
    this.#checkWritable(); this.#checkOpen(); checkEntry(entry);
    return this.#enqueue(() => async.run(this.#append(async, entry)));
  }

  *#writeDirectory(io) {
    const headers = [];
    let size = 0;
    for (const { 0: name, 1: { central, entry, at } } of this.#entries) {
      const header = (entry ?? new ZipEntry(central, null, null))[kFinish](at, true);
      headers.push([name, header, at]);
      size += header.length;
    }
    let pos = this.#end;
    for (const chunk of [...headers.map((h) => h[1]), ...F.buildEnd(headers.length, size, this.#end, this.#comment)]) {
      yield* writeFully(io, this.#handle.fd, chunk, pos);
      pos += chunk.length;
    }
    yield io.truncate(this.#handle.fd, pos);
    for (const { 0: name, 1: header, 2: at } of headers) this.#entries.set(name, { central: F.readCentral(header, 0), entry: undefined, at });
  }
  *#tryWriteDirectory(io) { try { yield* this.#writeDirectory(io); } catch { /* the error that led here is the one to report */ } }
  *#append(io, entry) {
    const at = this.#end, chunks = io.chunks(entry);
    let size = 0;
    try {
      let done = false;
      try {
        for (;;) {
          const next = yield chunks.next();
          if (next.done) break;
          yield* writeFully(io, this.#handle.fd, next.value, at + size);
          size += next.value.length;
        }
        done = true;
      } finally { if (!done) yield chunks.return(); }
    } catch (err) {
      yield* this.#tryWriteDirectory(io);
      throw err;
    }
    const { name } = entry, before = this.#entries.get(name);
    this.#end = at + size;
    this.#entries.set(name, { central: null, entry, at });
    try { yield* this.#writeDirectory(io); } catch (err) {
      this.#end = at;
      if (before === undefined) this.#entries.delete(name); else this.#entries.set(name, before);
      yield* this.#tryWriteDirectory(io);
      throw err;
    }
    entry[kAdopt](this.#handle, at);
    return entry;
  }
  async add(filename, data, options) {
    this.#checkWritable(); this.#checkOpen();
    return this.#enqueue(async () => async.run(this.#append(async, await ZipEntry.create(filename, data, options))));
  }
  addEntrySync(entry) {
    this.#checkWritable(); this.#checkOpen(); this.#checkIdle(); checkEntry(entry);
    return sync.run(this.#append(sync, entry));
  }
  addSync(filename, data, options) { this.#checkWritable(); return this.addEntrySync(ZipEntry.createSync(filename, data, options)); }
  async delete(name) {
    this.#checkWritable(); this.#checkOpen(); validateString(name, 'name');
    return this.#enqueue(() => async.run(this.#remove(async, name)));
  }
  *#remove(io, name) {
    const existed = this.#entries.delete(name);
    if (existed) yield* this.#writeDirectory(io);
    return existed;
  }
  deleteSync(name) {
    this.#checkWritable(); this.#checkOpen(); this.#checkIdle(); validateString(name, 'name');
    return sync.run(this.#remove(sync, name));
  }
  /** The archive without the bytes that belong to no entry. */
  compact(comment) { this.#checkOpen(); return stream(this.#all(), { comment: comment ?? this.#comment }); }
  compactSync(comment) { this.#checkOpen(); this.#checkIdle(); return Buffer.concat([...archiveSync(this.#all(), { comment: comment ?? this.#comment })]); }

  keys() { this.#checkOpen(); return this.#entries.keys(); }
  #all() { return Array.from(this.#entries.values(), (item) => this.#entryOf(item)); }
  *values() { for (const name of this.keys()) yield this.get(name); }
  *valuesSync() { for (const name of this.keys()) yield this.getSync(name); }
  *entries() { for (const name of this.keys()) yield [name, this.get(name)]; }
  *entriesSync() { for (const name of this.keys()) yield [name, this.getSync(name)]; }
  get size() { this.#checkOpen(); return this.#entries.size; }
  forEach(callback, thisArg) { validateFunction(callback, 'callback'); this.#each(this.entries(), callback, thisArg); }
  forEachSync(callback, thisArg) { validateFunction(callback, 'callback'); this.#each(this.entriesSync(), callback, thisArg); }

  close() {
    const handle = this.#handle;
    if (handle.closing) return this.#closed ?? Promise.resolve();
    handle.closing = true;
    this.#closed = this.#enqueue(async () => {
      if (handle.reads > 0) await new Promise((resolve) => { handle.drain = resolve; });
      handle.closed = true;
      this.#entries.clear();
      await async.close(handle.fd);
    });
    return this.#closed;
  }
  #each(entries, callback, thisArg) { for (const { 0: name, 1: entry } of entries) Reflect.apply(callback, thisArg === undefined ? this : thisArg, [entry, name, this]); }
  closeSync() {
    const handle = this.#handle;
    if (handle.closing) return;
    this.#checkIdle();
    if (handle.reads > 0) throw new ERR_INVALID_STATE('cannot synchronously close a ZipFile while an asynchronous read is still in flight');
    handle.closing = handle.closed = true;
    this.#entries.clear();
    sync.close(handle.fd);
  }
  async *[Symbol.asyncIterator]() { for (const entry of this.values()) yield await entry; }
  [Symbol.iterator]() { return this.entries(); }
  get [Symbol.toStringTag]() { return 'ZipFile'; }
  async [Symbol.asyncDispose]() { await this.close(); }
  [Symbol.dispose]() { this.closeSync(); }

  static *#open(io, filename, options) {
    validateString(filename, 'filename');
    const writable = options?.writable ?? false;
    validateBoolean(writable, 'options.writable');
    const fd = yield io.open(filename, writable ? 'r+' : 'r'), live = () => fd;
    try {
      const { size } = yield io.stat(fd);
      const read = (from, to) => readFully(io, live, Buffer.allocUnsafe(to - from), from);
      let from = Math.max(0, size - F.kTail);
      let end = F.findEnd(yield* read(from, size), from);
      if (end.needFrom !== undefined) {
        from = end.needFrom;
        end = F.findEnd(yield* read(from, size), from);
        if (end.needFrom !== undefined) throw F.bad('Zip64 end of central directory record not found');
      }
      if (end.size > kMaxLength) throw new ERR_ZIP_ARCHIVE_TOO_LARGE('the central directory is too large to buffer');
      if (end.offset + end.size > size) throw F.bad('central directory is out of bounds');
      const headers = [...F.readDirectory(yield* read(end.offset, end.offset + end.size), 0, end.size, end.count)];
      const members = [];
      for (const header of headers) {
        const at = header.offset + end.prefix, name = F.decodeName(header), fixed = yield* read(at, at + 30);
        const dataEnd = at + (fixed.readUInt32LE(0) === F.LOCAL ? F.localLength(fixed, 0) : 30) + header.compressedSize;
        if (dataEnd > size) throw F.bad(`entry ${JSON.stringify(name)} data is out of bounds`);
        members.push([name, at, dataEnd]);
      }
      F.checkOverlap(members, end.offset);
      return new ZipFile(fd, headers, end, writable);
    } catch (err) {
      try { yield io.close(fd); } catch { /* the error that led here is the one to report */ }
      throw err;
    }
  }
  static async open(filename, options) { return async.run(ZipFile.#open(async, filename, options)); }
  static openSync(filename, options) { return sync.run(ZipFile.#open(sync, filename, options)); }
}

class ExperimentalZipBuffer extends ZipBuffer {
  static [Symbol.hasInstance](instance) { return instance instanceof ZipBuffer; }
  constructor(buffer) { warn(); super(buffer); }
}
class ExperimentalZipFile extends ZipFile {
  static [Symbol.hasInstance](instance) { return instance instanceof ZipFile; }
}
Object.defineProperty(ExperimentalZipBuffer, 'name', { __proto__: null, configurable: true, value: 'ZipBuffer' });
Object.defineProperty(ExperimentalZipFile, 'name', { __proto__: null, configurable: true, value: 'ZipFile' });

module.exports = {
  ZipBuffer, ZipFile, hasFolder,
  experimental: {
    ZipBuffer: ExperimentalZipBuffer, ZipFile: withWarnings(ExperimentalZipFile, ZipFile, ['open', 'openSync']),
    createZipArchive: warned(stream), createZipArchiveSync: warned(archiveSync), zipFiles: warned(zipFiles),
  },
};
