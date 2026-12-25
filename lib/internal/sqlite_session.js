'use strict';
// Sessions and changesets of node:sqlite, in SQLite's own format.
//
// The engine records no changes. A session keeps the rows of the tables as they were before the
// first write after it began, and a changeset is what differs from them; applying one is done with
// ordinary statements inside of a savepoint.
const {
  privateState, defineInterface, kInternal, isObject, invalidState, invalidType, sqliteError, optionsObject, string, illegalConstructor, quoted, BIGINTS, ARRAYS,
} = require('internal/sqlite');
const { Buffer } = require('buffer');

const INSERT = 18, UPDATE = 23, DELETE = 9;
const OMIT = 0, REPLACE = 1, ABORT = 2;
const DATA = 1, NOTFOUND = 2, CONFLICT = 3, CONSTRAINT = 4, FOREIGN_KEY = 5;

// ---------------------------------------------------------------- the format

/** Collects the bytes of a changeset. */
class Writer {
  #parts = [];
  bytes(...list) { this.#parts.push(Buffer.from(list)); }
  varint(n) {
    const out = [n & 0x7f];
    while ((n = Math.floor(n / 128)) > 0) out.unshift((n & 0x7f) | 0x80);
    this.bytes(...out);
  }
  /** A value; undefined stands for "not part of the change". */
  value(v) {
    if (v === undefined) this.bytes(0);
    else if (v === null) this.bytes(5);
    else if (typeof v === 'bigint') { const b = Buffer.alloc(9, 1); b.writeBigInt64BE(v, 1); this.#parts.push(b); }
    else if (typeof v === 'number') { const b = Buffer.alloc(9, 2); b.writeDoubleBE(v, 1); this.#parts.push(b); }
    else {
      const b = typeof v === 'string' ? Buffer.from(v) : v;
      this.bytes(typeof v === 'string' ? 3 : 4);
      this.varint(b.length);
      this.#parts.push(b);
    }
  }
  result() { const all = Buffer.concat(this.#parts); return new Uint8Array(new Uint8Array(all)); }
}
const malformed = () => sqliteError(11);
class Reader {
  at = 0;
  constructor(bytes) { this.bytes = bytes; }
  get end() { return this.at >= this.bytes.length; }
  byte() { if (this.end) throw malformed(); return this.bytes[this.at++]; }
  take(n) { if (this.at + n > this.bytes.length) throw malformed(); return this.bytes.subarray(this.at, this.at += n); }
  varint() {
    let n = 0;
    for (let i = 0; i < 8; i++) { const b = this.byte(); n = n * 128 + (b & 0x7f); if (b < 0x80) return n; }
    throw malformed();
  }
  value() {
    const type = this.byte();
    switch (type) {
      case 0: return undefined;
      case 1: return this.take(8).readBigInt64BE(0);
      case 2: return this.take(8).readDoubleBE(0);
      case 3: return this.take(this.varint()).toString();
      case 4: return Buffer.from(this.take(this.varint()));
      case 5: return null;
      default: throw malformed();
    }
  }
}
/** The changes in a changeset or patchset, table by table: [{name, key, columns, changes: [{op, old, now}]}]. */
function parse(bytes) {
  const r = new Reader(bytes), tables = [];
  let table;
  while (!r.end) {
    const op = r.byte();
    if (op === 0x54 || op === 0x50) {
      const columns = r.varint();
      if (columns === 0 || columns > 32767) throw malformed();
      const key = [...r.take(columns)];
      const end = bytes.indexOf(0, r.at);
      if (end === -1 || !key.some((k) => k !== 0)) throw malformed();
      const name = r.take(end - r.at).toString();
      r.byte();
      tables.push(table = { name, key, columns, patch: op === 0x50, changes: [] });
      continue;
    }
    if (table === undefined || (op !== INSERT && op !== UPDATE && op !== DELETE)) throw malformed();
    r.byte(); // whether the change was indirect
    const record = () => table.key.map(() => r.value());
    const change = { op, old: undefined, now: undefined };
    if (table.patch) {
      if (op === DELETE) change.old = table.key.map((k) => (k ? r.value() : undefined));
      else change.now = record();
      if (op === UPDATE) change.old = change.now.map((v, i) => (table.key[i] ? v : undefined));
    } else {
      if (op !== INSERT) change.old = record();
      if (op !== DELETE) change.now = record();
    }
    const complete = op === INSERT ? change.now : change.old;
    if (complete.some((v, i) => v === undefined && (table.key[i] || (op === INSERT)))) throw malformed();
    if (op === UPDATE) change.now = change.now.map((v, i) => (table.key[i] ? undefined : v));
    table.changes.push(change);
  }
  return tables;
}

// ---------------------------------------------------------------- sessions

const same = (x, y) => (x === y ? true : typeof x === 'number' && typeof y === 'number' ? Object.is(x, y) : x instanceof Uint8Array && y instanceof Uint8Array && Buffer.compare(x, y) === 0);
const tag = (v) => (typeof v === 'bigint' ? `i${v}` : typeof v === 'number' ? `r${v}` : v instanceof Uint8Array ? `b${Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('hex')}` : `t${v.length}:${v}`);

/** The tables with a primary key: Map of name to {columns, key: positions in the key or 0, rows: Map of key to row}. */
function snapshot(state, only) {
  const out = new Map(), schema = state.schema();
  for (const { type, name, sql } of schema.objects()) {
    if (type !== 'table' || /^sqlite_/i.test(name) || /^create\s+virtual/i.test(sql ?? '') || (only !== undefined && only.toLowerCase() !== name.toLowerCase())) continue;
    const columns = schema.columns(name).filter((c) => c.hidden === 0);
    if (!columns.some((c) => c.pk > 0)) continue;
    const key = columns.map((c) => c.pk), rows = new Map();
    for (const row of state.rows(`SELECT ${columns.map((c) => quoted(c.name)).join(', ')} FROM ${quoted(name)}`, [], BIGINTS | ARRAYS)) {
      const parts = row.filter((_, i) => key[i] > 0);
      if (!parts.includes(null)) rows.set(parts.map(tag).join(), row);
    }
    out.set(name, { columns: columns.map((c) => c.name), key, rows });
  }
  return out;
}

const sessions = privateState();
class SessionState {
  constructor(database, table, main) { this.database = database; this.table = table; this.main = main; this.before = undefined; this.open = true; }
  beforeWrite() { this.before ??= this.main ? snapshot(this.database, this.table) : new Map(); this.database.pending.delete(this); }
  check() {
    this.database.opened();
    if (!this.open) throw invalidState('session is not open');
  }
  end() { this.open = false; this.before = undefined; this.database.pending?.delete(this); }
  close() {
    this.check();
    if (this.database.depth > 0) throw invalidState('session cannot be closed while in a callback');
    this.end();
    this.database.sessions.delete(this);
  }
  /** What has changed, as a changeset or a patchset. */
  changes(patch) {
    this.check();
    const out = new Writer();
    if (this.before === undefined || !this.main) return out.result();
    for (const [name, { columns, key, rows }] of snapshot(this.database, this.table)) {
      const old = this.before.get(name);
      if (old !== undefined && old.columns.join('\0') !== columns.join('\0')) throw sqliteError(17, 'database schema has changed');
      const changes = [];
      for (const [id, row] of rows) {
        const was = old?.rows.get(id);
        if (was === undefined) changes.push([INSERT, undefined, row]);
        else if (row.some((v, i) => !same(v, was[i]))) changes.push([UPDATE, was, row]);
      }
      if (old !== undefined) for (const [id, row] of old.rows) if (!rows.has(id)) changes.push([DELETE, row, undefined]);
      if (changes.length === 0) continue;
      out.bytes(patch ? 0x50 : 0x54);
      out.varint(columns.length);
      out.bytes(...key);
      out.bytes(...Buffer.from(name), 0);
      for (const [op, was, row] of changes) {
        out.bytes(op, 0);
        if (op === INSERT) row.forEach((v) => out.value(v));
        else if (op === DELETE) was.forEach((v, i) => { if (!patch || key[i]) out.value(v); });
        else {
          const changed = row.map((v, i) => !same(v, was[i]));
          if (!patch) was.forEach((v, i) => out.value(key[i] || changed[i] ? v : undefined));
          row.forEach((v, i) => out.value(changed[i] || (patch && key[i]) ? v : undefined));
        }
      }
    }
    return out.result();
  }
}
function Session(key, database, { table, db }) {
  if (key !== kInternal) throw illegalConstructor();
  const state = new SessionState(database, table, (db ?? 'main').toLowerCase() === 'main');
  (database.sessions ??= new Set()).add(state);
  (database.pending ??= new Set()).add(state);
  new sessions(this, state);
}
defineInterface(Session, {
  changeset() { return sessions.of(this).changes(false); },
  patchset() { return sessions.of(this).changes(true); },
  close() { sessions.of(this).close(); },
}, function() { const state = sessions.of(this); if (state.open && state.database.isOpen) state.close(); });
const start = (database, options) => new Session(kInternal, database, options);

function readSessionOptions(options) {
  if (options === undefined) return {};
  const { table, db } = optionsObject(options);
  if (table !== undefined) string(table, 'options.table');
  if (db !== undefined) string(db, 'options.db');
  return { table, db };
}

// ---------------------------------------------------------------- applying

function readApplyOptions(changeset, options) {
  if (!require('util/types').isUint8Array(changeset)) throw invalidType('The "changeset" argument must be a Uint8Array.');
  if (options === undefined) return {};
  if (!isObject(options)) throw invalidType('The "options" argument must be an object.');
  const { onConflict } = options;
  if (onConflict !== undefined && typeof onConflict !== 'function') throw invalidType('The "options.onConflict" argument must be a function.');
  const { filter } = options;
  if (filter !== undefined && typeof filter !== 'function') throw invalidType('The "options.filter" argument must be a function.');
  return { onConflict, filter };
}
const kAborted = Symbol('aborted');
/** Applies a changeset; false if a conflict ended it, in which case nothing has changed. */
function apply(state, changeset, { filter, onConflict }) {
  const connection = state.opened();
  const tables = parse(Buffer.from(changeset));
  state.sessions?.forEach((session) => session.beforeWrite());
  const callback = (f, ...args) => { state.depth++; try { return f(...args); } finally { state.depth--; } };
  /** Runs a statement: the number of changed rows, or an error of a constraint. */
  const run = (sql, params = []) => {
    const p = sys.sqlitePrepare(connection.id, sql);
    if (typeof p === 'number') throw state.error(sql, sys.sqliteError(connection.id, false));
    const result = sys.sqliteRun(p[0], params, connection.id, false);
    let failed;
    if (typeof result === 'number') {
      const info = sys.sqliteError(p[0], true);
      sys.sqliteReset(p[0]);
      failed = state.error(sql, info);
      if (info[0] !== -19) { sys.sqliteFinalize(p[0]); throw failed; }
    }
    sys.sqliteFinalize(p[0]);
    return failed ?? result[0];
  };
  const ask = (kind) => {
    const answer = onConflict === undefined ? ABORT : callback(onConflict, kind);
    if (answer === ABORT) throw kAborted;
    if (answer !== OMIT && !(answer === REPLACE && (kind === DATA || kind === CONFLICT))) throw sqliteError(21);
    return answer;
  };
  const enforced = state.rows('PRAGMA foreign_keys')[0]?.[0] === 1;
  const violations = () => (enforced ? state.rows('PRAGMA foreign_key_check').length : 0);
  const old = violations();
  run('SAVEPOINT changeset_apply');
  try {
    if (enforced) run('PRAGMA defer_foreign_keys = 1');
    const schema = state.schema();
    for (const { name, key, columns, changes } of tables) {
      if (filter !== undefined && !callback(filter, name)) continue;
      const own = schema.find(name, 'table') === undefined ? [] : schema.columns(name).filter((c) => c.hidden === 0);
      if (own.length < columns || own.some((c, i) => (c.pk > 0) !== Boolean(key[i]))) continue; // as SQLite does with a table that does not fit
      const names = own.slice(0, columns).map((c) => quoted(c.name)), table = quoted(own.length > 0 ? schema.find(name, 'table').name : name);
      const where = (row, test) => {
        const parts = [], values = [];
        row.forEach((v, i) => { if (v !== undefined && test(i)) { parts.push(`${names[i]} IS ?`); values.push(v); } });
        return [parts.join(' AND '), values];
      };
      const exists = (row) => { const [text, values] = where(row, (i) => key[i]); return state.rows(`SELECT 1 FROM ${table} WHERE ${text}`, values).length > 0; };
      for (const { op, old: was, now } of changes) {
        if (op === INSERT) {
          const sql = `INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`;
          const result = run(sql, now);
          if (typeof result === 'number') continue;
          const kind = exists(now) ? CONFLICT : CONSTRAINT;
          if (ask(kind) !== REPLACE) continue;
          const [text, values] = where(now, (i) => key[i]);
          run(`DELETE FROM ${table} WHERE ${text}`, values);
          if (typeof run(sql, now) !== 'number') ask(CONSTRAINT);
          continue;
        }
        const sets = [], values = [];
        if (op === UPDATE) now.forEach((v, i) => { if (v !== undefined) { sets.push(`${names[i]} = ?`); values.push(v); } });
        if (op === UPDATE && sets.length === 0) continue;
        const change = (test) => { const [text, more] = where(was, test); return run(op === DELETE ? `DELETE FROM ${table} WHERE ${text}` : `UPDATE ${table} SET ${sets.join(', ')} WHERE ${text}`, [...values, ...more]); };
        let result = change(() => true);
        if (result === 0 && ask(exists(was) ? DATA : NOTFOUND) === REPLACE) result = change((i) => key[i]);
        if (typeof result !== 'number') ask(CONSTRAINT);
      }
    }
    if (violations() > old) ask(FOREIGN_KEY);
    if (enforced) run('PRAGMA defer_foreign_keys = 0');
    run('RELEASE changeset_apply');
    return true;
  } catch (err) {
    if (state.connection === connection) {
      sys.sqliteExec(connection.id, 'ROLLBACK TO changeset_apply');
      if (enforced) sys.sqliteExec(connection.id, 'PRAGMA defer_foreign_keys = 0');
      sys.sqliteExec(connection.id, 'RELEASE changeset_apply');
    }
    if (err === kAborted) return false;
    throw err;
  }
}

module.exports = { Session, start, readSessionOptions, readApplyOptions, apply };
