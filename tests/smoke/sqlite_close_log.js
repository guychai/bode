// Closing a connection leaves the write-ahead log alone while others have the database open. The last one puts it away.
const { DatabaseSync } = require('node:sqlite')
const fs = require('fs'), os = require('os'), path = require('path')
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-'))
const file = path.join(dir, 'a.db')
const open = () => { const db = new DatabaseSync(file); db.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0'); return db }
const a = open(), b = open()
a.exec('CREATE TABLE t(a, b); INSERT INTO t VALUES(1, 2)')
const before = fs.readFileSync(file)
const log = fs.statSync(file + '-wal').size
b.exec('INSERT INTO t VALUES(3, 4)')
b.close()
console.log(before.equals(fs.readFileSync(file)), fs.statSync(file + '-wal').size > log)
// a reader of a log that nobody has put back stands in the way of cutting it off
const c = open()
const rows = a.prepare('SELECT a FROM t').iterate()
console.log(rows.next().value.a)
console.log(Object.values(c.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get()).map((v) => v > 0))
console.log(rows.next().value.a, rows.next().done)
console.log(Object.values(c.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get()))
c.close()
console.log(fs.existsSync(file + '-wal'))
a.close()
console.log(fs.existsSync(file + '-wal'), new DatabaseSync(file).prepare('SELECT count(*) n FROM t').get().n)
fs.rmSync(dir, { recursive: true })
// the log is copied back after a commit of one's own, not after reading, nor while something still reads
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-')), file = path.join(dir, 'b.db'), a = new DatabaseSync(file), b = new DatabaseSync(file)
  a.exec('PRAGMA journal_mode=WAL; CREATE TABLE t(a); INSERT INTO t VALUES(1), (2)')
  const same = (f) => { const was = fs.readFileSync(file); f(); return was.equals(fs.readFileSync(file)) }
  a.exec('PRAGMA wal_autocheckpoint=0; INSERT INTO t VALUES(3)')
  b.exec('PRAGMA wal_autocheckpoint=1')
  console.log(same(() => b.prepare('SELECT * FROM t').all()))
  const rows = b.prepare('SELECT * FROM t').iterate()
  rows.next()
  console.log(same(() => b.exec('INSERT INTO t VALUES(4)')), same(() => { for (const _ of rows); }))
  console.log(same(() => b.exec('INSERT INTO t VALUES(5)')))
  a.close(); b.close()
  fs.rmSync(dir, { recursive: true })
}
