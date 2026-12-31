// Full-text tables with numbers at the ends of what 64 bits hold, from a program or from a damaged file: SQLite's answers or its errors, never the end of the process.
'use strict';
const { DatabaseSync } = require('node:sqlite');
const run = (db, sql) => {
  const out = [];
  try { for (const row of db.prepare(sql).iterate()) out.push(Object.values(row).map((v) => (v instanceof Uint8Array ? Buffer.from(v).toString('hex') : v)).join('|')); } catch (e) { out.push(`! ${e.errcode} ${e.message}`); }
  return out.join(' ; ').slice(0, 300);
};
const each = (setup, changes, queries) => {
  for (const change of changes) {
    const db = new DatabaseSync(':memory:', { defensive: false });
    db.exec(setup);
    console.log(change, '=>', [run(db, change), ...queries.map((q) => run(db, q))].join(' || '));
    db.close();
  }
};
const MAX = '9223372036854775807', MIN = '-9223372036854775808';
const rows = "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n LIMIT 60) INSERT INTO t(rowid, a, b) SELECT i, 'word' || i || ' all', 'x' || (i % 7) FROM n";

console.log('-- languages have 32 bits');
{
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE VIRTUAL TABLE t USING fts4(a, languageid='l'); CREATE VIRTUAL TABLE x USING fts4aux(t)");
  for (const l of [1, 2147483647, 4294967297, 2147483648, -1, MAX, MIN, '4611686018427387904', '1e300', "'7x'"]) {
    console.log(l, '=>', [run(db, `INSERT INTO t(a, l) VALUES('one two', ${l})`), run(db, `SELECT docid, l FROM t WHERE t MATCH 'one' AND l = ${l}`), run(db, `SELECT count(*) FROM x WHERE languageid = ${l}`)].join(' || '));
  }
  console.log(run(db, "INSERT INTO t(t) VALUES('integrity-check')"), run(db, "INSERT INTO t(t) VALUES('optimize')"), run(db, 'SELECT docid, l FROM t'), run(db, 'SELECT level FROM t_segdir'));
  db.close();
}
console.log('-- FTS4');
each(`CREATE VIRTUAL TABLE t USING fts4(a, b); ${rows}; INSERT INTO t(rowid, a) VALUES(100, 'all one')`, [
  // sums of all rows, blocks, levels
  "UPDATE t_stat SET value = x'ffffffffffffffff7fffffffffffffffff7fffffffffffffffff7fffffffffffffffff7f' WHERE id = 0",
  "UPDATE t_stat SET value = x'80808080808080808001808080808080808080018080808080808080800180808080808080808001' WHERE id = 0",
  `INSERT INTO t_segments VALUES(${MAX}, x'00')`,
  `UPDATE t_segdir SET level = ${MAX} WHERE idx = 0`,
  `UPDATE t_segdir SET level = ${MIN}, idx = idx + 5`,
  `UPDATE t_segdir SET end_block = '${MAX} ${MAX}'`,
], ["INSERT INTO t(a, b) VALUES('all new', 'one')", "DELETE FROM t WHERE docid = 7", "SELECT count(*) FROM t WHERE t MATCH 'word1'"]);
each(`CREATE VIRTUAL TABLE t USING fts4(a, b); ${rows}`, [
  // a term whose place is in the last of all columns
  "UPDATE t_segdir SET root = x'0003616c6c120101ffffffff07ffffffff07ffffffff0700'",
], ["SELECT docid FROM t WHERE t MATCH '\"all all\"'", "SELECT docid FROM t WHERE t MATCH 'all NEAR/2 all'"]);
// segments without any terms are not merged again and again
each(`CREATE VIRTUAL TABLE t USING fts4(a, b); ${rows}; INSERT INTO t(rowid, a) VALUES(100, 'all one')`, ["UPDATE t_segdir SET start_block = 0, root = x''"], ["INSERT INTO t(t) VALUES('merge=2000000000,2')"]);

console.log('-- FTS5');
each(`CREATE VIRTUAL TABLE t USING fts5(a, b); ${rows}`, [
  "UPDATE t_data SET block = x'ffffffffffffffffff0101' WHERE id = 1",
  "UPDATE t_data SET block = x'7fffffffffffffffff' WHERE id = 1",
  "UPDATE t_docsize SET sz = x'ffffffffffffffffff01'",
], ["SELECT rowid FROM t WHERE t MATCH 'word1'", "INSERT INTO t(a, b) VALUES('all new', 'one')", "DELETE FROM t WHERE rowid = 7"]);
{
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE VIRTUAL TABLE t USING fts5(a, b); ${rows}`);
  for (const n of [MAX, MIN, 2147483647, -2147483648, 4294967298, 2, 0]) console.log(n, '=>', run(db, `SELECT snippet(t, 0, '[', ']', '..', ${n}) FROM t WHERE t MATCH 'word3'`), run(db, `SELECT snippet(t, ${n}, '[', ']', '..', 5) FROM t WHERE t MATCH 'word3'`));
  console.log(run(db, `SELECT rowid FROM t WHERE t MATCH 'NEAR(word3 all, ${MAX})'`));
  for (const id of [MAX, MIN]) console.log(run(db, `INSERT INTO t(rowid, a) VALUES(${id}, 'end')`), run(db, "SELECT CAST(rowid AS TEXT) FROM t WHERE t MATCH 'end' ORDER BY rowid DESC"));
  console.log(run(db, "INSERT INTO t(t) VALUES('integrity-check')"));
  db.close();
}
console.log('-- polygons');
{
  const db = new DatabaseSync(':memory:');
  for (const q of [`geopoly_json(geopoly_regular(1, 1, 5, ${MAX})) = geopoly_json(geopoly_regular(1, 1, 5, 1000))`, `geopoly_regular(1, 1, 5, ${MIN})`, "hex(geopoly_blob('[[-0,0],[1,-0.0],[1,1],[-0,0]]'))"]) console.log(q, run(db, `SELECT ${q}`));
  db.close();
}
