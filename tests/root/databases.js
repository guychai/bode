// The files that root makes beside the database of another user belong to that user, who could not use the database any more otherwise.
'use strict';
const { DatabaseSync } = require('node:sqlite'), fs = require('fs'), path = require('path'), dir = process.argv[2];
const of = (f) => { try { const s = fs.statSync(f); return `${s.uid}:${s.gid} ${(s.mode & 0o777).toString(8)}`; } catch (e) { return e.code; } };
for (const [mode, how] of [[0o600, 'WAL'], [0o640, 'PERSIST'], [0o660, 'WAL']]) {
  const f = path.join(dir, `${how}${mode}.db`); fs.writeFileSync(f, ''); fs.chmodSync(f, mode); fs.chownSync(f, 12345, 23456);
  const db = new DatabaseSync(f); db.exec(`PRAGMA journal_mode = ${how}; CREATE TABLE t(x); INSERT INTO t VALUES (1)`);
  console.log(how, of(f), 'log', of(f + '-wal'), 'index', of(f + '-shm'), 'journal', of(f + '-journal'));
  // that user goes on with it
  const pid = process.getuid(); process.setegid(23456); process.seteuid(12345);
  try { const own = new DatabaseSync(f); own.exec('INSERT INTO t VALUES (2)'); console.log(own.prepare('SELECT count(*) n FROM t').get().n); own.close(); } catch (e) { console.log(e.message); }
  process.seteuid(pid); process.setegid(0); db.close();
}
