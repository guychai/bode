'use strict';
// backup() of node:sqlite: the pages of a database go into a file. It begins again if the database changes meanwhile, so the copy is as new as its end.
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
  return new Promise((resolve, reject) => {
    const file = connect(location);
    const guarded = (f) => () => { try { f(); } catch (err) { sys.sqliteClose(file); reject(err); } };
    /** After an error: tries again later if somebody else holds a lock. */
    const retry = (again) => {
      const [code, message] = sys.sqliteError();
      if ((code & 0xff) !== kBusy && (code & 0xff) !== kLocked) throw code === 0 ? sqliteError(1, `unknown database ${from}`) : sqliteError(code, message);
      setTimeout(again, kRetry);
    };
    const begin = guarded(() => {
      const { id } = source.opened();
      if (sys.sqliteState(id, 2)) { setTimeout(begin, kRetry); return; }
      const changes = sys.sqliteState(id, 3), image = sys.sqliteExport(id, from);
      if (typeof image === 'number') { retry(begin); return; }
      const bytes = new Uint8Array(image);
      const size = (bytes[16] << 8 | bytes[17]) === 1 ? 65536 : bytes[16] << 8 | bytes[17];
      const total = bytes.length / size;
      let done = 0;
      const step = guarded(() => {
        if (sys.sqliteState(source.opened().id, 3) !== changes) { begin(); return; }
        done = Math.min(total, done + rate);
        if (done < total) {
          progress?.({ totalPages: total, remainingPages: total - done });
          setImmediate(step);
          return;
        }
        if (typeof sys.sqliteImport(file, target, bytes, true) === 'number') { retry(step); return; }
        sys.sqliteClose(file);
        resolve(total);
      });
      step();
    });
    if (target.toLowerCase() !== 'main' && target.toLowerCase() !== 'temp') {
      sys.sqliteClose(file);
      throw sqliteError(1, `unknown database ${target}`);
    }
    setImmediate(begin); // the program may still change the database in this turn
  });
}
Object.defineProperty(backup, 'length', { __proto__: null, value: 2, configurable: true });

/** Opens the file that is to get the copy. */
function connect({ text }) {
  if (require('internal/process/permission').enabled) require('internal/sqlite').checkFile(text, true);
  const id = sys.sqliteOpen(text, false);
  if (id < 0) { const [code, message] = sys.sqliteError(); throw sqliteError(code, message); }
  return id;
}

module.exports = { backup };
