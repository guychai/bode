// Damage that is found within a transaction may leave a change half done: nothing more is written then, COMMIT takes everything back, and afterwards
// the connection goes on as usual.
'use strict';
const { DatabaseSync } = require('node:sqlite'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sqlite_damaged_transaction-')), file = path.join(dir, 'a.db');
const make = () => {
  for (const end of ['', '-journal']) fs.rmSync(file + end, { force: true });
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA page_size = 512; CREATE TABLE u(x); INSERT INTO u VALUES (1); CREATE TABLE t(a INTEGER PRIMARY KEY, b); CREATE INDEX i ON t(b);
    WITH r(n) AS (VALUES(1) UNION ALL SELECT n + 1 FROM r WHERE n < 300) INSERT INTO t SELECT n, 'b' || (n * 37 % 300) FROM r`);
  const page = db.prepare("SELECT rootpage AS r FROM sqlite_schema WHERE name = 'i'").get().r;
  db.close();
  // the index no longer has a root: the table changes first
  const f = fs.openSync(file, 'r+'); fs.writeSync(f, Buffer.alloc(512, 0xff), 0, 512, (page - 1) * 512); fs.closeSync(f);
};
for (const [name, start, damage, end] of [
  ['insert', 'BEGIN', "INSERT INTO t VALUES (1000, 'new')", 'COMMIT'],
  ['only read', 'BEGIN', "SELECT a FROM t WHERE b = 'b7'", 'COMMIT'],
  ['taken back', 'BEGIN', 'DELETE FROM t WHERE a = 7', 'ROLLBACK'],
  ['savepoint', 'SAVEPOINT s', 'UPDATE t SET b = 5 WHERE a = 7', 'RELEASE s'],
  ['back to a savepoint', 'BEGIN; SAVEPOINT s', 'DELETE FROM t WHERE a = 7', 'ROLLBACK TO s; COMMIT'],
]) {
  make();
  const db = new DatabaseSync(file);
  const say = (what, f) => { try { console.log(name, what, f() ?? 'done', db.isTransaction); } catch (e) { console.log(name, what, e.errcode, e.message, db.isTransaction); } };
  const run = (what, sql) => say(what, () => db.exec(sql)), count = (what) => say(what, () => db.prepare('SELECT count(*) AS n FROM u').get().n);
  run('begins', start);
  run('writes', 'INSERT INTO u VALUES (2)');
  run('finds damage', damage);
  run('writes again', 'INSERT INTO u VALUES (3)');
  count('sees');
  run('ends', end);
  count('sees then');
  run('writes later', 'INSERT INTO u VALUES (4)');
  count('has');
  db.close();
}
fs.rmSync(dir, { recursive: true });
