// Iterators of node:sqlite after an error of the query, and after others used their statement.
'use strict';
const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(':memory:'); db.exec('CREATE TABLE t(a); INSERT INTO t VALUES(1),(2),(3)'); let fail = 1; db.function('f', (x) => { if (x === 2 && fail) throw new Error('no ' + fail++); return x; });
const st = db.prepare('SELECT f(a) a, ? b FROM t'), it = st.iterate(7), say = (what, f) => { try { console.log(what, JSON.stringify(f())); } catch (e) { console.log(what, e.message); } };
const n = () => it.next(); for (let i = 0; i < 5; i++) say('next', n); fail = 0; for (let i = 0; i < 6; i++) say('next', n);
fail = 1; const i2 = st.iterate(8); say('i2', () => i2.next()); say('i2', () => i2.next()); say('return', () => i2.return()); say('i2', () => i2.next());
const i3 = st.iterate(9); say('i3', () => i3.next()); say('i3', () => i3.next()); fail = 0; try { st.all(3); } catch {} // (which fails in Node, with an empty message, as the error before was not cleared)
 say('i3', () => i3.next());
const i4 = st.iterate(1); i4.next(); say('get', () => st.get(5)); say('i4', () => i4.next());
fail = 1; const i5 = st.iterate(2); say('for', () => { for (const r of i5) console.log(r.a); }); say('i5', () => i5.next()); say('i5 bind', () => st.get()); 
db.close(); say('closed', () => it.next()); say('closed', () => i5.next());
const d2 = new DatabaseSync(':memory:'); d2.exec('CREATE TABLE t(a UNIQUE)'); const ins = d2.prepare("INSERT INTO t VALUES(5) RETURNING a"), k = ins.iterate(); say('ins', () => k.next()); say('ins', () => k.next()); const k2 = ins.iterate(); say('ins', () => k2.next()); say('ins', () => k2.next()); d2.exec('DELETE FROM t'); say('ins', () => k2.next()); say('ins', () => k2.next()); say('rows', () => d2.prepare('SELECT * FROM t').all());
