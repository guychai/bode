// ALTER TABLE: columns that are added and dropped again, while rows from before are shorter than the table. After each step the file has to have the bytes that Node writes (or its records, where there are indexes or rows get longer).
const { DatabaseSync } = require('node:sqlite'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-alter-')), file = path.join(dir, 'a.db'), copy = path.join(dir, 'b.db');
const text = (v) => (v === null ? '-' : v instanceof Uint8Array ? `x${Buffer.from(v).toString('hex')}` : typeof v === 'string' && v.length > 20 ? `${v.slice(0, 5)}*${v.length}` : v);
const ask = (db, q) => { try { const s = db.prepare(q); s.setReadBigInts(true); return s.all().map((r) => Object.values(r).map(text).join()).join(' ') || 'nothing'; } catch (e) { return e.message; } };
const sha = (what) => crypto.createHash('sha1').update(what).digest('hex').slice(0, 10);
/** The records of all trees, without the places where they lie: how pages are divided and where their free bytes are is not always as in Node there. */
function records(db, b) {
  const size = b.readUInt16BE(16), out = [];
  const varint = (at) => { let v = 0; for (let i = 0; i < 9; i++) { v = v * 128 + (b[at + i] & 127); if (b[at + i] < 128) return [v, at + i + 1]; } };
  const walk = (page) => {
    const start = (page - 1) * size, h = page === 1 ? 100 : start, type = b[h], inner = type < 8, list = h + (inner ? 12 : 8);
    for (let i = 0; i < b.readUInt16BE(h + 3); i++) {
      let at = start + b.readUInt16BE(list + 2 * i), id = '';
      if (inner) { walk(b.readUInt32BE(at)); at += 4; if (type === 5) continue; }
      const [n, next] = varint(at); at = next; if (type === 13) [id, at] = varint(at);
      out.push(`${id}:${b.toString('hex', at, at + n)}`);
    }
    if (inner) walk(b.readUInt32BE(h + 8));
  };
  for (const { rootpage } of [{ rootpage: 1 }, ...db.prepare('SELECT rootpage FROM sqlite_schema WHERE rootpage > 0 ORDER BY name').all()]) { out.push('tree'); walk(rootpage); }
  return out.join();
}
const TEN = "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n LIMIT 10)", MANY = TEN.replace('10)', '400)');

const cases = {
  'one added, the only one dropped': ['CREATE TABLE t(a)', 'INSERT INTO t VALUES (1), (2)', 'ALTER TABLE t ADD COLUMN b DEFAULT 5', 'ALTER TABLE t DROP COLUMN a', 'INSERT INTO t VALUES (6)'],
  'several added': ['CREATE TABLE t(a)', "INSERT INTO t VALUES (1), ('two')", 'ALTER TABLE t ADD COLUMN b', "ALTER TABLE t ADD COLUMN c DEFAULT 'c'", 'INSERT INTO t VALUES (3, 4, 5)', 'ALTER TABLE t ADD COLUMN d DEFAULT 7', 'ALTER TABLE t DROP COLUMN a', 'INSERT INTO t(b) VALUES (8)', 'ALTER TABLE t DROP COLUMN c', 'ALTER TABLE t DROP COLUMN d', 'INSERT INTO t VALUES (9)'],
  'defaults of all kinds': ['CREATE TABLE t(a)', 'INSERT INTO t VALUES (1), (2)', 'ALTER TABLE t ADD COLUMN n DEFAULT NULL', "ALTER TABLE t ADD COLUMN x DEFAULT 'it''s'", 'ALTER TABLE t ADD COLUMN w DEFAULT word', "ALTER TABLE t ADD COLUMN b DEFAULT x'00ff'", 'ALTER TABLE t ADD COLUMN m DEFAULT -5', 'ALTER TABLE t ADD COLUMN f DEFAULT -1.5', 'ALTER TABLE t ADD COLUMN p DEFAULT +3', 'ALTER TABLE t ADD COLUMN y DEFAULT true', 'ALTER TABLE t ADD COLUMN e DEFAULT 9223372036854775807', 'ALTER TABLE t ADD COLUMN z DEFAULT -9223372036854775808', 'ALTER TABLE t ADD COLUMN h DEFAULT 0x10', "ALTER TABLE t ADD COLUMN q DEFAULT ''", 'ALTER TABLE t DROP COLUMN a', 'INSERT INTO t(n) VALUES (3)', 'ALTER TABLE t DROP COLUMN n', 'ALTER TABLE t DROP COLUMN m'],
  'defaults and types': ['CREATE TABLE t(a)', 'INSERT INTO t VALUES (1), (2)', 'ALTER TABLE t ADD COLUMN r REAL DEFAULT 5', "ALTER TABLE t ADD COLUMN s REAL DEFAULT '6.5'", 'ALTER TABLE t ADD COLUMN j REAL DEFAULT 1e3', 'ALTER TABLE t ADD COLUMN x TEXT DEFAULT 7', "ALTER TABLE t ADD COLUMN i INT DEFAULT '8'", "ALTER TABLE t ADD COLUMN b BLOB DEFAULT '9'", 'ALTER TABLE t ADD COLUMN u NUMERIC DEFAULT 1e3', "ALTER TABLE t ADD COLUMN o INT NOT NULL DEFAULT 'no'", 'ALTER TABLE t DROP COLUMN a', 'INSERT INTO t(r) VALUES (3)', 'ALTER TABLE t DROP COLUMN x'],
  'long defaults': ['CREATE TABLE t(a)', `${TEN} INSERT INTO t SELECT i FROM n`, `ALTER TABLE t ADD COLUMN b DEFAULT '${'long '.repeat(200)}'`, 'ALTER TABLE t DROP COLUMN a', `ALTER TABLE t ADD COLUMN c DEFAULT '${'more '.repeat(300)}'`, 'ALTER TABLE t DROP COLUMN b'],
  'many rows, pages that fill': ['CREATE TABLE t(a)', `${MANY} INSERT INTO t SELECT i FROM n`, "ALTER TABLE t ADD COLUMN b DEFAULT 'a value that takes room'", 'ALTER TABLE t DROP COLUMN a', 'DELETE FROM t WHERE rowid % 3 = 0', 'ALTER TABLE t ADD COLUMN c DEFAULT 1', 'ALTER TABLE t DROP COLUMN b', `${MANY} INSERT INTO t SELECT i FROM n`],
  'a key': ['CREATE TABLE t(a, id INTEGER PRIMARY KEY, b)', "INSERT INTO t VALUES (1, 7, 2), ('x', 9, 'y')", "ALTER TABLE t ADD COLUMN c DEFAULT 'c'", 'ALTER TABLE t DROP COLUMN a', 'ALTER TABLE t DROP COLUMN b', 'INSERT INTO t(c) VALUES (3)', 'ALTER TABLE t DROP COLUMN c', 'ALTER TABLE t DROP COLUMN id'],
  'computed columns': ['CREATE TABLE t(a, v AS (length(b)), b, s AS (b || 1) STORED)', "INSERT INTO t(a, b) VALUES (1, 'two'), (3, 4)", "ALTER TABLE t ADD COLUMN c DEFAULT 'c'", "ALTER TABLE t ADD COLUMN w AS (c || 'w')", 'ALTER TABLE t DROP COLUMN a', "INSERT INTO t(b, c) VALUES (5, 'six')", 'ALTER TABLE t DROP COLUMN w', 'ALTER TABLE t DROP COLUMN v', 'ALTER TABLE t DROP COLUMN s', 'ALTER TABLE t DROP COLUMN b'],
  'computed from what is added': ['CREATE TABLE t(a)', 'INSERT INTO t VALUES (1), (2)', 'ALTER TABLE t ADD COLUMN b DEFAULT 5', 'ALTER TABLE t ADD COLUMN v AS (b * 2)', 'ALTER TABLE t DROP COLUMN a', 'INSERT INTO t VALUES (6)', 'ALTER TABLE t DROP COLUMN b'],
  'without rowid': ['CREATE TABLE t(a, k TEXT, b, j INT, PRIMARY KEY(j, k DESC)) WITHOUT ROWID', "INSERT INTO t VALUES (1, 'x', 2, 5), (3, 'y', 4, 5), (5, 'z', 6, 1)", "ALTER TABLE t ADD COLUMN c DEFAULT 'c'", 'ALTER TABLE t ADD COLUMN d REAL DEFAULT 4.5', 'ALTER TABLE t DROP COLUMN a', "INSERT INTO t(k, j) VALUES ('new', 3)", 'ALTER TABLE t DROP COLUMN b', 'ALTER TABLE t DROP COLUMN c', 'ALTER TABLE t DROP COLUMN d', 'ALTER TABLE t DROP COLUMN k'],
  'without rowid, many': ['CREATE TABLE t(k TEXT PRIMARY KEY, a) WITHOUT ROWID', `${MANY} INSERT INTO t SELECT 'key ' || (i * 7919 % 1009), i FROM n`, "ALTER TABLE t ADD COLUMN b DEFAULT 'a value that takes room'", 'ALTER TABLE t DROP COLUMN a', 'ALTER TABLE t DROP COLUMN b'],
  'indexes': ['CREATE TABLE t(a, b UNIQUE)', "INSERT INTO t VALUES (1, 'x'), (2, 'y')", "ALTER TABLE t ADD COLUMN c DEFAULT 'c'", 'CREATE INDEX i ON t(c, b)', 'CREATE INDEX p ON t(length(c)) WHERE c IS NOT NULL', 'ALTER TABLE t DROP COLUMN a', "INSERT INTO t VALUES ('z', 'zz')", 'ALTER TABLE t DROP COLUMN c', 'DROP INDEX i', 'DROP INDEX p', "UPDATE t SET b = b || '!' WHERE rowid = 1", 'ALTER TABLE t DROP COLUMN c'],
  'what no longer fits': ["CREATE TABLE t(x, y, g AS (x || 'g'))", "INSERT INTO t(x, y) VALUES (1, 2)", 'CREATE INDEX i ON t(g)', 'ALTER TABLE t DROP COLUMN x', 'CREATE INDEX j ON t("x")', 'ALTER TABLE t DROP COLUMN x', 'DROP INDEX i', 'CREATE INDEX a ON t(y) WHERE length(x) > 1', 'ALTER TABLE t DROP COLUMN x', 'ALTER TABLE t DROP COLUMN g', 'ALTER TABLE t DROP COLUMN x', 'DROP INDEX j', 'ALTER TABLE t DROP COLUMN x', 'DROP INDEX a', 'CREATE TRIGGER r AFTER DELETE ON t BEGIN SELECT old.x; END', 'ALTER TABLE t DROP COLUMN x', 'CREATE INDEX i ON t(x, y)', 'ALTER TABLE t DROP COLUMN y'],
  'added, dropped, renamed in turn': ['CREATE TABLE t(a)', 'INSERT INTO t VALUES (1)', 'ALTER TABLE t ADD COLUMN b DEFAULT 2', 'INSERT INTO t VALUES (3, 4)', 'ALTER TABLE t RENAME COLUMN b TO a2', 'ALTER TABLE t DROP COLUMN a', 'INSERT INTO t VALUES (5)', "ALTER TABLE t ADD COLUMN a DEFAULT 'again'", 'ALTER TABLE t RENAME COLUMN a2 TO b', 'ALTER TABLE t DROP COLUMN b', 'INSERT INTO t VALUES (6)', 'ALTER TABLE t ADD COLUMN c', 'ALTER TABLE t DROP COLUMN a', "INSERT INTO t VALUES ('end')", 'ALTER TABLE t RENAME TO u', 'ALTER TABLE u RENAME TO t'],
  'a transaction that is undone': ['CREATE TABLE t(a)', 'INSERT INTO t VALUES (1), (2)', 'ALTER TABLE t ADD COLUMN b DEFAULT 5', 'BEGIN; ALTER TABLE t DROP COLUMN a; INSERT INTO t VALUES (6); ROLLBACK', 'INSERT INTO t VALUES (3, 4)', 'BEGIN; ALTER TABLE t ADD COLUMN c DEFAULT 7; SAVEPOINT s; ALTER TABLE t DROP COLUMN a; ALTER TABLE t DROP COLUMN b; ROLLBACK TO s; ALTER TABLE t DROP COLUMN b; COMMIT', 'BEGIN; ALTER TABLE t DROP COLUMN a; INSERT INTO t VALUES (8); COMMIT'],
  // what else writes a row anew that is shorter than the table
  'UPDATE': ['CREATE TABLE t(a)', 'INSERT INTO t VALUES (1), (2), (3)', "ALTER TABLE t ADD COLUMN b DEFAULT 'b'", 'ALTER TABLE t ADD COLUMN c REAL DEFAULT 5', 'UPDATE t SET a = 9 WHERE a = 1', 'UPDATE t SET c = c + 1 WHERE a = 2', 'UPDATE t SET rowid = 20 WHERE a = 3', 'ALTER TABLE t DROP COLUMN a'],
  'REPLACE and UPSERT': ['CREATE TABLE t(a UNIQUE)', 'INSERT INTO t VALUES (1), (2), (3)', "ALTER TABLE t ADD COLUMN b DEFAULT 'b'", 'ALTER TABLE t ADD COLUMN c', 'REPLACE INTO t(a) VALUES (1)', "INSERT INTO t VALUES (2, 'x', 'y') ON CONFLICT(a) DO UPDATE SET c = b || excluded.b", "INSERT INTO t VALUES (3, 'x', 'y') ON CONFLICT DO NOTHING", 'INSERT OR REPLACE INTO t SELECT a + 1, b, c FROM t'],
  'triggers and foreign keys': ['PRAGMA foreign_keys = 1; CREATE TABLE p(a INTEGER PRIMARY KEY, x)', 'CREATE TABLE t(a REFERENCES p ON DELETE SET NULL ON UPDATE CASCADE)', "INSERT INTO p VALUES (1, 'p'), (2, 'q'); INSERT INTO t VALUES (1), (2), (2)", "ALTER TABLE t ADD COLUMN b DEFAULT 'b'", 'ALTER TABLE p ADD COLUMN y DEFAULT -1', 'CREATE TABLE log(o, n)', 'CREATE TRIGGER g AFTER UPDATE ON t BEGIN INSERT INTO log VALUES (old.b, new.b); END', 'CREATE TRIGGER h BEFORE DELETE ON p BEGIN INSERT INTO log VALUES (old.x, old.y); END', 'DELETE FROM p WHERE a = 1', 'UPDATE p SET a = 7 WHERE a = 2', 'DROP TRIGGER g', 'DELETE FROM t WHERE rowid = 3', 'SELECT * FROM log'],
  'STRICT': ['CREATE TABLE t(a INT) STRICT', 'INSERT INTO t VALUES (1), (2)', "ALTER TABLE t ADD COLUMN b TEXT DEFAULT 'b'", 'ALTER TABLE t ADD COLUMN c REAL DEFAULT 5', "ALTER TABLE t ADD COLUMN d BLOB DEFAULT x'01'", "ALTER TABLE t ADD COLUMN e ANY DEFAULT '05'", 'UPDATE t SET a = 5 WHERE a = 1', 'ALTER TABLE t DROP COLUMN a', "INSERT INTO t(b) VALUES ('new')"],
  'CREATE TABLE AS, CREATE INDEX': ['CREATE TABLE t(a)', 'INSERT INTO t VALUES (1), (2)', "ALTER TABLE t ADD COLUMN b DEFAULT 'b'", 'CREATE TABLE u AS SELECT * FROM t', 'CREATE UNIQUE INDEX i ON t(b, a)', 'REINDEX', 'CREATE INDEX j ON t(a)', 'DELETE FROM t WHERE a = 1'],
};
for (const [name, steps] of Object.entries(cases)) {
  console.log(`-- ${name}`);
  fs.rmSync(file, { force: true });
  const db = new DatabaseSync(file, { enableForeignKeyConstraints: false });
  for (const sql of steps) {
    let r = 'ok';
    try { db.exec(sql); } catch (e) { r = e.message; }
    fs.copyFileSync(file, copy); // as another program sees it
    const c = new DatabaseSync(copy), rows = ask(c, name.includes('many') ? 'SELECT count(*), min(rowid), max(rowid), total(length(quote(t.a))) FROM t'.replaceAll(name.startsWith('without') ? 'rowid' : 'none', 'k').replace('t.a', '1') : 'SELECT * FROM t');
    console.log(`${sql.length > 100 ? `${sql.slice(0, 100)}...` : sql}: ${r}; ${rows}; ${ask(c, 'PRAGMA integrity_check')}; ${sha(/^(indexes|REPLACE and|what no longer|many|long|without)/.test(name) ? records(c, fs.readFileSync(copy)) : fs.readFileSync(file))}`);
    c.close();
  }
  db.close();
}

// what a session keeps of such rows, and a copy that VACUUM and backup() make
for (const [head, rows] of [['CREATE TABLE t(id INTEGER PRIMARY KEY, a)', '(1, 2), (3, 4), (5, 6)'], ['CREATE TABLE t(id PRIMARY KEY, a) WITHOUT ROWID', '(1, 2), (3, 4), (5, 6)']]) {
  const db = new DatabaseSync(':memory:'), z = new DatabaseSync(':memory:');
  db.exec(`${head}; INSERT INTO t VALUES ${rows}; ALTER TABLE t ADD COLUMN b DEFAULT 'b'; ALTER TABLE t ADD COLUMN c REAL DEFAULT 5; ALTER TABLE t ADD COLUMN d DEFAULT word; ALTER TABLE t ADD COLUMN e DEFAULT -7`);
  z.exec(`${head.replace('a)', "a, b, c REAL, d, e)")}; INSERT INTO t SELECT column1, column2, 'b', 5, 'word', -7 FROM (VALUES ${rows})`);
  const s = db.createSession(); db.exec("UPDATE t SET b = 'new' WHERE id = 1; UPDATE t SET a = 9 WHERE id = 3; DELETE FROM t WHERE id = 5");
  const set = s.changeset(); console.log('changeset', Buffer.from(set).toString('hex'), Buffer.from(s.patchset()).toString('hex'), z.applyChangeset(set, { onConflict: () => 0 }), ask(z, 'SELECT * FROM t'));
  db.exec(`VACUUM INTO '${path.join(dir, `v${head.length}.db`)}'`); const v = new DatabaseSync(path.join(dir, `v${head.length}.db`));
  console.log(ask(v, 'SELECT * FROM t'), ask(v, 'PRAGMA integrity_check')); v.exec('ALTER TABLE t DROP COLUMN a'); console.log(ask(v, 'SELECT * FROM t'), ask(v, 'PRAGMA integrity_check')); v.close();
}
// what an old row has for each way to write a default: as a value, in a session, and in the record that DROP COLUMN writes
for (const type of ['REAL', 'TEXT', 'INT', 'NUMERIC', 'BLOB', '']) {
  console.log(`-- ${type}`);
  for (const given of ['5', '1', '0', '-0.0', '1.0', '140737488355327', '140737488355328', '-140737488355328', '-140737488355329', '0x800000000001', '900719925474099', '9007199254740993', '1e3', '1e18', '-1.50', '+1e3', '1_000.5', "'1e3'", "' 7 '", "'x'", "x'35'", 'word', 'true', '9223372036854775807', '-9223372036854775808', '-9223372036854775809', '09223372036854775808', '-09223372036854775808', '000005000000000', "-'5'", "-'x'", "-x'35'", '(-1e3)', '(-(-5))', '(- - -5)', '-NULL', '(-true)', '(CAST(5 AS TEXT))', "(CAST('5x' AS INT))", '(-CAST(1.5 AS TEXT))', '(1 + 1)', '(~5)', '(word)']) {
    fs.rmSync(file, { force: true });
    const db = new DatabaseSync(file); let r;
    try {
      db.exec(`CREATE TABLE t(id INTEGER PRIMARY KEY, a); INSERT INTO t VALUES (1, 2); ALTER TABLE t ADD COLUMN b ${type} DEFAULT ${given}`);
      const s = db.createSession(); r = ask(db, 'SELECT typeof(b), quote(b) FROM t'); db.exec('BEGIN; DELETE FROM t'); r += ` ${Buffer.from(s.changeset()).toString('hex').slice(56)}`; s.close();
      db.exec('ROLLBACK; ALTER TABLE t DROP COLUMN a; INSERT INTO t(id) VALUES (2)'); r += ` ${ask(db, 'SELECT quote(b) FROM t')}`; db.close(); const b = fs.readFileSync(file).subarray(4096); r += ` ${b.toString('hex', b.readUInt16BE(5), 4096)}`;
    } catch (e) { r = e.message; }
    console.log(`${given}: ${r}`);
  }
}
// which error comes first when several things need the column
const needs = ['CREATE INDEX i ON t(x)', 'CREATE INDEX i ON t(y, "x")', 'CREATE INDEX i ON t(y) WHERE x > 1', 'CREATE TRIGGER r AFTER DELETE ON t BEGIN SELECT old.x; END', 'CREATE VIEW v AS SELECT x FROM t', 'CREATE TRIGGER r2 AFTER DELETE ON o BEGIN SELECT x FROM t; END'];
for (const more of ['', ', g AS (length(x))', ', g AS (length(y))', ', CHECK(x > 0)']) for (const a of needs) for (const b of needs) if (a !== b) {
  const db = new DatabaseSync(':memory:'); let r = 'ok'; db.exec(`CREATE TABLE t(x, y${more}); CREATE TABLE o(z); ${a}; ${b.replace(' i ', ' j ')}`);
  try { db.exec('ALTER TABLE t DROP COLUMN x'); } catch (e) { r = e.message; } console.log(`${more} ${a} ${b}: ${r}`);
}
for (const a of [...needs, 'CREATE TABLE more(z CHECK (z > 0))']) for (const b of ['DROP COLUMN x', 'RENAME COLUMN x TO n', 'DROP COLUMN z']) {
  const db = new DatabaseSync(':memory:'); let r = 'ok'; db.exec(`PRAGMA legacy_alter_table = 1; CREATE TABLE t(x, y, z, CHECK(z > 0)); CREATE TABLE o(z); ${a}`);
  try { db.exec(`ALTER TABLE t ${b}`); } catch (e) { r = e.message; } console.log(`legacy, ${a}, ${b}: ${r}; ${db.prepare('SELECT sql FROM sqlite_schema').all().map((o) => o.sql).join('; ')}`);
}
for (const [table, change] of [['t(x, y)', 'RENAME COLUMN x TO y'], ['t(x, y, UNIQUE(x, y))', 'DROP COLUMN x'], ['t(x, y, PRIMARY KEY(y, x))', 'DROP COLUMN x'], ['t(x, y, FOREIGN KEY(x) REFERENCES o)', 'DROP COLUMN x']]) for (const more of ['CREATE INDEX i ON t(y)', 'CREATE INDEX i ON t(x)', 'CREATE VIEW v AS SELECT x FROM t']) {
  const db = new DatabaseSync(':memory:'); let r = 'ok'; db.exec(`CREATE TABLE ${table}; CREATE TABLE o(z); ${more}`);
  try { db.exec(`ALTER TABLE t ${change}`); } catch (e) { r = e.message; } console.log(`${table}, ${more}, ${change}: ${r}`);
}
{ const db = new DatabaseSync(':memory:'); console.log(ask(db, 'SELECT typeof(-9223372036854775809), typeof(-9223372036854775808), typeof(-09223372036854775808), typeof(- 9223372036854775808), typeof(9223372036854775808), typeof(-(9223372036854775808))')); }
fs.rmSync(dir, { recursive: true });
