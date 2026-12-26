// What `deep.js` does for JavaScript, for SQL: each query has to work as deep as in Node and to end in an Error of SQLite after that, and
// near the end of the stack in an Error of either kind. Prints what is wrong, and "ok".
'use strict';
const { DatabaseSync } = require('node:sqlite');
const r = (text, n) => text.repeat(n);
// JSON as SQLite keeps it: arrays with 4 bytes for their length
const array = (n) => { const b = Buffer.alloc(n * 5); for (let i = 0; i < n; i++) { b[i * 5] = 0xEB; b.writeUInt32BE((n - 1 - i) * 5, i * 5 + 1); } return b; };
const nested = (before, inner, after) => (n) => r(before, n) + inner + r(after, n);

const queries = {
  parentheses: [2400, nested('(', '1', ')')], calls: [830, nested('abs(', '1', ')')], cases: [830, nested('case when ', '1', ' then 1 end')], sums: [990, nested('1+', '1', '')],
  joins: [1200, (n) => '1 from ' + nested('(', 't', ')')(n)], subqueries: [400, (n) => '* from ' + nested('(select * from ', 't', ')')(n)], selects: [40, nested('(select ', '1', ')')],
  unions: [490, nested('1 union select ', '1', '')], text: [1000, (n) => `json('${nested('[', '', ']')(n)}')`], paths: [990, (n) => `json_set('{}','$${r('.a', n)}',1)`],
  blobs: [1000, () => 'json(?)', array], pretty: [1000, () => 'json_pretty(?)', array], words: [90, (n) => `* from f where f match '${nested('(', 'a', ')')(n)}'`],
};

let wrong = 0;
const say = (what) => { wrong++; console.log(what); };
const db = new DatabaseSync(':memory:');
db.exec('create table t(a); create virtual table f using fts5(x)');
const query = (name, n) => { const [, sql, value] = queries[name]; db.prepare('select ' + sql(n)).all(...value ? [value(n)] : []); };
for (const name of Object.keys(queries)) {
  const least = queries[name][0];
  try { query(name, least); } catch (err) { say(`${name} at ${least}: ${err}`); }
  try { query(name, 100000); say(`${name} does not end`); } catch (err) { if (err?.code !== 'ERR_SQLITE_ERROR') say(`${name}: ${err}`); }
}

// views over views become one expression
db.exec('insert into t values(1); create view v0 as select a from t');
for (let i = 1; i <= 60; i++) db.exec(`create view v${i} as select ${nested('abs(', 'a', ')')(60)} a from v${i - 1}`);
if (db.prepare('select a from v60').get()?.a !== 1) say('views: wrong result');

// from many levels near the end of the stack
let left = 60;
const down = () => { try { [0].map(down); } catch { /* the end */ } if (left-- > 0) { for (const name of ['calls', 'subqueries', 'text', 'unions']) { try { query(name, queries[name][0]); } catch (err) { if (!(err instanceof Error)) say(err); } } } };
down();

const long = r('a', 20000);
if (db.prepare('select ? like ? x').get(long, r('%a', 20000)).x !== 1) say('LIKE: wrong result');
if (db.prepare('select ? glob ? x').get(long, r('*a', 20000)).x !== 1) say('GLOB: wrong result');
if (db.prepare('select 1 x').get().x !== 1) say('the database is not as it was');
if (wrong === 0) console.log('ok');
process.exitCode = wrong > 0 ? 1 : 0;
