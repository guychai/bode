// UPDATE and DELETE of many rows while the loop that finds them goes on: no row is left out, and none is changed twice.
const { DatabaseSync } = require('node:sqlite');
const { createHash } = require('node:crypto');
let flat = false;
const make = (more = '') => {
  const db = new DatabaseSync(':memory:');
  db.exec(`PRAGMA page_size=1024; CREATE TABLE t(id ${flat ? 'INT' : 'INTEGER'} PRIMARY KEY, a INT, b TEXT, c)${flat ? ' WITHOUT ROWID' : ''}; CREATE INDEX ta ON t(a); CREATE UNIQUE INDEX tc ON t(c); CREATE TABLE seen(n INTEGER PRIMARY KEY, id, what);
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n LIMIT 900) INSERT INTO t SELECT i * 3, i * 7 % 50, 'text ' || i, i FROM n; ${more}`);
  return db;
};
const state = (db) => {
  const rows = db.prepare('SELECT * FROM t ORDER BY id').all().map((r) => Object.values(r).join('|')), byIndex = db.prepare('SELECT count(*) n, sum(a) s FROM t INDEXED BY ta').get();
  return `${rows.length} rows ${createHash('sha1').update(rows.join('\n')).digest('hex').slice(0, 12)}, by index ${byIndex.n} ${byIndex.s}, ${db.prepare('PRAGMA integrity_check').all().map((r) => r.integrity_check)}`;
};
const go = (name, sql, more, before) => {
  const db = make(more); before?.(db); let r;
  try { r = `${db.prepare(sql).run().changes} changes`; } catch (e) { r = e.message; }
  console.log(`${name}: ${r}; ${state(db)}`);
  db.close();
};
const rest = () => {
  go('longer rows', "UPDATE t SET b = b || printf('%.*c', id % 300, 'x')");
  go('much longer rows', "UPDATE t SET b = printf('%.*c', 200 + id, 'y')");
  go('shorter rows', "UPDATE t SET b = NULL", "UPDATE t SET b = printf('%.*c', 300, 'z')");
  go('the same length', 'UPDATE t SET a = 49 - a');
  go('a part of the table', 'UPDATE t SET b = b || b || b || b WHERE id BETWEEN 300 AND 1500');
  go('by an index that stays', "UPDATE t SET b = b || '-' || a WHERE a IN (3, 4, 30)");
  go('by an index that changes', 'UPDATE t SET a = a + 1 WHERE a > 20');
  go('by an index that changes, down', 'UPDATE t SET a = a - 1 WHERE a > 20');
  go('the key', 'UPDATE t SET id = id + 1');
  go('the key, downwards', 'UPDATE t SET id = id - 3 WHERE id > 3');
  go('either of two', "UPDATE t SET b = b || '!' WHERE a = 5 OR c < 40 OR id = 900");
  go('duplicate', 'UPDATE t SET c = 5 WHERE id > 100');
  go('duplicates ignored', 'UPDATE OR IGNORE t SET c = c / 2');
  go('duplicates replaced', 'UPDATE OR REPLACE t SET c = c / 2');
  go('up to the error', 'UPDATE OR FAIL t SET c = c + 300 WHERE id < 900');
  go('what it reads itself', 'UPDATE t SET a = (SELECT max(a) FROM t) + 1 WHERE id % 5 = 0');
  go('what it reads for each row', 'UPDATE t SET a = (SELECT max(x.a) FROM t x WHERE x.id < t.id + 9) + 1 WHERE id < 300');
  go('found by itself', 'UPDATE t SET a = 7 WHERE id IN (SELECT id + 3 FROM t WHERE a > 40)');
  go('with a trigger', "UPDATE t SET b = 'n' WHERE a < 9", 'CREATE TRIGGER g AFTER UPDATE ON t BEGIN INSERT INTO seen(id, what) VALUES (new.id, old.b); UPDATE t SET a = 60 WHERE id = new.id + 3; END');
  go('delete every other', 'DELETE FROM t WHERE id % 2 = 0');
  go('delete nearly all', 'DELETE FROM t WHERE id <> 1500');
  go('delete a part', 'DELETE FROM t WHERE id > 100 AND id < 2000');
  go('delete by an index', 'DELETE FROM t WHERE a BETWEEN 10 AND 30');
  go('delete by an index backwards', 'DELETE FROM t WHERE a = 7 AND id > 200');
  go('delete either', 'DELETE FROM t WHERE a = 7 OR c > 800 OR id < 40');
  go('delete long rows', 'DELETE FROM t WHERE c % 3', "UPDATE t SET b = printf('%.*c', 700 + id, 'z')");
  go('delete with a trigger', 'DELETE FROM t WHERE a = 8', 'CREATE TRIGGER g AFTER DELETE ON t BEGIN DELETE FROM t WHERE id = old.id + 3; END');
  go('delete with a reference', 'DELETE FROM t WHERE a < 20', 'PRAGMA foreign_keys = 1; CREATE TABLE r(x REFERENCES t(id) ON DELETE CASCADE); INSERT INTO r SELECT id FROM t WHERE id % 4 = 0; CREATE TRIGGER g AFTER DELETE ON r BEGIN INSERT INTO seen(id) VALUES (old.x); END');
  {
    const db = make(), order = [];
    db.function('note', (id) => { order.push(id); return id; });
    db.exec('UPDATE t SET b = note(id) WHERE a IN (9, 2)'); console.log('order by index:', order.join(' ')); order.length = 0;
    db.exec('DELETE FROM t WHERE a > 46 AND note(id) > 0'); console.log('order of deletes:', order.join(' '));
    console.log('returned:', db.prepare("UPDATE t SET b = 'r' || a WHERE a = 11 RETURNING id, b").all().map((r) => r.id + r.b).join(' '), db.prepare('DELETE FROM t WHERE a = 12 RETURNING id').all().length);
    // other statements that are open on the same rows
    const it = db.prepare('SELECT id, b FROM t WHERE a < 30').iterate(), got = [it.next().value.id, it.next().value.id];
    db.exec("UPDATE t SET b = printf('%.*c', 500, 'w')"); got.push(it.next().value.id);
    db.exec('DELETE FROM t WHERE a = 3 OR a = 14'); for (const r of it) got.push(r.id);
    console.log('read meanwhile:', got.length, createHash('sha1').update(got.join()).digest('hex').slice(0, 12), state(db));
    const session = db.createSession(); db.exec('UPDATE t SET a = a + 100 WHERE id % 7 = 0'); db.exec("DELETE FROM t WHERE b LIKE 'w%' AND id > 1000"); const set = session.changeset(); session.close();
    const other = make(); other.exec('DELETE FROM t'); for (const r of make().prepare('SELECT * FROM t').all()) other.prepare('INSERT INTO t VALUES(?, ?, ?, ?)').run(...Object.values(r));
    console.log('changes:', createHash('sha1').update(set).digest('hex').slice(0, 12), other.applyChangeset(set, { onConflict: () => 0 }), state(other));
  }
};
rest(); flat = true; console.log('-- without rowids'); rest();
