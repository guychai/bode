'use strict';
// localStorage in a file, with the tables and triggers of Node: either can open the other's file.
// Keys and values are blobs of UTF-16.
const { Database, invalidState } = require('internal/sqlite');
const { quotaExceeded, kMaxSize } = require('internal/webstorage');
const { Buffer } = require('buffer');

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
    if (this.#db !== undefined) return this;
    let db;
    try { db = new Database(this.#file, { timeout: 3000 }); } catch (err) { throw err.code === 'ERR_SQLITE_ERROR' ? invalidState(err.message) : err; }
    try {
      db.exec("PRAGMA encoding = 'UTF-16le'; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA temp_store = memory; PRAGMA optimize");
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
    return this;
  }
  length() { return this.#open().#count.get()[0]; }
  keys() { return this.#open().#keys.all().map(([key]) => textOf(key, 'key')); }
  get(key) {
    const row = this.#open().#get.get(bytesOf(key));
    return row === undefined ? undefined : textOf(row[0], 'value');
  }
  has(key) { return this.#open().#get.get(bytesOf(key)) !== undefined; }
  set(key, value) {
    try { this.#open().#set.run(bytesOf(key), bytesOf(value)); } catch (err) { throw err.errcode === 1811 ? quotaExceeded() : err; }
  }
  remove(key) { this.#open().#remove.run(bytesOf(key)); }
  clear() { this.#open().#db.exec('DELETE FROM nodejs_webstorage'); }
}

module.exports = { FileStore };
