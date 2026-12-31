// Details that a program can see: bytes of texts in databases with UTF-16, the order of tables, which index is read, what sessions see of ANALYZE, names in errors.
const { DatabaseSync } = require('node:sqlite');

const run = (db, sql) => { try { return db.prepare(sql).all().map((r) => Object.values(r).map((v) => (v instanceof Uint8Array ? `<${Buffer.from(v).toString('hex')}>` : v)).join('|')).join(' ; '); } catch (e) { return `! ${e.message}`; } };

for (const encoding of ['UTF-8', 'UTF-16le', 'UTF-16be']) {
  const db = new DatabaseSync(':memory:');
  db.exec(`PRAGMA encoding = '${encoding}'; CREATE TABLE t (c, n); INSERT INTO t VALUES ('xyé', 5), (x'7800', 6), (x'0078', 7), ('a' || char(0) || 'b', 8)`);
  console.log(encoding);
  for (const sql of ["SELECT hex('x'), hex(12), hex(1.5)", 'SELECT hex(c), hex(n) FROM t', 'SELECT hex(substr(c, 1, 2)) FROM t', 'SELECT CAST(c AS BLOB), CAST(n AS BLOB) FROM t', 'SELECT CAST(c AS BLOB) = c FROM t',
    "SELECT CAST(x'61006200' AS TEXT), typeof(CAST(x'0061' AS TEXT)), CAST(x'31003200' AS INTEGER), CAST(x'00310032' AS REAL)", "SELECT hex(c || c), hex('a' || c) FROM t", 'SELECT hex(lower(c)), hex(trim(c)) FROM t',
    'SELECT hex(group_concat(c)) FROM t WHERE n BETWEEN 6 AND 7', "SELECT c LIKE 'x' FROM t", 'SELECT length(c), octet_length(c), typeof(c), quote(c) FROM t', "SELECT hex(unhex('6100')), hex(char(97, 8364))"]) console.log('  ', sql, '=>', run(db, sql).replaceAll('\0', '0'));
  db.close();
}

console.log('order of tables');
for (const n of [3, 9, 10, 40, 200]) {
  const db = new DatabaseSync(':memory:');
  for (let i = 0; i < n; i++) db.exec(`CREATE TABLE ${['t', 'User', 'orders_', '"x y"'][i % 4].replace(/"?$/, (q) => i + q)} (a PRIMARY KEY REFERENCES t0 (a))`);
  db.exec('DROP TABLE User1; ALTER TABLE orders_2 RENAME TO later');
  const names = db.prepare('PRAGMA table_list').all().map((r) => `${r.schema}.${r.name}`);
  console.log(n, names.length > 45 ? `${names.slice(0, 25).join()} … ${names.slice(-25).join()}` : names.join());
  db.exec("PRAGMA foreign_keys = 0; INSERT INTO t0 VALUES (1); INSERT INTO later VALUES (2); INSERT INTO \"x y3\" VALUES (3); ANALYZE".replace(n < 4 ? 'INSERT INTO "x y3" VALUES (3);' : '', ''));
  console.log('  ', run(db, 'PRAGMA foreign_key_check'), '/', run(db, 'SELECT * FROM sqlite_stat1'));
  db.close();
}

console.log('plans');
for (const table of ['(a, b, UNIQUE (a, b), UNIQUE (b, a))', '(a, b, PRIMARY KEY (a, b), UNIQUE (b, a)) WITHOUT ROWID', '(a INT PRIMARY KEY, b UNIQUE, c) WITHOUT ROWID', '(a INT PRIMARY KEY, b UNIQUE ON CONFLICT REPLACE) WITHOUT ROWID', '(a VARCHAR(200) PRIMARY KEY, b INT, c TEXT, UNIQUE (b, c)) WITHOUT ROWID', '(a INTEGER PRIMARY KEY, b INT UNIQUE, c TEXT)']) {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE t ${table}; INSERT INTO t (a, b) VALUES (3, 1), (1, 3), (2, 2)`);
  console.log(table);
  for (const sql of ['SELECT * FROM t', 'SELECT a FROM t', 'SELECT b FROM t', 'SELECT count(*) FROM t', 'SELECT DISTINCT b FROM t', 'SELECT a FROM t WHERE b > 1', 'SELECT b FROM t WHERE a > 1 LIMIT 1']) console.log('  ', sql, '=>', run(db, sql), '/', db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all().map((r) => r.detail).join(', '));
  console.log('  ', run(db, 'PRAGMA index_list(t)'));
  db.close();
}

console.log('sessions');
for (const table of [undefined, 'sqlite_stat1', 't']) for (const before of ['', 'ANALYZE;']) for (const sql of ['ANALYZE', 'ANALYZE t', 'ANALYZE i', 'DROP INDEX i', 'DROP TABLE t', 'INSERT INTO t VALUES (100, 5, 5); ANALYZE']) {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE t (a INTEGER PRIMARY KEY, b, c); CREATE INDEX i ON t (b); INSERT INTO t VALUES (1, 2, 3), (4, 5, 6); ${before}`);
  const session = db.createSession(table ? { table } : {});
  let r;
  try { db.exec(sql); r = Buffer.from(session.changeset()).toString('hex'); } catch (e) { r = e.message; }
  console.log(`${table}: ${before}${sql} =>`, r, run(db, 'SELECT total_changes(), changes()'));
  session.close(); db.close();
}

console.log('names in errors');
{
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE t (a, b)');
  for (const sql of ['CREATE INDEX i ON t (c)', 'CREATE INDEX i ON t ("c")', "CREATE INDEX i ON t ('c')", 'CREATE INDEX i ON t (a + "c")', 'CREATE TABLE u (a, PRIMARY KEY (z))', 'CREATE TABLE u (a, UNIQUE (z))', 'CREATE TABLE u (a, CHECK (z > 1))', 'SELECT "c" FROM t', "ALTER TABLE t DROP COLUMN c", 'CREATE INDEX i ON t (a) WHERE "c" = 1']) console.log('  ', sql, '=>', run(db, sql));
  db.close();
}

console.log('a table of a module that views and triggers name');
for (const module of ['fts5 (a)', 'fts4 (a)', 'rtree (a, x, y)']) {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE t (a); CREATE VIRTUAL TABLE v USING ${module}; INSERT INTO v (a) VALUES (1); CREATE VIEW w AS SELECT a FROM v; CREATE TRIGGER g AFTER INSERT ON t BEGIN INSERT INTO v (a) VALUES (new.a); END`);
  console.log('  ', module, run(db, 'ALTER TABLE v RENAME TO "new name"'), run(db, 'INSERT INTO t VALUES (5)'), run(db, 'SELECT * FROM w'), run(db, "SELECT name, sql FROM sqlite_schema WHERE type IN ('view', 'trigger')"));
  db.close();
}

console.log('files of old formats keep DESC indexes in ascending order');
{
  const db = new DatabaseSync(':memory:', { defensive: false });
  db.exec(`CREATE TABLE t (a, b); CREATE INDEX i ON t (a); CREATE TABLE w (k PRIMARY KEY, v) WITHOUT ROWID; INSERT INTO t VALUES (1, 'x'), (2, 'y'), (3, 'z'), (2, 'y2'); INSERT INTO w SELECT a * 10 + rowid, b FROM t;
    PRAGMA writable_schema = 1; UPDATE sqlite_schema SET sql = 'CREATE INDEX i ON t (a DESC)' WHERE name = 'i'; UPDATE sqlite_schema SET sql = 'CREATE TABLE w (k, v, PRIMARY KEY (k DESC)) WITHOUT ROWID' WHERE name = 'w'`);
  const image = Buffer.from(db.serialize());
  db.close();
  for (const format of [1, 2, 3]) {
    image.writeUInt32BE(format, 44);
    const old = new DatabaseSync(':memory:');
    old.deserialize(image);
    for (const sql of ['PRAGMA integrity_check', 'SELECT b FROM t WHERE a = 2', 'SELECT a FROM t WHERE a > 1', 'SELECT a FROM t ORDER BY a DESC', 'SELECT k FROM w', 'SELECT v FROM w WHERE k = 11', 'PRAGMA index_xinfo(i)', 'CREATE INDEX j ON t (b DESC)', "SELECT b FROM t INDEXED BY j WHERE b > 'x'",
      "INSERT INTO t VALUES (0, 'n')", 'PRAGMA integrity_check', 'VACUUM', 'PRAGMA integrity_check', 'SELECT b FROM t WHERE a = 2']) console.log('  ', format, sql, '=>', run(old, sql));
    old.close();
  }
}
