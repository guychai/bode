// REINDEX: a table without rowids is an index too, and made anew. Its rows get the columns that ALTER TABLE added after them, which a session sees. And what stays when a key is there twice.
const { DatabaseSync } = require('node:sqlite'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const ask = (db, q) => JSON.stringify(db.prepare(q).all().map((o) => Object.values(o)));
const hex = (b) => Buffer.from(b).toString('hex');
for (const table of ['t(k PRIMARY KEY, y)', 't(y, k TEXT, n DEFAULT 1, PRIMARY KEY(k DESC, n)) WITHOUT ROWID', 't(k PRIMARY KEY, y) WITHOUT ROWID', 't(g AS (y || 1), k PRIMARY KEY, y, s AS (k * 2) STORED) WITHOUT ROWID', 't(k INTEGER PRIMARY KEY, y UNIQUE) WITHOUT ROWID']) {
  for (const how of ['REINDEX', 'REINDEX t', 'REINDEX main.t', 'REINDEX i', 'REINDEX nocase', 'REINDEX binary', 'REINDEX sqlite_autoindex_t_1']) {
    const db = new DatabaseSync(':memory:'); let r = 'ok';
    db.exec(`CREATE TABLE ${table}; CREATE INDEX i ON t(y COLLATE NOCASE); INSERT INTO t(k, y) VALUES (3, 'c'), (1, 'a'), (2, 'b')`);
    for (const c of ["b DEFAULT 'b'", 'c REAL DEFAULT 5', 'd REAL DEFAULT 5.5', 'e DEFAULT -7', 'f', 'h AS (y || b)', 'j DEFAULT x\'00ff\'']) db.exec(`ALTER TABLE t ADD COLUMN ${c}`);
    db.exec("INSERT INTO t(k, y, c) VALUES (0, 'z', 1.25)");
    try { db.exec(how); } catch (e) { r = `${e.message} ${e.errcode}`; }
    const s = db.createSession(); db.exec("UPDATE t SET y = 'new' WHERE k = 1; UPDATE t SET c = 6 WHERE k = 3; DELETE FROM t WHERE k = 2; DELETE FROM t WHERE k = 0");
    console.log(`${table}, ${how}: ${r}\n  ${hex(s.changeset())}\n  ${ask(db, 'SELECT *, typeof(c) FROM t')} ${ask(db, 'SELECT y FROM t ORDER BY y COLLATE NOCASE')} ${ask(db, 'PRAGMA integrity_check')}`);
  }
}
// many rows, of all sizes
for (const end of ['', ' WITHOUT ROWID']) {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE t(a, b, c, PRIMARY KEY(b, a))${end}; WITH n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 3000) INSERT INTO t SELECT i, i * 7919 % 3001, hex(zeroblob(i % 97 * (i % 11 = 0) * 60)) FROM n; ALTER TABLE t ADD COLUMN d DEFAULT 'more'; DELETE FROM t WHERE a % 5 = 0`);
  const sum = () => ask(db, 'SELECT count(*), sum(a * b), sum(length(c)), count(d) FROM t') + ask(db, 'SELECT a FROM t ORDER BY b, a LIMIT 5'), was = sum(), n = ask(db, 'SELECT total_changes()');
  db.exec('REINDEX'); console.log(was, sum() === was, n === ask(db, 'SELECT total_changes()'), ask(db, 'PRAGMA integrity_check'));
  db.exec('BEGIN; REINDEX t; DELETE FROM t; ROLLBACK'); console.log(sum() === was, ask(db, 'PRAGMA integrity_check'));
}
// a key that is there twice once its order is another: nothing is lost
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reindex-')), file = path.join(dir, 'a.db');
for (const table of ['t(k TEXT PRIMARY KEY, y)', 't(k TEXT PRIMARY KEY, y) WITHOUT ROWID', 't(y, k TEXT UNIQUE)', 't(y, k TEXT, n DEFAULT 1, PRIMARY KEY(n, k)) WITHOUT ROWID', 't(y PRIMARY KEY, k TEXT UNIQUE) WITHOUT ROWID']) {
  fs.rmSync(file, { force: true }); let db = new DatabaseSync(file, { defensive: false });
  db.exec(`CREATE TABLE ${table}; INSERT INTO t(k, y) VALUES ('a', 1), ('B', 2), ('A', 3), ('c', 4)`);
  db.exec("PRAGMA writable_schema = 1; UPDATE sqlite_schema SET sql = replace(sql, 'TEXT', 'TEXT COLLATE NOCASE')"); db.close();
  db = new DatabaseSync(file);
  for (const how of ['REINDEX', 'REINDEX t', "DELETE FROM t WHERE y = 3; REINDEX"]) { let r = 'ok'; try { db.exec(how); } catch (e) { r = `${e.message} ${e.errcode}`; } console.log(`${table}, ${how}: ${r} ${ask(db, 'SELECT k, y FROM t ORDER BY y')}`); }
  console.log(ask(db, 'SELECT k FROM t ORDER BY k'), ask(db, 'PRAGMA integrity_check')); db.close();
}
fs.rmSync(dir, { recursive: true });
// the name of a column that is not there, as it was written
for (const q of ['DROP COLUMN zz', 'DROP COLUMN "zz"', 'DROP COLUMN [zz]', "DROP 'zz'", 'DROP COLUMN "z""z"', 'RENAME COLUMN "zz" TO b', 'RENAME `zz` TO b', 'RENAME zz TO b', 'ALTER COLUMN "zz" DROP NOT NULL', 'DROP CONSTRAINT "zz"', 'DROP "A"', 'DROP [b]']) {
  const db = new DatabaseSync(':memory:'); db.exec('CREATE TABLE t(a PRIMARY KEY, b UNIQUE)');
  try { db.exec(`ALTER TABLE t ${q}`); } catch (e) { console.log(`${q}: ${e.message}`); }
}
