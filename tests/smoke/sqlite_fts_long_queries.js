// Long queries of full-text search take time with their length, not with its square.
'use strict';
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(':memory:');
db.exec("CREATE VIRTUAL TABLE five USING fts5(x, y); CREATE VIRTUAL TABLE four USING fts4(x, y)");
for (const t of ['five', 'four']) db.exec(`INSERT INTO ${t} VALUES ('a b a b', 'c'), ('b a', 'a b c'), ('d', 'e')`);
const ask = (t, q) => { try { return db.prepare(`SELECT group_concat(rowid) r FROM ${t} WHERE ${t} MATCH ?`).get(q).r; } catch (e) { return e.message.slice(0, 60); } };
const queries = { and: (n) => 'a AND '.repeat(n) + 'b', or: (n) => 'd OR '.repeat(n) + 'b', plain: (n) => 'a '.repeat(n) + 'b', mixed: (n) => '(a OR d) AND '.repeat(n) + 'b', not: (n) => 'a NOT '.repeat(n) + 'z', column: (n) => 'x:b '.repeat(n) + 'a' };
for (const t of ['five', 'four']) for (const k in queries) console.log(t, k, [1, 2, 3, 200].map((n) => ask(t, queries[k](n))).join(' | '));
const time = (q) => { let best = Infinity; for (let i = 0; i < 3; i++) { const at = process.cpuUsage(); ask('four', q); const u = process.cpuUsage(at); best = Math.min(best, u.user + u.system); } return best; };
for (const k of ['plain', 'not', 'column']) { const short = time(queries[k](4000)), long = time(queries[k](32000)); console.log(k, long < 24 * short + 20000 ? 'fine' : `${short} us, but ${long} for eight times as much`); }
