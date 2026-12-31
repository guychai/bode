// DISTINCT and f(DISTINCT x) in the order of an index that ANALYZE knows to have long runs of the same: from each value a search for the next one, and no row that counts is left out.
const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(':memory:');
db.exec(`CREATE TABLE t(id INTEGER PRIMARY KEY, x INT, y INT, z); CREATE INDEX tx ON t(x, y); CREATE TABLE o(k INT); INSERT INTO o VALUES(1),(2),(3);
CREATE TABLE wr(a INT, b INT, c INT, PRIMARY KEY(a, b DESC, c)) WITHOUT ROWID;
BEGIN; WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n LIMIT 4000) INSERT INTO t SELECT i, nullif(i % 8, 3), nullif(i * 7 % 50, 5), i % 3 FROM n; INSERT INTO wr SELECT x, y, id FROM t WHERE x IS NOT NULL AND y IS NOT NULL; COMMIT; ANALYZE`);
for (const q of ['SELECT DISTINCT x FROM t', 'SELECT DISTINCT x FROM t ORDER BY x DESC', 'SELECT DISTINCT x FROM t WHERE y > 40', 'SELECT DISTINCT x FROM t WHERE z = 2', 'SELECT DISTINCT x, y FROM t WHERE x < 2', 'SELECT DISTINCT y, x FROM t WHERE x < 2', 'SELECT DISTINCT x, 5 FROM t LIMIT 2 OFFSET 3', 'SELECT DISTINCT y FROM t WHERE x = 4', 'SELECT DISTINCT x FROM t WHERE x > 2 AND x < 6',
  'SELECT DISTINCT k, x FROM o, t', 'SELECT DISTINCT x, k FROM o CROSS JOIN t WHERE t.x > o.k', 'SELECT count(DISTINCT x) FROM t', 'SELECT count(DISTINCT x), id FROM t', 'SELECT count(DISTINCT x), y FROM t', 'SELECT count(DISTINCT x) FROM t WHERE y = 11', 'SELECT k, (SELECT count(DISTINCT x) FROM t WHERE x > k) FROM o', 'SELECT x, count(DISTINCT y) FROM t GROUP BY x',
  'SELECT DISTINCT a FROM wr', 'SELECT DISTINCT a, b FROM wr WHERE a > 5', 'SELECT DISTINCT a FROM wr ORDER BY a DESC', 'SELECT DISTINCT x FROM t WHERE x IN (1, 5, 6)', 'SELECT DISTINCT y FROM t WHERE x IN (1, 5)', 'SELECT DISTINCT x FROM t LEFT JOIN o ON k = x', 'SELECT DISTINCT x + 0 FROM t', 'SELECT group_concat(DISTINCT x) FROM t', 'SELECT group_concat(DISTINCT x) FROM t WHERE z = 1',
  'SELECT DISTINCT x FROM t ORDER BY x NULLS LAST', 'SELECT DISTINCT x FROM t ORDER BY x DESC NULLS FIRST', 'SELECT count(*) FROM (SELECT DISTINCT x FROM t)', 'SELECT DISTINCT x FROM t WHERE EXISTS (SELECT 1 FROM o WHERE k = t.y)', 'SELECT DISTINCT x FROM t UNION ALL SELECT DISTINCT a FROM wr']) {
  const rows = db.prepare(q).all().map((r) => Object.values(r).join());
  console.log(q, '|', rows.length, rows.slice(0, 40).join(' '));
}
// (SQLite 3.54 and 3.55 give NULL for the first of these: they go on to the next x after the first row, whether that counted or not)
console.log('sum(DISTINCT x) FILTER', db.prepare('SELECT sum(DISTINCT x) FILTER (WHERE y = 11) AS n FROM t').get().n === (process.versions.bode || !/^3\.5[45]/.test(process.versions.sqlite) ? 13 : null));
