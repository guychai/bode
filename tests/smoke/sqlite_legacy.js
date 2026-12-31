// ALTER TABLE with `PRAGMA legacy_alter_table`, where names in views, triggers and conditions stay as they are, and without: what the schema is afterwards.
const { DatabaseSync } = require('node:sqlite');
const things = ['CREATE TRIGGER r AFTER DELETE ON t BEGIN SELECT x FROM t WHERE t.x = old.x; END', 'CREATE VIEW v AS SELECT t.x FROM t', 'CREATE TABLE k(a REFERENCES t(x), CHECK(a > 0))', 'CREATE INDEX i ON t(x) WHERE t.y > 1',
  'CREATE TABLE q(x CHECK(q.x > 1), p REFERENCES q, g AS (x))', 'CREATE TEMP TRIGGER w AFTER INSERT ON t BEGIN DELETE FROM t; END', 'CREATE TEMP VIEW tv AS SELECT x FROM t', 'CREATE TRIGGER ob AFTER UPDATE OF x ON t BEGIN UPDATE t SET x = new.x; END',
  'CREATE VIEW broken AS SELECT z FROM nowhere', 'CREATE TRIGGER br AFTER DELETE ON o BEGIN SELECT z FROM nowhere; END'];
const schema = (db) => db.prepare('SELECT sql FROM sqlite_schema UNION ALL SELECT sql FROM sqlite_temp_schema').all().map((o) => o.sql);
for (const legacy of [0, 1]) for (const keys of [0, 1]) for (const change of ['t RENAME TO n', 't RENAME COLUMN x TO n', 'q RENAME TO n', 'q RENAME COLUMN x TO n', 't DROP COLUMN y', 't DROP COLUMN z', 'q ADD COLUMN zz']) for (const some of [things, things.slice(0, 8), things.slice(5, 8), things.slice(1, 3), [things[8]], [things[9]], []]) for (const check of [', CHECK(t.x > 0)', '']) {
  const db = new DatabaseSync(':memory:'); let r = 'ok';
  db.exec(`PRAGMA legacy_alter_table = ${legacy}; PRAGMA foreign_keys = ${keys}; CREATE TABLE t(x UNIQUE, y, z${check}); CREATE TABLE o(z)`);
  if (!some.includes(things[4])) db.exec('CREATE TABLE q(x, y)');
  for (const s of some) db.exec(s);
  const was = schema(db);
  try { db.exec(`ALTER TABLE ${change}`); } catch (e) { r = e.message; }
  console.log(`legacy ${legacy}, keys ${keys}, ${change}, ${some.length}${check && ', check'}: ${r}`);
  for (const s of schema(db)) if (!was.includes(s)) console.log('   ', s);
  db.close();
}
