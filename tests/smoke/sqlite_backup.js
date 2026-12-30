'use strict';
// backup() of node:sqlite while the database is in use: it ends however often its own connection writes, and takes what was written.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const { DatabaseSync, backup } = require('node:sqlite');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-backup-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
let number = 0;
const fresh = () => path.join(dir, `${number++}.db`);
const rows = (file) => { const db = new DatabaseSync(file), { n } = db.prepare('SELECT count(*) AS n FROM t').get(); assert.strictEqual(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok'); db.close(); return n; };
/** A database of 102 pages with 100 rows. */
function filled(file = fresh()) {
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE t(a, b); BEGIN');
  const insert = db.prepare('INSERT INTO t VALUES (?, ?)');
  for (let i = 0; i < 100; i++) insert.run(i, 'x'.repeat(3000));
  db.exec('COMMIT');
  return db;
}
/** Makes a copy; `during(n)` runs with each progress. Gives [pages, rows of the copy, what progress said]. */
async function copy(db, rate, during) {
  const to = fresh(), said = [];
  const pages = await backup(db, to, { rate, progress({ totalPages, remainingPages }) { said.push(`${remainingPages}/${totalPages}`); during?.(said.length); } });
  return [pages, rows(to), said];
}

(async () => {
  assert.deepStrictEqual(await copy(filled(), 30), [102, 100, ['72/102', '42/102', '12/102']]);
  assert.strictEqual(await backup(new DatabaseSync(fresh()), fresh()), 0);

  // the connection itself writes in each step, without an end: a row on a page that is there, and new pages
  let db = filled();
  let [pages, count, said] = await copy(db, 10, () => db.exec("UPDATE t SET b = 'short' WHERE a = 1"));
  assert.deepStrictEqual([pages, count, said.length], [102, 100, 10]);
  db = filled();
  [pages, count, said] = await copy(db, 10, () => db.exec("INSERT INTO t VALUES (1, 'x')"));
  assert.strictEqual(count, 100 + said.length);
  assert.ok(said.length < 15, String(said.length));
  // in memory, where each such change lets SQLite begin again
  db = filled(':memory:');
  assert.strictEqual((await copy(db, 10, (n) => { if (n <= 3) db.exec("INSERT INTO t VALUES (1, 'x')"); }))[1], 103);

  // another connection writes a few times
  const file = fresh();
  db = filled(file);
  const other = new DatabaseSync(file);
  [, count] = await copy(db, 20, (n) => { if (n <= 3) other.exec("INSERT INTO t VALUES (2, 'y')"); });
  assert.strictEqual(count, 103);
  other.close();

  // a transaction is waited for
  const waited = await copy(db, 60, (n) => { if (n === 1) { db.exec("BEGIN; INSERT INTO t VALUES (3, 'z')"); setTimeout(() => db.exec('COMMIT'), 60); } });
  assert.strictEqual(waited[1], 104);

  // closing the database does not end the backup
  const closed = filled();
  assert.deepStrictEqual((await copy(closed, 40, (n) => { if (n === 1) closed.close(); })).slice(0, 2), [102, 100]);
  assert.throws(() => closed.exec('SELECT 1'), { code: 'ERR_INVALID_STATE' });
  console.log('ok');
})();
