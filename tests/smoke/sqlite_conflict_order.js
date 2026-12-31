// A table whose constraints answer duplicates in different ways: no row is deleted for a new one that another constraint refuses.
const { DatabaseSync } = require('node:sqlite');

const WAYS = ['', 'FAIL', 'IGNORE', 'REPLACE'];
const clause = (way) => (way ? ` ON CONFLICT ${way}` : '');
const STATEMENTS = ['INSERT INTO t VALUES (5, 1, 2, 9)', 'INSERT INTO t VALUES (3, 9, 4, 1)', 'INSERT INTO t VALUES (7, 7, 7, 7), (8, 2, 3, 8), (9, 9, 9, 9)',
  'UPDATE t SET a = 4, b = 1 WHERE k = 2', 'UPDATE t SET k = k + 1, a = a + 1', 'INSERT OR IGNORE INTO t VALUES (4, 3, 1, 1)'];

for (const a of WAYS) for (const b of WAYS) for (const k of WAYS) for (const [type, rest, index] of [['INTEGER', '', true], ['INT', ' WITHOUT ROWID', false]]) {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE t (k ${type} PRIMARY KEY${clause(k)}, a UNIQUE${clause(a)}, b UNIQUE${clause(b)}, c)${rest}`);
  if (index) db.exec('CREATE UNIQUE INDEX i ON t (c)');
  db.exec('INSERT INTO t VALUES (1, 1, 1, 1), (2, 2, 2, 2), (3, 3, 3, 3), (4, 4, 4, 4)');
  const out = [];
  for (const sql of STATEMENTS) {
    let did;
    try { did = db.prepare(sql).run().changes; } catch (e) { did = e.message.replace('UNIQUE constraint failed: ', '!'); }
    out.push(`${did} ${db.prepare('SELECT k, a, b, c FROM t ORDER BY k').all().map((r) => Object.values(r).join('')).join()}`);
  }
  console.log(`${a}/${b}/${k}${rest}: ${out.join(' | ')}`);
  db.close();
}
