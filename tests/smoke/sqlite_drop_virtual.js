// DROP TABLE and ALTER TABLE of virtual tables whose own tables come before them in the schema, as after VACUUM: only what is named goes, and nothing else changes.
const { DatabaseSync } = require('node:sqlite');

function look(db) {
  const all = (sql) => { try { return JSON.stringify(db.prepare(sql).all().map((r) => Object.values(r))); } catch (e) { return e.message; } };
  console.log('  ', all('SELECT name FROM sqlite_schema ORDER BY name'));
  for (const q of ['SELECT * FROM keep1', 'SELECT * FROM keep2', 'SELECT * FROM v1', "SELECT * FROM g2 WHERE g2 MATCH 'hello'", 'SELECT count(*) FROM renamed', 'PRAGMA integrity_check', 'PRAGMA foreign_key_check']) console.log('  ', q, all(q));
}
const SCHEMA = `CREATE VIRTUAL TABLE f USING fts5(a); CREATE VIRTUAL TABLE f4 USING fts4(a); CREATE VIRTUAL TABLE f3 USING fts3(a); CREATE VIRTUAL TABLE r USING rtree(id, x0, x1);
  CREATE TABLE keep1 (a INTEGER PRIMARY KEY AUTOINCREMENT, b UNIQUE); CREATE VIEW v1 AS SELECT b FROM keep1; CREATE VIRTUAL TABLE g2 USING fts5(b); CREATE TABLE keep2 (b REFERENCES keep1 (a));
  CREATE TRIGGER t1 AFTER INSERT ON keep1 BEGIN INSERT INTO g2 VALUES (new.b); END;
  INSERT INTO keep1 (b) VALUES ('hello'), ('other'); INSERT INTO keep2 VALUES (1); INSERT INTO f VALUES ('one'); INSERT INTO f4 VALUES ('two'); INSERT INTO f3 VALUES ('three'); INSERT INTO r VALUES (1, 2, 3)`;
for (const before of ['VACUUM', 'PRAGMA auto_vacuum = 1; VACUUM', '']) {
  for (const sql of ['DROP TABLE f', 'DROP TABLE f4', 'DROP TABLE f3', 'DROP TABLE r', 'ALTER TABLE f RENAME TO renamed', 'ALTER TABLE f4 RENAME TO renamed', 'ALTER TABLE r RENAME TO renamed', 'DROP TABLE f; DROP TABLE r; DROP TABLE f3; DROP TABLE f4', 'DROP TABLE keep2; DROP VIEW v1; DROP TRIGGER t1; DROP TABLE f', 'BEGIN; DROP TABLE f; ROLLBACK']) {
    const db = new DatabaseSync(':memory:');
    db.exec(SCHEMA);
    if (before) db.exec(before);
    try { db.exec(sql); console.log(`${before}: ${sql}`); } catch (e) { console.log(`${before}: ${sql}: ${e.message}`); }
    look(db);
    db.close();
  }
}

// the smallest of them
const db = new DatabaseSync(':memory:');
db.exec("CREATE VIRTUAL TABLE a USING fts5(x); CREATE VIRTUAL TABLE b USING fts5(x); INSERT INTO b VALUES ('kept'); VACUUM; DROP TABLE a");
console.log(JSON.stringify(db.prepare('SELECT * FROM b').all()), JSON.stringify(db.prepare("SELECT name FROM sqlite_schema WHERE sql LIKE 'CREATE VIRTUAL%'").all()));
