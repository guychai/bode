// A log that cannot be opened is an error, for as long as it lasts: it must not count as an empty one, whose transactions
// are missing without a word.
'use strict';
const { DatabaseSync } = require('node:sqlite'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sqlite_log_unopened-')), first = path.join(dir, 'first.db'), file = path.join(dir, 'a.db'), log = `${file}-wal`;
const attempt = (what, f) => { try { console.log(what, f()); } catch (e) { console.log(what, e.errcode, e.message); } };
const count = (db) => db.prepare('SELECT count(*) AS n FROM t').get().n;

// as a program that was killed leaves them: what was committed last is only in the log
const writer = new DatabaseSync(first);
writer.exec('PRAGMA journal_mode = WAL; CREATE TABLE t(x); PRAGMA wal_checkpoint(TRUNCATE); INSERT INTO t VALUES (1), (2), (3)');
const again = () => { for (const end of ['', '-wal']) fs.copyFileSync(first + end, file + end); };

// a link to nowhere cannot be opened, whoever asks
const away = () => { fs.renameSync(log, `${dir}/log`); fs.symlinkSync(`${dir}/nowhere`, log); }, back = () => { fs.rmSync(log, { force: true }); fs.renameSync(`${dir}/log`, log); };
for (const readOnly of [false, true]) {
  again();
  away();
  const db = new DatabaseSync(file, { readOnly });
  attempt('count', () => count(db));
  if (!readOnly) attempt('insert', () => db.exec('INSERT INTO t VALUES (4)'));
  attempt('close', () => { db.close(); return 'done'; });
  console.log('the link is there', fs.lstatSync(log, { throwIfNoEntry: false })?.isSymbolicLink());
  const late = new DatabaseSync(file, { readOnly });
  attempt('count', () => count(late));
  back();
  attempt('the same connection later', () => count(late));
  late.close();
}
writer.close();
fs.rmSync(dir, { recursive: true });
