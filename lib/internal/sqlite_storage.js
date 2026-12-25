'use strict';
// localStorage in a file, with the tables and triggers of Node: either can open the other's file.
// Keys and values are blobs of UTF-16.
//
// Node makes its file with the encoding UTF-16, which bsqlite does not read, and leaves statistics in
// it when it closes one, with which bsqlite does not write it. So such a file is read here, page by
// page, and written again as UTF-8 and without them before it is used. Node takes either.
const { Database, databases, invalidState } = require('internal/sqlite');
const { quotaExceeded, kMaxSize } = require('internal/webstorage');
const { Buffer } = require('buffer');
const fs = require('fs');

const size = (row) => `OCTET_LENGTH(${row}.key) + OCTET_LENGTH(${row}.value)`;
const trigger = (event, total, checked) => `CREATE TRIGGER IF NOT EXISTS nodejs_quota_${event.toLowerCase()} AFTER ${event} ON nodejs_webstorage FOR EACH ROW BEGIN
  UPDATE nodejs_webstorage_state SET total_size = total_size ${total};${checked ? `
  SELECT RAISE(ABORT, 'QuotaExceeded') WHERE EXISTS (SELECT 1 FROM nodejs_webstorage_state WHERE total_size > max_size);` : ''}
END;`;
const schema = `CREATE TABLE IF NOT EXISTS nodejs_webstorage(key BLOB NOT NULL, value BLOB NOT NULL, PRIMARY KEY(key)) STRICT;
CREATE TABLE IF NOT EXISTS nodejs_webstorage_state(max_size INTEGER NOT NULL DEFAULT ${kMaxSize}, total_size INTEGER NOT NULL, schema_version INTEGER NOT NULL DEFAULT 0,
  single_row_ INTEGER NOT NULL DEFAULT 1 CHECK(single_row_ = 1), PRIMARY KEY(single_row_)) STRICT;
${trigger('INSERT', `+ ${size('NEW')}`, true)}
${trigger('UPDATE', `+ ((${size('NEW')}) - (${size('OLD')}))`, true)}
${trigger('DELETE', `- (${size('OLD')})`, false)}`;
const kVersion = 1;

const malformed = (what) => invalidState(`localStorage database is malformed: expected ${what}`);
const bytesOf = (text) => Buffer.from(text, 'utf16le');
function textOf(blob, what) {
  if (!(blob instanceof Uint8Array)) throw malformed(`${what} to be a blob`);
  return Buffer.from(blob.buffer, blob.byteOffset, blob.byteLength).toString('utf16le');
}

class FileStore {
  #file; #db; #get; #set; #remove; #keys; #count;
  constructor(file) { this.#file = require('path').resolve(file); }
  #open() {
    if (this.#db !== undefined) return;
    if (encodingOf(this.#file) > 1) convert(this.#file);
    let db;
    const connect = () => new Database(this.#file, { timeout: 3000 });
    try {
      db = connect();
      if (databases.of(db).isUnwritable) { db.close(); convert(this.#file); db = connect(); }
    } catch (err) { throw err.code === 'ERR_SQLITE_ERROR' ? invalidState(err.message) : err; }
    try {
      db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL');
      db.exec(schema);
      db.exec('INSERT INTO nodejs_webstorage_state (total_size) SELECT 0 WHERE NOT EXISTS (SELECT 1 FROM nodejs_webstorage_state)');
      const { version } = db.prepare('SELECT schema_version AS version FROM nodejs_webstorage_state').get();
      if (typeof version !== 'number' || !Number.isInteger(version)) throw malformed('schema_version to be an integer');
      if (version > kVersion) throw invalidState(`localStorage database has schema version ${version}, which is newer than ${kVersion}`);
      if (version < kVersion) db.exec(`UPDATE nodejs_webstorage_state SET schema_version = ${kVersion}`);
      const prepare = (sql) => db.prepare(sql, { returnArrays: true });
      this.#get = prepare('SELECT value FROM nodejs_webstorage WHERE key = ?');
      this.#set = prepare('INSERT INTO nodejs_webstorage (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
      this.#remove = prepare('DELETE FROM nodejs_webstorage WHERE key = ?');
      this.#keys = prepare('SELECT key FROM nodejs_webstorage ORDER BY key');
      this.#count = prepare('SELECT COUNT(*) FROM nodejs_webstorage');
    } catch (err) { db.close(); throw err; }
    this.#db = db;
  }
  /** Asks the database. When Node closes the file while it is open here, it has to be opened again. */
  #ask(f) {
    this.#open();
    try { return f(); } catch (err) {
      if (err.code !== 'ERR_SQLITE_ERROR' || !/^not supported/.test(err.message)) throw err;
      this.#db.close();
      this.#db = undefined;
      this.#open();
      return f();
    }
  }
  length() { return this.#ask(() => this.#count.get()[0]); }
  keys() { return this.#ask(() => this.#keys.all()).map(([key]) => textOf(key, 'key')); }
  get(key) {
    const row = this.#ask(() => this.#get.get(bytesOf(key)));
    return row === undefined ? undefined : textOf(row[0], 'value');
  }
  has(key) { return this.#ask(() => this.#get.get(bytesOf(key))) !== undefined; }
  set(key, value) {
    try { this.#ask(() => this.#set.run(bytesOf(key), bytesOf(value))); } catch (err) { throw err.errcode === 1811 ? quotaExceeded() : err; }
  }
  remove(key) { this.#ask(() => this.#remove.run(bytesOf(key))); }
  clear() { this.#ask(() => this.#db.exec('DELETE FROM nodejs_webstorage')); }
}

// ---------------------------------------------------------------- files that the engine cannot use

/** The text encoding in the header of a database: 1 UTF-8, 2 and 3 UTF-16; 0 if there is no database. */
function encodingOf(file) {
  let first = logPages(file, new Map()).get(1);
  if (first === undefined) {
    let fd;
    first = Buffer.alloc(100);
    try { fd = fs.openSync(file, 'r'); } catch { return 0; }
    try { if (fs.readSync(fd, first, 0, 100, 0) < 100) return 0; } finally { fs.closeSync(fd); }
  }
  return first.toString('latin1', 0, 15) === 'SQLite format 3' ? first.readUInt32BE(56) : 0;
}
/** Adds the pages of the committed transactions in the write-ahead log. */
function logPages(file, pages) {
  let log;
  try { log = fs.readFileSync(`${file}-wal`); } catch { return pages; }
  if (log.length < 32 || (log.readUInt32BE(0) & 0xfffffffe) !== 0x377f0682) return pages;
  const big = (log.readUInt32BE(0) & 1) === 1, pageSize = log.readUInt32BE(8), salts = log.subarray(16, 24);
  let s0 = 0, s1 = 0;
  const sum = (from, to) => {
    for (let i = from; i < to; i += 8) {
      s0 = (s0 + (big ? log.readUInt32BE(i) : log.readUInt32LE(i)) + s1) >>> 0;
      s1 = (s1 + (big ? log.readUInt32BE(i + 4) : log.readUInt32LE(i + 4)) + s0) >>> 0;
    }
  };
  sum(0, 24);
  let pending = new Map();
  for (let at = 32; at + 24 + pageSize <= log.length; at += 24 + pageSize) {
    if (!log.subarray(at + 8, at + 16).equals(salts)) break;
    sum(at, at + 8);
    sum(at + 24, at + 24 + pageSize);
    if (log.readUInt32BE(at + 16) !== s0 || log.readUInt32BE(at + 20) !== s1) break;
    pending.set(log.readUInt32BE(at), log.subarray(at + 24, at + 24 + pageSize));
    if (log.readUInt32BE(at + 4) !== 0) { for (const [n, page] of pending) pages.set(n, page); pending = new Map(); }
  }
  return pages;
}
/** Reads tables of a database file: `rows(root)` gives the values of the rows of the tree at that page. */
class PageReader {
  #file; #log; #pageSize; #usable; #encoding;
  constructor(file) {
    this.#file = fs.readFileSync(file);
    this.#log = logPages(file, new Map());
    const first = this.#log.get(1) ?? this.#file;
    this.#pageSize = first.readUInt16BE(16) === 1 ? 65536 : first.readUInt16BE(16);
    this.#usable = this.#pageSize - first[20];
    this.#encoding = first.readUInt32BE(56);
  }
  #page(n) {
    const page = this.#log.get(n) ?? this.#file.subarray((n - 1) * this.#pageSize, n * this.#pageSize);
    if (page.length < this.#pageSize) throw invalidState('database disk image is malformed');
    return page;
  }
  #varint(b, at) {
    let n = 0;
    for (let i = 0; i < 8; i++) { n = n * 128 + (b[at + i] & 0x7f); if (b[at + i] < 0x80) return [n, at + i + 1]; }
    return [n * 256 + b[at + 8], at + 9];
  }
  * rows(root, seen = new Set()) {
    if (seen.has(root)) throw invalidState('database disk image is malformed');
    seen.add(root);
    const page = this.#page(root), h = root === 1 ? 100 : 0, type = page[h], count = page.readUInt16BE(h + 3);
    if (type !== 5 && type !== 13) throw invalidState('database disk image is malformed');
    for (let i = 0; i < count; i++) {
      let at = page.readUInt16BE(h + (type === 5 ? 12 : 8) + 2 * i);
      if (type === 5) { yield* this.rows(page.readUInt32BE(at), seen); continue; }
      let length;
      [length, at] = this.#varint(page, at);
      [, at] = this.#varint(page, at);
      yield this.#record(this.#payload(page, at, length));
    }
    if (type === 5) yield* this.rows(page.readUInt32BE(h + 8), seen);
  }
  /** The bytes of a cell, of which the end may be on overflow pages. */
  #payload(page, at, length) {
    const usable = this.#usable, most = usable - 35;
    if (length <= most) return page.subarray(at, at + length);
    const least = Math.floor((usable - 12) * 32 / 255) - 23, fit = least + (length - least) % (usable - 4);
    let left = fit <= most ? fit : least;
    const parts = [page.subarray(at, at + left)];
    let next = page.readUInt32BE(at + left);
    for (left = length - left; left > 0;) {
      const more = this.#page(next);
      next = more.readUInt32BE(0);
      parts.push(more.subarray(4, 4 + Math.min(left, usable - 4)));
      left -= usable - 4;
    }
    return Buffer.concat(parts);
  }
  #record(b) {
    let [end, at] = this.#varint(b, 0), type;
    const out = [], stop = end;
    while (at < stop) {
      [type, at] = this.#varint(b, at);
      if (type === 0) out.push(null);
      else if (type <= 6) { const n = [0, 1, 2, 3, 4, 6, 8][type]; out.push(n === 8 ? Number(b.readBigInt64BE(end)) : b.readIntBE(end, n)); end += n; }
      else if (type === 7) { out.push(b.readDoubleBE(end)); end += 8; }
      else if (type === 8 || type === 9) out.push(type - 8);
      else {
        const n = (type - (type % 2 ? 13 : 12)) / 2, bytes = b.subarray(end, end += n);
        out.push(type % 2 === 0 ? bytes : this.#encoding === 1 ? bytes.toString() : this.#encoding === 3 ? Buffer.from(bytes).swap16().toString('utf16le') : bytes.toString('utf16le'));
      }
    }
    return out;
  }
}
/** Whether a process holds a lock on a file, as every connection to a database with a log does. */
function isLocked(file) {
  let id, locks;
  try { ({ ino: id } = fs.statSync(file)); locks = fs.readFileSync('/proc/locks', 'latin1'); } catch { return false; }
  return locks.split('\n').some((line) => line.split(/\s+/).some((field) => /^[0-9a-f]+:[0-9a-f]+:\d+$/.test(field) && field.endsWith(`:${id}`)));
}
/** Writes such a file again: a new file takes the place of the old one when it is complete. */
function convert(file) {
  if (isLocked(file) || isLocked(`${file}-shm`)) throw invalidState('localStorage database is in use by another process and has a form that cannot be shared');
  const reader = new PageReader(file);
  const tables = new Map([...reader.rows(1)].filter(([type]) => type === 'table').map(([, name, , root]) => [name, root]));
  const temporary = `${file}.${process.pid}.tmp`;
  const db = new Database(temporary);
  try {
    db.exec(schema);
    db.exec('BEGIN');
    const [state] = tables.has('nodejs_webstorage_state') ? reader.rows(tables.get('nodejs_webstorage_state')) : [];
    db.prepare('INSERT INTO nodejs_webstorage_state (max_size, total_size, schema_version) VALUES (?, 0, ?)').run(BigInt(state?.[0] ?? kMaxSize), BigInt(state?.[2] ?? 0));
    if (tables.has('nodejs_webstorage')) {
      const insert = db.prepare('INSERT INTO nodejs_webstorage (key, value) VALUES (?, ?)');
      for (const [key, value] of reader.rows(tables.get('nodejs_webstorage'))) insert.run(key, value);
    }
    db.exec('COMMIT');
    db.close();
    fs.chmodSync(temporary, fs.statSync(file).mode & 0o777);
    fs.renameSync(temporary, file);
  } catch (err) {
    if (databases.of(db).isOpen) db.close();
    fs.rmSync(temporary, { force: true });
    throw err;
  }
  for (const end of ['-wal', '-shm']) fs.rmSync(file + end, { force: true });
}

module.exports = { FileStore };
