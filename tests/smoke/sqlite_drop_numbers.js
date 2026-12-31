// What a DROP takes away is gone, but the guesses about the size of the other tables stay until the schema is read again:
// queries afterwards have the same plans as in Node, and so their rows come in the same order.
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const make = (file) => {
  const d = new DatabaseSync(file);
  d.exec(`CREATE TABLE u(a INTEGER PRIMARY KEY, b UNIQUE, c);
    WITH n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n LIMIT 184) INSERT INTO u SELECT i, 'k' || i, i % 9 FROM n;
    CREATE TABLE v(x); CREATE VIEW w AS SELECT 1 AS one; CREATE TRIGGER g AFTER INSERT ON v BEGIN SELECT 1; END`);
  return d;
};
const plan = (d) => d.prepare('EXPLAIN QUERY PLAN SELECT x.a, y.b FROM u x JOIN u y ON y.a = x.a ORDER BY x.a').all().map((r) => r.detail).join(' | ');
const index = 'CREATE INDEX uc ON u(c)';
const drop = 'DROP INDEX uc';
for (const list of [
  ['ANALYZE'], ['ANALYZE', index], ['ANALYZE', index, drop], [index, 'ANALYZE', drop], [index, 'ANALYZE', drop, index, drop],
  ['ANALYZE', index, drop, 'DROP TABLE v'], ['ANALYZE', index, drop, 'DROP VIEW w'], ['ANALYZE', index, drop, 'DROP TRIGGER g'],
  ['ANALYZE', index, drop, 'ALTER TABLE v RENAME TO vv'], ['ANALYZE', index, drop, 'CREATE TABLE z(q)'],
  ['ANALYZE', index, drop, 'CREATE INDEX vx ON v(x)', 'DROP INDEX vx'], ['ANALYZE', index, 'BEGIN', drop, 'ROLLBACK'],
  ['ANALYZE', index, 'BEGIN', drop, 'ROLLBACK', drop], ['ANALYZE', index, 'BEGIN', drop, 'COMMIT'],
  ['ANALYZE', index, 'SAVEPOINT s', drop, 'ROLLBACK TO s', 'RELEASE s'], ['ANALYZE', 'BEGIN', index, 'ROLLBACK'],
  ['ANALYZE', index, drop, 'ANALYZE v'], ['ANALYZE', index, drop, 'VACUUM'], [index, drop], [index, drop, 'ANALYZE'],
]) {
  const d = make(':memory:');
  for (const sql of list) d.exec(sql);
  console.log(`${list.join('; ')}\n  ${plan(d)}`);
  d.close();
}

// another connection changes the schema: it is read again
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'drop-numbers-'));
const one = make(path.join(dir, 'a.db'));
for (const sql of ['ANALYZE', index, drop]) one.exec(sql);
console.log('here', plan(one));
const two = new DatabaseSync(path.join(dir, 'a.db'));
console.log('there', plan(two));
two.exec('CREATE TABLE more(m)');
one.prepare('SELECT count(*) FROM u').get(); // (EXPLAIN alone does not look at the file)
console.log('here, read again', plan(one));
one.close();
two.close();
fs.rmSync(dir, { recursive: true });
