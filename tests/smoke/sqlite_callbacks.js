// Functions and aggregates of the program that use the same database while a statement calls them.
const { DatabaseSync } = require('node:sqlite');
const say = (name, f) => {
  let r;
  try { r = JSON.stringify(f()); } catch (e) { r = `${e.name} ${e.code} ${e.message}`; }
  console.log(`${name}: ${r}`);
};
const actions = {
  insert: (db) => db.exec('insert into other values (9)'),
  delete: (db) => db.exec('delete from t'),
  dispose: (db) => db[Symbol.dispose](),
  close: (db) => { try { db.close(); } catch (e) { return e.message; } },
};
for (const [name, act] of Object.entries(actions)) {
  const db = new DatabaseSync(':memory:');
  db.exec('create table t(a, b); create table other(a); insert into t values (1, 2), (3, 4), (5, 6)');
  let depth = 0;
  const hit = () => { if (depth++ === 0) act(db); depth--; };
  db.function('f', (x) => { hit(); return x; });
  db.aggregate('g', { start: 0, step: (a, x) => { hit(); return a + x; }, inverse: (a, x) => { hit(); return a - x; }, result: (a) => { hit(); return a; } });
  say(`${name}, aggregate`, () => db.prepare('select g(a) as x from t group by b').all());
  say(`${name}, open`, () => db.isOpen);
  db.exec('delete from t; insert into t values (1, 2), (3, 4), (5, 6)');
  say(`${name}, window`, () => db.prepare('select g(a) over (order by a rows 1 preceding) as x from t').all());
  say(`${name}, function`, () => db.prepare('select f(a) as x from t').all());
}
{
  // a statement that ends while another is at a row
  const db = new DatabaseSync(':memory:');
  db.exec('create table t(a); insert into t values (1), (2), (3), (4)');
  db.aggregate('g', { start: 0, step: (a, x) => a + x, inverse: (a, x) => a - x });
  const rows = [];
  for (const row of db.prepare('select g(a) over (order by a rows 1 preceding) as x from t').iterate()) { rows.push(row.x); db.exec('select 1'); }
  console.log(rows.join());
}
