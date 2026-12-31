// iterate() goes on to its end whatever else the connection does meanwhile to other tables, and says all rows that are still there
'use strict';
const assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const meanwhile = ['DELETE FROM u', 'BEGIN; DELETE FROM u; ROLLBACK', 'SAVEPOINT s; DELETE FROM u; ROLLBACK TO s; RELEASE s', 'CREATE TABLE z(x)', 'CREATE INDEX ub ON u(b)', 'ANALYZE', 'ANALYZE; ANALYZE',
  'REINDEX u', "CREATE VIRTUAL TABLE f USING fts5(x); INSERT INTO f VALUES ('a b')", 'DELETE FROM u WHERE a > 5', 'PRAGMA incremental_vacuum', 'UPDATE u SET b = b || b', 'UPDATE t SET c = 1'];
const queries = ['SELECT a FROM t', 'SELECT b FROM t ORDER BY b DESC', 'SELECT t.a FROM t JOIN w ON w.a = t.a ORDER BY t.a'];
for (const vacuum of [0, 1, 2]) for (const sql of meanwhile) for (const query of queries) {
  const db = new DatabaseSync(':memory:');
  db.exec(`PRAGMA auto_vacuum = ${vacuum}; CREATE TABLE gone(x); INSERT INTO gone SELECT zeroblob(20000); CREATE TABLE t(a INTEGER PRIMARY KEY, b UNIQUE, c); CREATE TABLE u(a INTEGER PRIMARY KEY, b UNIQUE); CREATE TABLE w(a INTEGER PRIMARY KEY);
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n LIMIT 300) INSERT INTO t SELECT i, 'k' || (1000 + i), 0 FROM n; INSERT INTO u SELECT a, b || hex(zeroblob(200)) FROM t; INSERT INTO w SELECT a FROM t; DELETE FROM gone`);
  let count = 0;
  for (const row of db.prepare(query).iterate()) if (++count === 100) db.exec(sql);
  assert.strictEqual(count, 300, `${vacuum} ${sql}: ${query}`);
  assert.strictEqual(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  db.close();
}

// the log is not put back while the same connection reads from it
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-iterate-')), db = new DatabaseSync(path.join(dir, 'log.db'));
db.exec('PRAGMA journal_mode = WAL; CREATE TABLE t(a); INSERT INTO t VALUES (1), (2), (3)');
for (const { a } of db.prepare('SELECT a FROM t').iterate()) if (a === 1) for (const mode of ['PASSIVE', 'FULL', 'RESTART', 'TRUNCATE']) assert.throws(() => db.exec(`PRAGMA wal_checkpoint(${mode})`), { message: 'database table is locked', errcode: 6 });
db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
assert.strictEqual(fs.statSync(path.join(dir, 'log.db-wal')).size, 0);
db.close();
fs.rmSync(dir, { recursive: true });
console.log('ok');
