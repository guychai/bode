// What tools/sqlitefuzz.mjs kills in the midst of its work, or whose calls of the system fail while it goes on, and what then looks at the files.
//   crash.js new DIR MODE SEED | write DIR MODE SEED SYNC | go-on DIR MODE SEED | look DIR FIRST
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
} else if (what === 'go-on') {
  // the same while calls of the system fail: after each transaction this connection and a new one must see all of it, or nothing. Prints the numbers that may be in the files at the end
  let x = +seed, db, may = new Set([0]), errors = 0, left; const rnd = (n) => (x = x * 48271 % 2147483647) % n, both = !/WAL|MEMORY/.test(mode) && (seed >> 2) % 2 === 0, dbs = both ? ['main', 'o'] : ['main'], bad = [], log = [];
  /** Tries it, up to `times` times. */
  const attempt = (name, f, times = 1) => { for (let i = 1; ; i++) try { return f(); } catch (e) { errors++; log.push(`${name}: ${e.message}${db?.isOpen ? `, in a transaction: ${db.isTransaction}` : ''}`); if (i === times) return; } };
  const connect = () => { const c = new DatabaseSync(files[0]); try { if (both) c.exec(`ATTACH '${files[1]}' AS o`); return c; } catch (e) { c.close(); throw e; } };
  const open = () => {
    db = attempt('open', connect, 20); if (!db) throw Error('it cannot be opened');
    for (const d of dbs) attempt('settings', () => db.exec(`PRAGMA ${d}.synchronous = ${1 + seed % 2}; PRAGMA ${d}.cache_size = 10; PRAGMA ${d}.cache_spill = ${(seed >> 3) % 2 ? 12 : 1}; PRAGMA wal_autocheckpoint = 8; PRAGMA ${d}.journal_mode = ${mode}`), 20);
  };
  const see = (who, c) => {
    const l = dbs.map((d) => attempt(`${who} reads`, () => c.prepare(`SELECT c.*, (SELECT total(a * 7 + b + length(v)) FROM ${d}.t) ts, (SELECT count(*) FROM ${d}.t) tk FROM ${d}.c`).get(), 20));
    if (l.includes(undefined)) bad.push(`${who} cannot read`); else if (l.some((r) => r.s !== r.ts || r.k !== r.tk || r.n !== l[0].n || !may.has(r.n))) bad.push(`${who} sees ${JSON.stringify(l)}, may be ${[...may]}`); else return l[0].n;
  };
  // (a log that could not be synced has the transaction, which counts for whoever reads the log anew if nothing was written over it)
  const anew = () => { if (mode === 'WAL' && left) may.add(left); };
  open();
  for (let n = 1; n <= 10 && !bad.length; n++) {
    let stage = 'BEGIN';
    try {
      db.exec('BEGIN'); stage = 'a change';
      for (const d of dbs) {
        for (let i = 0; i < 4; i++) db.exec(`INSERT OR REPLACE INTO ${d}.t VALUES (${rnd(300)}, ${n}, '${'v'.repeat(rnd(rnd(4) ? 200 : 4000))}')`);
        if (n % 3 === 0) db.exec(`SAVEPOINT s; UPDATE ${d}.t SET v = v || 'x' WHERE a % 3 = 0; DELETE FROM ${d}.t WHERE a % 5 = 2; ${n % 2 ? 'ROLLBACK TO s;' : ''} RELEASE s`);
        if (n % 5 === 0) db.exec(`DELETE FROM ${d}.t WHERE a % 4 = 1`);
        db.exec(`PRAGMA ${d}.incremental_vacuum; UPDATE ${d}.c SET n = ${n}, s = (SELECT total(a * 7 + b + length(v)) FROM ${d}.t), k = (SELECT count(*) FROM ${d}.t)`);
      }
      stage = 'COMMIT'; db.exec('COMMIT'); may = new Set([n]); left = undefined;
    } catch (e) {
      errors++; log.push(`${n}, ${stage}: ${e.message}, in a transaction: ${db.isTransaction}`); if (stage === 'COMMIT') may.add(left = n);
      if (db.isTransaction) attempt('ROLLBACK', () => db.exec('ROLLBACK'));
    }
    const mine = see('the writer', db), other = attempt('open', connect, 20), theirs = other && see('another', other); other?.close();
    if (!bad.length && mine !== theirs) bad.push(`the writer sees ${mine}, another ${theirs}`); may = new Set([mine]);
    if (bad.length) { bad[0] = `${n}: ${bad[0]}`; break; }
    if (n % 6 === 0 && mode === 'WAL') attempt('checkpoint', () => db.exec('PRAGMA wal_checkpoint(TRUNCATE)'));
    if (n === 7) attempt('VACUUM', () => db.exec('VACUUM'));
    if (n === 8) { attempt('close', () => db.close()); open(); anew(); }
  }
  attempt('close', () => db.close());
  anew();
  console.log(JSON.stringify({ may: [...may], errors, bad, log: log.slice(0, 6) }));
} else {
  // how far each file is, and whether it is whole; the order in which they are opened matters for a journal that counts for both
  const out = {}, both = [0, 1]; if (mode === '1') both.reverse();
  for (const i of both) try {
    const db = new DatabaseSync(files[i]), c = db.prepare('SELECT * FROM c').get(), t = db.prepare('SELECT total(a * 7 + b + length(v)) s, count(*) k FROM t').get(), w = db.prepare('PRAGMA integrity_check').get().integrity_check;
    out[i] = { n: c.n, whole: w !== 'ok' ? w : c.s === t.s && c.k === t.k ? 'ok' : 'half a transaction' }; db.close();
  } catch (e) { out[i] = { n: -1, whole: e.message }; }
  console.log(JSON.stringify([out[0], out[1]]));
}
