// Loops over a query that is still open when the transaction around it is undone: they go on, or end with an error if the schema had changed, and begin anew after that.
'use strict';
const { DatabaseSync } = require('node:sqlite'), fs = require('fs'), os = require('os'), path = require('path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-undone-'));
const cases = {
 dropTrig: ['DROP TABLE s'], dropNoTrig: ['DROP TABLE p'], dropIdx: ['DROP INDEX qi'], create: ['CREATE TABLE z(a)'], createFail: ['CREATE TABLE z(a UNIQUE, a)'], dropThenCreate: ['DROP TABLE s', 'CREATE TABLE z(a)'], none: ['SELECT 1'], alter: ['ALTER TABLE p RENAME COLUMN y TO z'], alterFail: ['ALTER TABLE p RENAME COLUMN nope TO z'],
 write: ['INSERT INTO p VALUES(1,2)'], ins: ['INSERT INTO s VALUES(1,2)'], dropTrigSave: ['SAVEPOINT a', 'DROP TABLE s', 'ROLLBACK TO a'], createSave: ['SAVEPOINT a', 'CREATE TABLE z(a)', 'ROLLBACK TO a'], createDrop: ['CREATE TABLE z(a)', 'DROP TABLE z'], trig: ['DROP TRIGGER g'], view: ['CREATE VIEW v AS SELECT 1'], analyze: ['ANALYZE p'], reindex: ['REINDEX'], temp: ['CREATE TEMP TABLE tt(a)'], ver: ['PRAGMA user_version=5'], vacuum: ['VACUUM'], dropTrigRead: ['DROP TABLE s', 'SELECT * FROM s', 'SELECT count(*) FROM t'] };
for (const mode of ['WAL', 'DELETE']) for (const when of ['before', 'after', 'mid']) for (const [name, sqls] of Object.entries(cases)) {
  const f = `${dir}/c.db`; for (const e of ['', '-wal', '-shm', '-journal']) fs.rmSync(f + e, { force: true });
  const db = new DatabaseSync(f), said = []; db.exec(`PRAGMA journal_mode=${mode}; CREATE TABLE t(a INTEGER PRIMARY KEY, b); INSERT INTO t WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n LIMIT 300) SELECT i, hex(zeroblob(100)) FROM n; CREATE TABLE s(x,y); CREATE TABLE p(x,y); CREATE TABLE q(x); CREATE INDEX qi ON q(x); CREATE TRIGGER g AFTER INSERT ON s BEGIN DELETE FROM t WHERE a = new.x; END`);
  const it = db.prepare('SELECT a FROM t').iterate(), step = () => { try { const r = it.next(); said.push(r.done ? 'done' : r.value.a); } catch (e) { said.push(e.message); } };
  if (when === 'before') step(); try { db.exec('BEGIN'); } catch (e) { said.push(e.message); } if (when === 'after') step();
  for (const s of sqls) try { db.exec(s); } catch (e) { said.push(e.message); }
  if (when === 'mid') step(); step(); try { db.exec('ROLLBACK'); } catch (e) { said.push(e.message); } step(); step();
  try { said.push(db.prepare('SELECT count(*) n FROM sqlite_schema').get().n, db.prepare('SELECT count(*) n FROM t').get().n); } catch (e) { said.push(e.message); } console.log(mode, when, name, said.join(' | ')); db.close();
}
fs.rmSync(dir, { recursive: true });
