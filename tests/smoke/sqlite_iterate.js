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

// a rollback that takes back a change of the schema: what was read may be gone, so the loop ends with an error; without such a change it goes on
for (const [before, back] of [['BEGIN', 'ROLLBACK'], ['SAVEPOINT s', 'ROLLBACK TO s']]) for (const change of ['CREATE TABLE z(x)', 'INSERT INTO t SELECT a + 1000 FROM t']) {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE t(a INTEGER PRIMARY KEY); WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n LIMIT 300) INSERT INTO t SELECT i FROM n; ${before}`);
  let count = 0;
  const run = () => { for (const row of db.prepare('SELECT a FROM t').iterate()) if (++count === 100) db.exec(`${change}; ${back}`); };
  if (change.startsWith('CREATE')) assert.throws(run, { message: 'abort due to ROLLBACK', errcode: 516 }); else run();
  assert.strictEqual(count, change.startsWith('CREATE') ? 100 : 300);
  db.close();
}
// other changes after which SQLite compiles statements anew: a loop goes on with the tables that it has open, and ends with an error where it would open another
for (const [before, change] of [['BEGIN; CREATE TABLE z(x)', 'ROLLBACK'], ['SAVEPOINT s; CREATE TABLE z(x)', 'ROLLBACK TO s'], ['', 'CREATE TEMP TABLE z(x)'], ['', 'ANALYZE'], ['', 'PRAGMA foreign_keys = 0'], ["ATTACH ':memory:' AS o", 'DETACH o'], ['', 'CREATE TABLE z(x)'], ['', 'CREATE INDEX i ON u(a)'], ['CREATE TABLE z(x)', 'DROP TABLE z']]) {
  const db = new DatabaseSync(':memory:'), seen = [];
  db.exec(`CREATE TABLE t(a); CREATE TABLE u(a); INSERT INTO t VALUES (1), (2); INSERT INTO u VALUES (3), (4); ${before}`);
  const run = () => { for (const { a } of db.prepare('SELECT a FROM t UNION ALL SELECT a FROM u').iterate()) { seen.push(a); if (a !== 1) continue; if (change.startsWith('DROP')) assert.throws(() => db.exec(change), { message: 'database table is locked' }); else db.exec(change); } };
  if (/^(CREATE (TABLE|INDEX)|DROP)/.test(change)) { run(); assert.deepStrictEqual(seen, [1, 2, 3, 4]); } else { assert.throws(run, { message: 'abort due to ROLLBACK', errcode: 516 }, change); assert.deepStrictEqual(seen, change.startsWith('ROLLBACK') ? [1] : [1, 2]); }
  db.close();
}
// a statement that fails outside of a transaction leaves the others alone, also if it is one that changes the schema
{
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE t(a); CREATE TABLE z(x); INSERT INTO t VALUES (1), (2), (3)');
  const seen = [];
  for (const { a } of db.prepare('SELECT a FROM t').iterate()) { seen.push(a); if (a === 1) assert.throws(() => db.exec('DROP TABLE z'), { message: 'database table is locked' }); }
  assert.deepStrictEqual(seen, [1, 2, 3]);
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
