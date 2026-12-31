// A STRICT table with stored generated columns looks at the types before it computes them, and so before NOT NULL and CHECK; with virtual ones after.
const { DatabaseSync } = require('node:sqlite');
for (const kind of ['STORED', 'VIRTUAL', '']) for (const strict of [' STRICT', '']) {
  const d = new DatabaseSync(':memory:'), say = (sql) => { let r = 'ok'; try { d.exec(sql); } catch (e) { r = e.message; } console.log(`${kind}${strict}: ${sql}: ${r} ${JSON.stringify(d.prepare('SELECT *, typeof(i) AS ti FROM t').all().map((o) => Object.values(o)))}`); d.exec('DELETE FROM t; INSERT INTO t(i, n) VALUES (1, 1)'); };
  d.exec(`CREATE TABLE t(i INT, n INT NOT NULL CHECK (n < 10), b BLOB, r REAL, a ANY${kind && `, g TEXT AS (i || 'g') ${kind}, h INT AS (length(i)) ${kind}`})${strict}; INSERT INTO t(i, n) VALUES (1, 1)`);
  for (const how of ['', 'OR IGNORE ', 'OR REPLACE ']) for (const v of ["'v', NULL", "'v', 1", "'v', 99", "'5', NULL", "'5', 2", '5.0, 2', '5.5, 2', "NULL, 'x'"]) { say(`INSERT ${how}INTO t(i, n) VALUES (${v})`); say(`UPDATE ${how}t SET (i, n) = (${v})`); }
  for (const v of ["b = 'x'", 'r = 3', "r = 'y'", "a = '5'", "b = x'30', r = '7'"]) say(`UPDATE t SET ${v}`);
  d.exec("CREATE TRIGGER z BEFORE INSERT ON t BEGIN SELECT new.i; END; CREATE TRIGGER zz BEFORE UPDATE ON t BEGIN SELECT new.i; END");
  for (const v of ["'v', NULL", "'v', 1", "'5', 2"]) { say(`INSERT OR IGNORE INTO t(i, n) VALUES (${v})`); say(`UPDATE OR IGNORE t SET (i, n) = (${v})`); }
}
// what a generated column gives is looked at as well
for (const kind of ['STORED', 'VIRTUAL']) { const d = new DatabaseSync(':memory:'); d.exec(`CREATE TABLE t(a ANY, g INT AS (a || 'x') ${kind}) STRICT`); try { d.exec('INSERT INTO t VALUES (1)'); console.log('ok'); } catch (e) { console.log(e.message); } }
