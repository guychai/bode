'use strict';
// backup() of node:sqlite: the pages of a database go into a file. The steps only count them: all are read at once in the last
// one, so the copy is as new as its end, and changes meanwhile, whoever makes them, never let it begin again.
const { databases, isInt32, isObject, invalidType, outOfRange, sqliteError, optionsObject, string, locationOf } = require('internal/sqlite');

const kRetry = 25;
const kBusy = 5, kLocked = 6;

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
  const connection = source.opened(), { id } = connection;
  return new Promise((resolve, reject) => {
    const file = connect(location);
    connection.backups = (connection.backups ?? 0) + 1;
    /** Closes the copy, and the source if the program has closed it meanwhile. */
    const end = () => {
      sys.sqliteClose(file);
      if (--connection.backups === 0 && connection.id < 0) sys.sqliteClose(id);
    };
    const guarded = (f) => () => { try { f(); } catch (err) { end(); reject(err); } };
    /** After an error: tries again later if somebody else holds a lock. */
    const retry = (again) => {
      const [code, message] = sys.sqliteError();
      if ((code & 0xff) !== kBusy && (code & 0xff) !== kLocked) throw code === 0 ? sqliteError(1, `unknown database ${from}`) : sqliteError(code, message);
      setTimeout(again, kRetry);
    };
    let done = 0;
    const step = guarded(() => {
      if (sys.sqliteState(id, 2)) { setTimeout(step, kRetry); return; }
      const total = sys.sqliteExport(id, from, true);
      if (total < 0) { retry(step); return; }
      done = Math.min(total, done + rate);
      if (done < total) {
        progress?.({ totalPages: total, remainingPages: total - done });
        setImmediate(step);
        return;
      }
      const image = total === 0 ? emptyImage() : sys.sqliteExport(id, from, false);
      if (typeof image === 'number' || typeof sys.sqliteImport(file, target, new Uint8Array(image), true) === 'number') { retry(step); return; }
      end();
      resolve(total);
    });
    if (target.toLowerCase() !== 'main' && target.toLowerCase() !== 'temp') {
      end();
      throw sqliteError(1, `unknown database ${target}`);
    }
    setImmediate(step); // the program may still change the database in this turn
  });
}
Object.defineProperty(backup, 'length', { __proto__: null, value: 2, configurable: true });

/** The pages of a database in which nothing was written yet: asking such a one for them would write its first. */
function emptyImage() {
  const id = sys.sqliteOpen(':memory:', false);
  try { return sys.sqliteExport(id, 'main', false); } finally { sys.sqliteClose(id); }
}
/** Opens the file that is to get the copy. */
function connect({ text }) {
  if (require('internal/process/permission').enabled) require('internal/sqlite').checkFile(text, true);
  const id = sys.sqliteOpen(text, false);
  if (id < 0) { const [code, message] = sys.sqliteError(); throw sqliteError(code, message); }
  return id;
}

module.exports = { backup };
