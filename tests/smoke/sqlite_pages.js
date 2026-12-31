// Pages that leave the database or its cache in the middle of a change: nothing may be lost with them.
'use strict';
const assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-pages-')), one = (db, sql) => Object.values(db.prepare(sql).get());

// the database was made shorter: what a savepoint, or the start of the transaction, goes back to has those pages again
for (const name of [':memory:', path.join(dir, 'short.db')]) for (const [mark, back] of [['SAVEPOINT s', 'ROLLBACK TO s'], ['COMMIT; BEGIN; SAVEPOINT s', 'ROLLBACK TO s'], ['COMMIT; BEGIN', 'ROLLBACK']]) for (const grow of ['', 'INSERT INTO a SELECT x FROM b LIMIT 100']) {
  fs.rmSync(name, { force: true });
  const db = new DatabaseSync(name);
  db.exec('PRAGMA auto_vacuum = 2; CREATE TABLE a(x); CREATE TABLE b(x); BEGIN');
  const a = db.prepare('INSERT INTO a VALUES (?)'), b = db.prepare('INSERT INTO b VALUES (?)');
  for (let i = 0; i < 300; i++) { a.run(`a${i}${'x'.repeat(900)}`); b.run(`b${i}${'y'.repeat(900)}`); }
  db.exec('DELETE FROM a WHERE rowid % 3 < 2 OR rowid < 200');
  db.exec(mark);
  const [pages] = one(db, 'PRAGMA page_count');
  db.exec('PRAGMA incremental_vacuum');
  assert(one(db, 'PRAGMA page_count')[0] < pages);
  db.exec(grow); // for something else, and in a statement that has a savepoint of its own
  db.exec(back);
  assert.deepStrictEqual([one(db, 'PRAGMA page_count')[0], one(db, 'PRAGMA integrity_check')[0], ...one(db, 'SELECT count(*), sum(length(x)) FROM b')], [pages, 'ok', 300, 271090]);
  if (back !== 'ROLLBACK') db.exec('COMMIT');
  db.close();
}

// indexes whose keys are so long that they go on in other pages, and a cache of ten pages: reading a key puts out the page that is being changed
for (let seed = 1; seed <= 12; seed++) {
  let x = seed * 48271;
  const random = (n) => (x = x * 48271 % 2147483647) % n;
  const file = path.join(dir, `keys${seed}.db`), db = new DatabaseSync(file);
  db.exec('PRAGMA page_size = 512; PRAGMA cache_size = 10; PRAGMA synchronous = 0; CREATE TABLE u(k PRIMARY KEY, v) WITHOUT ROWID; CREATE TABLE t(a INTEGER PRIMARY KEY, b); CREATE INDEX i ON t(b)');
  const known = new Map(), put = db.prepare('INSERT OR REPLACE INTO u VALUES (?, ?)'), drop = db.prepare('DELETE FROM u WHERE k = ?'), row = db.prepare('INSERT OR REPLACE INTO t VALUES (?, ?)');
  for (let i = 0; i < 700; i++) {
    const n = random(250), k = `${n * 7919 % 251}${'k'.repeat(n % 5 === 0 ? n % 40 : 300 + n * 5)}`;
    if (random(5) < 3) { put.run(k, i); known.set(k, i); row.run(n, k + i); } else { drop.run(k); known.delete(k); }
  }
  db.exec("UPDATE t SET b = b || 'q' WHERE a % 2; DELETE FROM t WHERE a % 3 = 0");
  assert.deepStrictEqual(one(db, 'PRAGMA integrity_check'), ['ok'], `seed ${seed}`);
  assert.deepStrictEqual(db.prepare('SELECT k, v FROM u').all().map((r) => [r.k, r.v]), [...known].sort((a, b) => (a[0] < b[0] ? -1 : 1)));
  db.close();
}

// a log that is all in the database, and a statement that still reads while the first change is written to it
for (const cache of [10, -2000]) {
  const file = path.join(dir, `log${cache}.db`), fill = new DatabaseSync(file);
  fill.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = 0; CREATE TABLE t(id INTEGER PRIMARY KEY, x); WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n LIMIT 5000) INSERT INTO t SELECT i, 'old' || hex(zeroblob(400)) FROM n");
  fill.close();
  const db = new DatabaseSync(file), change = db.prepare("UPDATE t SET x = 'new' WHERE id = ?");
  db.exec(`PRAGMA cache_size = ${cache}`);
  for (const { id } of db.prepare('SELECT id FROM t').iterate()) if (id === 1) change.run(1); else if (id > 1 && id % 1000 === 0) assert.deepStrictEqual(one(db, 'SELECT x FROM t WHERE id = 1'), ['new'], `at ${id}`);
  db.exec("UPDATE t SET x = x || 'er' WHERE id < 3");
  assert.deepStrictEqual(one(db, 'SELECT x FROM t WHERE id = 1'), ['newer']);
  db.close();
}
fs.rmSync(dir, { recursive: true });
console.log('ok');
