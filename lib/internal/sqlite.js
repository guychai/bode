'use strict';
// node:sqlite over bsqlite. The natives (src/node_sqlite.blood) give codes and rows; here are the
// classes, the checks of arguments and what SQLite does around a statement: named parameters,
// expanded SQL, limits, messages. Loaded when needed: functions written in JavaScript
// (sqlite_functions), sessions and changesets (sqlite_session).
const { tokenize, statementEnd, parameterNumbers, literal, expand, quoted, Schema, describe, errstr, isWord, isOp } = require('internal/sqlite_sql');

// ---------------------------------------------------------------- errors

function fail(Type, code, message) {
  const err = new Type(message);
  err.code = code;
  return err;
}
const invalidState = (message) => fail(Error, 'ERR_INVALID_STATE', message);
const invalidType = (message) => fail(TypeError, 'ERR_INVALID_ARG_TYPE', message);
const invalidValue = (message) => fail(TypeError, 'ERR_INVALID_ARG_VALUE', message);
const outOfRange = (message) => fail(RangeError, 'ERR_OUT_OF_RANGE', message);
function sqliteError(errcode, message = errstr(errcode)) {
  const err = new Error(message);
  err.code = 'ERR_SQLITE_ERROR';
  err.errcode = errcode;
  err.errstr = errstr(errcode);
  return err;
}
const tooLarge = (value) => outOfRange(`Value is too large to be represented as a JavaScript number: ${value}`);
const illegalConstructor = () => fail(TypeError, 'ERR_ILLEGAL_CONSTRUCTOR', 'Illegal constructor');

const isObject = (v) => (typeof v === 'object' && v !== null) || typeof v === 'function';
const isInt32 = (v) => typeof v === 'number' && (v | 0) === v;
/** Reads an option that has to be a boolean if it is given. */
function booleanOption(options, name, fallback) {
  const value = options[name];
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') throw invalidType(`The "options.${name}" argument must be a boolean.`);
  return value;
}
function optionsObject(options) {
  if (!isObject(options)) throw invalidType('The "options" argument must be an object.');
  return options;
}
function string(value, name) {
  if (typeof value !== 'string') throw invalidType(`The "${name}" argument must be a string.`);
  return value;
}

// ---------------------------------------------------------------- private state

/** Puts private state on an object that an ordinary constructor made. */
class Given { constructor(o) { return o; } }
function privateState() {
  return class extends Given {
    #state;
    constructor(o, state) { super(o); this.#state = state; }
    static of(o) {
      if (!isObject(o) || !(#state in o)) throw new TypeError('Illegal invocation');
      return o.#state;
    }
    static has(o) { return isObject(o) && #state in o; }
  };
}
const databases = privateState(), statements = privateState(), iterators = privateState(), stores = privateState();

/** Defines methods as an interface made by V8 has them: enumerable, with `constructor` after them. */
function defineInterface(C, methods, disposer) {
  delete C.prototype.constructor;
  for (const name of Object.keys(methods)) {
    Object.defineProperty(methods[name], 'length', { __proto__: null, value: 0, configurable: true });
    Object.defineProperty(C.prototype, name, { __proto__: null, value: methods[name], writable: true, enumerable: true, configurable: true });
  }
  Object.defineProperty(C.prototype, 'constructor', { __proto__: null, value: C, writable: true, enumerable: false, configurable: true });
  Object.defineProperty(C, 'length', { __proto__: null, value: 0, configurable: true });
  if (disposer !== undefined) {
    Object.defineProperty(disposer, 'name', { __proto__: null, value: '', configurable: true });
    Object.defineProperty(C.prototype, Symbol.dispose, { __proto__: null, value: disposer, writable: true, enumerable: true, configurable: true });
  }
}
const nameless = (get) => { Object.defineProperty(get, 'name', { __proto__: null, value: '', configurable: true }); return { __proto__: null, get, enumerable: true, configurable: false }; };

// ---------------------------------------------------------------- locations

/** Checks a path argument: {text, uri}, where a uri is one of a URL or what starts with file: */
function locationOf(path, name = 'path') {
  const bad = () => invalidType(`The "${name}" argument must be a string, Uint8Array, or URL without null bytes.`);
  let text;
  if (typeof path === 'string') text = path;
  else if (path instanceof Uint8Array || require('util/types').isUint8Array(path)) {
    text = require('buffer').Buffer.from(path.buffer, path.byteOffset, path.byteLength).toString();
  } else if (isObject(path) && typeof path.href === 'string') {
    const { URL } = require('internal/url');
    const url = new URL(path.href);
    if (url.protocol !== 'file:') throw fail(TypeError, 'ERR_INVALID_URL_SCHEME', 'The URL must be of scheme file:');
    text = url.href;
  }
  if (text === undefined || text.includes('\0')) throw bad();
  const uri = /^file:/i.test(text);
  if (uri && require('internal/process/permission').enabled) {
    throw invalidValue(`The "${name}" argument must not be a URL or SQLite URI filename when the permission model is enabled.`);
  }
  return { text, uri };
}
const READONLY = 1, READWRITE = 2, CREATE = 4, MEMORY = 0x80, REAL_CLOCK = 0x10000000, TEMPORARY = 0x20000000;
/** What to open for a location: the path and the engine's flags. */
function resolveLocation({ text, uri }, readOnly) {
  let path = text, flags = readOnly ? READONLY : READWRITE | CREATE;
  if (uri) {
    const [, authority, encoded, query = ''] = /^file:(?:\/\/([^/?#]*))?([^?#]*)(?:\?([^#]*))?/i.exec(text);
    if (authority && authority !== 'localhost') throw sqliteError(1, `invalid uri authority: ${authority}`);
    const decode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
    path = decode(encoded);
    for (const pair of query.split('&')) {
      const [key, value = ''] = pair.split('=').map(decode);
      if (key === 'mode') {
        const wanted = { __proto__: null, ro: READONLY, rw: READWRITE, rwc: READWRITE | CREATE, memory: MEMORY | READWRITE | CREATE }[value];
        if (wanted === undefined) throw sqliteError(1, `no such access mode: ${value}`);
        if (readOnly && value !== 'ro' && value !== 'memory') throw sqliteError(3, `access mode not allowed: ${value}`);
        flags = wanted;
      } else if (key === 'vfs' && value === 'memdb') flags |= MEMORY;
      else if (key === 'vfs') throw sqliteError(1, `no such vfs: ${value}`);
      else if (key === 'cache' && value !== 'shared' && value !== 'private') throw sqliteError(1, `no such cache mode: ${value}`);
    }
  }
  if (path === ':memory:' || flags & MEMORY) return { path: ':memory:', flags: MEMORY | READWRITE | CREATE, memory: true };
  if (path === '') return { path: '', flags: TEMPORARY | READWRITE | CREATE, memory: true, temporary: true };
  return { path: require('path').resolve(path), flags, memory: false };
}

// ---------------------------------------------------------------- limits

const limitDefaults = {
  length: 1000000000, sqlLength: 1000000000, column: 2000, exprDepth: 1000, compoundSelect: 500, vdbeOp: 250000000, functionArg: 1000, attach: 10,
  likePatternLength: 50000, variableNumber: 32766, triggerDepth: 1000,
};
function readLimits(given) {
  if (!isObject(given)) throw invalidType('The "options.limits" argument must be an object.');
  const limits = { ...limitDefaults };
  for (const name of Object.keys(limits)) {
    const value = given[name];
    if (value === undefined) continue;
    if (!isInt32(value)) throw invalidType(`The "options.limits.${name}" argument must be an integer.`);
    if (value < 0) throw outOfRange(`The "options.limits.${name}" argument must be non-negative.`);
    limits[name] = Math.min(value, limitDefaults[name]);
  }
  return limits;
}
/** The object of `database.limits`: its properties read and set the limits. */
function limitsObject(state) {
  const target = { ...state.limits };
  for (const name of Object.keys(target)) Object.defineProperty(target, name, { __proto__: null, configurable: false });
  return new Proxy(target, {
    __proto__: null,
    get(t, key, receiver) {
      if (typeof key === 'string' && Object.hasOwn(limitDefaults, key)) state.opened();
      return Reflect.get(t, key, receiver);
    },
    set(t, key, value) {
      if (typeof key !== 'string' || !Object.hasOwn(limitDefaults, key)) return Reflect.set(t, key, value);
      state.opened();
      if (value === Infinity) value = limitDefaults[key];
      else if (!isInt32(value)) throw invalidType('Limit value must be a non-negative integer or Infinity.');
      else if (value < 0) throw outOfRange('Limit value must be non-negative.');
      state.limits[key] = t[key] = Math.min(value, limitDefaults[key]);
      state.noteLimits();
      return true;
    },
  });
}
/** Throws for a statement that is over a limit which the program has lowered. */
function checkLimits(state, tokens) {
  const { limits } = state;
  if (parameterNumbers(tokens).count > limits.variableNumber) throw sqliteError(1, 'too many SQL variables');
  if (isWord(tokens[0], 'ATTACH') && limits.attach === 0) throw sqliteError(1, 'too many attached databases - max 0');
  const { list, closing, analyze } = require('internal/sqlite_sql');
  let terms = 1;
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].k === 'id' && ['UNION', 'INTERSECT', 'EXCEPT'].includes(tokens[i].u) && ++terms > limits.compoundSelect) throw sqliteError(1, 'too many terms in compound SELECT');
    if (!isOp(tokens[i], '(')) continue;
    const callee = tokens[i - 1];
    if (callee?.k === 'id' && require('internal/sqlite_sql').functions.has(callee.v.toLowerCase()) && list(tokens, i + 1, closing(tokens, i)).length > limits.functionArg) {
      throw sqliteError(1, `too many arguments on function ${callee.v}`);
    }
  }
  const a = analyze(tokens);
  if (a.verb === 'CREATE' && a.what === 'TABLE' && isOp(tokens[a.next], '(')) {
    const columns = list(tokens, a.next + 1, closing(tokens, a.next)).filter(([s]) => !['CONSTRAINT', 'PRIMARY', 'UNIQUE', 'CHECK', 'FOREIGN'].includes(tokens[s]?.u));
    if (columns.length > limits.column) throw sqliteError(1, `too many columns on ${a.table.v}`);
  } else if (a.verb === 'SELECT') {
    let end = a.at + 1;
    for (let depth = 0; end < tokens.length && !(depth === 0 && isWord(tokens[end], 'FROM')); end++) depth += isOp(tokens[end], '(') ? 1 : isOp(tokens[end], ')') ? -1 : 0;
    if (list(tokens, a.at + 1, end).length > limits.column) throw sqliteError(1, 'too many columns in result set');
  }
}

// ---------------------------------------------------------------- connections

// What to close when nobody closed it: natives of statements and connections that were collected.
const lostStatements = new FinalizationRegistry((record) => { if (record.id >= 0) finalize(record); });
const lostDatabases = new FinalizationRegistry((connection) => { closeConnection(connection); });
function finalize(record) {
  if (record.id < 0) return;
  sys.sqliteFinalize(record.id);
  record.id = -1;
  record.connection.records.delete(record);
}
function closeConnection(connection) {
  for (const record of [...connection.records]) finalize(record);
  if (connection.id >= 0) sys.sqliteClose(connection.id);
  unwritable.delete(connection.id);
  connection.id = -1;
}

/** Pragmas the engine does not know and that change nothing but speed, or that ask what never differs. */
const pragmaAnswers = {
  __proto__: null, temp_store: 0, auto_vacuum: 0, secure_delete: 0, automatic_index: 0, journal_size_limit: -1, cell_size_check: 0, checkpoint_fullfsync: 0, threads: 0, analysis_limit: 0, soft_heap_limit: 0,
  hard_heap_limit: 0, read_uncommitted: 0, optimize: undefined, shrink_memory: undefined, incremental_vacuum: undefined, legacy_file_format: undefined,
};
const unknownPragma = /^(case_sensitive_like|encoding|collation_list|compile_options|function_list|module_list|pragma_list|table_list|stats|data_version|query_only|writable_schema|journal_mode|page_size|max_page_count|freelist_count|quick_check|legacy_alter_table|reverse_unordered_selects|full_column_names|short_column_names|count_changes|empty_result_callbacks|trusted_schema|default_cache_size|ignore_check_constraints|cache_spill|locking_mode|synchronous|auto_vacuum)$/;

const channel = require('diagnostics_channel').channel('sqlite.db.query');
/** Tells subscribers of a statement that has run; meanwhile nothing may be closed. */
function publish(statement, sql, started) {
  const state = statement.database;
  state.depth++;
  statement.busy = true;
  try { channel.publish({ sql, database: state.self, duration: Math.round((performance.now() - started) * 1e6) }); } finally { state.depth--; statement.busy = false; }
}

class DatabaseState {
  self; location; options; limits; limited = false; connection; depth = 0; functions = undefined; sessions = undefined; pending = undefined; journalOff = false; limitsProxy = undefined;
  constructor(self, location, options) {
    this.self = self;
    this.location = location;
    this.options = options;
    this.limits = options.limits;
    this.noteLimits();
  }
  noteLimits() { this.limited = Object.keys(limitDefaults).some((name) => this.limits[name] < limitDefaults[name]); }
  get isOpen() { return this.connection !== undefined; }
  /** Whether the engine reads the file but cannot write it. */
  get isUnwritable() { return unwritable.has(this.opened().id); }
  opened() { if (this.connection === undefined) throw invalidState('database is not open'); return this.connection; }

  open() {
    if (this.connection !== undefined) throw invalidState('database is already open');
    const { path, flags, memory, temporary } = resolveLocation(this.location, this.options.readOnly);
    const permission = require('internal/process/permission');
    if (permission.enabled && (!memory || temporary)) {
      permission.check('fs.read', path);
      if (!this.options.readOnly) permission.check('fs.write', path);
    }
    const id = connect(path, flags | REAL_CLOCK);
    const connection = { id, records: new Set(), iterating: new Set() };
    this.path = memory ? null : path;
    try {
      const run = (sql) => { const r = sys.sqliteExec(id, sql); if (r !== undefined) throw this.engineError(connection, sql, r); };
      if (this.options.timeout > 0) sys.sqliteTimeout(id, this.options.timeout);
      if (this.options.enableForeignKeyConstraints) run('PRAGMA foreign_keys = ON');
    } catch (err) { closeConnection(connection); throw err; }
    this.connection = connection;
    lostDatabases.register(this.self, connection, connection);
  }
  close() {
    this.opened();
    if (this.depth > 0) throw invalidState('database cannot be closed while in a callback');
    this.drop();
  }
  drop() {
    const { connection } = this;
    this.connection = undefined;
    this.journalOff = false;
    if (this.sessions !== undefined) for (const session of this.sessions) session.end();
    this.sessions = this.pending = undefined;
    lostDatabases.unregister(connection);
    closeConnection(connection);
  }

  /** The rows of a query as arrays, for the library's own questions; [] if it fails. */
  rows(sql, params = [], how = 2) {
    const p = sys.sqlitePrepare(this.connection.id, sql);
    if (typeof p === 'number' || p[0] === null) return [];
    const rows = sys.sqliteAll(p[0], how, params);
    sys.sqliteFinalize(p[0]);
    return typeof rows === 'object' ? rows : [];
  }
  /**
   * The engine takes no COMMIT, ROLLBACK or change of the schema while a query is at one of its rows;
   * SQLite mostly does. So what open iterators have yet to give is read now. Says whether there was any.
   */
  drain() {
    const { iterating } = this.connection;
    if (iterating.size === 0) return false;
    for (const state of iterating) state.statement.drain(state);
    iterating.clear();
    return true;
  }
  schema() { return new Schema((sql) => (this.connection === undefined ? [] : this.rows(sql))); }
  /** The error for a code of the engine; `sql` is the statement, `info` what sqliteError() gave. */
  error(sql, info) {
    if (info[0] === kReadOnly && unwritable.has(this.connection.id)) return sqliteError(8, unwritableFor(this));
    const at = info[2] > 0 ? characterAt(sql, info[2]) : info[2];
    const [code, message] = describe(this.schema(), sql, [info[0], info[1], at], this.functions);
    return sqliteError(code, message);
  }
  engineError(connection, sql, [code, at, onStatement, statement]) {
    const old = this.connection;
    this.connection = connection;
    try {
      const info = sys.sqliteError(onStatement ? statement : connection.id, Boolean(onStatement));
      if (info[0] >= 0) info[0] = code;
      if (onStatement) sys.sqliteFinalize(statement);
      return this.error(sql.slice(characterAt(sql, at)), info);
    } finally { this.connection = old; }
  }

  /** Another way to say what the engine cannot take, for things with a simple meaning; or undefined. */
  adapt(sql, failed) {
    const tokens = tokenize(sql);
    const end = statementEnd(tokens);
    tokens.length = end;
    if (isWord(tokens[0], 'PRAGMA')) {
      const at = isOp(tokens[2], '.') ? 3 : 1;
      const name = tokens[at]?.v.toLowerCase(), value = isOp(tokens[at + 1], '=') || isOp(tokens[at + 1], '(') ? tokens[at + 2]?.v.replace(/^'|'$/g, '').toLowerCase() : undefined;
      if (name === 'journal_mode') {
        // a journal that is off only means that ROLLBACK may do anything; the engine keeps one
        if (value === undefined) return this.journalOff ? "SELECT 'off' AS journal_mode" : undefined;
        if (value === 'off' && this.options.defensive) return 'PRAGMA journal_mode';
        if (value === 'off') { this.journalOff = true; return "SELECT 'off' AS journal_mode"; }
        this.journalOff = false;
        return undefined;
      }
      if (!failed) return undefined;
      if (name === 'quick_check') return this.rows('PRAGMA integrity_check').map(([line]) => `SELECT ${literal(line)} AS quick_check`).join(' UNION ALL ');
      if (name in pragmaAnswers) {
        const answer = pragmaAnswers[name];
        return value === undefined && answer !== undefined ? `SELECT ${answer} AS ${name}` : 'SELECT NULL WHERE 0';
      }
      if (name !== undefined && !unknownPragma.test(name)) return 'SELECT NULL WHERE 0'; // SQLite ignores what it does not know
      return undefined;
    }
    if (failed && isWord(tokens[0], 'ANALYZE')) return 'SELECT NULL WHERE 0'; // statistics that only a planner would read
    if (failed && /json_group_/i.test(sql)) { const text = require('internal/sqlite_sql').groupJson(sql, tokens); if (text !== undefined) return text; }
    if (failed && /\bpragma_/i.test(sql)) { const text = require('internal/sqlite_sql').inlinePragmas(sql, tokens, (q) => this.rows(q)); if (text !== undefined) return text; }
    if (failed && this.options.enableDoubleQuotedStringLiterals) {
      const known = new Set();
      const { references } = require('internal/sqlite_sql');
      const schema = this.schema(), { tables, names } = references(tokens);
      for (const { name } of tables) { known.add(name.toLowerCase()); for (const c of schema.columns(name)) known.add(c.name.toLowerCase()); }
      let out = '', from = 0;
      for (let i = 0; i < tokens.length; i++) {
        const t = tokens[i];
        if (t.k !== 'qid' || sql[t.s] !== '"' || known.has(t.v.toLowerCase()) || names.has(t.v.toLowerCase()) || isOp(tokens[i + 1], '.') || isOp(tokens[i - 1], '.') || isWord(tokens[i - 1], 'AS')) continue;
        out += `${sql.slice(from || tokens[0].s, t.s)}'${t.v.replaceAll("'", "''")}'`;
        from = t.e;
      }
      if (from > 0) return out + sql.slice(from, tokens.at(-1).e);
    }
    return undefined;
  }

  /**
   * Compiles the first statement of `sql`: {record, rest}, where rest is the text after it, or
   * {record: null} if there is only space. The record holds what running it needs.
   */
  compile(sql) {
    const { connection } = this;
    if (sql.length > this.limits.sqlLength) throw sqliteError(18, 'statement too long');
    if (this.limited) { const tokens = tokenize(sql); tokens.length = statementEnd(tokens); checkLimits(this, tokens); }
    if (this.functions !== undefined) {
      const called = this.functions.regexp(sql);
      if (this.functions.mentioned(called)) {
        const tokens = tokenize(called);
        const plan = this.functions.plan(this, called, tokens.slice(0, statementEnd(tokens)));
        if (plan !== undefined) {
          const own = called === sql ? tokens : tokenize(sql);
          const used = sql.slice(0, own[statementEnd(own)]?.e ?? sql.length);
          return { record: { id: -1, connection, plan, sql: used, names: plan.names, readOnly: plan.readOnly, local: false }, rest: sql.slice(used.length) };
        }
      }
    }
    let text = sql, rest;
    if (this.journalOff || /journal_mode/i.test(sql)) [text, rest] = this.replaced(sql, false) ?? [sql];
    let p = sys.sqlitePrepare(connection.id, text);
    if (typeof p === 'number') {
      const info = sys.sqliteError(connection.id, false);
      const other = this.replaced(sql, true);
      if (other !== undefined) {
        [text, rest] = other;
        p = sys.sqlitePrepare(connection.id, text);
      }
      if (typeof p === 'number') throw this.error(sql, info[0] < 0 ? info : [p, 0, -1, '']);
    }
    rest ??= text.slice(characterAt(text, p[1]));
    const used = sql.slice(0, sql.length - rest.length);
    if (p[0] === null) return { record: null, rest };
    const record = { id: p[0], connection, plan: undefined, sql: used, names: undefined, readOnly: undefined, local: /localtime/i.test(used), moment: text !== sql && /\bpragma_|quick_check/i.test(used) ? this.moment() : undefined };
    connection.records.add(record);
    return { record, rest };
  }
  /** Changes when the schema or the data may have. */
  moment() { return `${this.rows('PRAGMA schema_version')} ${this.rows('PRAGMA user_version')} ${this.rows('SELECT total_changes()')}`; }
  /** [the statement in other words, the text after the statement], or undefined. */
  replaced(sql, failed) {
    const text = this.adapt(sql, failed);
    if (text === undefined) return undefined;
    const tokens = tokenize(sql);
    return [text, sql.slice(tokens[statementEnd(tokens)]?.e ?? sql.length)];
  }
  /** Runs all statements of a text, one by one if somebody has to know about each. */
  exec(sql) {
    const { connection } = this;
    if (!channel.hasSubscribers && !this.limited && this.functions === undefined && !this.journalOff && !(this.pending?.size > 0) && sql.length <= this.limits.sqlLength && !/journal_mode|localtime/i.test(sql)) {
      const r = sys.sqliteExec(connection.id, sql);
      if (r === undefined) return;
      const at = characterAt(sql, r[1]);
      if (r[0] === kBusy && this.drain()) { if (r[2]) sys.sqliteFinalize(r[3]); this.exec(sql.slice(at)); return; }
      if (r[2] || this.adapt(sql.slice(at), true) === undefined) throw this.engineError(connection, sql, r);
      sql = sql.slice(at);
    }
    while (sql !== '') {
      const { record, rest } = this.compile(sql);
      if (record !== null) {
        const st = new StatementState(this, record, this.options);
        try { st.run([]); } finally { finalize(record); }
        if (this.connection !== connection) return;
      }
      if (rest.length >= sql.length) break;
      sql = rest;
    }
  }
}
/** Opens a connection. The engine makes a file only when it writes; SQLite does so at once. */
function connect(path, flags) {
  if (flags & CREATE && !(flags & (MEMORY | TEMPORARY)) && typeof sys.stat(0, path) === 'number') {
    try { const fs = require('fs'); fs.closeSync(fs.openSync(path, 'a', 0o644)); } catch { throw sqliteError(14); }
  }
  let id = sys.sqliteOpen(path, flags);
  // the engine reads the file at once, and may find another connection at work; SQLite looks later
  for (let wait = 1; id[0] === -6 && wait < kOpenTries; wait++) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait);
    id = sys.sqliteOpen(path, flags);
  }
  if (typeof id === 'number') return id;
  // SQLite reads what it may not write, and so does this with files that the engine cannot write
  if (flags & READWRITE && !(flags & (MEMORY | TEMPORARY)) && (id[0] === kUnsupported || !isWritable(path))) {
    const readable = sys.sqliteOpen(path, READONLY | flags & REAL_CLOCK);
    if (typeof readable === 'number') { if (id[0] === kUnsupported) unwritable.add(readable); return readable; }
  }
  throw openError(id[0] === -14 && isOther(path) ? [-26] : id);
}
const kUnsupported = -1001, kReadOnly = -8;
/** The connections to files that the engine could only open for reading. */
const unwritable = new Set();
function isWritable(path) {
  const fs = require('fs');
  try { fs.accessSync(path, fs.constants.W_OK); return true; } catch { return false; }
}
/** Whether a file has something else than a database in it. */
function isOther(path) {
  const fs = require('fs'), start = Buffer.alloc(16);
  try {
    const fd = fs.openSync(path, 'r');
    try { return fs.readSync(fd, start, 0, 16, 0) > 0 && start.toString('latin1') !== 'SQLite format 3\0'; } finally { fs.closeSync(fd); }
  } catch { return false; }
}
function vacuumsItself(path) {
  const fs = require('fs'), header = Buffer.alloc(56), fd = fs.openSync(path, 'r');
  try { fs.readSync(fd, header, 0, 56, 0); } finally { fs.closeSync(fd); }
  return header.readUInt32BE(52) !== 0;
}
/** What in a database keeps the engine from writing it. */
function unwritableFor(state) {
  const objects = state.schema().objects();
  let what = 'that has such views, triggers or indexes';
  if (vacuumsItself(state.path)) what = 'with auto_vacuum';
  else if (objects.some((o) => /^sqlite_stat\d$/i.test(o.name))) what = 'with the statistics of ANALYZE (DROP TABLE sqlite_stat1 removes them)';
  else if (objects.some((o) => o.type === 'table' && /^\s*CREATE\s+VIRTUAL\s/i.test(o.sql) && !/\bUSING\s+fts5\b/i.test(o.sql))) what = 'with virtual tables other than FTS5';
  return `not supported by the SQLite engine of this runtime (bsqlite): writing to a database ${what}`;
}
const kOpenTries = 100; // 5 seconds in all
function openError([code]) {
  const errcode = { '-8': 8, '-10': 10, '-11': 11, '-14': 14, '-26': 26, '-6': 5 }[code] ?? 14;
  return sqliteError(errcode);
}
/** The place in a string of a place in its UTF-8 bytes. */
function characterAt(text, bytes) {
  let i = 0;
  for (let n = 0; n < bytes && i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) n++;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c < 0xdc00 && i + 1 < text.length) { n += 4; i++; } else n += 3;
  }
  return i;
}

// ---------------------------------------------------------------- statements

const kBusy = -5; // another statement is in the way
const maxBigInt = 9223372036854775807n;
/** A value as the engine takes it; `index` counts from 1. */
function bindable(value, index) {
  switch (typeof value) {
    case 'number': case 'string': return value;
    case 'undefined': return null;
    case 'boolean': return value ? 1n : 0n;
    case 'bigint':
      if (value > maxBigInt || value < -maxBigInt - 1n) throw invalidValue('BigInt value is too large to bind.');
      return value;
    case 'object':
      if (value === null) return null;
      if (ArrayBuffer.isView(value)) return value;
      if (require('util/types').isAnyArrayBuffer(value)) return new Uint8Array(value);
  }
  throw invalidType(`Provided value cannot be bound to SQLite parameter ${index}.`);
}
const isBuffer = (v) => ArrayBuffer.isView(v) || require('util/types').isAnyArrayBuffer(v);
const BIGINTS = 1, ARRAYS = 2;
const kNoValues = Object.freeze([]);

class StatementState {
  database; record; how; bare; unknown; busy = false; run_ = 0; generation = 0; values = kNoValues; bareNames = undefined; active = undefined;
  constructor(database, record, options) {
    this.database = database;
    this.record = record;
    this.how = (options.readBigInts ? BIGINTS : 0) | (options.returnArrays ? ARRAYS : 0);
    this.bare = options.allowBareNamedParameters;
    this.unknown = options.allowUnknownNamedParameters;
  }
  get finalized() { return this.record.id < 0 && (this.record.plan === undefined || this.record.connection.id < 0 || this.record.closed === true); }
  opened() { if (this.finalized) throw invalidState('statement has been finalized'); return this.record; }
  idle() { if (this.busy) throw invalidState('statement is already being executed'); }
  get names() { return (this.record.names ??= sys.sqliteParameters(this.record.id)); }
  get readOnly() { return (this.record.readOnly ??= sys.sqliteStatementInfo(this.record.id)[0] !== 0); }

  close() {
    this.opened();
    this.idle();
    this.generation++;
    this.record.closed = true;
    finalize(this.record);
  }

  /** The values for the parameters of the statement from the arguments of a call. */
  bind(args) {
    const { names } = this;
    const count = names.length;
    if (args.length === 0) return count === 0 ? kNoValues : new Array(count).fill(null);
    const values = new Array(count).fill(null);
    let from = 0;
    const first = args[0];
    if (isObject(first) && !isBuffer(first)) {
      from = 1;
      for (const key of Object.keys(first)) {
        let i = names.indexOf(key);
        if (i === -1 && this.bare) i = this.bareIndex(key);
        if (i === -1) {
          if (this.unknown) continue;
          throw invalidState(`Unknown named parameter '${key}'`);
        }
        const value = bindable(first[key], i + 1);
        for (let j = i; j < count; j++) if (names[j] === names[i]) values[j] = value;
      }
    }
    for (let i = from, at = 0; i < args.length; i++, at++) {
      while (at < count && names[at] !== null && names[at][0] !== '?') at++;
      const value = bindable(args[i], at + 1);
      if (at >= count) throw sqliteError(25);
      values[at] = value;
    }
    return values;
  }
  bareIndex(name) {
    if (this.bareNames === undefined) {
      const map = new Map();
      this.names.forEach((full, i) => {
        if (full === null) return;
        const bare = full.slice(1), old = map.get(bare);
        if (old === undefined) map.set(bare, i);
        else if (this.names[old] !== full) throw invalidState(`Cannot create bare named parameter '${bare}' because of conflicting names '${this.names[old]}' and '${full}'.`);
      });
      this.bareNames = map;
    }
    return this.bareNames.get(name) ?? -1;
  }
  /** Checks that it can run, takes the arguments, and ends what ran before. */
  begin(args) {
    let record = this.opened();
    this.idle();
    this.generation++;
    if (this.active !== undefined) this.end(false);
    if (record.moment !== undefined && record.moment !== this.database.moment()) { // its text has answers from another time
      this.record = this.database.compile(record.sql).record;
      finalize(record);
      record = this.record;
    }
    this.busy = true;
    try { this.values = this.bind(args); } finally { this.busy = false; }
    if (this.finalized) throw invalidState('statement has been finalized');
    if (record.plan === undefined && this.names.length > 0 && this.database.limited) {
      for (const v of this.values) if (typeof v === 'string' && v.length > this.database.limits.length) throw sqliteError(18);
    }
    if (this.database.pending?.size > 0 && !this.readOnly) this.database.pending.forEach((session) => session.beforeWrite());
    this.run_++;
    if (record.local) sys.sqliteClock(this.database.connection.id, -60 * new Date().getTimezoneOffset());
    return channel.hasSubscribers ? performance.now() : 0;
  }
  /** After it ran: the clock goes on, subscribers hear of it. */
  finish(started) {
    if (this.record.local && this.database.connection !== undefined) sys.sqliteClock(this.database.connection.id);
    if (started !== 0 && channel.hasSubscribers) publish(this, this.expanded() ?? this.record.sql, started);
  }
  expanded() {
    const text = expand(this.record.sql, this.values);
    return require('buffer').Buffer.byteLength(text) > this.database.limits.length ? undefined : text;
  }
  /** The error of a result that is no row: a code of the engine or an integer that is too big. */
  error(result, id = this.record.id) {
    if (typeof result === 'bigint') { sys.sqliteReset(id); return tooLarge(result); }
    const info = sys.sqliteError(id, true);
    if (info[0] >= 0) info[0] = result;
    sys.sqliteReset(id);
    return this.database.error(this.record.sql, info);
  }

  run(args) {
    const started = this.begin(args);
    const { record, database } = this;
    let result;
    if (record.plan !== undefined) result = this.guarded(() => record.plan.run(this));
    else {
      const big = (this.how & BIGINTS) !== 0;
      result = sys.sqliteRun(record.id, this.values, database.connection.id, big);
      if (result === kBusy && database.drain()) result = sys.sqliteRun(record.id, this.values, database.connection.id, big);
      if (typeof result === 'number') { const err = this.error(result); if (record.local) this.finish(0); throw err; }
      sys.sqliteReset(record.id);
      if (!big && typeof result[1] === 'bigint') throw tooLarge(result[1]);
    }
    this.finish(started);
    return { changes: result[0], lastInsertRowid: result[1] };
  }
  all(args) {
    const started = this.begin(args);
    const { record } = this;
    let rows;
    if (record.plan !== undefined) rows = this.guarded(() => record.plan.all(this));
    else {
      rows = sys.sqliteAll(record.id, this.how, this.values);
      if (rows === kBusy && this.database.drain()) rows = sys.sqliteAll(record.id, this.how, this.values);
      if (typeof rows !== 'object') throw this.error(rows);
      const reset = sys.sqliteReset(record.id);
      if (reset < 0 && !this.readOnly) throw this.error(reset);
    }
    this.finish(started);
    return rows;
  }
  get(args) {
    // what writes has to come to its end; RETURNING gives its rows after that
    if (this.record.plan !== undefined || (!this.finalized && !this.readOnly)) return this.all(args)[0];
    const started = this.begin(args);
    const { record } = this;
    const row = sys.sqliteStep(record.id, this.how, this.values);
    if (row !== undefined && typeof row !== 'object') throw this.error(row);
    sys.sqliteReset(record.id);
    this.finish(started);
    return row;
  }
  iterate(args) {
    const started = this.begin(args);
    const iterator = new StatementIterator(kInternal);
    const state = { statement: this, generation: this.generation, started, first: true, done: false, rows: undefined, rest: undefined, failure: undefined };
    this.active = state;
    new iterators(iterator, state);
    return iterator;
  }
  next(state) {
    const { record } = this;
    if (record.plan !== undefined) {
      state.rows ??= this.guarded(() => record.plan.iterate(this));
      const { done, value } = this.guarded(() => state.rows.next());
      return done ? undefined : value;
    }
    if (state.rest !== undefined) {
      if (state.rest.length > 0 || state.failure === undefined) return state.rest.shift();
      state.done = true;
      throw state.failure;
    }
    let row;
    if (state.first) {
      row = sys.sqliteStep(record.id, this.how, this.values);
      if (row === kBusy && this.database.drain()) row = sys.sqliteStep(record.id, this.how, this.values);
      if (typeof row === 'object') this.database.connection.iterating.add(state);
    } else row = sys.sqliteStep(record.id, this.how);
    state.first = false;
    if (row !== undefined && typeof row !== 'object') { this.active = undefined; this.record.connection.iterating.delete(state); state.done = true; throw this.error(row); }
    return row;
  }
  /** Reads the rows that an iterator has not given yet. */
  drain(state) {
    const { id } = this.record;
    state.rest = [];
    for (;;) {
      const row = sys.sqliteStep(id, this.how);
      if (row === undefined) break;
      if (typeof row !== 'object') { state.failure = this.error(row); break; }
      state.rest.push(row);
    }
    sys.sqliteReset(id);
  }
  /** Ends what an iterator left open; with `done` it has come to its end, else it is of no more use. */
  end(done = true) {
    const state = this.active;
    this.active = undefined;
    if (state === undefined) return;
    this.record.connection.iterating.delete(state);
    if (this.record.plan === undefined) sys.sqliteReset(this.record.id);
    else if (state.rows !== undefined) state.rows.return?.();
    state.done = done;
    this.finish(state.started);
  }
  /** Runs what may call functions of the program. */
  guarded(f) {
    this.busy = true;
    this.database.depth++;
    try { return f(); } finally { this.busy = false; this.database.depth--; }
  }

  columns() {
    const { plan, id } = this.opened();
    const list = plan !== undefined ? plan.columns(this) : sys.sqliteColumns(id);
    const origins = columnOrigins(this.database, this.record.sql, list);
    const out = [];
    for (let i = 0; i < list.length; i += 2) {
      const o = origins[i / 2];
      out.push({ __proto__: null, column: o?.column ?? null, database: o === undefined ? null : 'main', name: list[i], table: o?.table ?? null, type: o?.type || null });
    }
    return out;
  }
}

/** Where the columns of a query come from, for those that are plain columns of a table: [{table, column, type}]. */
function columnOrigins(database, sql, list) {
  const { closing, list: split, isName, references, lower } = require('internal/sqlite_sql');
  const count = list.length / 2;
  if (count === 0) return [];
  const schema = database.schema();
  const tableColumns = (name) => {
    const object = schema.relation(name);
    if (object === undefined) return undefined;
    if (object.type === 'view') {
      const body = tokenize(object.sql);
      const as = body.findIndex((t) => isWord(t, 'AS'));
      const own = as === -1 ? undefined : resolve(body.slice(as + 1), object.sql);
      return schema.columns(name).map((c, i) => ({ name: c.name, origin: own?.[i]?.origin }));
    }
    return schema.columns(name).filter((c) => c.hidden !== 1).map((c) => ({ name: c.name, origin: { table: object.name, column: c.name, type: c.type } }));
  };
  /** The columns of a SELECT: [{name, origin}], or undefined if that is too hard. */
  function resolve(tokens, text) {
    if (isWord(tokens[0], 'WITH')) return undefined;
    if (isOp(tokens[0], '(') && closing(tokens, 0) === tokens.length - 1) return resolve(tokens.slice(1, -1), text);
    if (isWord(tokens[0], 'PRAGMA') || isWord(tokens[0], 'VALUES') || isWord(tokens[0], 'EXPLAIN')) return undefined;
    let items, from;
    if (isWord(tokens[0], 'SELECT')) {
      let i = isWord(tokens[1], 'DISTINCT') || isWord(tokens[1], 'ALL') ? 2 : 1;
      const start = i;
      for (; i < tokens.length && !(tokens[i].k === 'id' && ['FROM', 'WHERE', 'GROUP', 'ORDER', 'LIMIT', 'UNION', 'EXCEPT', 'INTERSECT', 'WINDOW'].includes(tokens[i].u)); i++) if (isOp(tokens[i], '(')) i = closing(tokens, i);
      items = split(tokens, start, Math.min(i, tokens.length));
      from = i;
    } else {
      const at = tokens.findIndex((t) => isWord(t, 'RETURNING'));
      if (at === -1) return undefined;
      items = split(tokens, at + 1, tokens.length);
      from = -1;
    }
    const sources = [];
    if (from === -1) {
      const [table] = references(tokens).tables;
      const at = tokens.findIndex((t) => isWord(t, 'FROM'));
      const name = table?.name ?? tokens[at + 1]?.v;
      if (name !== undefined) sources.push({ names: [lower(name)], columns: tableColumns(name) });
    } else if (isWord(tokens[from], 'FROM')) {
      let i = from + 1;
      for (;;) {
        let columns, names;
        if (isOp(tokens[i], '(')) {
          const end = closing(tokens, i);
          columns = resolve(tokens.slice(i + 1, end), text);
          names = [];
          i = end + 1;
        } else if (isName(tokens[i])) {
          if (isOp(tokens[i + 1], '.')) i += 2;
          if (tokens[i] === undefined) return undefined;
          columns = tableColumns(tokens[i].v);
          names = [lower(tokens[i].v)];
          i++;
          if (isOp(tokens[i], '(')) i = closing(tokens, i) + 1;
        } else return undefined;
        if (isWord(tokens[i], 'AS')) i++;
        if (isName(tokens[i]) && !require('internal/sqlite_sql').soft.has(tokens[i].u)) { names = [lower(tokens[i].v)]; i++; }
        sources.push({ names, columns });
        // on to the next table: a comma or a JOIN outside of parentheses
        while (i < tokens.length && !isOp(tokens[i], ',') && !isWord(tokens[i], 'JOIN') && !(tokens[i].k === 'id' && ['WHERE', 'GROUP', 'ORDER', 'LIMIT', 'UNION', 'EXCEPT', 'INTERSECT', 'WINDOW'].includes(tokens[i].u))) i = isOp(tokens[i], '(') ? closing(tokens, i) + 1 : i + 1;
        if (!isOp(tokens[i], ',') && !isWord(tokens[i], 'JOIN')) break;
        i++;
      }
    }
    const out = [];
    for (const [s, e] of items) {
      if (isOp(tokens[s], '*') && e === s + 1) {
        for (const { columns } of sources) { if (columns === undefined) return undefined; out.push(...columns); }
        continue;
      }
      const qualified = isOp(tokens[s + 1], '.');
      if (qualified && isOp(tokens[s + 2], '*')) {
        const source = sources.find((x) => x.names.includes(lower(tokens[s].v)));
        if (source?.columns === undefined) return undefined;
        out.push(...source.columns);
        continue;
      }
      const at = qualified ? s + 2 : s;
      const plain = isName(tokens[at]) && tokens[at].k !== 'str' && (e === at + 1 || isWord(tokens[at + 1], 'AS') || (e === at + 2 && isName(tokens[at + 1])));
      let found;
      if (plain) {
        const column = lower(tokens[at].v);
        for (const x of sources) if (!qualified || x.names.includes(lower(tokens[s].v))) found ??= x.columns?.find((c) => lower(c.name) === column);
      }
      out.push({ name: e > at + 1 && plain ? tokens[e - 1].v : found?.name ?? '', origin: found?.origin });
    }
    return out;
  }
  try {
    const tokens = tokenize(sql);
    const columns = resolve(tokens.slice(0, statementEnd(tokens)), sql);
    return columns?.length === count ? columns.map((c) => c.origin) : [];
  } catch { return []; }
}

const kInternal = Symbol('internal');
function Statement(key, state) {
  if (key !== kInternal) throw illegalConstructor();
  new statements(this, state);
  Object.defineProperty(this, 'sourceSQL', sourceSQL);
  Object.defineProperty(this, 'expandedSQL', expandedSQL);
}
const sourceSQL = nameless(function() { return statements.of(this).opened().sql; });
const expandedSQL = nameless(function() {
  const state = statements.of(this);
  state.opened();
  const text = state.expanded();
  if (text === undefined) throw fail(Error, 'ERR_SQLITE_ERROR', 'Expanded SQL text would exceed configured limits');
  return text;
});
function newStatement(database, sql, options) {
  const { record } = database.compile(sql);
  if (record === null) throw invalidValue('The SQL query contains no statements.');
  const statement = new Statement(kInternal, new StatementState(database, record, options));
  if (record.id >= 0) lostStatements.register(statement, record);
  return statement;
}
const counters = words('fullscanStep sort autoindex vmStep reprepare run filterMiss filterHit memused');
function words(s) { return new Set(s.split(' ')); }
const toggle = (name, set) => function(value) {
  const state = statements.of(this);
  state.opened();
  if (typeof value !== 'boolean') throw invalidType(`The "${name}" argument must be a boolean.`);
  set(state, value);
};
const bit = (n) => (state, value) => { state.how = value ? state.how | n : state.how & ~n; };
defineInterface(Statement, {
  iterate(...args) { return statements.of(this).iterate(args); },
  all(...args) { return statements.of(this).all(args); },
  get(...args) { return statements.of(this).get(args); },
  run(...args) { return statements.of(this).run(args); },
  columns() { return statements.of(this).columns(); },
  // the engine counts nothing but what is counted here
  stat(counter) {
    const state = statements.of(this);
    state.opened();
    string(counter, 'counter');
    if (!counters.has(counter)) throw invalidValue('The "counter" argument is not a valid statistic name.');
    return counter === 'run' ? state.run_ : 0;
  },
  resetStats() { const state = statements.of(this); state.opened(); state.run_ = 0; },
  setAllowBareNamedParameters: toggle('allowBareNamedParameters', (state, value) => { state.bare = value; }),
  setAllowUnknownNamedParameters: toggle('enabled', (state, value) => { state.unknown = value; }),
  setReadBigInts: toggle('readBigInts', bit(BIGINTS)),
  setReturnArrays: toggle('returnArrays', bit(ARRAYS)),
  close() { statements.of(this).close(); },
}, function() { const state = statements.of(this); if (!state.finalized) state.close(); });
for (const name of ['setAllowBareNamedParameters', 'setAllowUnknownNamedParameters', 'setReadBigInts', 'setReturnArrays']) Object.defineProperty(Statement.prototype[name], 'name', { __proto__: null, value: name, configurable: true });

function StatementIterator(key) { if (key !== kInternal) throw illegalConstructor(); }
Object.setPrototypeOf(StatementIterator.prototype, Iterator.prototype);
const finished = () => ({ __proto__: null, done: true, value: null });
/** Checks that the iterator is the one its statement works for. */
function iteration(iterator) {
  const state = iterators.of(iterator), { statement } = state;
  statement.opened();
  statement.idle();
  if (!state.done && state.generation !== statement.generation) throw invalidState('iterator was invalidated');
  return state;
}
defineInterface(StatementIterator, {
  next() {
    const state = iteration(this), { statement } = state;
    if (state.done) return finished();
    const row = statement.next(state);
    if (row !== undefined) return { __proto__: null, done: false, value: row };
    statement.end();
    return finished();
  },
  return() {
    const state = iteration(this);
    if (!state.done) state.statement.end();
    return finished();
  },
});

// ---------------------------------------------------------------- tag stores

function SQLTagStore(key, database, capacity) {
  if (key !== kInternal) throw illegalConstructor();
  const state = { database, capacity, cache: new Map() };
  new stores(this, state);
  Object.defineProperty(this, 'capacity', nameless(() => capacity));
  Object.defineProperty(this, 'db', nameless(() => database.self));
  Object.defineProperty(this, 'size', nameless(() => state.cache.size));
}
/** The statement of a template literal: from the cache, where the least recently used goes first. */
function tagged(store, [strings, ...values]) {
  const { database, capacity, cache } = stores.of(store);
  database.opened();
  if (!Array.isArray(strings)) throw invalidType('First argument must be an array of strings (template literal).');
  for (const part of strings) if (typeof part !== 'string') throw invalidType('Template literal parts must be strings.');
  const sql = strings.join('?');
  let statement = cache.get(sql);
  if (statement !== undefined && statements.of(statement).finalized) statement = undefined;
  cache.delete(sql);
  if (statement === undefined) {
    statement = newStatement(database, sql, database.options);
    if (cache.size >= capacity) cache.delete(cache.keys().next().value);
  }
  cache.set(sql, statement);
  const state = statements.of(statement);
  if (state.names.length !== values.length) throw invalidValue('SQLite parameters must be bound using template literal placeholders.');
  return [state, values.map((v) => (isObject(v) && !isBuffer(v) ? bindable(v, values.indexOf(v) + 1) : v))];
}
defineInterface(SQLTagStore, {
  get(...args) { const [state, values] = tagged(this, args); return state.get(values); },
  all(...args) { const [state, values] = tagged(this, args); return state.all(values); },
  iterate(...args) { const [state, values] = tagged(this, args); return state.iterate(values); },
  run(...args) { const [state, values] = tagged(this, args); return state.run(values); },
  clear() { stores.of(this).cache.clear(); },
});

// ---------------------------------------------------------------- databases

const optionDefaults = { enableForeignKeyConstraints: true, enableDoubleQuotedStringLiterals: false, readBigInts: false, returnArrays: false, allowBareNamedParameters: true, allowUnknownNamedParameters: false, defensive: true };
const isOpen = nameless(function() { return databases.of(this).isOpen; });
const isTransaction = nameless(function() { return sys.sqliteState(databases.of(this).opened().id)[2] !== 0; });
const limits = nameless(function() { const state = databases.of(this); return (state.limitsProxy ??= limitsObject(state)); });

function Database(path, options) {
  if (new.target === undefined) throw fail(TypeError, 'ERR_CONSTRUCT_CALL_REQUIRED', 'Cannot call constructor without `new`');
  const location = locationOf(path);
  const settings = { readOnly: false, timeout: 0, allowExtension: false, limits: { ...limitDefaults }, ...optionDefaults };
  let open = true;
  if (arguments.length > 1 && options !== undefined) {
    optionsObject(options);
    open = booleanOption(options, 'open', true);
    settings.readOnly = booleanOption(options, 'readOnly', false);
    for (const name of ['enableForeignKeyConstraints', 'enableDoubleQuotedStringLiterals']) settings[name] = booleanOption(options, name, optionDefaults[name]);
    settings.allowExtension = booleanOption(options, 'allowExtension', false);
    if (settings.allowExtension && require('internal/process/permission').enabled) throw fail(Error, 'ERR_LOAD_SQLITE_EXTENSION', 'Cannot load SQLite extensions when the permission model is enabled.');
    const { timeout } = options;
    if (timeout !== undefined) {
      if (!isInt32(timeout)) throw invalidType('The "options.timeout" argument must be an integer.');
      settings.timeout = timeout;
    }
    for (const name of ['readBigInts', 'returnArrays', 'allowBareNamedParameters', 'allowUnknownNamedParameters', 'defensive']) settings[name] = booleanOption(options, name, optionDefaults[name]);
    const given = options.limits;
    if (given !== undefined) settings.limits = readLimits(given);
  }
  const state = new DatabaseState(this, location, settings);
  state.loading = settings.allowExtension;
  new databases(this, state);
  Object.defineProperty(this, 'isOpen', isOpen);
  Object.defineProperty(this, 'isTransaction', isTransaction);
  Object.defineProperty(this, 'limits', limits);
  this[Symbol.for('sqlite-type')] = 'node:sqlite';
  if (open) state.open();
}
const functionsOf = (state) => (state.functions ??= new (require('internal/sqlite_functions').Functions)());
const notSupported = (what) => sqliteError(1, `not supported by the SQLite engine of this runtime (bsqlite): ${what}`);
/** Reads options with `read`, which may run code of the program: the database has to be open before and after. */
function reading(state, read) {
  state.opened();
  const result = read();
  state.opened();
  return result;
}
defineInterface(Database, {
  open() { databases.of(this).open(); },
  close() { databases.of(this).close(); },
  prepare(sql, options) {
    const state = databases.of(this);
    const settings = reading(state, () => {
      string(sql, 'sql');
      if (options === undefined) return state.options;
      optionsObject(options);
      const out = {};
      for (const name of ['readBigInts', 'returnArrays', 'allowBareNamedParameters', 'allowUnknownNamedParameters']) out[name] = booleanOption(options, name, state.options[name]);
      booleanOption(options, 'persistent', false);
      return out;
    });
    return newStatement(state, sql, settings);
  },
  exec(sql) { const state = databases.of(this); state.opened(); state.exec(string(sql, 'sql')); },
  function(name, options, fn) {
    const state = databases.of(this);
    const definition = reading(state, () => require('internal/sqlite_functions').readFunction(string(name, 'name'), arguments.length < 3 ? undefined : options, arguments.length < 3 ? options : fn));
    functionsOf(state).add(definition);
  },
  createTagStore(maxSize) {
    const state = databases.of(this);
    state.opened();
    if (maxSize === undefined) maxSize = 1000;
    if (typeof maxSize !== 'number') throw invalidType('The "maxSize" argument must be an integer.');
    if (!isInt32(maxSize) || maxSize < 1) throw outOfRange('The "maxSize" argument must be a positive integer.');
    return new SQLTagStore(kInternal, state, maxSize);
  },
  location(dbName) {
    const state = databases.of(this);
    state.opened();
    if (arguments.length > 0 && dbName !== undefined) string(dbName, 'dbName');
    if ((dbName ?? 'main').toLowerCase() !== 'main' || state.path === null) return null;
    try { return require('fs').realpathSync(state.path); } catch { return state.path; }
  },
  aggregate(name, options) {
    const state = databases.of(this);
    const definition = reading(state, () => require('internal/sqlite_functions').readAggregate(string(name, 'name'), optionsObject(options)));
    functionsOf(state).add(definition);
  },
  createSession(options) {
    const state = databases.of(this);
    const { start, readSessionOptions } = require('internal/sqlite_session');
    return start(state, reading(state, () => readSessionOptions(options)));
  },
  applyChangeset(changeset, options) {
    const state = databases.of(this);
    const { apply, readApplyOptions } = require('internal/sqlite_session');
    const settings = reading(state, () => readApplyOptions(changeset, options));
    return apply(state, changeset, settings);
  },
  enableLoadExtension(allow) {
    const state = databases.of(this);
    state.opened();
    if (typeof allow !== 'boolean') throw invalidType('The "allow" argument must be a boolean.');
    if (allow && !state.options.allowExtension) throw invalidState('Cannot enable extension loading because it was disabled at database creation.');
    state.loading = allow;
  },
  enableDefensive(active) {
    const state = databases.of(this);
    state.opened();
    if (typeof active !== 'boolean') throw invalidType('The "active" argument must be a boolean.');
    state.options.defensive = active;
  },
  loadExtension(path) {
    const state = databases.of(this);
    state.opened();
    if (!state.options.allowExtension || !state.loading) throw invalidState('extension loading is not allowed');
    string(path, 'path');
    throw fail(Error, 'ERR_LOAD_SQLITE_EXTENSION', 'extensions are not supported by the SQLite engine of this runtime (bsqlite)');
  },
  serialize(dbName) {
    const state = databases.of(this);
    const { id } = state.opened();
    if (dbName !== undefined) string(dbName, 'dbName');
    if ((dbName ?? 'main').toLowerCase() !== 'main') throw sqliteError(1, `unknown database ${dbName}`);
    const image = sys.sqliteExport(id);
    if (typeof image === 'number') throw state.error('', sys.sqliteError(id, false));
    if (image.byteLength > 0) return new Uint8Array(image);
    // nothing written yet: what SQLite makes of an empty database
    const other = sys.sqliteOpen(':memory:', MEMORY | READWRITE | CREATE);
    sys.sqliteExec(other, 'PRAGMA user_version = 1; PRAGMA user_version = 0');
    const empty = sys.sqliteExport(other);
    sys.sqliteClose(other);
    return new Uint8Array(empty);
  },
  deserialize(buffer, options) {
    const state = databases.of(this);
    reading(state, () => {
      if (state.depth > 0) throw invalidState('database cannot be deserialized while in a callback');
      if (!require('util/types').isUint8Array(buffer)) throw invalidType('The "buffer" argument must be a Uint8Array.');
      const size = buffer.byteLength;
      if (size === 0) throw invalidValue('The "buffer" argument must not be empty.');
      if (options === undefined) return;
      const { dbName } = optionsObject(options);
      if (dbName !== undefined) string(dbName, 'options.dbName');
      if (buffer.byteLength !== size) throw invalidState('The "buffer" argument was resized while reading "options"');
      if ((dbName ?? 'main').toLowerCase() !== 'main') throw sqliteError(1, `unknown database ${dbName}`);
    });
    const id = sys.sqliteImport(buffer);
    if (id < 0) throw openError([id]);
    state.drop();
    state.connection = { id, records: new Set(), iterating: new Set() };
    state.path = null;
    lostDatabases.register(state.self, state.connection, state.connection);
    if (state.options.timeout > 0) sys.sqliteTimeout(id, state.options.timeout);
    if (state.options.enableForeignKeyConstraints) sys.sqliteExec(id, 'PRAGMA foreign_keys = ON');
  },
  setAuthorizer(callback) {
    const state = databases.of(this);
    state.opened();
    if (typeof callback !== 'function' && callback !== null) throw invalidType('The "callback" argument must be a function or null.');
    if (callback !== null) throw notSupported('authorizers');
  },
  createModule(name, options) {
    const state = databases.of(this);
    reading(state, () => require('internal/sqlite_functions').readModule(string(name, 'name'), optionsObject(options)));
    throw notSupported('virtual tables in JavaScript');
  },
}, function() { const state = databases.of(this); if (state.isOpen) state.close(); });

module.exports = {
  Database, Statement, databases, privateState, defineInterface, kInternal, isObject, isInt32, fail, invalidState, invalidType, invalidValue, outOfRange, sqliteError, tooLarge, illegalConstructor,
  booleanOption, optionsObject, string, bindable, locationOf, resolveLocation, connect, openError, literal, quoted, notSupported, closeConnection, BIGINTS, ARRAYS,
};
