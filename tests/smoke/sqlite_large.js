// Transactions that are larger than the memory they may have: pages that were changed go to a temporary file and come back from there.
'use strict';
const assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-large-')), one = (db, sql) => Object.values(db.prepare(sql).get());
const open = () => fs.readdirSync('/proc/self/fd').length, before = open();

/** Fills a table of rows whose size varies, with long keys in an index, then takes parts of it back. */
function work(db, table) {
  db.exec('PRAGMA cache_size = 10; PRAGMA cache_spill = 10; PRAGMA synchronous = 0');
  db.exec(`CREATE ${table} t(a INTEGER PRIMARY KEY, b TEXT, c); CREATE INDEX ${table === 'TABLE' ? '' : 'temp.'}i ON t(b)`);
  const rows = (from, n) => `INSERT INTO t WITH RECURSIVE n(i) AS (SELECT ${from} UNION ALL SELECT i + 1 FROM n LIMIT ${n}) SELECT i, (i * 7919 % 10007) || replace(hex(zeroblob(i % 40 * 30)), '0', 'k'), zeroblob(i % 900) FROM n`;
  const sums = () => one(db, 'SELECT count(*), sum(a), sum(length(b)), sum(length(c)), count(DISTINCT b) FROM t');
  db.exec('BEGIN'); db.exec(rows(1, 2000)); const first = sums();
  assert.deepStrictEqual(first.slice(0, 2), [2000, 2001000]);
  db.exec('SAVEPOINT x'); db.exec('DELETE FROM t WHERE a % 3 = 0'); db.exec(rows(5000, 1000)); const second = sums();
  db.exec('SAVEPOINT y'); db.exec("UPDATE t SET b = b || 'z', c = NULL"); db.exec('DELETE FROM t WHERE a < 1500');
  // a statement that fails leaves nothing of what it did
  assert.throws(() => db.exec(`INSERT INTO t SELECT a + 1000000, b, c FROM t UNION ALL SELECT 5001, 1, 1`), /UNIQUE constraint failed: t\.a/);
  db.exec('ROLLBACK TO y'); assert.deepStrictEqual(sums(), second);
  db.exec('RELEASE y'); assert.deepStrictEqual(sums(), second);
  db.exec('ROLLBACK TO x'); assert.deepStrictEqual(sums(), first); assert.deepStrictEqual(one(db, 'PRAGMA integrity_check'), ['ok']);
  db.exec("UPDATE t SET b = b || 'q' WHERE a % 2"); const third = sums();
  db.exec('COMMIT'); assert.deepStrictEqual(sums(), third);
  db.exec('BEGIN; DELETE FROM t; ROLLBACK'); assert.deepStrictEqual(sums(), third);
  assert.deepStrictEqual(one(db, 'PRAGMA integrity_check'), ['ok']);
  return third;
}
for (const [mode, vacuum] of [['DELETE', 0], ['WAL', 1], ['MEMORY', 2], ['DELETE', 2]]) {
  const file = path.join(dir, `${mode}${vacuum}.db`), db = new DatabaseSync(file);
  db.exec(`PRAGMA page_size = 1024; PRAGMA auto_vacuum = ${vacuum}; PRAGMA journal_mode = ${mode}`);
  const sums = work(db, 'TABLE');
  db.exec('VACUUM'); assert.deepStrictEqual(one(db, 'PRAGMA integrity_check'), ['ok']);
  db.close();
  const again = new DatabaseSync(file); // what the file has now
  assert.deepStrictEqual(one(again, 'SELECT count(*), sum(a), sum(length(b)), sum(length(c)), count(DISTINCT b) FROM t'), sums);
  again.close();
}
for (const [name, table] of [['', 'TABLE'], [':memory:', 'TABLE'], [':memory:', 'TEMP TABLE']]) { const db = new DatabaseSync(name); work(db, table); db.close(); }

// what a savepoint knows comes back, also of pages that the database was made shorter by
for (const name of [':memory:', path.join(dir, 'short.db')]) {
  const db = new DatabaseSync(name);
  db.exec('PRAGMA auto_vacuum = 2; CREATE TABLE a(x); CREATE TABLE b(x); BEGIN');
  const a = db.prepare('INSERT INTO a VALUES (?)'), b = db.prepare('INSERT INTO b VALUES (?)');
  for (let i = 0; i < 300; i++) { a.run(`a${i}${'x'.repeat(900)}`); b.run(`b${i}${'y'.repeat(900)}`); }
  db.exec('DELETE FROM a WHERE rowid % 3 < 2 OR rowid < 200; SAVEPOINT s');
  const [pages] = one(db, 'PRAGMA page_count');
  db.exec('PRAGMA incremental_vacuum');
  assert(one(db, 'PRAGMA page_count')[0] < pages);
  db.exec('ROLLBACK TO s');
  assert.deepStrictEqual([one(db, 'PRAGMA page_count')[0], one(db, 'PRAGMA integrity_check')[0], ...one(db, 'SELECT count(*), sum(length(x)) FROM b')], [pages, 'ok', 300, 271090]);
  db.exec('COMMIT');
  // and the next transaction works after one that is given up
  db.exec('SAVEPOINT s; DELETE FROM a; SAVEPOINT t; PRAGMA incremental_vacuum; ROLLBACK; UPDATE b SET x = x || 1');
  assert.deepStrictEqual([one(db, 'PRAGMA integrity_check')[0], ...one(db, 'SELECT count(*), sum(length(x)) FROM b')], ['ok', 300, 271390]);
  db.close();
}

// memory does not grow with a transaction
{
  const db = new DatabaseSync(path.join(dir, 'big.db')), mb = () => Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync('/proc/self/status', 'latin1'))[1]) / 1024;
  db.exec('PRAGMA synchronous = 0; CREATE TABLE t(x); BEGIN');
  const insert = db.prepare('INSERT INTO t VALUES (?)'), row = Buffer.alloc(100000), start = mb();
  let most = 0;
  for (let i = 0; i < 1200; i++) { insert.run(row); if (i % 100 === 0) most = Math.max(most, mb()); }
  db.exec('COMMIT');
  assert(most - start < 60, `120 MB took ${most - start} MB`);
  db.close();
}
assert.strictEqual(open(), before);
fs.rmSync(dir, { recursive: true });
console.log('ok');
