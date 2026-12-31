// DROP COLUMN where rows are older than other columns, and DROP TABLE where foreign keys need its rows to be deleted first.
const { DatabaseSync } = require('node:sqlite'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-drop-')), file = path.join(dir, 'a.db');
const ask = (db, q) => { try { return db.prepare(q).all().map((r) => Object.values(r).map((v) => (v === null ? '-' : typeof v === 'number' && Object.is(v, Math.trunc(v)) ? `${v}` : v)).join()).join(' ') || 'nothing'; } catch (e) { return e.message; } };
const run = (db, q) => { try { db.exec(q); return 'ok'; } catch (e) { return e.message; } };

for (const [name, sql, look] of [
  ['only a newer column is left', "CREATE TABLE t(a, b); INSERT INTO t VALUES (1, 2), (3, 'x'); ALTER TABLE t DROP COLUMN b; ALTER TABLE t ADD COLUMN c; ALTER TABLE t DROP COLUMN a"],
  ['with a default', "CREATE TABLE t(a); INSERT INTO t VALUES (1), (2); ALTER TABLE t ADD COLUMN c TEXT DEFAULT 5; ALTER TABLE t DROP COLUMN a; INSERT INTO t VALUES ('new')"],
  ['real, word, blob, negative', "CREATE TABLE t(a); INSERT INTO t VALUES (1), (2); ALTER TABLE t ADD COLUMN c REAL DEFAULT 5; ALTER TABLE t ADD COLUMN d DEFAULT word; ALTER TABLE t ADD COLUMN e DEFAULT x'0102'; ALTER TABLE t ADD COLUMN f INT DEFAULT -7; ALTER TABLE t DROP COLUMN a", 'SELECT c, typeof(c), d, hex(e), f, typeof(f) FROM t'],
  ['the newer one goes', "CREATE TABLE t(a); INSERT INTO t VALUES (1), (2); ALTER TABLE t ADD COLUMN c DEFAULT 'c'; ALTER TABLE t ADD COLUMN d DEFAULT 'd'; INSERT INTO t VALUES (3, 4, 5); ALTER TABLE t DROP COLUMN c"],
  ['the key is left', 'CREATE TABLE t(id INTEGER PRIMARY KEY, a); INSERT INTO t VALUES (7, 1), (9, 2); ALTER TABLE t ADD COLUMN c DEFAULT 8; ALTER TABLE t DROP COLUMN a'],
  ['only computed ones are left', 'CREATE TABLE t(a, g AS (1 + 1)); INSERT INTO t VALUES (1), (2); ALTER TABLE t DROP COLUMN a'],
  ['without rowid', "CREATE TABLE t(k TEXT PRIMARY KEY, a, b) WITHOUT ROWID; INSERT INTO t VALUES ('x', 1, 2), ('y', 3, 4); ALTER TABLE t ADD COLUMN c DEFAULT 'c'; ALTER TABLE t DROP COLUMN a; ALTER TABLE t DROP COLUMN b"],
]) {
  fs.rmSync(file, { force: true });
  let db = new DatabaseSync(file); const r = run(db, sql); db.close();
  const page = fs.readFileSync(file).subarray(4096, 8192); // the records themselves: another program has to be able to read them
  db = new DatabaseSync(file);
  console.log(`${name}: ${r}; ${ask(db, look ?? 'SELECT * FROM t')}; ${ask(db, 'PRAGMA integrity_check')}; ${page.subarray(page.readUInt16BE(5)).toString('hex')}`);
  db.close();
}

const db = new DatabaseSync(':memory:');
db.exec(`PRAGMA foreign_keys = 1; CREATE TABLE log(what); CREATE TABLE p(id INTEGER PRIMARY KEY, b); CREATE TABLE q(x REFERENCES p ON DELETE CASCADE); CREATE TABLE s(x REFERENCES p ON DELETE SET NULL);
  INSERT INTO p VALUES (1, 'one'), (2, 'two'); INSERT INTO q VALUES (1), (2); INSERT INTO s VALUES (2)`);
db.exec("CREATE TRIGGER pd BEFORE DELETE ON p BEGIN INSERT INTO log VALUES ('p ' || old.id); END; CREATE TRIGGER qd AFTER DELETE ON q BEGIN INSERT INTO log VALUES ('q ' || old.x); END; CREATE TRIGGER pm AFTER DELETE ON p BEGIN INSERT INTO missing VALUES (1); END");
console.log('DELETE:', run(db, 'DELETE FROM p'), '|', ask(db, 'SELECT * FROM log'));
console.log('DROP TABLE:', run(db, 'DROP TABLE p'), '|', ask(db, 'SELECT * FROM log'), '|', ask(db, 'SELECT * FROM q'), '|', ask(db, 'SELECT * FROM s'));
db.exec("CREATE TABLE p2(id INTEGER PRIMARY KEY); CREATE TABLE c2(x REFERENCES p2); INSERT INTO p2 VALUES (1); INSERT INTO c2 VALUES (1); CREATE TRIGGER p2d AFTER DELETE ON p2 BEGIN DELETE FROM c2; END");
console.log('still referred to:', run(db, 'DROP TABLE p2'), '|', ask(db, 'SELECT * FROM c2'));
fs.rmSync(dir, { recursive: true });
