// node:sqlite: a cursor remembers where it stands, and a statement that runs again uses the memory of its last run.
// Rows at the end, at the beginning and between others, taken back, replaced, and by triggers that write into the same table meanwhile.
const { DatabaseSync } = require('node:sqlite');
const { createHash } = require('node:crypto');
const db = new DatabaseSync(':memory:');
let seed = 7;
const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
const sum = (sql) => createHash('sha256').update(JSON.stringify(db.prepare(sql).all())).digest('hex').slice(0, 16);
const show = (name, table) => console.log(name, db.prepare(`SELECT count(*) n, min(a) lo, max(a) hi FROM ${table}`).get(), sum(`SELECT * FROM ${table} ORDER BY a`), sum(`SELECT a FROM ${table} WHERE b >= 'n' ORDER BY b, a`), db.prepare('PRAGMA integrity_check').get().integrity_check);
const attempt = (f) => { try { return f(); } catch (err) { return `${err.code} ${err.errcode} ${err.message}`; } };

db.exec(`PRAGMA page_size = 512; CREATE TABLE t(a INTEGER PRIMARY KEY, b, c); CREATE INDEX tb ON t(b);
  CREATE TABLE plain(a INTEGER PRIMARY KEY, b, c); CREATE TABLE counted(a INTEGER PRIMARY KEY AUTOINCREMENT, b, c); CREATE TABLE names(a TEXT PRIMARY KEY, b, c) WITHOUT ROWID`);
for (const table of ['plain', 't', 'counted']) {
  const append = db.prepare(`INSERT INTO ${table}(b, c) VALUES(?, ?)`), at = db.prepare(`INSERT INTO ${table} VALUES(?, ?, ?)`), or = db.prepare(`INSERT OR REPLACE INTO ${table} VALUES(?, ?, ?)`);
  const drop = db.prepare(`DELETE FROM ${table} WHERE a = ?`), change = db.prepare(`UPDATE ${table} SET a = ? WHERE a = ?`), some = db.prepare(`DELETE FROM ${table} WHERE a BETWEEN ? AND ?`), last = db.prepare(`SELECT max(a) m FROM ${table}`);
  let failed = 0;
  const run = (st, ...args) => { try { st.run(...args); } catch (err) { if (err.errcode !== 1555) throw err; failed++; } };
  for (let i = 0; i < 6000; i++) {
    const text = 'name ' + random(1e6) + 'x'.repeat(random(20) === 0 ? random(1500) : random(12)), top = last.get().m ?? 0;
    switch (random(12)) {
      case 0: run(at, top + 1 + random(3), text, i); break;
      case 1: run(at, random(top + 5) - 2, text, i); break;
      case 2: run(or, random(top + 5), text, i); break;
      case 3: run(or, top, text, i); break;
      case 4: run(drop, top); break;
      case 5: run(drop, random(top + 1)); break;
      case 6: run(change, top + 1, random(top + 1)); break;
      case 7: if (random(8) === 0) run(some, top - random(60), top); break;
      case 8: db.exec('BEGIN'); append.run(text, i); append.run('taken back', i); db.exec(random(2) ? 'ROLLBACK' : 'COMMIT'); append.run('after it', i); break;
      default: append.run(text, i);
    }
  }
  console.log('refused', failed);
  show(table, table);
}

// many rows with one statement: into an empty table, behind others, among others, from the table itself
const many = (n) => `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n LIMIT ${n})`;
db.exec('CREATE TABLE m(a INTEGER PRIMARY KEY, b, c)');
db.exec(`${many(500)} INSERT INTO m(b, c) SELECT 'name ' || i, i FROM n`);
db.exec(`${many(500)} INSERT INTO m SELECT 1000 + i * 3, 'name ' || i, i FROM n`);
db.exec(`${many(700)} INSERT INTO m SELECT 5000 - i * 2, 'down ' || i, i FROM n`);
db.exec(`${many(900)} INSERT OR IGNORE INTO m SELECT 1000 + i, 'between ' || i, i FROM n`);
db.exec('INSERT INTO m(b, c) SELECT b, a FROM m');
db.exec('INSERT INTO m SELECT a + 100000, b, c FROM m ORDER BY a DESC');
show('many', 'm');
console.log(attempt(() => db.exec(`${many(50)} INSERT INTO m SELECT CASE i WHEN 40 THEN 3 ELSE 300000 + i END, 'half', i FROM n`)));
console.log(attempt(() => db.exec(`${many(50)} INSERT OR FAIL INTO m SELECT CASE i WHEN 40 THEN 3 ELSE 400000 + i END, 'half', i FROM n`)));
db.exec("INSERT INTO m(b) VALUES('next')");
show('half', 'm');
db.exec('INSERT INTO m VALUES(9223372036854775807, 1, 1)');
db.exec("INSERT INTO m(b) VALUES('anywhere')");
console.log(db.prepare("SELECT count(*) n, a < 9223372036854775807 AND a > 0 ok FROM m WHERE b = 'anywhere'").get());

// a trigger that writes into the table while a row is on its way
db.exec(`CREATE TABLE r(a INTEGER PRIMARY KEY, b, c); CREATE TRIGGER before BEFORE INSERT ON r WHEN new.c % 3 = 0 AND new.c < 1000 BEGIN INSERT INTO r(b, c) VALUES('before', 1000 + new.c); DELETE FROM r WHERE a = new.c; END;
  CREATE TRIGGER after AFTER INSERT ON r WHEN new.c % 5 = 0 AND new.c < 1000 BEGIN INSERT INTO r(b, c) SELECT 'after', 2000 + c FROM r WHERE a > new.a - 3; END`);
const row = db.prepare('INSERT INTO r(b, c) VALUES(?, ?)');
console.log(attempt(() => { for (let i = 1; i < 400; i++) attempt(() => row.run('row', i)); return 'done'; }));
db.exec(`${many(300)} INSERT INTO r(b, c) SELECT 'all', i FROM n WHERE i % 3`);
show('triggers', 'r');

// what a run leaves behind does not show in the next one
const both = db.prepare('SELECT ? AS x, (SELECT b FROM plain WHERE a = ?) AS y, zeroblob(?) AS z');
for (const args of [[1, 1, 3], ['a', null, null], [null], []]) console.log(both.get(...args));
const wide = db.prepare('INSERT INTO names VALUES(?, ?, ?)'), read = db.prepare('SELECT length(b) n, c FROM names WHERE a = ?');
for (const n of [10, 200000, 3, 70000, 0]) { wide.run(`k${n}`, 'w'.repeat(n), n); console.log(read.get(`k${n}`), read.get('none')); }
console.log(attempt(() => wide.run('k3', 1, 1)), wide.run('k4', 1, 1).changes, read.get('k4'));
db.exec('ALTER TABLE names ADD COLUMN d DEFAULT 5');
console.log(db.prepare('SELECT * FROM names WHERE c < 5').all(), read.get('k3'));
const each = db.prepare("SELECT value, (SELECT count(*) FROM json_each('[1,2]') WHERE value = o.value) n FROM json_each(?) o");
for (const list of ['[1,2,3]', '[]', '[2]', 'broken', '[1]']) console.log(attempt(() => each.all(list)));
const left = db.prepare('SELECT m.a, x.b FROM (SELECT 1 a UNION ALL SELECT 600000) m LEFT JOIN plain x ON x.a = m.a');
console.log(left.all().length, left.all()[1], left.iterate().next().value.a, left.all()[1]);

// parameters: fewer than there are, by number, by name, and of all kinds
const two = db.prepare('SELECT ? a, ? b');
console.log(two.get(), two.get('x'), two.get('x', 2), two.get(null, new Uint8Array(2)), two.get(true, 5n), attempt(() => two.get(1, 2, 3)), attempt(() => two.get(1, {})), attempt(() => two.get(1, Symbol())));
const twice = db.prepare('SELECT ?2 a, ?1 b, ?2 c');
console.log(twice.get(1, 2), twice.get('one'), attempt(() => twice.get({ '?2': 4 })));
const named = db.prepare('SELECT $a a, ? b, :c c');
console.log(named.get({ a: 1, c: 3 }, 2), named.get(7), named.all({ $a: 'x' }), [...named.iterate({ c: 1 }, 5)]);
for (const big of [false, true]) { row.setReadBigInts(big); const r = row.run('end', 1001); console.log(Object.keys(r), typeof r.changes, typeof r.lastInsertRowid, Object.getPrototypeOf(r) === Object.prototype, Object.getOwnPropertyDescriptor(r, 'changes')); }
