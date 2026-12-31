// count(*) over a range of an index: entries on one page and on many, long ones, in both orders, with NULL, of several columns, in subqueries, and with and without an index.
const { DatabaseSync } = require('node:sqlite');
for (const size of [512, 4096]) {
  const d = new DatabaseSync(':memory:'), one = (sql, ...a) => Object.values(d.prepare(sql).get(...a)).join();
  d.exec(`PRAGMA page_size=${size}; CREATE TABLE t(id INTEGER PRIMARY KEY, a, b, c); CREATE INDEX i ON t(a, b); CREATE INDEX j ON t(c DESC, a);
    WITH n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 3000) INSERT INTO t SELECT i, i * i % 7, CASE WHEN i % 5 THEN i % 40 END, CASE i % 6 WHEN 0 THEN NULL WHEN 1 THEN 'x' WHEN 2 THEN i / 10 WHEN 3 THEN i / 7.0 WHEN 4 THEN printf('%.*c', i % 900, 'y') ELSE CAST(i % 3 AS BLOB) END FROM n;
    CREATE TABLE w(k, n, PRIMARY KEY(k, n)) WITHOUT ROWID; INSERT INTO w SELECT a, id FROM t; CREATE TABLE p(a); INSERT INTO p VALUES (0), (1), (2), (3), (NULL), ('1'), (4), (99)`);
  const compare = (where, ...args) => { const x = one(`SELECT count(*) FROM t WHERE ${where}`, ...args), y = one(`SELECT count(*) FROM t NOT INDEXED WHERE ${where}`, ...args); console.log(size, where, args.join(), x, x === y); };
  for (let round = 0; round < 3; round++) {
    for (const a of [0, 1, 2, 3, 4, 7, null, '1', 1.5]) for (const w of ['a = ?', 'a > ?', 'a < ?', 'a >= ?', 'a <= ?', 'a IS ?']) compare(w, a);
    for (const w of ['a = 1 AND b = 9', 'a = 1 AND b > 9', 'a = 1 AND b < 9', 'a = 2 AND b IS NULL', 'a = 2 AND b BETWEEN 3 AND 17', 'a IN (0, 2, 5) AND b >= 30', "c = 'x'", 'c > 100', 'c < 100', "c >= 'x'", "c < 'x' AND c > 5", "c > 'yyyy'", 'c IS NULL', 'c IS NOT NULL', "c >= x'30'", "c = 'x' AND a = 1", "c = 'x' AND a < 4", "a = 1 OR c = 'x'"]) compare(w);
    console.log(one('SELECT group_concat(n) FROM (SELECT (SELECT count(*) FROM t WHERE a = p.a) AS n FROM p)'), one('SELECT group_concat(n) FROM (SELECT (SELECT count(*) FROM t WHERE a = p.a AND b > 20) AS n FROM p)'), one('SELECT count(*) FROM p JOIN t ON t.a = p.a'),
      one('SELECT count(*) FROM w WHERE k = 1'), one('SELECT count(*) FROM w WHERE k = 1 AND n > 500'), one('SELECT count(*), max(k) FROM w WHERE k < 3'), one('SELECT count(*) FROM w WHERE k = 1 AND n % 2'), one('SELECT count(b) FROM t WHERE a = 1'), one('SELECT count(*) FILTER (WHERE b > 3) FROM t WHERE a = 1'),
      d.prepare('SELECT a, count(*) AS n FROM t WHERE a > 1 GROUP BY a').all().map((r) => r.a + ':' + r.n).join(), one('SELECT count(*) FROM (SELECT 1 FROM t WHERE a = 1 LIMIT 77)'));
    if (round === 0) d.exec('DELETE FROM t WHERE id % 3 = 0; DELETE FROM w WHERE n % 4 = 0'); else d.exec('UPDATE t SET a = 1 WHERE id < 900; UPDATE w SET k = 1 WHERE n < 700');
  }
  d.close();
}
// within a transaction that goes back
const d = new DatabaseSync(':memory:'); d.exec('CREATE TABLE t(a); CREATE INDEX i ON t(a); INSERT INTO t VALUES (1), (1), (2)'); const n = d.prepare('SELECT count(*) AS n FROM t WHERE a = 1');
d.exec('BEGIN'); for (let i = 0; i < 500; i++) d.exec('INSERT INTO t VALUES (1)'); console.log(n.get().n); d.exec('DELETE FROM t WHERE rowid % 2'); console.log(n.get().n); d.exec('ROLLBACK'); console.log(n.get().n);
