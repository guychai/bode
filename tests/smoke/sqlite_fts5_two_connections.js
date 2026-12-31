// Two connections that take turns to write to one full-text table: each counts on from what the other has stored, so that no row is counted twice or left out.
'use strict';
const { DatabaseSync } = require('node:sqlite'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sqlite_fts5_two_connections-'));
for (const mode of ['DELETE', 'WAL']) for (const options of ['', ", content='', contentless_delete=1", ', columnsize=0']) {
  const file = path.join(dir, `${mode}${options.length}.db`), dbs = [new DatabaseSync(file), new DatabaseSync(file)], out = [];
  dbs[0].exec(`PRAGMA journal_mode = ${mode}; CREATE VIRTUAL TABLE t USING fts5(x${options})`);
  const run = (k, sql) => { try { dbs[k].exec(sql); } catch (e) { out.push(`${e.errcode} ${e.message}`); } };
  const look = () => { for (const db of dbs) out.push(Buffer.from(db.prepare('SELECT block FROM t_data WHERE id = 1').get().block).toString('hex')); };
  run(0, "INSERT INTO t(rowid, x) VALUES(1, 'one two')");
  run(1, "INSERT INTO t(rowid, x) VALUES(2, 'one four five'), (3, 'six')");
  run(0, "INSERT INTO t(rowid, x) VALUES(4, 'seven one')");
  look();
  run(1, 'DELETE FROM t WHERE rowid = 1');
  run(0, 'BEGIN; DELETE FROM t WHERE rowid = 2; SAVEPOINT s; INSERT INTO t(rowid, x) VALUES(7, 8); ROLLBACK TO s; COMMIT');
  look();
  run(0, "INSERT INTO t(rowid, x) VALUES(5, 'eight nine ten')");
  for (const db of dbs) try { out.push(db.prepare("SELECT rowid, round(bm25(t), 9) AS r FROM t WHERE t MATCH 'one OR ten' ORDER BY rowid").all().map((r) => `${r.rowid}:${r.r}`).join()); } catch (e) { out.push(e.message); }
  run(1, 'DELETE FROM t WHERE rowid < 9');
  look();
  console.log(mode, options, out.join(' | '));
  for (const db of dbs) db.close();
}
fs.rmSync(dir, { recursive: true });
