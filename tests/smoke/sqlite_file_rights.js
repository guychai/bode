// The files beside a database belong to those that the database belongs to: its log, the index of that and its journal have its permissions.
// And databases that may only be read, or lie in a folder in which nothing may be made.
'use strict';
const { DatabaseSync } = require('node:sqlite'), fs = require('fs'), os = require('os'), path = require('path');
const { spawnSync } = require('child_process');
const t = (g) => { try { return g(); } catch (e) { return `${e.errcode} ${e.message}`; } };
// (permissions do not stop root, as in a container, so the test goes on as nobody)
if (process.getuid() === 0) { process.setgroups([]); process.setgid(65534); process.setuid(65534); }
const count = (db) => t(() => db.prepare('SELECT count(*) n FROM t').get().n);
// (connections of one process share what they may do with the index, so the others are processes)
if (process.argv[2]) {
  const [,, file, readOnly, ...steps] = process.argv, db = new DatabaseSync(file, { readOnly: readOnly === 'true' });
  console.log(readOnly, count(db), ...steps.map((q) => t(() => JSON.stringify(db.prepare(q).all()))), count(db)); db.close();
  return;
}
const child = (...a) => { const r = spawnSync(process.execPath, ['--no-warnings', __filename, ...a.map(String)], { encoding: 'utf8' }); return r.stdout.trim() + r.stderr; };
process.umask(0o022);
const top = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-rights-'));
const mode = (f) => fs.existsSync(f) ? (fs.statSync(f).mode & 0o777).toString(8) : '-';
let n = 0;
const make = (wal) => {
  const dir = path.join(top, 'd' + n++), f = path.join(dir, 'x.db'); fs.mkdirSync(dir);
  const db = new DatabaseSync(f); if (wal) db.exec('PRAGMA journal_mode = WAL'); db.exec('CREATE TABLE t(x); INSERT INTO t VALUES (1), (2)'); db.close();
  return [dir, f];
};
try {
  for (const m of [0o600, 0o640, 0o660, 0o644]) {
    const [, f] = make(true); fs.chmodSync(f, m);
    const db = new DatabaseSync(f); db.exec('INSERT INTO t VALUES (3)');
    console.log(mode(f), 'log', mode(f + '-wal'), 'index', mode(f + '-shm')); db.close();
    const [, g] = make(false); fs.chmodSync(g, m);
    const other = new DatabaseSync(g); other.exec('PRAGMA journal_mode = PERSIST; INSERT INTO t VALUES (3)');
    console.log(mode(g), 'journal', mode(g + '-journal')); other.close();
  }
  { // a reader that was there before the log, and then a writer
    const [dir, f] = make(true), r = new DatabaseSync(f, { readOnly: true });
    console.log(count(r), fs.readdirSync(dir).join());
    const w = new DatabaseSync(f); w.exec('INSERT INTO t VALUES (3)'); console.log(count(r)); w.exec('INSERT INTO t VALUES (4)'); console.log(count(r));
    w.close(); console.log(count(r)); r.close();
  }
  {
    // the folder may not be written, by all ways of keeping a journal
    for (const how of ['DELETE', 'TRUNCATE', 'PERSIST', 'MEMORY', 'WAL']) {
      const [dir, f] = make(false); fs.chmodSync(dir, 0o555); const db = new DatabaseSync(f);
      console.log(how, t(() => db.prepare('PRAGMA journal_mode = ' + how).get().journal_mode), t(() => db.prepare('INSERT INTO t VALUES (3)').run().changes),
        t(() => db.exec('BEGIN; INSERT INTO t VALUES (3)')), t(() => db.exec('COMMIT')), count(db)); db.close(); fs.chmodSync(dir, 0o755);
    }
    { const [dir, f] = make(true); fs.chmodSync(dir, 0o555); for (const readOnly of [true, false]) { const db = new DatabaseSync(f, { readOnly }); console.log('no log, folder closed', count(db)); db.close(); } fs.chmodSync(dir, 0o755); }
    // files that others write and we may only read, as those of a server of another user
    const [dir, f] = make(true), files = [f, f + '-wal', f + '-shm'];
    const w = new DatabaseSync(f); w.exec('PRAGMA wal_autocheckpoint = 0; INSERT INTO t VALUES (3)');
    for (const x of files) fs.chmodSync(x, 0o444); fs.chmodSync(dir, 0o555);
    const read = () => { for (const readOnly of [true, false]) console.log(child(f, readOnly, 'INSERT INTO t VALUES (9)', 'PRAGMA journal_mode')); };
    console.log('writer at work'); read(); w.exec('INSERT INTO t VALUES (4)'); read();
    w.exec('PRAGMA wal_checkpoint(TRUNCATE); INSERT INTO t VALUES (5)'); read();
    // the writer is gone, but not its log, and others come back while we read
    const left = path.join(top, 'left'), k = path.join(left, 'x.db'); fs.mkdirSync(left); for (const x of files) fs.copyFileSync(x, path.join(left, path.basename(x))); w.close(); fs.chmodSync(dir, 0o755);
    const kept = [k, k + '-wal', k + '-shm']; for (const x of kept) fs.chmodSync(x, 0o444); fs.chmodSync(left, 0o555);
    const s = new DatabaseSync(k, { readOnly: true }); console.log('writer gone', count(s), count(s), child(k, true));
    for (const x of kept) fs.chmodSync(x, 0o644);
    s.exec('BEGIN'); console.log(count(s), child(k, false, 'INSERT INTO t VALUES (6)', 'PRAGMA wal_checkpoint(TRUNCATE)'), count(s)); s.exec('COMMIT');
    console.log(count(s), child(k, false, 'INSERT INTO t VALUES (7)', 'PRAGMA wal_checkpoint(TRUNCATE)', 'INSERT INTO t VALUES (8)'), count(s), count(s)); s.close(); fs.chmodSync(left, 0o755);
  }
} catch (e) { console.log(e); } finally {
  fs.rmSync(top, { recursive: true, force: true });
}
