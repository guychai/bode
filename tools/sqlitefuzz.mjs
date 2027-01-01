#!/usr/bin/env node
// Random programs for node:sqlite, against Node, and databases whose writer dies.
//
//   node tools/sqlitefuzz.mjs [KIND...] [--count N] [--seed N] [--bin PATH] [--jobs N] [--show N]
//
// Kinds that compare what two programs say, with `PRAGMA integrity_check` after each step (tools/sqlite/programs.js):
//   pages        transactions and savepoints with next to no memory, in files that get shorter and longer
//   statements   triggers, foreign keys, conflicts, indexes on expressions, a second database
//   connections  two connections to one file with a log, open iterators, checkpoints and changes of the schema
//   loops        several open iterators on one connection, which changes everything around them
//   schemas      tables, indexes, views, triggers and tables of modules that are made, renamed, changed and dropped, in files whose pages move: the whole schema and all contents after each step
//   alters       columns that are added, renamed and dropped again and again while older rows are shorter than the table; after each step Node opens the file that bode wrote
// Kinds that need `strace` (tools/sqlite/crash.js). Afterwards both programs open the files, in turns: all has to be whole and as after the last commit:
//   kill         the writer is killed exactly at its Nth write, sync, truncation or removal of a file
//   power        what was not synced before a random moment is there or not, in pieces of 512 bytes, as after a loss of power. The writes are taken from a run of the writer
//   fail         some calls in a row, or one, end with an error (no room, a bad disk), and the writer goes on: each transaction is there or not, for it and for others
// `--writer node` lets Node write in these three: it must do so without a fault, or the test is wrong.
// What goes wrong in Node alone by known faults of SQLite, damages Node's own file while that of bode stays whole, or loses rows in Node only if it has little memory, is counted in the last line and is no failure.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), args = process.argv.slice(2), known = ['pages', 'statements', 'connections', 'loops', 'schemas', 'alters', 'kill', 'power', 'fail'];
const option = (name, or) => { const i = args.indexOf(name); return i < 0 ? or : args.splice(i, 2)[1]; };
const count = +option('--count', 100), first = +option('--seed', 1) % 1e9, bode = path.resolve(option('--bin', path.join(HERE, '../bode'))), jobs = +option('--jobs', 2), show = +option('--show', 3), writer = option('--writer', 'bode') === 'node' ? process.execPath : bode;
for (const k of args) if (!known.includes(k)) { console.error(`no such kind: ${k}`); process.exit(2); }
const programs = path.join(HERE, 'sqlite/programs.js'), crash = path.join(HERE, 'sqlite/crash.js'), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-sqlitefuzz-'));
const run = (file, argv, seconds = 200, env = process.env) => new Promise((resolve) => {
  const p = spawn(file, argv, { env, stdio: ['ignore', 'pipe', 'pipe'] }), t = setTimeout(() => p.kill('SIGKILL'), seconds * 1000); let out = '', err = '';
  p.stdout.setEncoding('utf8').on('data', (d) => { out += d; }); p.stderr.setEncoding('utf8').on('data', (d) => { err += d; });
  p.on('error', (e) => { err += e.message; }); p.on('close', (code, signal) => { clearTimeout(t); resolve({ out, err, code, signal }); });
});
let bad = 0, faults = 0; const own = [];
const report = (text) => { if (++bad <= show) console.log(text); };

/** A fault of SQLite 3.54: VACUUM makes the indexes of the new file again and finds a table of TEMP that has the name of the one that is meant. If that has no such columns, or the same values twice, VACUUM fails, else the index is lost. Is this that, and bode right? */
const tempFault = (want, got) => /^HIDDEN .*VACUUM( o)? -> ((virtual tables may not be indexed|no such column: .+|UNIQUE constraint failed: .+), as before|ok, without the indexes)$/.test(want) && got === want.replace(/ -> .*/, ' -> ok, as before');

/** Whether a line says that a file is damaged. */
const damaged = (l) => /^DAMAGED |^PRAGMA integrity_check -> .*(\*\*\* in database|missing from index|wrong # of entries|non-unique|malformed)/.test(l);
/** Has Node damaged its own file, where the two differ first, while that of bode is whole to the end? Then the fault is Node's, and there is nothing to compare from there on. */
const nodeDamage = (want, got, at) => (damaged(want[at] ?? '') || (/malformed"$/.test(want[at]) && damaged(want.slice(at + 1).find((l) => /^DAMAGED |^PRAGMA integrity_check /.test(l)) ?? ''))) && !got.some(damaged);

/** Has Node lost rows without a word? Then it says with much memory what bode says with little. */
async function lost(seed, got, dir) {
  fs.mkdirSync(dir, { recursive: true }); const r = await run(process.execPath, [programs, 'pages', dir, seed], 200, { ...process.env, ROOMY: '1' });
  return r.code === 0 && !got.some(damaged) && r.out.split('== ')[1].trimEnd() === got.join('\n');
}

/** Ten seeds at a time, each kind with both programs. */
async function compare(kind, seeds, dir) {
  const [a, b] = await Promise.all([process.execPath, bode].map((bin, i) => { const d = path.join(dir, `${i}`); fs.mkdirSync(d, { recursive: true }); return run(bin, [programs, kind, d, ...seeds]); }));
  if (a.code !== 0) throw Error(`Node: ${a.err || a.signal}`);
  if (kind === 'alters') {
    const [x, y] = await Promise.all([0, 1].map(async (i) => { const d = path.join(dir, `${i}`, 'files'), r = await run(process.execPath, [programs, 'files', d]); fs.rmSync(d, { recursive: true, force: true }); return (r.out + r.err).trimEnd().split('\n'); })), at = x.findIndex((l, i) => l !== y[i]);
    if (at >= 0 || x.length !== y.length) report(`alters, what Node reads in a file:\n  written by Node: ${x[at]}\n  written by bode: ${y[at]}`);
  }
  if (kind === 'schemas') {
    const d = path.join(dir, '1', 'files');
    if (fs.existsSync(d)) for (const l of (await run(process.execPath, [programs, 'files', d]).then((r) => (r.out + r.err).trimEnd().split('\n')))) if (!/^\d+\.\w+\.db ok /.test(l)) report(`schemas, what Node reads in a file that bode has made with VACUUM: ${l}`);
    for (const i of [0, 1]) fs.rmSync(path.join(dir, `${i}`, 'files'), { recursive: true, force: true });
  }
  const parts = (r) => r.out.split('== ').slice(1).map((t) => t.trimEnd().split('\n')), n = parts(a), o = parts(b);
  for (const [i, want] of n.entries()) {
    const got = o[i] ?? [], at = want.findIndex((l, j) => { if (l === got[j]) return false; if (!tempFault(l, got[j])) return true; faults++; return false; });
    if (at < 0 && got.length === want.length) { const l = got.find(damaged); if (l) report(`${kind}, seed ${seeds[i]}: both programs damaged their file: ${l}`); continue; }
    if (b.code === 0 && got.length && (nodeDamage(want, got, at) || (kind === 'pages' && await lost(seeds[i], got, path.join(dir, 'roomy'))))) { own.push(`${kind} ${seeds[i]}`); continue; }
    report(`${kind}, seed ${seeds[i]}, step ${at}:\n  ${want.slice(Math.max(1, at - 4), at).join('\n  ')}\n  Node: ${want[at]}\n  bode: ${got[at] ?? (b.err.slice(-800) || b.signal || 'nothing')}`);
  }
}

const MODES = ['WAL', 'DELETE', 'TRUNCATE', 'PERSIST'], CHANGES = 'pwrite64,fsync,fdatasync,ftruncate,unlink';
/** Both programs look at the files; how: a fault, or undefined. */
async function look(dir, turn, least, both, again) {
  const bins = turn % 2 ? [bode, process.execPath] : [process.execPath, bode], said = [];
  for (const [i, bin] of bins.entries()) { if (i) again?.(); const r = await run(bin, [crash, 'look', dir, `${(turn >> 1) % 2}`]); said.push(r.out.trim() || r.err.slice(-300)); }
  let r; try { r = JSON.parse(said[0]); } catch { return said.join(' | '); }
  if (said[0] !== said[1] || r.some((f) => f.whole !== 'ok') || r[0].n < least || (both && r[0].n !== r[1].n)) return `${said.join(' | ')}, committed: ${least}`;
}
const committed = (text) => +(/done (\d+)\n$/.exec(text)?.[1] ?? 0);
async function kill(seed, dir) {
  const mode = MODES[seed % 4], nth = 1 + (seed * 7919) % (mode === 'WAL' ? 130 : 700); fs.mkdirSync(dir, { recursive: true });
  await run(process.execPath, [crash, 'new', dir, mode, seed]);
  const r = await run('strace', ['-f', '-qq', '-o', '/dev/null', '-e', `trace=${CHANGES}`, '-e', `inject=${CHANGES}:signal=KILL:when=${nth}`, writer, crash, 'write', dir, mode, seed, '2']);
  if (r.code !== 0 && r.signal !== 'SIGKILL') throw Error(r.err || `the writer ended with ${r.code}`);
  const fault = await look(dir, seed, committed(r.out), mode !== 'WAL' && (seed >> 2) % 2 === 0); if (fault) report(`kill, seed ${seed}, ${mode}, at change ${nth}: ${fault}`);
}

/** The changes of files in a protocol of strace: { k: write, trunc, create, unlink, sync, done; file or 'dir'; ... }. */
function changes(log, dir) {
  const ops = [], fds = new Map(), unfinished = new Map(), bytes = (s) => Buffer.from(s.replaceAll('\\x', ''), 'hex'), text = (s) => bytes(/"((?:\\x..)*)"/.exec(s)[1]);
  const nameOf = (p) => (p === dir ? 'dir' : p.startsWith(`${dir}/`) && !p.endsWith('-shm') ? p.slice(dir.length + 1) : undefined);
  for (let l of log.split('\n')) {
    const pid = /^\d+/.exec(l)?.[0]; if (!pid) continue; l = l.slice(pid.length).trim();
    if (l.endsWith('<unfinished ...>')) { unfinished.set(pid, l.slice(0, -16)); continue; }
    const rest = /^<\.\.\. \w+ resumed>(.*)/.exec(l); if (rest) l = (unfinished.get(pid) ?? '') + rest[1];
    const m = /^(\w+)\((.*)\)\s*= (-?\d+)/.exec(l); if (!m || +m[3] < 0) continue; const [, call, a, result] = m;
    if (call === 'openat') { const f = nameOf(text(a).toString()); if (f === undefined) { fds.delete(+result); continue; } fds.set(+result, f); if (/O_CREAT/.test(a)) ops.push({ k: 'create', f }); if (/O_TRUNC/.test(a)) ops.push({ k: 'trunc', f, n: 0 }); continue; }
    if (call === 'unlink') { const f = nameOf(text(a).toString()); if (f) ops.push({ k: 'unlink', f }); continue; }
    const fd = parseInt(a, 10); if (call === 'close') { fds.delete(fd); continue; }
    if (call === 'write' && fd === 1) { const n = committed(text(a).toString()); if (n) ops.push({ k: 'done', n }); continue; }
    const f = fds.get(fd); if (f === undefined) continue;
    if (call === 'pwrite64') { const [, at] = /, (\d+)$/.exec(a); ops.push({ k: 'write', f, at: +at, data: text(a) }); } else if (call === 'ftruncate') ops.push({ k: 'trunc', f, n: +a.split(', ')[1] }); else if (/sync/.test(call)) ops.push({ k: 'sync', f });
  }
  return ops;
}
async function power(seed, dir) {
  const mode = MODES[seed % 4], both = mode !== 'WAL' && (seed >> 2) % 2 === 0, work = path.join(dir, 'files'), log = path.join(dir, 'log'); fs.mkdirSync(work, { recursive: true });
  let x = seed * 48271 % 2147483647 || 1; const rnd = (n) => (x = x * 48271 % 2147483647) % n;
  await run(process.execPath, [crash, 'new', work, mode, seed]); const before = new Map(fs.readdirSync(work).map((f) => [f, fs.readFileSync(path.join(work, f))]));
  const r = await run('strace', ['-f', '-qq', '-xx', '-s', '70000', '-o', log, '-e', `trace=openat,close,write,${CHANGES}`, writer, crash, 'write', work, mode, seed, '2']); if (r.code !== 0) throw Error(r.err || `the writer ended with ${r.code}`);
  const ops = changes(fs.readFileSync(log, 'latin1'), work); fs.rmSync(log);
  // names point to files: one that is removed and made anew is another
  const now = new Map([...before.keys()].map((f) => [f, f])); let made = 0;
  for (const op of ops) { if (op.k === 'create') { if (now.has(op.f)) op.k = 'nothing'; else now.set(op.f, op.id = `new ${made++}`); } else if (op.k === 'unlink') now.delete(op.f); else op.id = now.get(op.f); }
  for (let t = 0; t < 10; t++) {
    const end = 1 + rnd(ops.length), names = new Map([...before.keys()].map((f) => [f, f])), files = new Map(before); let open = [], dirs = [], done = 0;
    const put = (op, there) => {
      let b = Buffer.from(files.get(op.id) ?? ''); const size = op.k === 'trunc' ? op.n : Math.max(b.length, op.at + op.data.length);
      b = size <= b.length ? b.subarray(0, size) : Buffer.concat([b, Buffer.alloc(size - b.length)]);
      if (op.k === 'write') for (let i = 0; i < op.data.length;) { const to = Math.min(op.data.length, (Math.floor((op.at + i) / 512) + 1) * 512 - op.at); if (there()) op.data.copy(b, op.at + i, i, to); i = to; }
      files.set(op.id, b);
    };
    const rename = (op) => { if (op.k === 'create') names.set(op.f, op.id); else names.delete(op.f); };
    for (const op of ops.slice(0, end)) {
      if (op.k === 'done') done = op.n; else if (op.k === 'create' || op.k === 'unlink') dirs.push(op); else if (op.k !== 'sync') { if (op.k !== 'nothing') open.push(op); }
      else if (op.f === 'dir') { dirs.forEach(rename); dirs = []; } else open = open.filter((o) => { if (o.id === op.id) put(o, () => true); return o.id !== op.id; });
    }
    // nothing, all, or parts of what was not synced; changes of the directory in their order
    const how = rnd(4); dirs.slice(0, how === 1 ? dirs.length : rnd(dirs.length + 1)).forEach(rename); for (const op of open) if (op.k === 'write' || how === 1 || rnd(2)) put(op, () => how === 1 || (how !== 0 && rnd(2) === 1));
    const save = () => { for (const f of fs.readdirSync(work)) fs.rmSync(path.join(work, f)); for (const [f, id] of names) fs.writeFileSync(path.join(work, f), files.get(id) ?? ''); };
    // the removal of a journal is not synced (that would be `synchronous = EXTRA`): the last transaction may be undone
    save(); const fault = await look(work, seed + t, mode === 'WAL' ? done : done - 1, both, save);
    if (fault) report(`power, seed ${seed}, ${mode}, ${t}: before change ${end} of ${ops.length}, after ${ops.slice(Math.max(0, end - 5), end).map((o) => `${o.k} ${o.f ?? o.n}`).join(', ')}: ${fault}`);
  }
}

const CALLS = { 'pwrite64': 500, 'fsync,fdatasync': 50, 'ftruncate': 10, 'unlink': 8, 'openat': 25, 'pread64': 120, [CHANGES]: 500 };
let failed = 0;
// (with a journal in memory Node loses the database too if putting back fails as well, and does not keep two files together: there it is always one error, and one file)
async function fail(seed, dir) {
  let x = seed * 48271 % 2147483647 || 1; const rnd = (n) => (x = x * 48271 % 2147483647) % n; rnd(2);
  const mode = [...MODES, 'MEMORY'][seed % 5], calls = Object.keys(CALLS)[rnd(7)], nth = 1 + rnd(CALLS[calls]), error = calls.startsWith('pwrite64') && rnd(2) ? 'ENOSPC' : 'EIO'; fs.mkdirSync(dir, { recursive: true });
  await run(process.execPath, [crash, 'new', dir, mode, seed]);
  // now and then also in the temporary files, which have no name
  const only = calls === 'pwrite64' && rnd(3) === 0 ? [] : ['a.db', 'a.db-journal', 'a.db-wal', 'b.db', 'b.db-journal'].flatMap((f) => ['-P', path.join(dir, f)]), when = `${nth}..${nth + (seed % 5 === 4 ? 0 : [0, 0, 2, 5][rnd(4)])}`;
  const r = await run('strace', ['-f', '-qq', '-o', '/dev/null', ...only, '-e', `trace=${calls}`, '-e', `inject=${calls}:error=${error}:when=${when}`, writer, crash, 'go-on', dir, mode, seed]);
  let said; try { said = JSON.parse(r.out); } catch { said = { bad: [r.err.slice(-600) || r.signal], log: [] }; }
  if (said.errors) failed++;
  if (!said.bad.length) { const l = await run(process.execPath, [crash, 'look', dir, '0']), both = !/WAL|MEMORY/.test(mode) && (seed >> 2) % 2 === 0; if (JSON.parse(l.out).slice(0, both ? 2 : 1).some((f) => f.whole !== 'ok' || !said.may.includes(f.n))) said.bad.push(`Node finds ${l.out.trim()}, may be ${said.may}`); }
  if (said.bad.length) report(`fail, seed ${seed}, ${mode}, ${error} for ${calls} ${when}: ${said.bad[0]}\n  ${said.log.join('\n  ')}`);
}

const work = [];
for (const kind of args.length ? args : known) {
  if (['kill', 'power', 'fail'].includes(kind)) { const n = Math.ceil(count / (kind === 'power' ? 10 : 1)); for (let i = 0; i < n; i++) work.push((dir) => ({ kill, power, fail })[kind](first + i, path.join(dir, kind))); }
  else for (let i = 0; i < count; i += 10) work.push((dir) => compare(kind, Array.from({ length: Math.min(10, count - i) }, (_, j) => first + i + j), path.join(dir, kind)));
}
try { await Promise.all(Array.from({ length: jobs }, async (_, i) => { while (work.length) await work.shift()(path.join(tmp, `${i}`)); })); } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
if (failed) console.log(`fail: an error reached ${failed} programs`);
console.log(`${args.length ? args.join(', ') : 'all kinds'}: ${count} of each, ${bad ? `${bad} wrong` : 'none wrong'}${faults ? `, ${faults} times VACUUM went wrong in Node by a fault of SQLite with TEMP tables` : ''}${own.length ? `, ${own.length} times Node damaged or lost rows of its own (${own.join(', ')})` : ''} (--seed ${first})`);
process.exitCode = bad ? 1 : 0;
