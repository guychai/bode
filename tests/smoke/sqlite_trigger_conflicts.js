// What a trigger does about a conflict: as its own statement says, or else the table; only INSERT and UPDATE hand on what they were told, DELETE has nothing to hand on.
const { DatabaseSync } = require('node:sqlite');
const ways = ['', ' ON CONFLICT REPLACE', ' ON CONFLICT IGNORE', ' ON CONFLICT FAIL', ' ON CONFLICT ROLLBACK'];
const all = (d, t) => JSON.stringify(d.prepare(`SELECT * FROM ${t} ORDER BY 1`).all().map((o) => Object.values(o)));
for (const way of ways) for (const rowids of ['', ' WITHOUT ROWID']) for (const [event, ...acts] of [['DELETE', 'DELETE FROM t', 'DELETE FROM t WHERE a > 1', 'REPLACE INTO t VALUES (1, 5, 5), (2, 6, 6), (3, 7, 7)', 'DELETE FROM p'], ['UPDATE', 'UPDATE t SET b = 1', 'UPDATE OR REPLACE t SET b = 1', 'UPDATE OR IGNORE t SET b = 1'], ['INSERT', 'INSERT INTO t(a) VALUES (7), (8)', 'INSERT OR REPLACE INTO t(a) VALUES (7), (8)', 'INSERT OR IGNORE INTO t(a) VALUES (7), (8)']]) {
  for (const body of ['INSERT INTO u VALUES (5, 1)', 'INSERT OR REPLACE INTO u VALUES (5, 1)', 'INSERT OR IGNORE INTO u VALUES (5, 1)', 'UPDATE u SET x = 9', 'UPDATE OR REPLACE u SET x = 9', "INSERT INTO t(a, c) VALUES (100, 'w')", 'DELETE FROM w', 'INSERT INTO v VALUES (5)']) for (const act of acts) for (const recursive of act.startsWith('REPLACE') ? [0, 1] : [0]) {
    const d = new DatabaseSync(':memory:'); let r = 'ok';
    d.exec(`PRAGMA recursive_triggers = ${recursive}; PRAGMA foreign_keys = 1; CREATE TABLE p(a INTEGER PRIMARY KEY); INSERT INTO p VALUES (1), (2); CREATE TABLE f(a REFERENCES p ON DELETE CASCADE); INSERT INTO f VALUES (1), (2);
      CREATE TABLE t(a INTEGER PRIMARY KEY${way}, b, c UNIQUE${way})${rowids}; CREATE TABLE u(x UNIQUE${way}, y); CREATE TABLE w(q); CREATE VIEW v AS SELECT 1 AS k;
      INSERT INTO t VALUES (1, 'a', 'x'), (2, 'b', 'y'), (3, 'c', 'z'); INSERT INTO u VALUES (1, 1), (2, 2); INSERT INTO w VALUES (1), (2);
      CREATE TRIGGER r AFTER ${event} ON t BEGIN ${body}; END; CREATE TRIGGER rf AFTER DELETE ON f BEGIN INSERT INTO u VALUES (5, 1); END; CREATE TRIGGER rw BEFORE DELETE ON w BEGIN INSERT INTO u VALUES (5, old.q); END; CREATE TRIGGER rv INSTEAD OF INSERT ON v BEGIN INSERT INTO u VALUES (new.k, 3); END`);
    d.exec('BEGIN'); try { d.exec(act); } catch (e) { r = `${e.message} ${e.errcode}`; }
    console.log(`${way}${rowids}, ${event}: ${body}; ${act}${recursive ? ', recursive' : ''}: ${r} ${all(d, 't')} ${all(d, 'u')} ${d.isTransaction}`); d.close();
  }
}
