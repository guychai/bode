'use strict';
// node:sqlite over the SQL engine in src/sql. The natives (src/node_sqlite.blood) give codes and rows; here are
// the classes, the checks of arguments and named parameters. Loaded when needed: functions, modules and the
// authorizer (sqlite_functions), sessions and changesets (sqlite_session), backup (sqlite_backup).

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
function sqliteError(errcode, message = sys.sqliteErrstr(errcode)) {
  const err = new Error(message);
  err.code = 'ERR_SQLITE_ERROR';
  err.errcode = errcode;
  err.errstr = sys.sqliteErrstr(errcode);
  return err;
}
const tooLarge = (value) => outOfRange(`Value is too large to be represented as a JavaScript number: ${value}`);
const illegalConstructor = () => fail(Error, 'ERR_ILLEGAL_CONSTRUCTOR', 'Illegal constructor');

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
// ---------------------------------------------------------------- limits

const limitDefaults = {
  length: 1000000000, sqlLength: 1000000000, column: 2000, exprDepth: 1000, compoundSelect: 500, vdbeOp: 250000000, functionArg: 1000, attach: 10,
  likePatternLength: 50000, variableNumber: 32766, triggerDepth: 1000,
};
/** SQLite takes what is too much, or too short for a text at all, for the nearest that it can do. */
const limitOf = (name, value) => Math.min(name === 'length' ? Math.max(value, 30) : value, limitDefaults[name]);
function readLimits(given) {
  if (!isObject(given)) throw invalidType('The "options.limits" argument must be an object.');
  const limits = { ...limitDefaults };
  for (const name of Object.keys(limits)) {
    const value = given[name];
    if (value === undefined) continue;
    if (!isInt32(value)) throw invalidType(`The "options.limits.${name}" argument must be an integer.`);
    if (value < 0) throw outOfRange(`The "options.limits.${name}" argument must be non-negative.`);
    limits[name] = limitOf(name, value);
  }
  return limits;
}
/** The object of `database.limits`: its properties read and set the limits. */
function limitsObject(state) {
  const target = { ...state.limits };
  for (const name of Object.keys(target)) Object.defineProperty(target, name, { __proto__: null, configurable: false });
  const limits = new Proxy(target, {
    __proto__: null,
    get(t, key, receiver) {
      if (typeof key === 'string' && Object.hasOwn(limitDefaults, key)) state.opened();
      return Reflect.get(t, key, receiver);
    },
    set(t, key, value) {
      if (typeof key !== 'string' || !Object.hasOwn(limitDefaults, key)) return Reflect.set(t, key, value);
      state.usable();
      if (value === Infinity) value = limitDefaults[key];
      else if (!isInt32(value)) throw invalidType('Limit value must be a non-negative integer or Infinity.');
      else if (value < 0) throw outOfRange('Limit value must be non-negative.');
      state.limits[key] = t[key] = limitOf(key, value);
      state.tellLimit(key);
      return true;
    },
    defineProperty(t, key, descriptor) { return 'value' in descriptor && typeof key === 'string' && Object.hasOwn(limitDefaults, key) ? this.set(t, key, descriptor.value) : Reflect.defineProperty(t, key, descriptor); },
    preventExtensions: () => { throw new TypeError('Cannot freeze'); },
  });
  return sys.disguise(limits); // (sqliteOpaque() would hold it, and with it the connection)
}
// ---------------------------------------------------------------- connections

// What to close when nobody closed it: natives of statements and connections that were collected.
const lostStatements = new FinalizationRegistry((record) => { finalize(record); });
const lostDatabases = new FinalizationRegistry((connection) => { closeConnection(connection); });
function finalize(record) {
  if (record.id >= 0 && record.connection.id >= 0) sys.sqliteFinalize(record.connection.id, record.id);
  record.id = -1;
}
function closeConnection(connection, host) {
  const { id } = connection;
  connection.id = -1;
  if (id < 0) return;
  if (connection.backups > 0) sys.sqliteExec(id, 'ROLLBACK'); // the last backup closes it; there is mostly nothing to roll back
  else sys.sqliteClose(id, host);
}
const TIMEOUT = 0, AUTHORIZER = 1, FLAG_ON = 2, FLAG_OFF = 3, LIMIT = 100;
const FOREIGN_KEYS = 0, DEFENSIVE = 2, QUOTED_IN_DML = 3, QUOTED_IN_DDL = 4, ASK_FILES = 24, PLAIN_FILES = 25;
/** Whether the permission model lets SQLite open a file; journals beside it are part of that. */
function checkFile(text, write) {
  if (text === ':memory:') return;
  const permission = require('internal/process/permission'), path = text === '' ? text : require('path').resolve(text);
  if (permission.allows('fs.read', path)) { if (write) permission.check('fs.write', path); } else permission.deny('fs.read', path);
}
const limitNumbers = { __proto__: null, length: 0, sqlLength: 1, column: 2, exprDepth: 3, compoundSelect: 4, vdbeOp: 5, functionArg: 6, attach: 7, likePatternLength: 8, variableNumber: 9, triggerDepth: 10 };

const channel = require('diagnostics_channel').channel('sqlite.db.query');

class DatabaseState {
  self; location; options; limits; connection; host; authorizer = undefined; sessions = undefined; limitsProxy = undefined;
  /** How many callbacks of the program are running, and how many of these are its authorizer. */
  depth = 0; asking = 0;
  constructor(self, location, options) {
    this.self = self;
    this.location = location;
    this.options = options;
    this.limits = options.limits;
  }
  get isOpen() { return this.connection !== undefined; }
  opened() { if (this.connection === undefined) throw invalidState('database is not open'); return this.connection; }
  /** The connection, for what the authorizer may not do. */
  usable() {
    const connection = this.opened();
    if (this.asking > 0) throw invalidState('database cannot be accessed from an authorizer callback');
    return connection;
  }
  flag(number, on) { sys.sqliteSet(this.connection.id, on ? FLAG_ON : FLAG_OFF, number); }
  tellLimit(name) { sys.sqliteSet(this.connection.id, LIMIT + limitNumbers[name], this.limits[name]); }
  /** The functions of the program, made when there is a first one. */
  callbacks() { return (this.functions ??= new (require('internal/sqlite_functions').Host)(this)); }
  get answer() { return this.functions?.answer; }

  open() {
    if (this.connection !== undefined) throw invalidState('database is already open');
    const { options } = this, { text } = this.location;
    const guarded = require('internal/process/permission').enabled;
    if (guarded) checkFile(text, !options.readOnly);
    const id = sys.sqliteOpen(text, options.readOnly);
    if (id < 0) throw this.failure();
    this.connection = { id };
    this.functions = undefined;
    lostDatabases.register(this.self, this.connection, this.connection);
    if (options.timeout > 0) sys.sqliteSet(id, TIMEOUT, options.timeout);
    this.flag(FOREIGN_KEYS, options.enableForeignKeyConstraints);
    this.flag(QUOTED_IN_DML, options.enableDoubleQuotedStringLiterals);
    this.flag(QUOTED_IN_DDL, options.enableDoubleQuotedStringLiterals);
    this.flag(DEFENSIVE, options.defensive);
    if (guarded) { this.flag(ASK_FILES, true); this.flag(PLAIN_FILES, true); this.callbacks(); }
    for (const name of Object.keys(limitNumbers)) if (this.limits[name] !== limitDefaults[name]) this.tellLimit(name);
    this.authorize();
  }
  /** Tells the engine whether there is an authorizer. */
  authorize() {
    if (this.authorizer !== undefined) this.callbacks();
    sys.sqliteSet(this.connection.id, AUTHORIZER, this.authorizer !== undefined ? 1 : 0);
  }
  close() {
    this.opened();
    if (this.depth > 0) throw invalidState('database cannot be closed while in a callback');
    this.endSessions();
    const { connection, answer } = this;
    // modules may still be told to end, and use the connection for that
    if (answer !== undefined) sys.sqliteFinalizeAll(connection.id, answer);
    this.connection = undefined;
    lostDatabases.unregister(connection);
    closeConnection(connection, answer);
  }
  endSessions() {
    if (this.sessions !== undefined) for (const session of this.sessions) session.end();
    this.sessions = undefined;
  }

  /** The error that the engine had last. */
  failure() { const [code, message] = sys.sqliteError(); return sqliteError(code, message); }

  /**
   * Compiles the first statement of `sql`: {record, rest}, where rest is the text after it, or
   * {record: null} if there is only space.
   */
  compile(sql) {
    const { connection } = this;
    const p = sys.sqlitePrepare(connection.id, sql, this.answer);
    if (p < 0) throw this.failure();
    return { record: p[0] < 0 ? null : { id: p[0], connection }, rest: sql.slice(p[1]) };
  }
  /** Runs all statements of a text, one by one if somebody has to know about each. */
  exec(sql) {
    const { connection } = this;
    if (!channel.hasSubscribers) {
      const r = sys.sqliteExec(connection.id, sql, this.answer);
      if (r !== undefined) throw this.failure();
      this.functions?.idle();
      return;
    }
    while (sql !== '') {
      const { record, rest } = this.compile(sql);
      if (record !== null) {
        const st = new StatementState(this, record, this.options);
        try { st.run([]); } finally { finalize(record); }
        if (this.connection !== connection) return;
      }
      if (rest.length >= sql.length) break;
      sql = rest.replace(/^[ \t\n\f\r\v]+/, '');
    }
  }
  /** Runs a statement for the engine itself while it is at another one; gives the code of an error, or 0. */
  inner(sql) {
    const connection = this.connection;
    const p = sys.sqlitePrepare(connection.id, sql, this.answer);
    if (p < 0) return sys.sqliteError()[0];
    const started = channel.hasSubscribers ? performance.now() : 0;
    try {
      if (sys.sqliteRun(connection.id, p[0], BIGINTS, this.answer) < 0) return sys.sqliteError()[0];
      if (started !== 0) this.publish(sys.sqliteExpanded(connection.id, p[0]) ?? sql, started);
    } finally { sys.sqliteFinalize(connection.id, p[0]); }
    return 0;
  }
  /** Tells subscribers of a statement that has run; meanwhile nothing may be closed. */
  publish(sql, started) {
    this.depth++;
    try { channel.publish({ sql, database: this.self, duration: Math.round((performance.now() - started) * 1e6) }); } finally { this.depth--; }
  }
}

// ---------------------------------------------------------------- statements

/** The time, if somebody wants to hear of what runs. */
const now = () => (channel.hasSubscribers ? performance.now() : 0);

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
const BIGINTS = 1, ARRAYS = 2, ONE = 4;
const kNoValues = Object.freeze([]);

class StatementState {
  database; record; how; bare; unknown; busy = false; generation = 0; bareNames = undefined; active = undefined; named = undefined; placed = undefined;
  constructor(database, record, options) {
    this.database = database;
    this.record = record;
    this.how = (options.readBigInts ? BIGINTS : 0) | (options.returnArrays ? ARRAYS : 0);
    this.bare = options.allowBareNamedParameters;
    this.unknown = options.allowUnknownNamedParameters;
  }
  static listening() { return channel.hasSubscribers; }
  get finalized() { return this.record.id < 0 || this.record.connection.id < 0; }
  opened() { if (this.finalized) throw invalidState('statement has been finalized'); return this.record; }
  idle() { if (this.busy) throw invalidState('statement is already being executed'); }
  get names() { return (this.named ??= sys.sqliteParameters(this.record.connection.id, this.record.id)); }

  close() {
    this.opened();
    this.idle();
    if (this.active !== undefined) { this.database.usable(); this.end(false); }
    this.generation++;
    finalize(this.record);
  }

  /** The values for the parameters of the statement from the arguments of a call. */
  bind(args) {
    const { names } = this;
    const count = names.length;
    // the usual case: no more than numbers and texts for parameters without names; the engine takes the rest for NULL
    if (args.length <= count && (this.placed ??= names.every((name) => name === null || name[0] === '?'))) {
      let i = 0;
      while (i < args.length && (typeof args[i] === 'string' || typeof args[i] === 'number' || args[i] === null)) i++;
      if (i === args.length) return args;
    }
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
  /** Checks that it can run, takes the arguments, and ends what ran before. Gives the values for the parameters, if there are any. */
  begin(args) {
    const { database } = this;
    this.opened();
    database.usable();
    this.idle();
    this.generation++;
    if (this.active !== undefined) this.end(false);
    if (args.length === 0 && this.names.length === 0) return undefined;
    this.busy = true;
    let values;
    try { values = this.bind(args); } finally { this.busy = false; }
    this.opened();
    if (database.limits.length < limitDefaults.length) {
      for (const v of values) if ((typeof v === 'string' ? require('buffer').Buffer.byteLength(v) : v?.byteLength) > database.limits.length) throw sqliteError(18);
    }
    return values;
  }
  /** Subscribers hear of what has run. */
  finish(started) {
    if (started === 0 || !channel.hasSubscribers) return;
    this.busy = true;
    try { this.database.publish(this.expanded() ?? this.text, started); } finally { this.busy = false; }
  }
  get text() { return sys.sqliteText(this.record.connection.id, this.record.id); }
  expanded() { return sys.sqliteExpanded(this.record.connection.id, this.record.id) ?? undefined; }
  /** Has the engine work on the statement, with new values if there are some; no result is an error of the engine or an integer that is too big. */
  work(native, how, started, values) {
    const { record, database } = this;
    this.busy = true;
    let result;
    try { result = native(record.connection.id, record.id, how, database.answer, values); } finally { this.busy = false; }
    if (typeof result === 'bigint') throw tooLarge(result);
    if (typeof result === 'number') { const err = database.failure(); this.finish(started); throw err; }
    return result;
  }
  /** Ends what is running; a transaction that this completes may fail. */
  reset() {
    this.busy = true;
    try { return sys.sqliteReset(this.record.connection.id, this.record.id, this.database.answer) === undefined; } finally { this.busy = false; }
  }

  run(args) {
    const values = this.begin(args), started = now();
    const result = this.work(sys.sqliteRun, this.how, started, values);
    this.finish(started);
    if (typeof result.lastInsertRowid === 'bigint' && !(this.how & BIGINTS)) throw tooLarge(result.lastInsertRowid);
    return result;
  }
  all(args) {
    const values = this.begin(args), started = now();
    const rows = this.work(sys.sqliteAll, this.how, started, values);
    this.finish(started);
    return rows;
  }
  get(args) {
    const values = this.begin(args), started = now();
    const row = this.work(sys.sqliteStep, this.how | ONE, started, values);
    this.finish(started);
    return row;
  }
  iterate(args) {
    const values = this.begin(args), started = now();
    if (values !== undefined) sys.sqliteBind(this.record.connection.id, this.record.id, values);
    const iterator = new StatementIterator(kInternal);
    const state = { statement: this, generation: this.generation, started, done: false };
    this.active = state;
    new iterators(iterator, state);
    return iterator;
  }
  next(state) {
    // (after an error the next call begins anew)
    this.active = state;
    try { return this.work(sys.sqliteStep, this.how, state.started); } catch (err) { this.active = undefined; throw err; }
  }
  /** Ends what an iterator left open; with `done` it has come to its end, else it is of no more use. */
  end(done = true) {
    const state = this.active;
    this.active = undefined;
    if (state === undefined) return;
    state.done = done;
    this.reset();
    this.finish(state.started);
  }

  columns() {
    const { id, connection } = this.opened();
    const list = sys.sqliteColumns(connection.id, id), out = [];
    for (let i = 0; i < list.length; i += 5) out.push({ __proto__: null, column: list[i + 4], database: list[i + 2], name: list[i], table: list[i + 3], type: list[i + 1] });
    return out;
  }
}

const kInternal = Symbol('internal');
function Statement(key, state) {
  if (key !== kInternal) throw illegalConstructor();
  new statements(this, state);
  Object.defineProperty(this, 'sourceSQL', sourceSQL);
  Object.defineProperty(this, 'expandedSQL', expandedSQL);
}
const sourceSQL = nameless(function() { const state = statements.of(this); state.opened(); return state.text; });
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
  lostStatements.register(statement, record);
  return statement;
}
/** The numbers of the counters. */
const counters = { __proto__: null, fullscanStep: 0, sort: 1, autoindex: 2, vmStep: 3, reprepare: 4, run: 5, filterMiss: 6, filterHit: 7, memused: 8 };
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
  stat(counter) {
    const { id, connection } = statements.of(this).opened();
    string(counter, 'counter');
    if (!(counter in counters)) throw invalidValue('The "counter" argument is not a valid statistic name.');
    return sys.sqliteStat(connection.id, id, counters[counter]);
  },
  resetStats() { const { id, connection } = statements.of(this).opened(); sys.sqliteStat(connection.id, id, -1); },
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
    statement.database.usable();
    const row = statement.next(state);
    if (row !== undefined) return { __proto__: null, done: false, value: row };
    statement.end();
    return finished();
  },
  return() {
    const state = iteration(this);
    if (!state.done) { state.statement.database.usable(); state.statement.end(); state.done = true; }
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
  database.usable();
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
const isTransaction = nameless(function() { return sys.sqliteState(databases.of(this).opened().id, 0); });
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
/** Reads options with `read`, which may run code of the program: the database has to be open before and after. */
function reading(state, read) {
  state.usable();
  const result = read();
  state.opened();
  return result;
}
/** The name of a database in an argument that may be left out. */
const schemaName = (value, name) => (value === undefined ? 'main' : string(value, name));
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
  exec(sql) { const state = databases.of(this); state.usable(); state.exec(string(sql, 'sql')); },
  function(name, options, fn) {
    const state = databases.of(this);
    const definition = reading(state, () => require('internal/sqlite_functions').readFunction(string(name, 'name'), arguments.length < 3 ? undefined : options, arguments.length < 3 ? options : fn));
    state.callbacks().add(definition);
  },
  createTagStore(maxSize) {
    const state = databases.of(this);
    state.usable();
    if (maxSize === undefined) maxSize = 1000;
    if (typeof maxSize !== 'number') throw invalidType('The "maxSize" argument must be a positive integer.');
    if (!isInt32(maxSize) || maxSize < 1) throw outOfRange('The "maxSize" argument must be a positive integer.');
    return new SQLTagStore(kInternal, state, maxSize);
  },
  location(dbName) {
    const { id } = databases.of(this).opened();
    return sys.sqliteLocation(id, schemaName(dbName, 'dbName'));
  },
  aggregate(name, options) {
    const state = databases.of(this);
    const definition = reading(state, () => require('internal/sqlite_functions').readAggregate(string(name, 'name'), optionsObject(options)));
    state.callbacks().add(definition);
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
    state.usable();
    if (typeof allow !== 'boolean') throw invalidType('The "allow" argument must be a boolean.');
    if (allow && !state.options.allowExtension) throw invalidState('Cannot enable extension loading because it was disabled at database creation.');
    state.loading = allow;
  },
  enableDefensive(active) {
    const state = databases.of(this);
    state.usable();
    if (typeof active !== 'boolean') throw invalidType('The "active" argument must be a boolean.');
    state.options.defensive = active;
    state.flag(DEFENSIVE, active);
  },
  loadExtension(path) {
    const state = databases.of(this);
    state.opened();
    if (!state.options.allowExtension || !state.loading) throw invalidState('extension loading is not allowed');
    state.usable();
    string(path, 'path');
    // the one that is looked for last
    const missing = path.includes('/') && [path, `${path}.so`].every((p) => !require('fs').existsSync(p));
    if (missing) throw fail(Error, 'ERR_LOAD_SQLITE_EXTENSION', `${path}.so: cannot open shared object file: No such file or directory`);
    throw fail(Error, 'ERR_LOAD_SQLITE_EXTENSION', 'SQLite extensions in C cannot be loaded: they call into the C library of SQLite, which this runtime does not have');
  },
  serialize(dbName) {
    const state = databases.of(this);
    const { id } = state.usable();
    const name = schemaName(dbName, 'dbName');
    // the database of temporary tables is not there before the first of them
    const image = name.toLowerCase() === 'temp' && sys.sqliteExport(id, name, true) === 0 ? sys.sqliteExport(id, '\0') : sys.sqliteExport(id, name);
    if (typeof image === 'number') throw state.failure();
    return new Uint8Array(image);
  },
  deserialize(buffer, options) {
    const state = databases.of(this);
    state.opened();
    if (state.depth > 0) throw invalidState('database cannot be deserialized while in a callback');
    const name = reading(state, () => {
      if (!require('util/types').isUint8Array(buffer)) throw invalidType('The "buffer" argument must be a Uint8Array.');
      const size = buffer.byteLength;
      if (size === 0) throw invalidValue('The "buffer" argument must not be empty.');
      if (options === undefined) return 'main';
      const { dbName } = optionsObject(options);
      if (dbName !== undefined) string(dbName, 'options.dbName');
      if (buffer.byteLength !== size) throw invalidState('The "buffer" argument was resized while reading "options"');
      return dbName ?? 'main';
    });
    if (state.depth > 0) throw invalidState('database cannot be deserialized while in a callback');
    const { connection } = state;
    state.endSessions();
    // statements made before are of no more use
    const old = { id: connection.id };
    sys.sqliteFinalizeAll(old.id, state.answer);
    lostDatabases.unregister(connection);
    connection.id = -1;
    state.connection = old;
    lostDatabases.register(state.self, old, old);
    if (sys.sqliteImport(old.id, name, buffer) < 0) throw state.failure();
  },
  setAuthorizer(callback) {
    const state = databases.of(this);
    state.usable();
    if (typeof callback !== 'function' && callback !== null) throw invalidType('The "callback" argument must be a function or null.');
    state.authorizer = callback ?? undefined;
    state.authorize();
  },
  createModule(name, options) {
    const state = databases.of(this);
    const definition = reading(state, () => require('internal/sqlite_functions').readModule(string(name, 'name'), optionsObject(options)));
    state.callbacks().add(definition);
  },
}, function() { const state = databases.of(this); if (state.isOpen && state.depth === 0) state.close(); });

module.exports = {
  checkFile,
  Database, Statement, databases, privateState, defineInterface, kInternal, isObject, isInt32, fail, invalidState, invalidType, invalidValue, outOfRange, sqliteError, tooLarge, illegalConstructor,
  booleanOption, optionsObject, string, locationOf, closeConnection, StatementState, finalize, BIGINTS, ARRAYS,
};
