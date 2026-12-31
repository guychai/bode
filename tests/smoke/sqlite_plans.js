// How queries are done, and that the ways that spare work give the same rows: min() over an index with NULLs, NULLS LAST, sorting only what the loops
// leave, DISTINCT by the order of an index, IN by an index or rowid that is there, EXISTS as a join, joins that change nothing, automatic indexes.
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(':memory:');
db.exec(`
  CREATE TABLE a(id INTEGER PRIMARY KEY, x INT, y INT, s TEXT, f REAL);
  CREATE TABLE b(id INTEGER PRIMARY KEY, x INT NOT NULL, y, s TEXT COLLATE NOCASE);
  CREATE TABLE c(k TEXT PRIMARY KEY, v INT, w) WITHOUT ROWID;
  CREATE TABLE u(id INTEGER PRIMARY KEY, code INT UNIQUE, big TEXT);
  CREATE INDEX a_s ON a(s); CREATE INDEX a_xy ON a(x, y); CREATE INDEX a_f ON a(f DESC); CREATE INDEX b_s ON b(s DESC, x);
`);
const put = (t, row) => db.prepare(`INSERT INTO ${t} VALUES(${row.map(() => '?').join()})`).run(...row);
for (let i = 0; i < 60; i++) {
  put('a', [i, i % 7 || null, i * 37 % 11 || null, i % 5 ? 's' + i % 13 : null, i % 4 ? i / 4 : null]);
  put('b', [i, i % 9, i % 6 ? i % 6 : null, (i % 2 ? 'S' : 's') + i % 8]);
  put('c', ['s' + i, i % 10, i % 3 ? i : null]);
  if (i < 20) put('u', [i, i === 7 ? null : 100 - i, 'x'.repeat(i)]);
}
// (`plan` is false where SQLite takes another way to the same rows, or tells of it in another order)
const show = (q, plan = true) => {
  const rows = db.prepare(q).all().map((r) => Object.values(r).map((v) => v === null ? '-' : v).join());
  console.log(q);
  if (plan) console.log('   ', db.prepare('EXPLAIN QUERY PLAN ' + q).all().map((r) => r.detail).join(' | '));
  console.log('   ', rows.length > 24 ? `${rows.length} rows: ${rows.slice(0, 24).join(' ')} ...` : rows.join(' '));
};

console.log('== smallest and largest');
for (const q of ['min(s)', 'min(s), id', 'max(s)', 'min(f)', 'min(f), id', 'max(f), id', 'min(x), y', 'min(y)', 'min(DISTINCT s)']) show(`SELECT ${q} FROM a`);
show('SELECT min(y) FROM a WHERE x = 3');
show('SELECT min(y), id FROM a WHERE x IN (2, 3, 4)');
show('SELECT min(y) FROM a WHERE x = 77');
show('SELECT min(s), count(*) FROM a WHERE id > 12');
db.exec('CREATE TABLE only_null(v); CREATE INDEX n_v ON only_null(v); INSERT INTO only_null VALUES(NULL), (NULL)');
show('SELECT min(v), max(v), count(*) FROM only_null');
show('SELECT min(v), rowid FROM only_null');

console.log('== NULLs last or first by an index');
show('SELECT x, id FROM a ORDER BY x NULLS LAST');
show('SELECT f FROM a ORDER BY f NULLS LAST LIMIT 5');
show('SELECT f FROM a ORDER BY f DESC NULLS FIRST LIMIT 18');
show('SELECT y FROM a WHERE x = 2 ORDER BY y NULLS LAST');
show('SELECT y FROM a WHERE x = 2 ORDER BY y DESC NULLS FIRST');
show('SELECT b.id, a.y FROM b LEFT JOIN a ON a.x = b.id WHERE b.id BETWEEN 5 AND 8 ORDER BY b.id, a.y NULLS LAST');

console.log('== sorting what is left');
show('SELECT x, id FROM a ORDER BY x, id DESC LIMIT 14');
show('SELECT x, s, id FROM a ORDER BY x DESC, s, id');
show('SELECT x, f FROM a ORDER BY x, f LIMIT 5 OFFSET 7', false);
show('SELECT x, y, id FROM a ORDER BY x, y, f DESC, id LIMIT 12');
show('SELECT x, y, f FROM a ORDER BY x, y, f DESC LIMIT 4');
show('SELECT id, (SELECT group_concat(q) FROM (SELECT a.x || a.id AS q FROM a WHERE a.id < b.id ORDER BY a.x, a.f DESC LIMIT 4)) FROM b WHERE id < 8');

console.log('== DISTINCT');
show('SELECT DISTINCT x FROM a ORDER BY x');
show('SELECT DISTINCT x FROM a ORDER BY x DESC LIMIT 3');
show('SELECT DISTINCT y FROM a ORDER BY y');
show('SELECT DISTINCT y, x FROM a ORDER BY y, x LIMIT 5');
show('SELECT DISTINCT x FROM a');
show('SELECT id, (SELECT count(*) FROM (SELECT DISTINCT x FROM a WHERE x >= b.x)) FROM b WHERE id < 5');
show('SELECT count(DISTINCT x) FROM a');
show('SELECT count(DISTINCT x), id FROM a', false);
show('SELECT sum(DISTINCT x) FILTER (WHERE y > 3) FROM a');
show('SELECT x, count(DISTINCT y) FROM a GROUP BY x');
show('SELECT y, count(DISTINCT x) FROM a GROUP BY y', false);
show('SELECT x, count(DISTINCT id) FROM a GROUP BY x');
show('SELECT group_concat(DISTINCT s) FROM a');
show('SELECT id, (SELECT count(DISTINCT x) FROM a WHERE x > b.x) FROM b WHERE id < 9');
show('SELECT x, count(*) FROM a GROUP BY x ORDER BY x');
show('SELECT x, count(*) FROM a GROUP BY x ORDER BY x DESC LIMIT 3');
show('SELECT y, count(*) FROM a GROUP BY y ORDER BY y DESC');
show('SELECT x, sum(f) FROM a GROUP BY x HAVING sum(f) > 30');

console.log('== IN with what is there');
show('SELECT count(*) FROM a WHERE x IN (SELECT id FROM b)');
show('SELECT count(*) FROM a WHERE s IN (SELECT s FROM a)');
show("SELECT x IN (SELECT id FROM b), 3 IN (SELECT x FROM a), 300 IN (SELECT x FROM a), 300 IN (SELECT id FROM b), NULL IN (SELECT x FROM a), 300 NOT IN (SELECT f FROM a), 2.5 IN (SELECT f FROM a) FROM a WHERE id IN (1, 7)");
show("SELECT '3' IN (SELECT x FROM a), '3' IN (SELECT id FROM b), 3.0 IN (SELECT id FROM b), 3.5 IN (SELECT id FROM b), 's3' IN (SELECT s FROM b), 'S4' IN (SELECT s FROM a), 's9' IN (SELECT k FROM c), x'7339' IN (SELECT k FROM c)", false);
show('SELECT id, big FROM u WHERE code IN (SELECT x + 90 FROM b) AND id < 14', false);
show('SELECT b.id FROM b WHERE b.id IN (SELECT code FROM u) ORDER BY b.id DESC', false);
show('SELECT count(*) FROM a WHERE x NOT IN (SELECT y FROM b)');
show('SELECT count(*) FROM a WHERE x NOT IN (SELECT y FROM b WHERE y > 2)');
show('SELECT count(*) FROM a WHERE (x, y) IN (SELECT x, y FROM b)', false);
show('SELECT count(*) FROM a WHERE f IN (SELECT y + 0.5 FROM b) OR s IN (SELECT upper(s) FROM b)', false);
show('SELECT count(*) FROM c WHERE k IN (SELECT upper(s) FROM b)');
show('SELECT count(*) FROM b WHERE s IN (SELECT k FROM c WHERE v < 5)');

console.log('== EXISTS');
show('SELECT id FROM a WHERE EXISTS (SELECT 1 FROM b WHERE b.x = a.y AND b.id > 50)');
show('SELECT id FROM a WHERE NOT EXISTS (SELECT 1 FROM b WHERE b.x = a.y)');
show('SELECT id FROM a WHERE x > 4 AND EXISTS (SELECT 1 FROM c WHERE c.v = a.x) AND EXISTS (SELECT * FROM b WHERE b.y = a.y AND b.x > 3)');
show('SELECT id FROM a WHERE EXISTS (SELECT 1 FROM u WHERE u.id = a.id) AND x = 5');
show('SELECT count(*), sum(a.id) FROM a, b WHERE a.id = b.id AND EXISTS (SELECT 1 FROM c WHERE c.v = b.x)', false);
show('SELECT a.id, b.id FROM a JOIN b ON b.x = a.x WHERE a.id < 12 AND EXISTS (SELECT 1 FROM c WHERE c.v > a.y) ORDER BY a.id, b.id LIMIT 9', false);
show('SELECT id FROM a WHERE EXISTS (SELECT 1 FROM b WHERE b.x = a.y AND EXISTS (SELECT 1 FROM c WHERE c.v = b.x + 1 AND c.w > a.id)) LIMIT 8', false);
show('SELECT id FROM a WHERE EXISTS (SELECT 1 FROM b WHERE b.y = 77)', false);
show('SELECT id FROM a WHERE id < 3 AND EXISTS (SELECT 1 FROM b)', false);
show('SELECT DISTINCT x FROM a WHERE EXISTS (SELECT 1 FROM b WHERE b.x > a.x) ORDER BY x', false);
show('SELECT id FROM a WHERE id < 9 AND (EXISTS (SELECT 1 FROM b WHERE b.x = a.x AND b.id > 58) OR id = 1)', false);

console.log('== joins that change nothing, and indexes made for a query');
show('SELECT a.id FROM a LEFT JOIN u ON u.id = a.x WHERE a.id < 4');
show('SELECT a.id, u.big FROM a LEFT JOIN u ON u.id = a.x WHERE a.id < 4');
show('SELECT DISTINCT a.x FROM a LEFT JOIN b ON b.y = a.y');
show('SELECT count(*) FROM a LEFT JOIN u ON u.code = a.id');
show('SELECT count(*) FROM a JOIN b ON b.y = a.y');
show('SELECT count(*) FROM a JOIN b ON b.y = a.y AND b.x = 4');
show('SELECT count(*), count(b.id) FROM a LEFT JOIN b ON b.y = a.y AND b.x = 4');
show('SELECT count(*) FROM a, (SELECT x, count(*) AS n FROM b GROUP BY x) AS d WHERE d.x = a.y AND d.n > 6');
show('SELECT count(*) FROM b JOIN c ON b.s = c.k', false);
show('SELECT count(*) FROM a JOIN c ON c.w = a.f', false);
