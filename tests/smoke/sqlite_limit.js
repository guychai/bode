// ORDER BY with LIMIT keeps only the first rows: which these are, in which order equal ones come, and for which rows functions in the result are called.
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(':memory:'); let calls = [];
db.function('f', (x) => { calls.push(x); return x; });
db.function('g', (x) => { calls.push(`g${x}`); return x; });
db.exec(`CREATE TABLE t(id INTEGER PRIMARY KEY, a, b, c TEXT); CREATE TABLE u(x, y, z); CREATE TABLE s(x, y, z AS (x) STORED); CREATE INDEX ta ON t(b);
  WITH n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 400) INSERT INTO t SELECT i, i * 7919 % 101, i % 5, CASE i % 7 WHEN 0 THEN NULL WHEN 1 THEN 'B' || i % 3 WHEN 2 THEN 'b' || i % 3 ELSE i * 31 % 57 END FROM n`);
const run = (q, ...args) => {
  calls = []; let r;
  try { r = JSON.stringify(db.prepare(q).all(...args).map((o) => Object.values(o))); } catch (e) { r = e.message; }
  console.log(q, JSON.stringify(args), r, calls.length, calls.length > 60 ? calls.slice(0, 60).join() : calls.join());
};
const limits = [['LIMIT 3'], ['LIMIT 1'], ['LIMIT 0'], ['LIMIT -1 OFFSET 395'], ['LIMIT 4 OFFSET 3'], ['LIMIT 2 OFFSET 399'], ['LIMIT 2 OFFSET 500'], ['LIMIT 2 OFFSET -5'], ['LIMIT ?', 5], ['LIMIT ? OFFSET ?', 2, 390], ['LIMIT ?', '3'], ['LIMIT ?', 1.5], ['LIMIT 1000 OFFSET 397']];
for (const [l, ...args] of limits) for (const order of ['a', 'a DESC, id', 'c', 'c COLLATE NOCASE DESC NULLS LAST', 'c NULLS LAST, a', 'b, a', 'b DESC, a', 'g(a)', '1', '2 DESC', 'a + b, c']) run(`SELECT f(id), a FROM t${/^b.*, a/.test(order) ? ' INDEXED BY ta' : ''} ORDER BY ${order} ${l}`, ...args);
for (const q of ['SELECT DISTINCT f(a), b FROM t ORDER BY b, f(a) DESC LIMIT 6', 'SELECT DISTINCT a, b FROM t ORDER BY b + a LIMIT 6 OFFSET 2', 'SELECT f(b), count(*) FROM t GROUP BY b ORDER BY count(*) DESC, b LIMIT 2', 'SELECT f(a), sum(id) FROM t GROUP BY a ORDER BY sum(id) LIMIT 3 OFFSET 1',
  'SELECT f(id), row_number() OVER (ORDER BY a, id) FROM t ORDER BY a DESC, id LIMIT 4', 'SELECT (SELECT f(id) FROM t WHERE b = x.b ORDER BY a DESC LIMIT 1) FROM t x WHERE id < 5', 'SELECT (SELECT f(id) FROM t WHERE b = x.b ORDER BY a DESC, c LIMIT 1 OFFSET 2) FROM t x WHERE id < 4',
  'SELECT id FROM t WHERE id IN (SELECT f(id) FROM t ORDER BY a, c LIMIT 5)', 'SELECT * FROM (SELECT f(id) AS i, a FROM t ORDER BY a, c LIMIT 5) ORDER BY i', 'SELECT * FROM (SELECT f(id), a FROM t ORDER BY a DESC LIMIT 2) UNION ALL SELECT * FROM (SELECT f(id), c FROM t ORDER BY c DESC LIMIT 3)',
  'SELECT f(id), a FROM t WHERE id < 30 UNION ALL SELECT f(b), a FROM t WHERE id > 390 ORDER BY 2, 1 LIMIT 4 OFFSET 1', 'SELECT f(id), a FROM t WHERE id < 30 UNION SELECT f(b), a FROM t WHERE id > 390 ORDER BY 2 LIMIT 4', 'SELECT EXISTS (SELECT f(id) FROM t ORDER BY a LIMIT 1 OFFSET 3)',
  'SELECT f(t.id), x.a FROM t JOIN t x ON x.id = t.a ORDER BY x.a, t.id DESC LIMIT 5', 'SELECT group_concat(i) FROM (SELECT f(id) AS i FROM t ORDER BY c DESC, a LIMIT 5)', 'WITH r(i, n) AS (SELECT 1, 0 UNION ALL SELECT i * 3 % 100, n + 1 FROM r WHERE n < 30 ORDER BY 1 LIMIT 12) SELECT * FROM r', 'VALUES (3), (1), (2) ORDER BY 1 LIMIT 2',
  'SELECT f(id), typeof(c) FROM t ORDER BY typeof(c), c LIMIT 3', 'SELECT f(id) FROM t ORDER BY zeroblob(a) LIMIT 3']) run(q);
for (const q of ['INSERT INTO u SELECT f(id), a, b FROM t ORDER BY a LIMIT 3', 'INSERT INTO u(x, y) SELECT f(id), a FROM t ORDER BY a DESC LIMIT 3', 'INSERT INTO u(y, x) SELECT f(id), a FROM t ORDER BY c LIMIT 3', 'INSERT INTO s SELECT f(id), a FROM t ORDER BY a LIMIT 3', 'INSERT INTO s(x, y) SELECT f(id), a FROM t ORDER BY a LIMIT 3', 'CREATE TABLE made AS SELECT f(id), a FROM t ORDER BY a LIMIT 3', 'UPDATE u SET z = (SELECT f(id) FROM t ORDER BY a - u.y, id LIMIT 1)', 'DELETE FROM u WHERE x IN (SELECT f(id) FROM t ORDER BY a DESC LIMIT 2)']) { run(q); console.log(JSON.stringify(db.prepare(`SELECT * FROM ${/made/.test(q) ? 'made' : / s\W/.test(q) ? 's' : 'u'}`).all().map((o) => Object.values(o)))); }
// many, of all sizes, against sorting here
db.exec('CREATE TABLE m(k, n, r REAL); WITH n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 20000) INSERT INTO m SELECT i * 7919 % 3001, i, i * 104729 % 100003 / 8.0 FROM n');
const all = db.prepare('SELECT k, n, r FROM m').all();
for (const [l, o] of [[1, 0], [10, 0], [500, 7], [5000, 3000], [19999, 0], [20000, 0], [30000, 1], [2, 19999]]) for (const [order, by] of [['k', (a, b) => a.k - b.k], ['k DESC', (a, b) => b.k - a.k], ['r, n', (a, b) => a.r - b.r || a.n - b.n], ['r DESC', (a, b) => b.r - a.r]]) {
  const want = all.toSorted(by).slice(o, o + l), is = db.prepare(`SELECT k, n, r FROM m ORDER BY ${order} LIMIT ${l} OFFSET ${o}`).all();
  console.log(l, o, order, is.length, is.length === want.length && is.every((x, i) => x.n === want[i].n));
}
