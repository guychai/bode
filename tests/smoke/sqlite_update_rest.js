// UPDATE of some columns: the others stay what they are, whatever they are, wherever the row lies, and whether the row is old enough to have them.
const { DatabaseSync } = require('node:sqlite'), { createHash } = require('node:crypto');
const show = (v) => v instanceof Uint8Array ? 'x' + Buffer.from(v.slice(0, 8)).toString('hex') + '/' + v.length : typeof v === 'string' && v.length > 20 ? v.slice(0, 8) + '/' + v.length : v === null ? '-' : Object.is(v, -0) ? '-0' : `${v}`;
for (const encoding of ['UTF-8', 'UTF-16le']) for (const size of [512, 4096]) {
  const d = new DatabaseSync(':memory:'), run = (sql, ...a) => { let r; try { r = d.prepare(sql).run(...a).changes; } catch (e) { r = e.message; } return r; };
  d.exec(`PRAGMA encoding='${encoding}'; PRAGMA page_size=${size}; CREATE TABLE t(a TEXT, r REAL, id INTEGER PRIMARY KEY, n INT CHECK (n < 1000 OR w IS NULL), w, b BLOB, z NUMERIC DEFAULT 'nought'); CREATE INDEX i ON t(n, a); CREATE INDEX j ON t(w) WHERE r > 3; CREATE INDEX k ON t(length(b))`);
  const put = d.prepare('INSERT INTO t(a, r, id, n, w, b) VALUES (?, ?, ?, ?, ?, ?)');
  const values = [null, 0, 1, -1, 127, 128, -32769, 2 ** 40, 2 ** 53, 1.5, -0, 1e300, 5e-324, Infinity, '', 'a', 'é𝒳', 'x'.repeat(300), 'long'.repeat(size), Buffer.alloc(0), Buffer.from([0, 255]), Buffer.alloc(size * 3, 7)];
  values.forEach((v, i) => { for (const [j, w] of [values[(i * 7 + 3) % values.length], values[(i * 5 + 1) % values.length]].entries()) put.run(v, w, i * 2 + j, i * 3, j ? v : w, v); });
  d.exec("ALTER TABLE t ADD COLUMN added TEXT DEFAULT 'since'; ALTER TABLE t ADD COLUMN real REAL DEFAULT 3; ALTER TABLE t ADD COLUMN bare; ALTER TABLE t ADD COLUMN num NUMERIC DEFAULT '12'");
  const look = (what) => {
    const rows = d.prepare('SELECT *, typeof(r) AS tr, typeof(real) AS tt, typeof(num) AS tn, typeof(w) AS tw FROM t ORDER BY id').all().map((o) => Object.values(o).map(show).join(' '));
    console.log(encoding, size, what, rows.length, createHash('md5').update(rows.join('\n')).digest('hex'), rows[5], '|', rows[36], d.prepare('PRAGMA integrity_check').get().integrity_check, Object.values(d.prepare("SELECT count(*), sum(r > 3) FROM t WHERE n >= 0").get()).join());
  };
  look('at first');
  for (const sql of ["UPDATE t SET a = a || '!'", "UPDATE t SET z = id WHERE id % 3 = 0", 'UPDATE t SET n = n + 1', 'UPDATE t SET n = 2000 WHERE id = 7', "UPDATE t SET w = 'w' || id WHERE id < 9", 'UPDATE t SET b = NULL WHERE id = 40', 'UPDATE t SET r = 4 WHERE id % 5 = 1', "UPDATE t SET added = 'new' WHERE id % 4 = 0",
    'UPDATE t SET bare = id WHERE id % 7 = 2', 'UPDATE t SET num = num + 1, a = NULL WHERE id > 30', "UPDATE t SET real = '7' WHERE id = 5", 'UPDATE t SET n = r, r = n WHERE id BETWEEN 10 AND 20', 'UPDATE t SET id = id + 100 WHERE id = 3', 'UPDATE OR REPLACE t SET id = 6 WHERE id = 5', 'UPDATE t SET a = q.x FROM (SELECT id AS i, z AS x FROM t) AS q WHERE q.i = t.id AND t.id > 38',
    "INSERT INTO t(id, a) VALUES (8, 'up') ON CONFLICT(id) DO UPDATE SET a = excluded.a || '/' || t.n, bare = coalesce(bare, 0) + 1", "UPDATE t SET a = 'q' WHERE id = 9 RETURNING id", 'UPDATE t SET (z, bare) = (SELECT max(id), min(n) FROM t) WHERE id = 11', 'UPDATE t SET z = (SELECT count(*) FROM t AS x WHERE x.a = t.a) WHERE id < 20', 'UPDATE t SET b = zeroblob(length(b) * 2) WHERE length(b) > 100']) look(`${sql}: ${run(sql)}`);
  // with triggers, and over and over in one row
  const one = d.prepare('UPDATE t SET z = ? WHERE id = ?'); d.exec('BEGIN'); for (let i = 0; i < 500; i++) one.run(i % 3 ? 'z'.repeat(i) : i, 36 - i % 2); d.exec('COMMIT'); look('one row');
  d.exec('CREATE TABLE log(l); CREATE TRIGGER g AFTER UPDATE ON t BEGIN INSERT INTO log VALUES (typeof(old.b) || length(new.a) || new.added); END'); run("UPDATE t SET n = 5 WHERE id < 12"); look('trigger'); console.log(Object.values(d.prepare("SELECT group_concat(l) FROM log").get()).join());
  d.exec('DROP TRIGGER g; ALTER TABLE t DROP COLUMN z'); look('dropped'); run("UPDATE t SET added = 'last' WHERE id > 12"); look('updated');
  const s = d.createSession(); run('UPDATE t SET bare = 9 WHERE id = 14'); console.log(Buffer.from(s.changeset()).toString('hex').slice(0, 200)); s.close(); d.close();
}
