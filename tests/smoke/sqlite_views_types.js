// What ANALYZE and the PRAGMAs make of views, virtual tables and types in quotes
const { DatabaseSync } = require('node:sqlite')
const db = new DatabaseSync(':memory:')
const say = (sql) => { try { console.log(JSON.stringify(db.prepare(sql).all().map((o) => Object.values(o).join(' ')))) } catch (e) { console.log(e.message) } }
db.exec(`CREATE TABLE t(a, b INT, c 'x y' z, d "TEXT"); INSERT INTO t VALUES(1, 2, 3, 4); CREATE INDEX i ON t(b);
  CREATE VIEW v AS SELECT a, b, c, d, a + 1, b || 'x', CAST(a AS TEXT) FROM t; CREATE VIEW w AS SELECT b x FROM t UNION ALL SELECT d FROM t; CREATE VIRTUAL TABLE f USING fts5(x)`)
for (const name of ['t', 'v', 'w']) say(`SELECT name, type FROM pragma_table_info('${name}')`)
for (const name of ['v', 'f', 'sqlite_schema', 't']) { say(`ANALYZE ${name}`); say('SELECT * FROM sqlite_stat1') }
say('ALTER TABLE t ADD COLUMN e -- a comment hides the end')
say('ALTER TABLE t ADD COLUMN e /* and this one does not */')
say('SELECT e, typeof(d) FROM t')
// of a changed schema that cannot be read, the table is named, not a view before it
db.exec('CREATE VIEW u AS SELECT x FROM s; CREATE TABLE s(x, y, z)')
say('ALTER TABLE s RENAME COLUMN y TO z')
say('ALTER TABLE s DROP COLUMN x')
say('SELECT * FROM u')
