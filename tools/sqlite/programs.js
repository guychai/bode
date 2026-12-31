// Random programs for node:sqlite: the same in both programs, which say what each statement gives. See tools/sqlitefuzz.mjs.
//   programs.js KIND DIRECTORY SEED...
'use strict';
const { DatabaseSync } = require('node:sqlite'), fs = require('node:fs'), crypto = require('node:crypto');
const [, , kind, dir, ...seeds] = process.argv, sha = (text) => crypto.createHash('sha1').update(text).digest('hex').slice(0, 8);
const val = (v) => (v instanceof Uint8Array ? Buffer.from(v).toString('hex') : v), lines = [];

/** What a program needs: random numbers, a file that is not there yet, and functions that note what a statement gives. */
function setup(seed) {
  let x = seed * 2654435761 >>> 0 || 1;
  const rnd = (n) => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x % n; };
  const file = `${dir}/${kind}.db`, other = `${dir}/${kind}-o.db`;
  const clean = () => { for (const f of [file, other]) for (const e of ['', '-journal', '-wal', '-shm']) fs.rmSync(f + e, { force: true }); };
  const note = (what, r) => { r = JSON.stringify(r).replaceAll(dir, ''); lines.push(`${what.replaceAll(dir, '').slice(0, 170)} -> ${r.length > 160 ? `${sha(r)} ${r.slice(0, 150)}` : r}`); };
  const go = (db, sql) => { let r = 'ok'; try { db.exec(sql); } catch (e) { r = e.message; } note(sql, r); };
  const say = (db, sql, of = (rows) => rows) => { let r; try { r = of(db.prepare(sql).all().map((o) => Object.values(o).map(val))); } catch (e) { r = e.message; } note(sql, r); };
  const whole = (db) => { let w; try { w = db.prepare('PRAGMA integrity_check').all().map((o) => o.integrity_check).join('; '); } catch (e) { w = e.message; } if (w !== 'ok') lines.push(`DAMAGED ${w.slice(0, 300)}`); };
  clean();
  return { rnd, file, other, clean, note, go, say, whole };
}
/** Goes on with one of several open iterators. */
function advance(its, k, m, note) {
  const [what, it] = its[k], got = []; let done = false;
  try { for (let j = 0; j < m && !done; j++) { const r = it.next(); if (r.done) done = true; else got.push(Object.values(r.value)); } note(`next ${what}`, [done, got.length, got.slice(-2), sha(JSON.stringify(got))]); }
  catch (e) { done = true; note(`next ${what}`, e.message); }
  if (done) its.splice(k, 1);
}
const numbers = (from, n) => `WITH RECURSIVE n(i) AS (SELECT ${from} UNION ALL SELECT i + 1 FROM n LIMIT ${n})`;

const kinds = {
  // transactions and savepoints with next to no memory, in files that get shorter and longer
  pages(seed) {
    const { rnd, file, clean, go, say, whole } = setup(seed), db = new DatabaseSync([file, '', ':memory:'][Math.max(0, rnd(5) - 2)]), run = (sql) => go(db, sql);
    run(`PRAGMA page_size=${512 << rnd(4)}; PRAGMA auto_vacuum=${rnd(3)}; PRAGMA journal_mode=${['WAL', 'WAL', 'WAL', 'DELETE', 'TRUNCATE', 'PERSIST', 'MEMORY'][rnd(7)]}; PRAGMA synchronous=0; PRAGMA cache_size=${rnd(4) ? 10 : -2000}; PRAGMA cache_spill=${rnd(8) ? 10 : 0}`);
    if (process.env.ROOMY) db.exec('PRAGMA cache_size=-200000; PRAGMA temp.cache_size=-200000'); // (says the same, or little memory makes a difference)
    const temp = rnd(3) === 0; run(`CREATE ${temp ? 'TEMP ' : ''}TABLE t(a INTEGER PRIMARY KEY, b, c); CREATE TABLE u(k PRIMARY KEY, v) WITHOUT ROWID`); if (rnd(2)) run('CREATE INDEX i ON t(b, c)');
    let open = 0, tx = false;
    for (let i = 15 + rnd(40); i > 0; i--) {
      const m = 1 + rnd(400), len = rnd(6) ? rnd(300) : rnd(9000), o = rnd(3000);
      switch (rnd(17)) {
        case 0: if (!tx) { run('BEGIN'); tx = true; } break;
        case 1: if (tx) { run(rnd(3) ? 'COMMIT' : 'ROLLBACK'); tx = false; open = 0; } break;
        case 2: case 3: run(`SAVEPOINT s${open++}`); tx = true; break;
        case 4: if (open) { const q = rnd(open); run(`ROLLBACK TO s${q}`); open = q + 1; } break;
        case 5: if (open) { const q = rnd(open); run(`RELEASE s${q}`); open = q; if (!db.isTransaction) tx = false; } break;
        case 6: run(`DELETE FROM t WHERE a % ${2 + rnd(5)} = 0 AND a > ${o}`); break;
        case 7: run(`UPDATE t SET b = b || '${'u'.repeat(rnd(40))}', c = zeroblob(${len}) WHERE a % ${1 + rnd(4)} = 0`); break;
        case 8: run(`PRAGMA incremental_vacuum${rnd(2) ? `(${1 + rnd(20)})` : ''}`); break;
        case 9: run(`DELETE FROM u WHERE k > 'k${rnd(9)}'`); break;
        case 10: run(`INSERT INTO t(b, c) SELECT b, c || 'z' FROM t ORDER BY a LIMIT ${m}`); break;
        case 11: say(db, 'SELECT count(*), sum(a), sum(length(b)), sum(length(c)) FROM t'); break;
        case 12: run(`CREATE TABLE IF NOT EXISTS w${rnd(4)}(x, y UNIQUE)`); run(`DROP TABLE IF EXISTS w${rnd(4)}`); break;
        // (SQLite 3.54.1 loses parts of long texts in temporary tables when such a statement ends early after a transaction that was undone)
        case 13: if (!temp) run(`INSERT OR FAIL INTO t(a, b) ${numbers(o, m)} SELECT i, 'f' || i FROM n`); break;
        default: run(`INSERT OR REPLACE INTO ${rnd(2) ? 't(a, b)' : 'u(k, v)'} ${numbers(1, m)} SELECT (i * 7919 + ${o}) % 3000, 'k' || i || replace(hex(zeroblob(${len >> 1})), '0', 'q') FROM n`);
      }
      whole(db);
    }
    if (tx) run(rnd(4) ? 'COMMIT' : 'ROLLBACK');
    const all = () => { say(db, 'SELECT a, b, length(c) FROM t ORDER BY b, a'); say(db, 'SELECT * FROM u ORDER BY k'); };
    all(); if (!rnd(3)) { run('VACUUM'); whole(db); all(); }
    db.close(); clean();
  },

  // triggers, foreign keys, conflicts, indexes on expressions, a second database
  statements(seed) {
    const s = setup(seed), { rnd, file, other } = s, at = rnd(4) ? file : ':memory:', run = (sql) => s.go(db, sql), ask = (sql) => s.say(db, sql);
    let db = new DatabaseSync(at);
    const ps = 512 << rnd(4), wal = rnd(2);
    const ready = () => { run('PRAGMA synchronous=0'); run(`PRAGMA cache_size=${10}`); run(`ATTACH '${other}' AS o`); run('PRAGMA o.synchronous=0'); run(`PRAGMA o.cache_size=${10}`); run(`PRAGMA foreign_keys=${rnd(2)}`); run(`PRAGMA recursive_triggers=${rnd(2)}`); run(`PRAGMA secure_delete=${rnd(2)}`); run('CREATE TEMP TABLE IF NOT EXISTS e(p, q)'); };
    run(`PRAGMA page_size=${ps}`); run(`PRAGMA auto_vacuum=${rnd(3)}`); if (wal) run('PRAGMA journal_mode=WAL');
    ready();
    run('CREATE TABLE p(id INTEGER PRIMARY KEY, n UNIQUE, d)'); run('CREATE TABLE q(id INTEGER PRIMARY KEY, pid REFERENCES p(id) ON DELETE ' + ['CASCADE', 'SET NULL', 'NO ACTION'][rnd(3)] + ', e)'); run('CREATE INDEX qp ON q(pid)');
    run('CREATE TABLE o.p(a, b, PRIMARY KEY(a, b)) WITHOUT ROWID'); run('CREATE TABLE o.big(x)');
    if (rnd(2)) run(`CREATE INDEX p1 ON p(length(d)) WHERE id % 2`); if (rnd(2)) run('CREATE INDEX p2 ON p(d DESC, n)');
    if (rnd(2)) run(`CREATE TRIGGER t1 AFTER INSERT ON p BEGIN INSERT INTO q(pid, e) VALUES (new.id, substr(new.d, 1, 40)); END`);
    if (rnd(2)) run(`CREATE TRIGGER t2 AFTER DELETE ON q BEGIN UPDATE p SET d = d || 'x' WHERE id = old.pid; END`);
    if (rnd(3) === 0) run(`CREATE TRIGGER t3 BEFORE UPDATE ON p WHEN new.id % 50 = 7 BEGIN SELECT RAISE(${['IGNORE', "ABORT, 'no'", "FAIL, 'no'"][rnd(3)]}); END`);
    let open = 0, tx = false;
    const many = (m) => numbers(1, m);
    for (let i = 0, n = 12 + rnd(25); i < n; i++) {
      const m = 1 + rnd(200), len = rnd(5) ? rnd(200) : rnd(5000), o = rnd(900), or = ['', 'OR REPLACE ', 'OR IGNORE ', 'OR FAIL ', 'OR ABORT ', 'OR ROLLBACK '][rnd(6)];
      switch (rnd(20)) {
        case 0: if (!tx) { run('BEGIN'); tx = true; } break;
        case 1: if (tx) { run(rnd(3) ? 'COMMIT' : 'ROLLBACK'); tx = false; open = 0; } break;
        case 2: run(`SAVEPOINT s${open++}`); tx = true; break;
        case 3: if (open) { const q = rnd(open); run(`ROLLBACK TO s${q}`); open = q + 1; } break;
        case 4: if (open) { const q = rnd(open); run(`RELEASE s${q}`); open = q; } break;
        case 5: run(`DELETE FROM p WHERE id % ${2 + rnd(4)} = 0 AND id > ${o}`); break;
        case 6: run(`UPDATE ${or}p SET id = id + ${1 + rnd(60)}, d = d || '${'w'.repeat(rnd(30))}' WHERE id > ${o}`); break;
        case 7: run(`UPDATE ${or}p SET n = n || 'n', d = hex(zeroblob(${len >> 1})) WHERE id % ${1 + rnd(5)} = 0`); break;
        case 8: run('PRAGMA incremental_vacuum'); break;
        case 9: run(`DELETE FROM q WHERE id IN (SELECT id FROM q ORDER BY e, id LIMIT ${m})`); break;
        case 10: run(`${many(m)} INSERT INTO p SELECT (i * 7 + ${o}) % 900, 'n' || i, 'd' || i FROM n WHERE true ON CONFLICT(id) DO UPDATE SET d = d || excluded.d || hex(zeroblob(${len >> 2})) ON CONFLICT DO NOTHING`); break;
        case 11: run(`${many(m)} INSERT ${or}INTO o.p SELECT (i * 13 + ${o}) % 500, 'k' || (i % 7) || hex(zeroblob(${len >> 1} * (i % 3))) FROM n`); break;
        case 12: run(`DELETE FROM o.p WHERE a % ${2 + rnd(3)} = 1 AND a > ${o >> 1}`); break;
        case 13: run(`INSERT INTO o.big SELECT zeroblob(${len * 20})`); run(`UPDATE o.big SET x = zeroblob(length(x) * ${1 + rnd(3)} / 2)`); if (!rnd(3)) run('DELETE FROM o.big'); break;
        case 14: run(`CREATE INDEX IF NOT EXISTS x${rnd(3)} ON p(${['d', 'n, d', 'id, d', 'd, n'][rnd(4)]})`); run(`DROP INDEX IF EXISTS x${rnd(3)}`); break;
        case 15: { // a cursor over a table that changes under it (what it still sees is not said, only that the table stays whole)
          try { const it = db.prepare('SELECT id FROM q ORDER BY id').iterate(), d = db.prepare('DELETE FROM q WHERE id = ?'); let k = 0; for (const r of it) { if (++k > m) break; if (k % 3 === 0) d.run(r.id); } s.note('cursor', k); } catch (e) { s.note('cursor', e.message); } break; }
        case 16: run(`INSERT INTO e SELECT id, d FROM p LIMIT ${m}`); run(`DELETE FROM e WHERE rowid % 3 = 0`); break;
        case 17: if (!tx && at !== ':memory:') { db.close(); db = new DatabaseSync(at); ready(); } break;
        case 18: run(rnd(2) ? 'REINDEX' : `ALTER TABLE p ADD COLUMN z${i} DEFAULT ${i}`); break;
        default: run(`${many(m)} INSERT ${or}INTO p(id, n, d) SELECT (i * 131 + ${o}) % 900, 'n' || (i * 3 + ${o}), ${rnd(2) ? "'d' || i || " : ''}hex(zeroblob(${len >> 1})) FROM n`);
      }
      s.whole(db);
      if (!db.isTransaction) { tx = false; open = 0; }
      if (!rnd(5)) ask('SELECT count(*), sum(id), sum(length(d)) FROM p');
    }
    if (tx) run(rnd(4) ? 'COMMIT' : 'ROLLBACK'); if (db.isTransaction) run('ROLLBACK');
    ask('PRAGMA integrity_check'); s.note('foreign_key_check', db.prepare('PRAGMA foreign_key_check').all().map((o) => o.table + o.rowid).sort()); ask('SELECT * FROM p ORDER BY id'); ask('SELECT * FROM q ORDER BY id'); ask('SELECT * FROM o.p ORDER BY a, b'); ask('SELECT length(x) FROM o.big ORDER BY rowid'); ask('SELECT count(*), sum(p) FROM e');
    if (!rnd(3)) { run('VACUUM'); run('VACUUM o'); ask('PRAGMA integrity_check'); ask('SELECT id, d FROM p ORDER BY d, id'); }
    db.close(); db = new DatabaseSync(at); s.whole(db); db.close(); s.clean();
  },

  // two connections to one file with a log, open iterators and checkpoints
  connections(seed) {
    const { rnd, file, clean, note, go, say } = setup(seed), dbs = [], its = [], cache = [10, 10, 50, -2000][rnd(4)], auto = [0, 1, 1, 100000][rnd(4)]; // (after each commit or never: the two programs do not write equally many pages)
    // (how many pages the log has is not compared: two programs may write different ones)
    const ask = (i, sql) => say(dbs[i], sql, (r) => (/checkpoint\(/.test(sql) ? r[0][0] : /incremental/.test(sql) ? 0 : r));
    const open = (i) => { dbs[i] = new DatabaseSync(file, { timeout: 0 }); its[i] = []; for (const q of [`cache_size=${cache}`, 'synchronous=0', 'cache_spill=0', `wal_autocheckpoint=${auto}`]) ask(i, `PRAGMA ${q}`); ask(i, 'SELECT count(*) FROM sqlite_schema'); };
    dbs[0] = new DatabaseSync(file); dbs[0].exec(`PRAGMA page_size=${512 << rnd(4)}; PRAGMA auto_vacuum=${rnd(3)}; PRAGMA journal_mode=WAL; CREATE TABLE t(a INTEGER PRIMARY KEY, b, c); CREATE INDEX i ON t(b)`); dbs[0].close();
    // what one connection changes, the other has to notice
    const changes = ['CREATE TABLE s(x, y)', 'CREATE TABLE IF NOT EXISTS s(x, z)', 'DROP TABLE s', 'DROP TABLE IF EXISTS s', 'ALTER TABLE s ADD COLUMN z DEFAULT 5', 'ALTER TABLE s RENAME COLUMN y TO z', 'ALTER TABLE s DROP COLUMN z', 'CREATE INDEX si ON s(x)', 'DROP INDEX si', 'DROP INDEX IF EXISTS si', 'CREATE VIEW v AS SELECT x, z FROM s', 'DROP VIEW IF EXISTS v', 'CREATE TRIGGER g AFTER INSERT ON s BEGIN DELETE FROM t WHERE a = new.x; END', 'DROP TRIGGER g'];
    const uses = ['INSERT INTO s(x) VALUES(9)', 'INSERT INTO s VALUES(1, 2)', 'SELECT * FROM s', 'SELECT z FROM s', 'SELECT y FROM s', 'UPDATE s SET z = 3', 'SELECT * FROM v', 'SELECT x FROM s INDEXED BY si WHERE x = 9', 'PRAGMA table_info(s)', 'SELECT name, sql FROM sqlite_schema', 'DELETE FROM s'];
    // (ALTER and CREATE in SQLite trust the schema that they know, so that is made to be the newest first)
    const change = (i, sql) => { if (!sql.startsWith('DROP')) try { dbs[i].prepare('SELECT * FROM s LIMIT 0').all(); } catch {} go(dbs[i], sql); };
    open(0); open(1);
    for (let n = 25 + rnd(50); n > 0; n--) {
      const i = rnd(2), db = dbs[i], m = 1 + rnd(150), o = rnd(600), len = rnd(5) ? rnd(200) : rnd(4000);
      switch (rnd(20)) {
        case 0: ask(i, ['BEGIN', 'BEGIN IMMEDIATE', 'BEGIN EXCLUSIVE'][rnd(3)]); break;
        case 1: ask(i, 'COMMIT'); break;
        case 2: ask(i, 'ROLLBACK'); break;
        case 3: try { its[i].push(['t', db.prepare('SELECT a, length(b) l, length(c) c FROM t ORDER BY a').iterate()]); note(`${i} iterate`, 0); } catch (e) { note(`${i} iterate`, e.message); } break;
        case 4: case 5: case 6: if (its[i].length) advance(its[i], rnd(its[i].length), m, (what, r) => note(`${i} ${what}`, r)); break;
        case 7: if (its[i].length) { const [[, it]] = its[i].splice(rnd(its[i].length), 1); it.return(); note(`${i} return`, 0); } break;
        case 8: ask(i, `PRAGMA wal_checkpoint(${['PASSIVE', 'FULL', 'RESTART', 'TRUNCATE'][rnd(4)]})`); break;
        case 9: ask(i, `UPDATE t SET b = 'u' || a || hex(zeroblob(${len >> 1})) WHERE a BETWEEN ${o} AND ${o + (m >> 2)}`); break;
        case 10: ask(i, `DELETE FROM t WHERE a BETWEEN ${o} AND ${o + m} AND a % 3 < 2`); break;
        case 11: ask(i, 'SELECT count(*), sum(a), sum(length(b)), sum(length(c)) FROM t'); ask(i, 'PRAGMA integrity_check'); break;
        case 12: if (!rnd(3)) { its[i] = []; db.close(); open(i); note(`${i} reopen`, 0); } else ask(i, rnd(2) ? 'PRAGMA incremental_vacuum' : 'VACUUM'); break;
        case 13: ask(i, `SELECT a, b, length(c) FROM t WHERE a = ${o} OR b = 'b${o}'`); break;
        case 14: case 15: change(i, changes[rnd(changes.length)]); break;
        case 16: { const sql = uses[rnd(uses.length)]; if (!db.isTransaction || !/^PRAGMA/.test(sql)) ask(i, sql); break; } // (one that finds no table begins to read in SQLite, which shows in what a checkpoint says)
        default: ask(i, `${numbers(o, m)} INSERT OR REPLACE INTO t SELECT i % 700, 'b' || i, zeroblob(${len}) FROM n`);
      }
    }
    for (const i of [0, 1]) { its[i] = []; dbs[i].close(); }
    dbs[0] = new DatabaseSync(file); ask(0, 'PRAGMA integrity_check'); ask(0, 'SELECT a, substr(b, 1, 20), length(b), length(c) FROM t ORDER BY a'); dbs[0].close(); clean();
  },

  // several open iterators on one connection, which changes everything around them
  loops(seed) {
    const s = setup(seed), { rnd, file } = s, db = new DatabaseSync(rnd(3) ? file : ':memory:'), its = [], run = (sql) => s.go(db, sql), ask = (sql) => s.say(db, sql);
    run(`PRAGMA page_size=${512 << rnd(4)}; PRAGMA auto_vacuum=${rnd(3)}; PRAGMA synchronous=0; PRAGMA journal_mode=${rnd(2) ? 'WAL' : 'DELETE'}; PRAGMA cache_size=${[10, -2000][rnd(2)]}`);
    const T = (n) => ({ t: '(a INTEGER PRIMARY KEY, b, c)', u: '(a INTEGER PRIMARY KEY, b UNIQUE, c)', w: '(a, b, c, PRIMARY KEY(a, b)) WITHOUT ROWID' })[n];
    for (const n of 'tuw') { run(`CREATE TABLE ${n}${T(n)}`); run(`INSERT INTO ${n} WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n LIMIT ${50 + rnd(300)}) SELECT i, 'k' || (i * 7 % 1000), hex(zeroblob(${rnd(150)})) FROM n`); }
    run('CREATE INDEX tb ON t(b)');
    const q = ['SELECT a, b FROM # ORDER BY a', 'SELECT a, b FROM # ORDER BY b, a', 'SELECT a, b FROM # WHERE a > 20 ORDER BY a DESC', 'SELECT x.a, y.b FROM # x JOIN # y ON y.a = x.a ORDER BY x.a', 'SELECT a, (SELECT count(*) FROM u) FROM # ORDER BY a', 'SELECT a, b FROM # WHERE a IN (SELECT a FROM t WHERE a % 2) ORDER BY a', 'SELECT a, b FROM t UNION ALL SELECT a, b FROM #', 'WITH m AS MATERIALIZED (SELECT a, b FROM #) SELECT * FROM m ORDER BY a'];
    // (after a change of the schema was undone, or ANALYZE, open iterators end with an error when they come to another table. In SQLite a new index makes them forget that, and they may read what is no longer there)
    let open = 0, ended = false;
    for (let n = 30 + rnd(40); n > 0; n--) {
      const t = 'tuw'[rnd(3)], o = rnd(300), m = 1 + rnd(90), len = rnd(5) ? rnd(100) : rnd(3000);
      switch (rnd(18)) {
        case 0: case 1: case 2: { const sql = q[rnd(q.length)].replaceAll('#', t); if (its.length < 5) { try { its.push([sql, db.prepare(sql).iterate()]); s.note('iterate ' + sql, 0); } catch (e) { s.note('iterate', e.message); } } break; }
        case 3: case 4: case 5: case 6: if (its.length) advance(its, rnd(its.length), m, s.note); break;
        case 7: run(`DELETE FROM ${t}`); break;
        case 8: run(`DELETE FROM ${t} WHERE a BETWEEN ${o} AND ${o + m}`); break;
        case 9: run(`UPDATE ${t} SET b = 'z' || a || b, c = hex(zeroblob(${len})) WHERE a BETWEEN ${o} AND ${o + m}`); break;
        case 10: case 11: run(`INSERT OR REPLACE INTO ${t} WITH RECURSIVE n(i) AS (SELECT ${o} UNION ALL SELECT i + 1 FROM n LIMIT ${m}) SELECT i, 'k' || (i * 7 % 1000), hex(zeroblob(${len})) FROM n`); break;
        case 12: { const sql = ['CREATE TABLE IF NOT EXISTS z(x)', 'CREATE INDEX IF NOT EXISTS uc ON u(c)', 'CREATE INDEX IF NOT EXISTS tc ON t(c, b)', 'DROP INDEX IF EXISTS uc', 'DROP TABLE IF EXISTS z', 'REINDEX', 'ANALYZE', 'VACUUM', 'ALTER TABLE t ADD COLUMN d' + n][rnd(9)]; if (ended && its.length && sql.startsWith('CREATE INDEX')) break; run(sql); ended = its.length > 0 && (ended || !sql.startsWith('CREATE')); break; }
        case 13: run(`SAVEPOINT s${open++}`); break;
        case 14: if (open) { const k = rnd(open); run(`ROLLBACK TO s${k}`); open = k + 1; ended = true; } break;
        case 15: if (open) { const k = rnd(open); run(`RELEASE s${k}`); open = k; } break;
        case 16: if (db.isTransaction) { ended = true; run(rnd(2) ? 'COMMIT' : 'ROLLBACK'); } break;
        default: run('PRAGMA incremental_vacuum'); ask(`SELECT count(*), sum(a), sum(length(b)) FROM ${t}`);
      }
      s.whole(db);
      if (!db.isTransaction) open = 0;
    }
    for (const [sql, it] of its) { try { let k = 0; for (const r of it) k++; s.note('rest ' + sql, k); } catch (e) { s.note('rest', e.message); } }
    s.whole(db); for (const t of 'tuw') ask(`SELECT * FROM ${t} ORDER BY a, b`); db.close(); s.clean();
  },

  // changes of the schema: tables of modules with their own tables beside them, roots that auto_vacuum moves, renames. The whole schema and all contents are compared after each
  schemas(seed) {
    const s = setup(seed), { rnd, file, other } = s, at = rnd(3) ? file : ':memory:', of = (l) => l[rnd(l.length)]; let db, tx = false, n = 0;
    const way = () => of(['', ' ON CONFLICT REPLACE', ' ON CONFLICT REPLACE', ' ON CONFLICT IGNORE', ' ON CONFLICT FAIL']);
    const run = (sql) => s.go(db, sql), start = () => { db = new DatabaseSync(at); run(`PRAGMA synchronous=0; ATTACH '${other}' AS o; PRAGMA o.synchronous=0; PRAGMA foreign_keys=${rnd(2)}; PRAGMA cache_size=${of([10, -2000])}`); };
    db = new DatabaseSync(at); run(`PRAGMA page_size=${512 << rnd(3)}; PRAGMA auto_vacuum=${rnd(3)}; PRAGMA journal_mode=${of(['WAL', 'DELETE', 'MEMORY'])}`); db.close(); start();
    const names = (type) => { try { return db.prepare(`SELECT name, 'main' d, sql FROM main.sqlite_schema WHERE type = ? UNION ALL SELECT name, 'temp', sql FROM temp.sqlite_schema WHERE type = ? UNION ALL SELECT name, 'o', sql FROM o.sqlite_schema WHERE type = ? ORDER BY 2, 1`).all(type, type, type); } catch { return []; } };
    const shadow = /_(data|idx|content|docsize|config|segments|segdir|stat|node|rowid|parent)$/, tables = () => names('table').filter((t) => !shadow.test(t.name) && !t.name.startsWith('sqlite_')), virtual = (t) => /^CREATE VIRTUAL/.test(t.sql);
    const id = (t) => `"${t.name}"`, q = (t) => `${t.d}.${id(t)}`, any = (l) => (l.length ? of(l) : { name: 'none', d: 'main', sql: '' }), cols = (t) => { try { return db.prepare(`PRAGMA ${t.d}.table_info(${id(t)})`).all().map((c) => c.name); } catch { return []; } };
    const look = () => {
      for (const d of ['main', 'temp', 'o']) s.say(db, `SELECT type, name, tbl_name, sql FROM ${d}.sqlite_schema ORDER BY type, name`);
      for (const t of [...tables(), ...names('view')]) { let r; try { r = db.prepare(`SELECT * FROM ${q(t)}`).all().map((o) => JSON.stringify(Object.values(o).map(val))).sort(); } catch (e) { r = e.message; } s.note(q(t), r); if (/fts/.test(t.sql)) s.say(db, `SELECT rowid FROM ${q(t)} WHERE ${t.name} MATCH 'w3'`); }
      s.whole(db);
    };
    const fill = (t, m) => { const c = cols(t).length || 1; run(`${numbers(rnd(50), m)} INSERT ${of(['', '', '', 'OR IGNORE', 'OR REPLACE', 'OR FAIL'])} INTO ${q(t)} SELECT ${/rtree/.test(t.sql) ? ['i', ...Array.from({ length: c - 1 }, (_, k) => `i + ${k}`)].join() : Array.from({ length: c }, (_, k) => of(['i', `'w' || (i % ${3 + k})`, `'w3 v' || i`, "hex(zeroblob(i * 5))"])).join()} FROM n`); };
    // (a trigger in temp names no table: a rename in another database changes such a name in SQLite, whichever table it means)
    const make = () => {
      const d = of(['main', 'main', 'main', 'o', 'temp']), name = `t${n++ % 12}`, t = any(tables());
      switch (rnd(12)) {
        case 0: run(`CREATE TABLE ${d}.${name}(a INTEGER PRIMARY KEY${way()} AUTOINCREMENT, b UNIQUE${way()}, c${rnd(3) ? ` UNIQUE${way()}` : ''})`); break;
        case 1: run(`CREATE TABLE ${d}.${name}(a, b, c, PRIMARY KEY(b, a)${way()}, UNIQUE(c, a)${way()}) WITHOUT ROWID`); break;
        case 2: run(`CREATE TABLE ${d}.${name} AS SELECT * FROM ${q(t)}`); break;
        case 3: run(`CREATE TABLE ${d}.${name}(a INTEGER PRIMARY KEY, b REFERENCES ${id(t)}, c DEFAULT 'w3', g AS (a * 2))`); break;
        case 4: case 5: run(`CREATE VIRTUAL TABLE ${d}.${name} USING fts5(a, b${of(['', ", prefix='2'", ", content=''", ', tokenize=porter', ", detail=none", ', columnsize=0'])})`); break;
        case 6: run(`CREATE VIRTUAL TABLE ${d}.${name} USING fts${of([3, 4])}(a, b)`); break;
        case 7: run(`CREATE VIRTUAL TABLE ${d}.${name} USING rtree(id, x0, x1${of(['', ', y0, y1', ', +more'])})`); break;
        case 8: run(`CREATE VIEW ${d}.v${rnd(5)} AS SELECT * FROM ${rnd(2) || d === 'temp' ? q(t) : id(t)}`); return;
        case 9: { const u = any(tables()), c = cols(u); run(`CREATE TRIGGER ${t.d}.r${rnd(6)} AFTER ${of(['INSERT', 'DELETE', 'UPDATE'])} ON ${id(t)} BEGIN ${t.d === 'temp' ? 'SELECT 1' : `INSERT INTO ${id(u)}(${c[c.length - 1]}) VALUES ('w3')`}; END`); return; }
        default: { const c = cols(t); if (c.length) run(`CREATE ${of(['', '', 'UNIQUE '])}INDEX ${t.d}.i${rnd(9)} ON ${id(t)}(${of([c[c.length - 1], c.join(), `${c[0]} DESC`, `length(${c[c.length - 1]})`])})${rnd(4) ? '' : ` WHERE ${c[0]} > 5`}`); return; }
      }
      fill({ name, d, sql: names('table').find((x) => x.name === name && x.d === d)?.sql ?? '' }, 1 + rnd(60));
    };
    // (has a table with an index the name of one in temp? SQLite 3.54 then takes that one for the index: VACUUM fails or leaves the table without. Whatever renames or drops something reads the whole schema again, and takes it for what triggers name, too)
    const hidden = (d) => { const all = tables(); return names('index').some((x) => x.sql && x.d === d && all.some((t) => t.d === 'temp' && new RegExp(`\\bON "?${t.name}\\b`, 'i').test(x.sql))); };
    const mixed = (to) => { const temp = tables().filter((t) => t.d === 'temp').map((t) => t.name); return temp.includes(to) || [...names('index'), ...names('trigger')].some((x) => x.sql && x.d !== 'temp' && temp.some((t) => new RegExp(`\\b${t}\\b`, 'i').test(x.sql))); };
    // VACUUM in that case: what it gives and whether the database is as before, in a line that sqlitefuzz.mjs knows. The program ends with it, as the two go on with other files; Node looks at the one that is left
    const vacuum = (sql, d) => {
      const rows = (ask) => { try { return db.prepare(ask).all().map((o) => JSON.stringify(Object.values(o).map(val))).sort(); } catch (e) { return [e.message]; } };
      // (sqlite_sequence goes with VACUUM once no table needs it, in Node as well)
      const schema = () => rows(`SELECT type, tbl_name, name, sql FROM ${d}.sqlite_schema WHERE name <> 'sqlite_sequence' OR EXISTS (SELECT 1 FROM ${d}.sqlite_schema WHERE type = 'table' AND sql LIKE '%AUTOINCREMENT%')`), contents = () => JSON.stringify(tables().filter((t) => t.d === d).map((t) => [t.name, rows(`SELECT * FROM ${q(t)}`)]));
      const was = schema(), had = contents(), temp = tables().filter((t) => t.d === 'temp').map((t) => t.name); let r = 'ok'; try { db.exec(sql); } catch (e) { r = e.message; }
      const is = schema(), lost = was.filter((l) => !is.includes(l)).map((l) => JSON.parse(l));
      const how = contents() !== had || is.some((l) => !was.includes(l)) ? 'changed' : !lost.length ? 'as before' : lost.every(([type, of]) => type === 'index' && temp.includes(of)) ? 'without the indexes' : 'changed';
      lines.push(`HIDDEN ${sql} -> ${r}, ${how}`); s.whole(db); db.close();
      const from = d === 'o' ? other : at; if (from !== ':memory:') { fs.mkdirSync(`${dir}/files`, { recursive: true }); fs.copyFileSync(from, `${dir}/files/${seed}.${d}.db`); }
      s.clean();
    };
    for (let i = 4 + rnd(6); i > 0; i--) make();
    look();
    for (let i = 14 + rnd(16); i > 0; i--) {
      const t = rnd(3) ? any(tables()) : any(tables().filter(virtual)), c = cols(t);
      switch (rnd(18)) {
        case 0: case 1: case 2: run(`DROP TABLE ${q(t)}`); break;
        case 3: { const type = of(['view', 'index', 'trigger', 'index']), x = any(names(type).filter((x) => x.sql)); run(`DROP ${type} ${q(x)}`); break; }
        case 4: case 5: { const to = rnd(3) ? `t${n++ % 12}` : `n ${n++}`; if (!mixed(to)) run(`ALTER TABLE ${q(t)} RENAME TO ${to.includes(' ') ? `"${to}"` : to}`); break; }
        case 6: if (c.length && !mixed()) run(`ALTER TABLE ${q(t)} RENAME COLUMN "${of(c)}" TO c${n++}`); break;
        case 7: if (c.length && !mixed()) run(`ALTER TABLE ${q(t)} DROP COLUMN "${of(c)}"`); break;
        case 8: run(`ALTER TABLE ${q(t)} ADD COLUMN c${n++} DEFAULT ${of(['5', "'w3'", 'NULL'])}`); break;
        case 9: case 10: { const pragma = rnd(3) ? '' : `PRAGMA auto_vacuum=${rnd(3)}; `, d = rnd(4) ? 'main' : 'o', sql = `${pragma}VACUUM${d === 'o' ? ' o' : ''}`; if (!db.isTransaction && hidden(d)) { vacuum(sql, d); return; } run(sql); break; }
        case 11: if (!tx) { run('BEGIN'); tx = true; } else { run(of(['COMMIT', 'ROLLBACK'])); tx = false; } break;
        case 12: run(`SAVEPOINT x; DROP TABLE ${q(t)}; ${rnd(2) ? 'CREATE TABLE sx(a UNIQUE); ' : ''}ROLLBACK TO x; RELEASE x`); break;
        case 13: run(of(['REINDEX', 'ANALYZE', 'PRAGMA incremental_vacuum', 'PRAGMA o.incremental_vacuum'])); break;
        case 14: run(`DELETE FROM ${q(t)}${rnd(2) ? ' WHERE rowid % 2 = 0' : ''}`); break;
        case 15: if (!tx && at !== ':memory:') { db.close(); start(); } break;
        case 16: fill(t, 1 + rnd(80)); break;
        default: make();
      }
      if (!db.isTransaction) tx = false;
      look();
    }
    db.close(); s.clean();
  },
  // columns that are added, renamed and dropped while rows from before are shorter than the table, in files with small pages; a copy of the file after each step, for the other program
  alters(seed) {
    const s = setup(seed), { rnd, file } = s, of = (l) => l[rnd(l.length)], keep = `${dir}/files`; fs.mkdirSync(keep, { recursive: true });
    let n = 0, step = 0; const db = new DatabaseSync(file), run = (sql) => s.go(db, sql);
    run(`PRAGMA page_size=${512 << rnd(3)}; PRAGMA auto_vacuum=${rnd(3)}; PRAGMA encoding='${of(['UTF-8', 'UTF-8', 'UTF-16le'])}'; PRAGMA synchronous=0; PRAGMA foreign_keys=${rnd(2)}`);
    const value = () => of(['NULL', 'NULL', "'w'", "'0" + rnd(9) + "'", "''", `${rnd(1000)}`, `-${1 + rnd(9)}`, '-1.5', '2.0', '1e3', "x'00ff'", 'word', 'true', '0x1f', '900719925474099', `'${'long '.repeat(1 + rnd(120))}'`]), type = () => of(['', '', ' INT', ' REAL', ' TEXT', ' BLOB', ' NUMERIC']);
    const flat = rnd(4) === 0, strict = !flat && rnd(6) === 0, one = strict ? ' ANY' : '';
    run(`CREATE TABLE t(${flat ? `${rnd(2) ? 'x, ' : ''}k PRIMARY KEY${rnd(2) ? ', y' : ''}) WITHOUT ROWID` : `${of([`x${one}`, `x${one}`, `x${one}, y${one}`, `id INTEGER PRIMARY KEY, x${one}`, `x${one}, g${one} AS (length(x))`, `x${one}, g${one} AS (x || 'g') STORED`, `x${one} UNIQUE, y${one}`])})${strict ? ' STRICT' : ''}`}`);
    run("CREATE TABLE log(a, b); CREATE TABLE u(p, q)");
    const cols = () => db.prepare('PRAGMA table_xinfo(t)').all(), names = (all) => cols().filter((c) => all || c.hidden === 0).map((c) => `"${c.name}"`);
    const fill = (m) => { const c = names(); run(`${numbers(1 + rnd(500), m)} INSERT ${of(['', 'OR REPLACE', 'OR IGNORE'])} INTO t(${c.join()}) SELECT ${c.map((c) => (c === '"id"' ? 'NULL' : c === '"k"' ? 'i * 7919 % 1009' : of(['i', 'i', "'v' || i", 'NULL', 'i * 0.5']))).join()} FROM n`); };
    fill(1 + rnd(of([4, 60])));
    for (let i = 12 + rnd(12); i > 0; i--) {
      const c = names(true), any = of(c), set = of(names());
      switch (rnd(22)) {
        case 0: case 1: case 2: case 3: case 4: run(`ALTER TABLE t ADD COLUMN c${n++}${strict ? of([' ANY', ' INT', ' TEXT', ' REAL']) : type()}${of(['', '', ' NOT NULL'])} DEFAULT ${value()}`); break;
        case 5: run(`ALTER TABLE t ADD COLUMN c${n++}${one}${rnd(2) ? '' : ` AS (${any} || 'c')`}`); break;
        case 6: case 7: case 8: case 9: case 10: run(`ALTER TABLE t DROP COLUMN ${of([c[0], c[0], any])}`); break;
        case 11: run(`ALTER TABLE t RENAME COLUMN ${any} TO ${of([`c${n++}`, 'x', 'y'])}`); break;
        case 12: fill(1 + rnd(30)); break;
        case 13: run(`UPDATE t SET ${set} = ${of([any, 'NULL', '5', "'new'"])} WHERE ${flat ? '"k"' : 'rowid'} % 3 = ${rnd(3)}`); break;
        case 14: run(`DELETE FROM t WHERE ${flat ? '"k"' : 'rowid'} % 4 = ${rnd(4)}`); break;
        case 15: run(rnd(2) ? `CREATE INDEX i${rnd(3)} ON t(${any}, ${of(c)})` : `DROP INDEX IF EXISTS i${rnd(3)}`); break;
        case 16: run(`BEGIN; ALTER TABLE t ADD COLUMN z${one} DEFAULT ${value()}; ALTER TABLE t DROP COLUMN ${any}; ${of(['ROLLBACK', 'COMMIT', "SAVEPOINT p; ALTER TABLE t DROP COLUMN z; ROLLBACK TO p; COMMIT"])}`); if (db.isTransaction) run('ROLLBACK'); break;
        case 17: run(`DELETE FROM u; INSERT INTO u SELECT ${any}, ${of(c)} FROM t; ${of(['REINDEX', 'ANALYZE', 'SELECT 1'])}`); break;
        case 18: run('VACUUM'); break;
        case 19: run(rnd(2) ? `DROP TRIGGER IF EXISTS r; CREATE TRIGGER r AFTER ${of(['UPDATE', 'DELETE'])} ON t BEGIN INSERT INTO log VALUES (old.${any}, old.${of(c)}); END` : 'DROP TRIGGER IF EXISTS r'); break;
        case 20: { const g = db.createSession({ table: 't' }); run(`UPDATE t SET ${set} = 'session'`); run(`DELETE FROM t WHERE ${any} IS NULL`); let r; try { r = Buffer.from(g.changeset()).toString('hex'); } catch (e) { r = e.message; } s.note('changeset', r); try { g.close(); } catch { /* */ } break; }
        default: run(`CREATE TABLE copy AS SELECT * FROM t; ${of(['DROP TABLE copy', `DROP TABLE t; ALTER TABLE copy RENAME TO t`])}`);
      }
      for (const name of ['t', 'log', 'u']) s.say(db, `SELECT * FROM ${name}`); s.whole(db);
      const to = `${seed}-${String(step++).padStart(3, '0')}.db`; fs.copyFileSync(file, `${keep}/${to}`); lines.push(`file ${to}`);
    }
    db.close(); s.clean();
  },
};
/** What is in the copies that `alters` and `schemas` left in the folder of a program: said by Node. */
function files() {
  for (const f of fs.readdirSync(dir).sort()) {
    // (under the name that it had: a view can tell it)
    const o = f.endsWith('.o.db'), db = new DatabaseSync(o ? ':memory:' : `${dir}/${f}`, { readOnly: !o }), of = o ? 'o.' : ''; if (o) db.exec(`ATTACH '${dir}/${f}' AS o`);
    const ask = (sql) => { try { return JSON.stringify(db.prepare(sql).all().map((o) => Object.values(o).map((v) => (typeof v === 'bigint' ? `${v}n` : val(v))))); } catch (e) { return e.message; } };
    const all = ask(`SELECT type, name, sql FROM ${of}sqlite_schema ORDER BY 1, 2`) + ['t', 'log', 'u'].map((t) => ask(`SELECT * FROM ${of}${t}`)).join(), whole = ask(`PRAGMA ${of}integrity_check`); db.close();
    console.log(`${f} ${whole === '[["ok"]]' ? 'ok' : `DAMAGED ${whole.slice(0, 200)}`} ${sha(all)} ${all.slice(0, 200)}`);
  }
}

if (kind === 'files') files(); else for (const seed of seeds) { lines.length = 0; kinds[kind](+seed); console.log(`== ${seed}\n${lines.join('\n')}`); }
