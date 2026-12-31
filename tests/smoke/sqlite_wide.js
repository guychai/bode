// Large rows, of which only the asked columns are read.
const { DatabaseSync } = require('node:sqlite'), { createHash } = require('crypto');
const sum = (rows) => createHash('sha256').update(JSON.stringify(rows, (k, v) => (v instanceof Uint8Array || v?.type === 'Buffer' ? Buffer.from(v).toString('base64') : typeof v === 'bigint' ? `${v}n` : v))).digest('hex').slice(0, 12);
const text = (n, seed) => { let s = ''; for (let i = 0; s.length < n; i++) s += `${(i * 7919 + seed) % 100003} `; return s.slice(0, n); };
for (const [encoding, page] of [['UTF-8', 4096], ['UTF-8', 512], ['UTF-16le', 1024]]) {
  const db = new DatabaseSync(':memory:');
  db.exec(`PRAGMA encoding = '${encoding}'; PRAGMA page_size = ${page}; CREATE TABLE t(id INTEGER PRIMARY KEY, a, r REAL, body, mid, blob, tail)`);
  const put = db.prepare('INSERT INTO t VALUES(?, ?, ?, ?, ?, ?, ?)');
  let id = 0;
  for (const n of [0, 1, 200, 240, 256, 480, 990, 1010, 1024, 1025, 2000, 4000, 4061, 4062, 5000, 20000, 70000]) for (const other of [0, 3, 300, 9000]) put.run(++id, id % 5 ? n : null, id / 4, text(n, id), id % 3 ? -id * 2 ** 33 : id / 3, Buffer.from(text(other, n)), id % 7 ? `é${id}` : null);
  const show = (q, ...args) => { const s = db.prepare(q), rows = s.all(...args); console.log(q.length > 90 ? `${q.slice(0, 87)}...` : q, rows.length, sum(rows)); };
  console.log(encoding, page);
  show('SELECT * FROM t');
  for (const c of ['a', 'r', 'body', 'mid', 'blob', 'tail']) {
    show(`SELECT ${c} FROM t`);
    show(`SELECT typeof(${c}), length(${c}), octet_length(${c}), ${c} IS NULL, ${c} IS NOT NULL, ${c} NOT NULL FROM t`);
    show(`SELECT count(*) FROM t WHERE ${c} IS NULL OR length(${c}) > 1000`);
    show(`SELECT id FROM t WHERE typeof(${c}) = 'text' AND octet_length(${c}) % 2 ORDER BY length(${c}), id`);
  }
  show('SELECT tail, body, a, tail, blob FROM t ORDER BY id DESC');
  show('SELECT length(CASE WHEN a > 1000 THEN body ELSE blob END), typeof(coalesce(tail, blob)), length(ifnull(tail, body)) FROM t');
  show('SELECT max(length(body)), min(length(blob)), sum(length(body)), group_concat(typeof(tail)) FROM t GROUP BY a');
  show('SELECT x.id, y.id FROM t x JOIN t y ON x.tail = y.tail AND length(x.body) = length(y.body)');
  show("SELECT id, substr(body, -5), hex(substr(blob, -3)) FROM t WHERE body LIKE '%7919%'");
  show('SELECT (SELECT length(body) FROM t y WHERE y.id = x.id + 1), length(x.body) FROM t x');
  // changed while they are read
  db.exec('UPDATE t SET body = body || tail WHERE length(blob) = 300; UPDATE t SET tail = length(body) WHERE body IS NOT NULL AND id % 2; UPDATE t SET a = octet_length(blob)');
  show('SELECT * FROM t');
  const seen = [];
  for (const row of db.prepare('SELECT id, a, body, tail FROM t').iterate()) {
    if (row.id % 10 === 0) db.prepare('UPDATE t SET body = ?, tail = ? WHERE id IN (?, ?)').run(text(3000 + row.id, 1), 'new', row.id, row.id + 1);
    if (row.id % 17 === 0) db.prepare('DELETE FROM t WHERE id = ?').run(row.id + 3);
    seen.push([row.id, row.a, row.body?.length, row.tail]);
  }
  console.log('read and changed', seen.length, sum(seen));
  // keys of many bytes, and rows whose header is long
  db.exec('CREATE INDEX i1 ON t(body, id); CREATE INDEX i2 ON t(tail, blob); CREATE INDEX i3 ON t(length(body), typeof(blob))');
  show('SELECT id, tail FROM t WHERE body > ? ORDER BY body', text(3, 40));
  show('SELECT id, length(blob) FROM t WHERE tail = ? ORDER BY blob', 'new');
  show('SELECT length(body), typeof(blob) FROM t WHERE length(body) BETWEEN 1000 AND 5000');
  db.exec(`CREATE TABLE w(${Array.from({ length: 700 }, (_, i) => `c${i}`).join(', ')}); ALTER TABLE w ADD COLUMN late DEFAULT '${'d'.repeat(2000)}'`);
  db.prepare(`INSERT INTO w(${Array.from({ length: 700 }, (_, i) => `c${i}`).join(', ')}) VALUES(${Array.from({ length: 700 }, (_, i) => (i % 9 ? i : `'${'x'.repeat(i)}'`)).join(', ')})`).run();
  db.exec('INSERT INTO w(c3, c699) VALUES(1, zeroblob(3000))');
  show('SELECT c0, c3, length(c9), c350, typeof(c693), c699, length(late), octet_length(late), late IS NULL FROM w');
  show('SELECT * FROM w');
  console.log(db.prepare('PRAGMA integrity_check').get().integrity_check);
}
