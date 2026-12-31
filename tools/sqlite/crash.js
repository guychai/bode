// What tools/sqlitefuzz.mjs kills in the midst of its work, and what then looks at the files.
//   crash.js new DIR MODE SEED | write DIR MODE SEED SYNC | look DIR FIRST
'use strict';
const { DatabaseSync } = require('node:sqlite'), fs = require('node:fs');
const [, , what, dir, mode, seed, sync] = process.argv, files = [`${dir}/a.db`, `${dir}/b.db`];
if (what === 'new') {
  for (const f of fs.readdirSync(dir)) if (/^[ab]\.db/.test(f)) fs.rmSync(`${dir}/${f}`);
  for (const f of files) { const db = new DatabaseSync(f); db.exec(`PRAGMA page_size = 1024; PRAGMA auto_vacuum = ${seed % 3}; PRAGMA journal_mode = ${mode}; CREATE TABLE t(a INTEGER PRIMARY KEY, b, v); CREATE INDEX i ON t(v, b); CREATE TABLE c(n, s, k); INSERT INTO c VALUES (0, 0, 0)`); db.close(); }
} else if (what === 'write') {
  // each transaction counts in both files, and notes a sum of what is in the table. With a log only the first file is written: a transaction over several is not one there
  let x = +seed; const rnd = (n) => (x = x * 48271 % 2147483647) % n, both = mode !== 'WAL' && (seed >> 2) % 2 === 0, db = new DatabaseSync(files[0]);
  if (both) db.exec(`ATTACH '${files[1]}' AS o`);
  for (const d of both ? ['main', 'o'] : ['main']) db.exec(`PRAGMA ${d}.journal_mode = ${mode}; PRAGMA ${d}.synchronous = ${sync}; PRAGMA ${d}.cache_size = 10; PRAGMA wal_autocheckpoint = 8`);
  for (let n = 1; n <= 12; n++) {
    db.exec('BEGIN');
    for (const d of both ? ['main', 'o'] : ['main']) {
      for (let i = 0; i < 4; i++) db.exec(`INSERT OR REPLACE INTO ${d}.t VALUES (${rnd(300)}, ${n}, '${'v'.repeat(rnd(rnd(4) ? 200 : 4000))}')`);
      if (n % 5 === 0) db.exec(`DELETE FROM ${d}.t WHERE a % 4 = 1`);
      db.exec(`PRAGMA ${d}.incremental_vacuum; UPDATE ${d}.c SET n = ${n}, s = (SELECT total(a * 7 + b + length(v)) FROM ${d}.t), k = (SELECT count(*) FROM ${d}.t)`);
    }
    db.exec('COMMIT'); fs.writeSync(1, `done ${n}\n`);
    if (n % 6 === 0 && mode === 'WAL') db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  }
  db.close();
} else {
  // how far each file is, and whether it is whole; the order in which they are opened matters for a journal that counts for both
  const out = {}, both = [0, 1]; if (mode === '1') both.reverse();
  for (const i of both) try {
    const db = new DatabaseSync(files[i]), c = db.prepare('SELECT * FROM c').get(), t = db.prepare('SELECT total(a * 7 + b + length(v)) s, count(*) k FROM t').get(), w = db.prepare('PRAGMA integrity_check').get().integrity_check;
    out[i] = { n: c.n, whole: w !== 'ok' ? w : c.s === t.s && c.k === t.k ? 'ok' : 'half a transaction' }; db.close();
  } catch (e) { out[i] = { n: -1, whole: e.message }; }
  console.log(JSON.stringify([out[0], out[1]]));
}
