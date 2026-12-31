// Tables of modules whose own tables hold what does not belong there: full-text indexes, R-trees, JSON in bytes. No crash, no endless loop, and the words of SQLite.
const { DatabaseSync } = require('node:sqlite');

const run = (db, sql) => {
  const out = [];
  try { for (const row of db.prepare(sql).iterate()) out.push(Object.values(row).map((v) => (v instanceof Uint8Array ? Buffer.from(v).toString('hex') : v)).join('|')); } catch (e) { out.push(`! ${e.errcode} ${e.message}`); }
  return out.join(' ; ').replaceAll('\n', ' / ').slice(0, 300);
};
const each = (setup, changes, queries) => {
  for (const change of changes) {
    const db = new DatabaseSync(':memory:', { defensive: false });
    db.exec(setup);
    console.log(change, '=>', [run(db, change), ...queries.map((q) => run(db, q))].join(' || '));
    db.close();
  }
};

console.log('-- FTS5');
const words = "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n LIMIT 300) INSERT INTO f SELECT 'word' || i || ' all', 'x' || (i % 7) FROM n";
each(`CREATE VIRTUAL TABLE f USING fts5(a, b); INSERT INTO f(f, rank) VALUES('pgsz', 100); ${words}; INSERT INTO f(f) VALUES('optimize')`, [
  'SELECT count(*) FROM f_idx',
  'DELETE FROM f_idx WHERE rowid IN (SELECT rowid FROM f_idx LIMIT 2)',
  "UPDATE f_idx SET term = x'30' || x'7a7a'",
  "INSERT INTO f_idx VALUES (99, x'3061', 4)",
  'DELETE FROM f_data WHERE id = 1',
  'DELETE FROM f_data WHERE id = 10',
  "UPDATE f_data SET block = x'' WHERE id = 1",
  "UPDATE f_data SET block = x'0000000001' WHERE id = 10",
  // a total of segments that is not that of the levels, a level behind the end, a merge without a level for its result
  "UPDATE f_data SET block = x'000000000100000000' WHERE id = 10",
  "UPDATE f_data SET block = x'000000000101000000' WHERE id = 10",
  "UPDATE f_data SET block = x'00000000020000' WHERE id = 10",
  "UPDATE f_data SET block = x'000000000201000101010101000000' WHERE id = 10",
  "UPDATE f_data SET block = x'ffffffff00ff' WHERE id > 10",
  'UPDATE f_data SET block = zeroblob(100) WHERE id > 10',
  "INSERT INTO f(f) VALUES('rebuild')",
  "UPDATE f_config SET v = 99 WHERE k = 'version'",
  "UPDATE f_config SET v = 'x' WHERE k = 'version'",
  'DELETE FROM f_docsize WHERE id = 5',
  'UPDATE f_content SET c0 = 1 WHERE id = 5',
  'DELETE FROM f_content WHERE id = 5',
], ["SELECT count(*) FROM f WHERE f MATCH 'all'", "SELECT rowid FROM f WHERE f MATCH 'word5'", "INSERT INTO f(f) VALUES('integrity-check')", 'PRAGMA integrity_check']);

console.log('-- FTS5: made anew');
for (const block of ["x''", "x'0000000001'", 'zeroblob(40)', "x'ffffffffffffffffffff'", 'NULL']) for (const id of [1, 10]) {
  const db = new DatabaseSync(':memory:', { defensive: false });
  db.exec("CREATE VIRTUAL TABLE f USING fts5(a); INSERT INTO f VALUES ('a b'), ('b c')");
  console.log(id, block, '=>', [`UPDATE f_data SET block = ${block} WHERE id = ${id}`, "INSERT INTO f(f) VALUES('rebuild')", "SELECT rowid FROM f WHERE f MATCH 'b'", 'PRAGMA integrity_check'].map((q) => run(db, q)).join(' || '));
  db.close();
}

console.log('-- R-tree');
each('CREATE VIRTUAL TABLE r USING rtree(id, a, b); WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n LIMIT 200) INSERT INTO r SELECT i, i, i + 2 FROM n', [
  'SELECT count(*) FROM r_node',
  "UPDATE r_node SET data = x'0001' || substr(data, 3) WHERE nodeno = 3",
  "UPDATE r_node SET data = x'0063' || substr(data, 3) WHERE nodeno = 1",
  'UPDATE r_node SET data = zeroblob(10) WHERE nodeno = 2',
  "UPDATE r_node SET data = 'text' WHERE nodeno = 2",
  'DELETE FROM r_node WHERE nodeno = 2',
  'DELETE FROM r_rowid WHERE rowid = 7',
  'UPDATE r_parent SET parentnode = nodeno',
  'DELETE FROM r_parent',
], ['SELECT count(*) FROM r WHERE a > 50', 'SELECT count(*) FROM r', "SELECT substr(rtreecheck('r'), 1, 200)", 'DELETE FROM r WHERE id = 7']);
// the first child of the root is the root
each('CREATE VIRTUAL TABLE r USING rtree(id, a, b); WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n LIMIT 200) INSERT INTO r SELECT i, i, i + 2 FROM n',
  ["UPDATE r_node SET data = CAST(substr(data, 1, 4) || x'0000000000000001' || substr(data, 13) AS BLOB) WHERE nodeno = 1"], ["SELECT substr(rtreecheck('r'), 1, 200)"]);

console.log('-- JSON in bytes');
{
  const db = new DatabaseSync(':memory:', { defensive: false });
  for (const hex of ['675C75303034', '685C753030344A', '675C7530303441', '875C75303034475C', '795C7830415C783047', '895C7A', '495C7841', '37414243', '3841220A', 'CB', 'BC61', '2B1301', '2B13', '4331', '53302E', '5331652B', '04', '1F', 'FF00', '0C', '6C177813', '7C2761135C31', '00', '10', '01'])
    console.log(hex, '=>', [`SELECT json_valid(x'${hex}', 4), json_valid(x'${hex}', 8)`, `SELECT json(x'${hex}')`, `SELECT x'${hex}' ->> '$'`, `SELECT json_type(x'${hex}'), json_error_position(x'${hex}')`, `SELECT hex(jsonb(x'${hex}'))`].map((q) => run(db, q)).join(' || '));
  db.close();
}

console.log('-- content whose rowids go back, or that has none');
{
  // the leaves of the content change places: who looks for the next larger rowid after some rows goes round in circles
  const many = (n) => `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n LIMIT ${n}) INSERT INTO f SELECT 'word' || i || ' all' || printf('%.30c', '.') FROM n`;
  for (const [kind, ids] of [['fts5', 'rowid'], ['fts4', 'docid']]) for (const n of [60, 900]) {
    const made = new DatabaseSync(':memory:', { defensive: false });
    made.exec(`PRAGMA page_size = 512; CREATE VIRTUAL TABLE f USING ${kind}(a); ${many(n)}`);
    const leaves = made.prepare("SELECT pageno FROM dbstat WHERE name = 'f_content' AND pagetype = 'leaf' ORDER BY path").all().map((r) => (r.pageno - 1) * 512);
    const image = Buffer.from(made.serialize()), copy = Buffer.from(image);
    made.close();
    leaves.forEach((at, i) => image.copy(copy, at, leaves[(i * 7 + 3) % leaves.length], leaves[(i * 7 + 3) % leaves.length] + 512));
    const db = new DatabaseSync(':memory:', { defensive: false });
    db.deserialize(copy);
    for (const sql of ['SELECT count(*), sum(rowid) FROM f', `SELECT ${ids} FROM f`, `SELECT ${ids} FROM f ORDER BY ${ids} DESC`, "INSERT INTO f(f) VALUES('rebuild')", "SELECT count(*) FROM f WHERE f MATCH 'all'"]) console.log(kind, n, sql, '=>', run(db, sql));
    db.close();
  }
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE TABLE t(name, a); INSERT INTO t VALUES ('abc', 'one two'), ('abd', 'two three'), (2.5, 'four'), (NULL, 'five'), (7, 'six'), (7, 'seven'); CREATE VIEW v AS SELECT name, a FROM t; CREATE VIEW w AS SELECT name rowid, a FROM t; CREATE TABLE u(rowid, a); INSERT INTO u SELECT * FROM t");
  for (const made of ["fts5(a, content='t', content_rowid='name')", "fts5(a, content='v', content_rowid='name')", "fts5(a, content='u')", "fts4(a, content='w')", "fts4(a, content='u')"]) {
    db.exec(`CREATE VIRTUAL TABLE f USING ${made}`);
    console.log(made, '=>', ["INSERT INTO f(f) VALUES('rebuild')", 'SELECT rowid, a FROM f', 'SELECT rowid, a FROM f ORDER BY rowid DESC', 'SELECT rowid FROM f WHERE rowid > 0', "SELECT rowid FROM f WHERE f MATCH 'two'"].map((sql) => run(db, sql)).join(' || '));
    db.exec('DROP TABLE f');
  }
  db.close();
}
