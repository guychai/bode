'use strict';
// backup() of node:sqlite: the pages of a database, as they are at one moment, go into a file.
const { databases, isInt32, isObject, invalidType, outOfRange, sqliteError, optionsObject, string, locationOf, resolveLocation, connect } = require('internal/sqlite');

const kWriting = 2; // the state of a connection that has written in its transaction
const kRetry = 25;

function backup(sourceDb, path, options) {
  if (!databases.has(sourceDb)) throw invalidType('The "sourceDb" argument must be an instance of Database.');
  const source = databases.of(sourceDb);
  source.opened();
  const location = locationOf(path);
  let rate = 100, from = 'main', target = 'main', progress;
  if (arguments.length > 2 && options !== undefined) {
    if (!isObject(options)) optionsObject(options);
    ({ rate = 100 } = options);
    if (!isInt32(rate)) throw invalidType('The "options.rate" argument must be an integer.');
    if (rate <= 0) throw outOfRange('The "options.rate" argument must be a positive integer.');
    ({ source: from = 'main' } = options);
    string(from, 'options.source');
    ({ target = 'main' } = options);
    string(target, 'options.target');
    ({ progress } = options);
    if (progress !== undefined && typeof progress !== 'function') throw invalidType('The "options.progress" argument must be a function.');
    source.opened();
  }
  return new Promise((resolve, reject) => {
    const guarded = (f) => () => { try { f(); } catch (err) { reject(err); } };
    const begin = guarded(() => {
      for (const name of [from, target]) if (name.toLowerCase() !== 'main') throw sqliteError(1, `unknown database ${name}`);
      const { id } = source.opened();
      if (sys.sqliteState(id)[3] === kWriting) { setTimeout(begin, kRetry); return; }
      const image = sys.sqliteExport(id);
      if (typeof image === 'number') throw source.error('', sys.sqliteError(id, false));
      const bytes = new Uint8Array(image);
      const size = bytes.length < 100 ? 4096 : (bytes[16] << 8 | bytes[17]) === 1 ? 65536 : bytes[16] << 8 | bytes[17];
      const total = bytes.length / size;
      let done = 0;
      const step = guarded(() => {
        done = Math.min(total, done + rate);
        if (done < total) {
          progress?.({ totalPages: total, remainingPages: total - done });
          setImmediate(step);
          return;
        }
        store(location, bytes);
        resolve(total);
      });
      setImmediate(step);
    });
    begin();
  });
}
Object.defineProperty(backup, 'length', { __proto__: null, value: 2, configurable: true });

/** Puts the bytes of a database into a file, unless another connection is using that. */
function store(location, bytes) {
  const { path, flags, memory } = resolveLocation(location, false);
  if (memory) return;
  const permission = require('internal/process/permission');
  if (permission.enabled) { permission.check('fs.read', path); permission.check('fs.write', path); }
  const id = connect(path, flags);
  const fs = require('fs');
  try { fs.accessSync(path, fs.constants.W_OK); } catch { sys.sqliteClose(id); throw sqliteError(8); }
  try {
    // takes the lock, and finds out whether the file can be written
    const failed = sys.sqliteExec(id, 'BEGIN EXCLUSIVE');
    if (failed !== undefined) throw sqliteError({ '-8': 8, '-10': 10, '-11': 11, '-14': 14, '-26': 26 }[failed[0]] ?? 5);
    sys.sqliteExec(id, 'ROLLBACK');
  } finally { sys.sqliteClose(id); }
  let fd;
  try { fd = fs.openSync(path, 'r+'); } catch (err) { throw err.code === 'EACCES' || err.code === 'EROFS' ? sqliteError(8) : sqliteError(14); }
  try {
    for (let at = 0; at < bytes.length;) at += fs.writeSync(fd, bytes, at, bytes.length - at, at);
    fs.ftruncateSync(fd, bytes.length);
    fs.fsyncSync(fd);
  } catch (err) { throw err.code === 'ENOSPC' ? sqliteError(13) : sqliteError(10); } finally { fs.closeSync(fd); }
}

module.exports = { backup };
