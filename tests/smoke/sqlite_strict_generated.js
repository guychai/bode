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
// the key, before and in triggers
for (const strict of [' STRICT', '']) for (const trigger of ['', 'BEFORE', 'AFTER']) for (const keyless of ['', ' WITHOUT ROWID']) {
  const d = new DatabaseSync(':memory:'); d.exec(`CREATE TABLE t(a INTEGER PRIMARY KEY, b TEXT NOT NULL DEFAULT 'd')${[strict, keyless].filter(Boolean).join()}; CREATE TABLE log(a, b, c)`);
  if (trigger) d.exec(`CREATE TRIGGER x ${trigger} INSERT ON t BEGIN INSERT INTO log VALUES (typeof(new.a), new.b, typeof(new.b)); END; CREATE TRIGGER y ${trigger} UPDATE ON t BEGIN INSERT INTO log VALUES (typeof(new.a), new.b, typeof(new.b)); END`);
  for (const sql of ["INSERT INTO t VALUES ('x', 1)", "INSERT INTO t VALUES ('1', 1)", 'INSERT INTO t VALUES (NULL, 2.5)', "INSERT OR IGNORE INTO t VALUES (7, x'00')", 'INSERT OR IGNORE INTO t VALUES (8, NULL)', "UPDATE t SET a = 'q'", "UPDATE t SET a = '3', b = x'31' WHERE a = 1", "UPDATE OR IGNORE t SET b = NULL"]) {
    let r = 'ok'; try { d.exec(sql); } catch (e) { r = e.message; }
    console.log(`${strict}${keyless} ${trigger}: ${sql}: ${r} ${JSON.stringify(d.prepare('SELECT a, b, typeof(b) AS t FROM t').all().map((o) => Object.values(o).map(String)))} ${d.prepare("SELECT group_concat(a || ' ' || coalesce(b, '-') || ' ' || c) AS l FROM log").get().l}`);
  }
}
