'use strict';
// Sessions and changesets of node:sqlite. The engine records which rows a session has seen change (src/sql/session.blood),
// in SQLite's own order and format. Here are the statements that go with that: they are visible to the
// authorizer and to diagnostics_channel, so they are those of SQLite. apply() follows sqlite3changeset_apply().
const { privateState, defineInterface, kInternal, isObject, invalidState, invalidType, sqliteError, optionsObject, string, illegalConstructor, StatementState, finalize, BIGINTS, ARRAYS } = require('internal/sqlite');
const { Buffer } = require('buffer');

const INSERT = 18, UPDATE = 23, DELETE = 9;
const OMIT = 0, REPLACE = 1, ABORT = 2;
const DATA = 1, CONFLICT = 3, FOREIGN_KEY = 5;
const kConstraint = 19, kAbort = 4, kMisuse = 21;

/** A name in quotes. */
const quoted = (name) => `"${name.replaceAll('"', '""')}"`;
const text = (name) => `'${name.replaceAll("'", "''")}'`;
const flags = BIGINTS | ARRAYS;

/** A statement of the session extension; what goes wrong is thrown. */
class Query {
  constructor(state, sql) {
    this.state = state;
    this.record = state.compile(sql).record;
    this.started = 0;
  }
  bind(values) { sys.sqliteBind(this.record.connection.id, this.record.id, values); }
  /** The code of the error of the last call, 0 without one. */
  call(native) {
    const { state, record } = this;
    const started = StatementState.listening() ? performance.now() : 0;
    const result = native(record.connection.id, record.id, flags, state.answer);
    this.code = typeof result === 'number' ? sys.sqliteError()[0] : 0;
    this.end = () => { if (started !== 0) state.publish(sys.sqliteExpanded(record.connection.id, record.id) ?? sys.sqliteText(record.connection.id, record.id), started); };
    return result;
  }
  /** Runs it: how many rows it has changed. */
  run() { const r = this.call(sys.sqliteRun); this.end(); return this.code === 0 ? Number(r[0]) : 0; }
  /** Whether it finds a row. */
  find() { const r = this.call(sys.sqliteStep); return this.code === 0 && r !== undefined; }
  reset() { sys.sqliteReset(this.record.connection.id, this.record.id, this.state.answer); this.end(); }
  close() { finalize(this.record); }
}
/** Runs a statement that has to work. */
function must(state, sql) { const code = state.inner(sql); if (code !== 0) throw sqliteError(code); }
const describe = (state, db, table) => { const sql = `PRAGMA ${text(db)}.table_xinfo(${text(table)})`; must(state, sql); must(state, sql); };
/** Finds a row by its primary key: column i is parameter i + 1. */
function selectRow(state, db, table, names, key) {
  const parts = names.map((name, i) => [quoted(name), `?${i + 1}`]).filter((_, i) => key[i]);
  const where = /^sqlite_stat1$/i.test(table) ? "tbl IS ?1 AND idx IS (CASE WHEN ?2=X'' THEN NULL ELSE ?2 END)" : `(${parts.map(([name]) => name).join(', ')}) IS (${parts.map(([, p]) => p).join(', ')})`;
  const columns = /^sqlite_stat1$/i.test(table) ? 'tbl, ?2, stat' : names.map(quoted).join(', ');
  return new Query(state, `SELECT ${columns} FROM ${text(db)}.${/^sqlite_stat1$/i.test(table) ? 'sqlite_stat1' : text(table)} WHERE ${where}`);
}

// ---------------------------------------------------------------- the format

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
/** The changes in a changeset or patchset, one after the other: {table: {name, key, patch}, op, old, now}. */
function* parse(bytes) {
  const r = new Reader(bytes);
  let table;
  while (!r.end) {
    const op = r.byte();
    if (op === 0x54 || op === 0x50) {
      const columns = r.varint();
      if (columns > 65536) throw malformed();
      const key = [...r.take(columns)];
      const end = bytes.indexOf(0, r.at);
      if (end === -1) throw malformed();
      const name = r.take(end - r.at).toString();
      r.byte();
      table = { name, key, patch: op === 0x50 };
      continue;
    }
    if (table === undefined || (op !== INSERT && op !== UPDATE && op !== DELETE)) throw malformed();
    r.byte(); // whether the change was indirect
    const { key, patch } = table, record = () => key.map(() => r.value());
    const change = { table, op, old: undefined, now: undefined };
    if (patch) {
      if (op === DELETE) change.old = key.map((k) => (k ? r.value() : undefined));
      else change.now = record();
      if (op === UPDATE) change.old = change.now.map((v, i) => (key[i] ? v : undefined));
    } else {
      if (op !== INSERT) change.old = record();
      if (op !== DELETE) change.now = record();
    }
    const complete = op === INSERT ? change.now : change.old;
    if (complete.some((v, i) => v === undefined && (key[i] || op === INSERT))) throw malformed();
    if (op === UPDATE) change.now = change.now.map((v, i) => (key[i] ? undefined : v));
    yield change;
  }
}

// ---------------------------------------------------------------- sessions

const sessions = privateState();
const lost = new FinalizationRegistry((state) => { if (state.open) { state.end(); state.database.sessions?.delete(state); } });
class SessionState {
  working = false;
  constructor(database, table, db) {
    this.database = database;
    this.db = db;
    this.connection = database.connection;
    database.callbacks(); // the engine asks for the statements that SQLite runs when a table is first written
    this.id = sys.sqliteSessionNew(this.connection.id, db, table ?? null);
  }
  get open() { return this.id >= 0; }
  check() {
    this.database.opened();
    if (!this.open) throw invalidState('session is not open');
  }
  end() {
    if (this.open && this.connection.id >= 0) sys.sqliteSessionEnd(this.connection.id, this.id);
    this.id = -1;
  }
  close() {
    this.check();
    if (this.working) throw invalidState('session is currently in use');
    if (this.database.depth > 0) throw invalidState('session cannot be closed while in a callback');
    this.end();
    this.database.sessions.delete(this);
  }
  native(what, ...args) {
    const r = sys.sqliteSession(this.connection.id, this.id, what, ...args);
    if (typeof r === 'number') throw sqliteError(sys.sqliteError()[0]);
    return r;
  }
  /** What has changed, as a changeset or a patchset. */
  changes(patch) {
    this.check();
    this.database.usable();
    this.native(0);
    const tables = this.native(1), parts = [];
    if (!tables.some((n, i) => i % 2 === 1 && n > 0)) return new Uint8Array(0);
    const { database: state, db } = this;
    this.working = true;
    try {
      must(state, 'SAVEPOINT changeset');
      try {
        for (let t = 0; t * 2 < tables.length; t++) if (tables[t * 2 + 1] > 0) this.#table(t, tables[t * 2], state, db, patch, parts);
      } finally { state.inner('RELEASE changeset'); }
    } finally { this.working = false; }
    const all = Buffer.concat(parts);
    return new Uint8Array(new Uint8Array(all));
  }
  #table(t, table, state, db, patch, parts) {
    describe(state, db, table);
    const columns = this.native(2, t), names = columns.filter((_, i) => i % 2 === 0), key = columns.filter((_, i) => i % 2 === 1);
    const from = parts.push(this.native(5, t, patch)), select = selectRow(state, db, table, names, key);
    try {
      for (const entry of this.native(3, t)) {
        this.native(4, t, entry, select.record.id);
        const found = select.find();
        if (select.code !== 0) throw sqliteError(select.code);
        const change = this.native(6, t, entry, found ? select.record.id : -1, patch);
        select.reset();
        if (change.length > 0) parts.push(change);
      }
    } finally { select.close(); }
    if (parts.length === from) parts.pop();
  }
}
function Session(key, database, { table, db }) {
  if (key !== kInternal) throw illegalConstructor();
  const state = new SessionState(database, table, db ?? 'main');
  (database.sessions ??= new Set()).add(state);
  lost.register(this, state);
  new sessions(this, state);
}
defineInterface(Session, {
  changeset() { return sessions.of(this).changes(false); },
  patchset() { return sessions.of(this).changes(true); },
  close() { sessions.of(this).close(); },
}, function() { const state = sessions.of(this); if (state.open && state.database.isOpen && !state.working && state.database.depth === 0) state.close(); });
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
/** The statements for one table that is being changed. */
class Target {
  waiting = []; deferring = true;
  constructor(state, name, names, key) {
    this.state = state;
    this.name = name;
    this.names = names;
    this.key = key;
    this.stat = name.toLowerCase() === 'sqlite_stat1';
    this.updates = new Map();
    const other = names.some((_, i) => !key[i]), n = names.length;
    const list = (test, separator, operator) => names.flatMap((c, i) => (test(i) ? [`${quoted(c)} ${operator} ?${i + 1}`] : [])).join(separator);
    try {
      this.select = selectRow(state, 'main', name, names, key);
      if (this.stat) {
        const index = "CASE WHEN length(?2)=0 AND typeof(?2)='blob' THEN NULL ELSE ?2 END";
        this.insert = new Query(state, `INSERT INTO main.sqlite_stat1 VALUES(?1, ${index}, ?3)`);
        this.remove = new Query(state, `DELETE FROM main.sqlite_stat1 WHERE tbl=?1 AND idx IS ${index} AND (?4 OR stat IS ?3)`);
      } else {
        this.remove = new Query(state, `DELETE FROM main.${quoted(name)} WHERE ${list((i) => key[i], ' AND ', '=')}${other ? ` AND (?${n + 1} OR ${list((i) => !key[i], 'AND ', 'IS')})` : ''}`);
        this.insert = new Query(state, `INSERT INTO main.${quoted(name)}(${names.map(quoted).join(', ')}) VALUES(${names.map(() => '?').join(', ')})`);
      }
    } catch (err) { this.close(); throw err; }
  }
  close() { for (const q of [this.select, this.remove, this.insert, ...this.updates.values()]) q?.close(); }
  /** The statement for an update of these columns; `where` are those that have to be as before. */
  update(now, where) {
    const id = now.map((v, i) => `${v !== undefined ? 1 : 0}${where[i] !== undefined ? 1 : 0}`).join('');
    let q = this.updates.get(id);
    if (q === undefined) {
      const sets = this.names.flatMap((c, i) => (now[i] !== undefined ? [`${quoted(c)} = ?${i * 2 + 1}`] : []));
      const tests = this.names.flatMap((c, i) => (where[i] === undefined ? [] : this.stat && i === 1 ? ["idx IS CASE WHEN length(?4)=0 AND typeof(?4)='blob' THEN NULL ELSE ?4 END "] : [`${quoted(c)} IS ?${i * 2 + 2}`]));
      this.updates.set(id, q = new Query(this.state, `UPDATE main.${quoted(this.name)} SET ${sets.join(', ')} WHERE ${tests.join(' AND ')}`));
    }
    return q;
  }
}
/** Applies a changeset; false if a conflict ended it, in which case nothing has changed. */
function apply(state, changeset, { filter, onConflict }) {
  const { connection } = state;
  const bytes = Buffer.from(changeset);
  let target, thrown;
  const callback = (f, ...args) => { state.depth++; try { return f(...args); } finally { state.depth--; } };
  const check = (code) => { if (code !== 0) throw sqliteError(code); };
  const isConstraint = (code) => (code & 0xff) === kConstraint;
  const ask = (kind) => {
    if (onConflict === undefined) return ABORT;
    try { return callback(onConflict, kind); } catch (err) { thrown ??= { err }; return ABORT; }
  };
  /** What to do about a change that did not work: true if it is to be done again, which only some may be. */
  const conflict = (kind, change, again) => {
    let answer;
    if (again) {
      target.select.bind((change.old ?? change.now).map((v, i) => (target.key[i] ? v : null)));
      const found = target.select.find();
      const { code } = target.select;
      if (found) answer = ask(kind);
      target.select.reset();
      check(code);
    }
    if (answer === undefined) {
      if (target.deferring && kind === CONFLICT) { target.waiting.push(change); return false; }
      answer = ask(kind + 1);
      if (answer === REPLACE) throw sqliteError(kMisuse);
    }
    if (answer === REPLACE) return true;
    if (answer !== OMIT) throw sqliteError(answer === ABORT ? kAbort : kMisuse);
    return false;
  };
  /** Does one change; true if it is to be done once more, in spite of what is there. */
  const one = (change, first) => {
    const { op, old, now, table: { patch } } = change, { key, names } = target;
    if (op === DELETE) {
      target.remove.bind([...old.map((v, i) => (v === undefined || (patch && !key[i]) ? null : v)), !first || patch]);
      const n = target.remove.run(), { code } = target.remove;
      if (isConstraint(code)) return conflict(CONFLICT, change, false);
      check(code);
      return n === 0 && conflict(DATA, change, first);
    }
    if (op === UPDATE) {
      const where = old.map((v, i) => (key[i] || (first && !patch) ? v : undefined));
      if (!now.some((v) => v !== undefined)) return false;
      const q = target.update(now, where);
      q.bind(names.flatMap((_, i) => [now[i] ?? null, where[i] ?? null]));
      const n = q.run();
      if (isConstraint(q.code)) return conflict(CONFLICT, change, false);
      check(q.code);
      return n === 0 && conflict(DATA, change, first);
    }
    if (target.stat) {
      target.select.bind(now);
      const found = target.select.find(), { code } = target.select;
      target.select.reset();
      check(code);
      if (found) return conflict(CONFLICT, change, first);
    }
    target.insert.bind(now);
    target.insert.run();
    const { code } = target.insert;
    if (isConstraint(code)) return conflict(CONFLICT, change, first);
    check(code);
    return false;
  };
  const both = (change) => {
    if (!one(change, true)) return;
    if (change.op !== INSERT) { one(change, false); return; }
    must(state, 'SAVEPOINT replace_op');
    target.remove.bind([...change.now.map((v, i) => (target.key[i] ? v : null)), true]);
    target.remove.run();
    check(target.remove.code);
    one(change, false);
    must(state, 'RELEASE replace_op');
  };
  /** Tries again what failed because of constraints, as long as that helps. */
  const settle = () => {
    while (target !== undefined && target.waiting.length > 0) {
      const list = target.waiting;
      target.waiting = [];
      list.forEach(both);
      if (target.waiting.length >= list.length) target.deferring = false;
    }
    target?.close();
    target = undefined;
  };
  /** The statements for a table; none if it is to be left out, or does not fit the changes. */
  const prepare = ({ name, key }) => {
    if (filter !== undefined) {
      if (thrown !== undefined) return undefined;
      try { if (!callback(filter, name)) return undefined; } catch (err) { thrown = { err }; return undefined; }
    }
    describe(state, 'main', name);
    const own = sys.sqliteSession(connection.id, 0, 7, name), names = own.filter((_, i) => i % 2 === 0), places = own.filter((_, i) => i % 2 === 1);
    if (names.length === 0 || names.length < key.length || places.slice(key.length).some((k) => k !== 0) || key.some((k, i) => k !== places[i])) return undefined;
    return new Target(state, name, names.slice(0, key.length), key);
  };
  let failed;
  must(state, 'SAVEPOINT changeset_apply');
  try {
    try {
      must(state, 'PRAGMA defer_foreign_keys = 1');
      let current;
      for (const change of parse(bytes)) {
        const { name } = change.table;
        if (current === undefined || current.toLowerCase() !== name.toLowerCase()) {
          settle();
          current = name;
          target = prepare(change.table);
        }
        if (target !== undefined) both(change);
      }
      settle();
      if (sys.sqliteState(connection.id, 1) && ask(FOREIGN_KEY) !== OMIT) throw sqliteError(kConstraint);
    } catch (err) { failed = { err }; } finally { target?.close(); }
    const code = state.inner('PRAGMA defer_foreign_keys = 0');
    if (code !== 0) failed ??= { err: sqliteError(code) };
    if (failed === undefined) must(state, 'RELEASE changeset_apply');
  } catch (err) { failed ??= { err }; }
  if (failed !== undefined) {
    state.inner('ROLLBACK TO changeset_apply');
    state.inner('RELEASE changeset_apply');
  }
  if (thrown !== undefined) throw thrown.err;
  if (failed === undefined) return true;
  if (failed.err.code === 'ERR_SQLITE_ERROR' && failed.err.errcode === kAbort) return false;
  throw failed.err;
}

module.exports = { Session, start, readSessionOptions, readApplyOptions, apply };
