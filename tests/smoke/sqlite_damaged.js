// Databases with bytes that are wrong: what is found is reported in the words and the order of SQLite, rows before the damage are still given, and an index can be made anew.
const { DatabaseSync, backup } = require('node:sqlite');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

const SIZE = 512;
const make = (sql) => { const db = new DatabaseSync(':memory:'); db.exec(sql); const image = Buffer.from(db.serialize()); db.close(); return image; };
const rows = (db, sql) => {
  const out = [];
  try { for (const row of db.prepare(sql).iterate()) out.push(Object.values(row).map((v) => (v instanceof Uint8Array ? Buffer.from(v).toString('hex') : v)).join('|')); } catch (e) { out.push(`! ${e.errcode} ${e.message}`); }
  return out.join(' ; ').replaceAll('*** in database main ***', '***').replaceAll('\n', ' / ');
};
const open = (image) => { const db = new DatabaseSync(':memory:'); db.deserialize(image); return db; };
function show(name, image, changes, statements = ['PRAGMA integrity_check', 'PRAGMA quick_check']) {
  const copy = Buffer.from(image);
  for (const [at, ...bytes] of changes) copy.set(bytes, at);
  let db;
  try { db = open(copy); } catch (e) { console.log(name, '=> open', e.message); return; }
  console.log(name, '=>', statements.map((sql) => rows(db, sql)).join(' || '));
  db.close();
}
const page = (no) => (no - 1) * SIZE;
const cell = (image, no, k) => page(no) + image.readUInt16BE(page(no) + 8 + 2 * k);

const TABLES = "CREATE TABLE a(x, y); CREATE INDEX i ON a(x); INSERT INTO a VALUES('abc', 1), ('de', 2.5), (NULL, zeroblob(3))";
const plain = make(`PRAGMA page_size=${SIZE}; ${TABLES}`);
console.log('-- the header of a record');
for (const [name, no, skip] of [['table', 2, 2], ['index', 3, 1]]) {
  const at = cell(plain, no, 0);
  for (const v of [0, 1, 2, 3, 5, 8, 20, 127]) show(`${name}, header of ${v}`, plain, [[at + skip, v]]);
  for (const v of [2, 3, 4, 5, 6]) show(`${name}, length ${v}`, plain, [[at, v]]);
}
show('rows before the damage', plain, [[cell(plain, 2, 2) + 2, 5]], ['SELECT rowid, y FROM a', 'SELECT rowid FROM a', 'SELECT count(*) FROM a', 'SELECT * FROM a WHERE rowid = 2']);
show('the third column is past the end', plain, [[cell(plain, 2, 0) + 4, 6]], ['SELECT x FROM a', 'SELECT y FROM a', 'SELECT typeof(y) FROM a']);

console.log('-- pages');
for (const no of [2, 3]) {
  show(`page ${no}: no such kind`, plain, [[page(no), 0]]);
  show(`page ${no}: free block outside`, plain, [[page(no) + 1, 5]]);
  show(`page ${no}: fragments`, plain, [[page(no) + 7, 3]]);
  show(`page ${no}: too many`, plain, [[page(no) + 7, 255]]);
  show(`page ${no}: fewer cells`, plain, [[page(no) + 4, 2]]);
  show(`page ${no}: two cells in one place`, plain, [[page(no) + 8, ...plain.subarray(page(no) + 10, page(no) + 12)]]);
}
show('page 3: cell outside', plain, [[page(3) + 8, 0x7f]], ['PRAGMA quick_check']);
show('an index that is damaged', plain, [[page(3) + 8, 0x7f]], ['REINDEX i', 'PRAGMA integrity_check', 'SELECT x FROM a INDEXED BY i']);
show('a table that is damaged', plain, [[page(2) + 8, 0x7f]], ['DELETE FROM a', 'PRAGMA integrity_check', 'SELECT count(*) FROM a']);

const deep = make(`PRAGMA page_size=${SIZE}; CREATE TABLE t(a INTEGER PRIMARY KEY, b, c); CREATE UNIQUE INDEX u ON t(b); CREATE TABLE w(k TEXT COLLATE NOCASE, v, PRIMARY KEY(k, v)) WITHOUT ROWID; CREATE INDEX wv ON w(v);
  WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n LIMIT 90) INSERT INTO t SELECT i, 'name' || i, CASE WHEN i % 30 = 0 THEN zeroblob(1500) END FROM n; INSERT INTO w SELECT b, a FROM t; DELETE FROM t WHERE a BETWEEN 40 AND 60`);
const inner = [...Array(deep.length / SIZE)].map((_, k) => k + 1).filter((no) => [2, 5].includes(deep[page(no) + (no === 1 ? 100 : 0)]));
console.log('-- trees', deep.length / SIZE, inner.join());
for (const no of inner) {
  show(`page ${no}: right child is page 1`, deep, [[page(no) + 8, 0, 0, 0, 1]]);
  show(`page ${no}: right child is itself`, deep, [[page(no) + 8, 0, 0, 0, no]], ['PRAGMA quick_check', 'SELECT count(*) FROM t', 'SELECT count(*) FROM w']);
  show(`page ${no}: no right child`, deep, [[page(no) + 8, 0, 0, 9, 9]], ['PRAGMA integrity_check(3)']);
}
show('free list: too long', deep, [[36, 0, 0, 0, 99]]);
show('free list: a page in use', deep, [[32, 0, 0, 0, 2]], ['PRAGMA integrity_check(4)']);
show('order of rows', deep, [[page(2) + 7, 9]], ['PRAGMA integrity_check(1)', 'PRAGMA integrity_check(0)', 'PRAGMA integrity_check(w)', 'PRAGMA integrity_check(sqlite_schema)', 'PRAGMA integrity_check(none)']);

console.log('-- pages that know their parents');
const moving = make(`PRAGMA page_size=${SIZE}; PRAGMA auto_vacuum=1; ${TABLES}; INSERT INTO a VALUES (zeroblob(2000), 1)`);
for (const [at, ...bytes] of [[52, 0, 0, 0, 9], [52, 0, 0, 0, 0], [page(2), 9], [page(2) + 1, 1], [page(2) + 4, 7], [page(2) + 5, 2], [page(2) + 10, 5], [page(2) + 15, 0, 0]]) show(`${at}: ${bytes}`, moving, [[at, ...bytes]]);
show('no such pages in a plain file', plain, [[52, 0, 0, 0, 3]]);
show('incremental without them', plain, [[64, 0, 0, 0, 1]]);

console.log('-- a view before the tables: not all is looked at');
const view = make(`PRAGMA page_size=${SIZE}; ${TABLES}; CREATE TABLE gone(x); INSERT INTO gone VALUES(1); DROP TABLE gone; CREATE VIEW v AS SELECT 1`);
show('free list', view, [[36, 0, 0, 0, 7]]);

console.log('-- header');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-damaged-')), file = path.join(dir, 'a.db');
for (const [at, ...bytes] of [[0, 0], [16, 3], [18, 3], [19, 3], [18, 0, 0], [21, 65], [47, 5], [47, 0], [44, 1], [59, 6], [59, 7], [28, 0, 0, 0, 0], [28, 0, 0, 0, 99], [96, 0, 0, 0, 1], [100, 0]]) {
  const copy = Buffer.from(plain);
  copy.set(bytes, at);
  fs.writeFileSync(file, copy);
  const out = [], step = (f) => { try { out.push(JSON.stringify(f())); } catch (e) { out.push(`! ${e.errcode ?? ''} ${e.message}`); } };
  const db = new DatabaseSync(file);
  step(() => db.prepare('SELECT count(*) n FROM a').get().n);
  step(() => db.exec('INSERT INTO a VALUES (4, 4)'));
  step(() => db.exec('BEGIN IMMEDIATE; COMMIT'));
  step(() => db.prepare('PRAGMA user_version').get().user_version);
  step(() => db.prepare('PRAGMA integrity_check').get().integrity_check);
  db.close();
  console.log(`${at}: ${bytes} =>`, out.join(' || ').replaceAll('\n', ' / '));
}
fs.rmSync(file);

console.log('-- VACUUM leaves a database with a log as one');
{
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode=WAL; ${TABLES}; DELETE FROM a WHERE y = 1; VACUUM`);
  console.log(rows(db, 'PRAGMA journal_mode'), Buffer.from(db.serialize()).subarray(18, 20).toString('hex'));
  db.close();
  const again = new DatabaseSync(file);
  console.log(rows(again, 'PRAGMA journal_mode'), fs.readFileSync(file).subarray(18, 20).toString('hex'), rows(again, 'PRAGMA integrity_check'));
  again.close();
}
console.log('-- a page without cells, whose rows are lost');
{
  const image = make("PRAGMA page_size = 512; CREATE TABLE t(a, b); CREATE INDEX i ON t(b); WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n LIMIT 90) INSERT INTO t SELECT i, printf('%.40c', 'x') || i FROM n");
  for (const name of ['t', 'i']) {
    const db = open(image);
    const leaf = db.prepare("SELECT pageno FROM dbstat WHERE name = ? AND pagetype = 'leaf' ORDER BY path LIMIT 1 OFFSET 2").get(name).pageno;
    db.close();
    show(`${name} without a page`, image, [[page(leaf) + 3, 0, 0]], ['SELECT count(*) FROM t', 'SELECT count(a) FROM t', 'SELECT max(b), count(b) FROM t WHERE b > \'x\'', 'REINDEX', 'ANALYZE']);
  }
}

console.log('-- an index whose root is a table, a list of free pages without its first');
{
  const image = make("PRAGMA page_size = 512; CREATE TABLE t(a, b); CREATE INDEX i ON t(a); CREATE TABLE u(c); WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n LIMIT 60) INSERT INTO t SELECT i, printf('%.40c', 'x') FROM n; INSERT INTO u SELECT b FROM t; DROP TABLE u");
  show('kind of the root of i', image, [[page(3), image[page(3)] === 10 ? 13 : 5]], ['SELECT count(*) FROM t', 'SELECT count(a) FROM t', 'PRAGMA integrity_check(3)']);
  for (const first of [0, 1, 200]) show(`first free page ${first}`, image, [[32, 0, 0, 0, first]], ['DELETE FROM t', 'CREATE TABLE x(y)', 'PRAGMA integrity_check(3)']);
}

console.log('-- the check gives a damaged head as a row, and throws where nothing can be read');
{
  const image = make("PRAGMA page_size = 512; CREATE TABLE t(a, b); INSERT INTO t VALUES (1, 'one'), (2, 'two'), (3, 'three')");
  const at = cell(image, 2, 0);
  for (const bytes of [[0x20], [0x7f], [0x81, 0x7f], [0x83, 0x7f], [6, 1, 0x7f], [6, 1, 9], [6, 1, 0], [0], [6, 1, 3, 0x20]]) show(bytes.join(' '), image, [[at, ...bytes]], ['PRAGMA integrity_check', 'PRAGMA integrity_check(1)', 'SELECT * FROM t', 'SELECT a FROM t']);
}

console.log('-- schemas that name something twice, or what is not there');
{
  const again = (name) => `INSERT INTO sqlite_schema SELECT type, name, tbl_name, rootpage, sql FROM sqlite_schema WHERE name = '${name}'`;
  for (const change of [again('i'), again('t'), again('v'), again('g'), again('f'), again('sqlite_autoindex_t_1'),
    "INSERT INTO sqlite_schema VALUES ('table', 't', 't', 5, 'CREATE TABLE \"t\"(z)')", "INSERT INTO sqlite_schema VALUES ('table', 'i', 'i', 5, 'CREATE TABLE i(z)')",
    "INSERT INTO sqlite_schema VALUES ('trigger', 'h', 'nn', 0, 'CREATE TRIGGER h AFTER INSERT ON nn BEGIN SELECT 1; END')", "INSERT INTO sqlite_schema VALUES ('index', 'j', 'nn', 5, 'CREATE INDEX j ON nn(a)')",
    "UPDATE sqlite_schema SET name = 'x' WHERE name = 'i'", "UPDATE sqlite_schema SET tbl_name = 'x' WHERE name = 'i'", "UPDATE sqlite_schema SET type = 'zzz' WHERE name = 'i'",
    "UPDATE sqlite_schema SET rootpage = (SELECT rootpage FROM sqlite_schema WHERE name = 'i') WHERE name = 'sqlite_autoindex_t_1'", "UPDATE sqlite_schema SET name = 'I', tbl_name = 'T' WHERE name = 'i'"]) {
    const db = new DatabaseSync(':memory:', { defensive: false });
    db.exec('CREATE TABLE t(a UNIQUE, b); CREATE INDEX i ON t(b); CREATE VIEW v AS SELECT 1; CREATE TRIGGER g AFTER INSERT ON t BEGIN SELECT 1; END; CREATE VIRTUAL TABLE f USING fts5(x); INSERT INTO t VALUES (1, 2); PRAGMA writable_schema = 1');
    db.exec(change);
    const image = Buffer.from(db.serialize());
    db.close();
    show(change.slice(0, 70), image, [], ['SELECT count(*) FROM t', 'INSERT INTO t VALUES (3, 4) RETURNING a', 'PRAGMA integrity_check']);
  }
}

// a copy of what cannot be read any more is a copy all the same
(async () => {
  const file = path.join(dir, 'lost'), copy = path.join(dir, 'saved');
  const image = make('CREATE TABLE t(a); INSERT INTO t VALUES (1), (2)');
  image[100] = 7;
  fs.writeFileSync(file, image);
  const db = new DatabaseSync(file);
  console.log(rows(db, 'SELECT * FROM t'), await backup(db, copy), fs.readFileSync(copy).subarray(100).equals(image.subarray(100)));
  db.close();
  fs.rmSync(dir, { recursive: true });
})();
