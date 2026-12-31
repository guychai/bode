// A commit that cannot be done because someone still reads one of the files: nothing of it is in any file, the transaction stays open, and the next
// COMMIT does all of it. Also with statements outside of a transaction, and when there are several files, whichever of them is in use.
'use strict';
const { DatabaseSync } = require('node:sqlite'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sqlite_commit_busy-')), names = ['a', 'b', 'c'], file = (n) => path.join(dir, `${n}.db`);
const attempt = (f) => { try { f(); return 'done'; } catch (e) { return `${e.errcode} ${e.message}`; } };
/** What someone else finds in each file. */
const contents = () => names.map((n) => { const db = new DatabaseSync(file(n)); try { return db.prepare('SELECT group_concat(x) AS l FROM t').get().l; } catch (e) { return e.message; } finally { db.close(); } }).join(' | ');

for (const mode of ['DELETE', 'TRUNCATE', 'PERSIST', 'MEMORY']) for (const used of [...names, 'none']) {
  for (const n of names) fs.rmSync(file(n), { force: true });
  for (const n of names) { const db = new DatabaseSync(file(n)); db.exec('CREATE TABLE t(x); INSERT INTO t VALUES (0)'); db.close(); }
  const db = new DatabaseSync(file('a'));
  db.exec(`ATTACH '${file('b')}' AS b; ATTACH '${file('c')}' AS c`);
  for (const n of ['main', 'b', 'c']) db.exec(`PRAGMA ${n}.journal_mode = ${mode}`);
  const other = used === 'none' ? undefined : new DatabaseSync(file(used));
  other?.exec('BEGIN; SELECT * FROM t');
  const say = (...a) => console.log(mode, used, ...a);
  db.exec('BEGIN; INSERT INTO main.t VALUES (1); INSERT INTO b.t VALUES (1); INSERT INTO c.t VALUES (1)');
  say('commit', attempt(() => db.exec('COMMIT')), 'still open', db.isTransaction);
  if (other) {
    say('others see', attempt(() => other.exec('COMMIT')), contents(), 'open', db.isTransaction);
    say('own', db.prepare('SELECT (SELECT group_concat(x) FROM main.t) AS a, (SELECT group_concat(x) FROM b.t) AS b, (SELECT group_concat(x) FROM c.t) AS c').get());
    if (db.isTransaction) db.exec('INSERT INTO b.t VALUES (2)');
    say('again', attempt(() => db.exec('COMMIT')));
  }
  say('files', contents());
  // one file, and a statement that is its own transaction
  other?.exec('BEGIN; SELECT * FROM t');
  const at = used === 'none' || used === 'a' ? 'main' : used;
  say('alone', attempt(() => db.exec(`INSERT INTO ${at}.t VALUES (3)`)), 'open', db.isTransaction);
  db.exec(`BEGIN; INSERT INTO ${at}.t VALUES (4)`);
  say('one file', attempt(() => db.exec('COMMIT')), 'open', db.isTransaction);
  other?.exec('COMMIT');
  if (db.isTransaction) say('again', attempt(() => db.exec(used === 'b' ? 'ROLLBACK' : 'COMMIT')));
  say('files', contents(), fs.readdirSync(dir).filter((f) => /-mj/.test(f)).length);
  // the end of the outermost savepoint is a commit too
  other?.exec('BEGIN; SELECT * FROM t');
  db.exec(`SAVEPOINT s; INSERT INTO ${at}.t VALUES (5)`);
  say('release', attempt(() => db.exec('RELEASE s')), 'open', db.isTransaction);
  other?.exec('COMMIT');
  if (db.isTransaction) say('again', attempt(() => db.exec('RELEASE s')), 'open', db.isTransaction);
  say('files', contents());
  other?.close();
  db.close();
}
fs.rmSync(dir, { recursive: true });
