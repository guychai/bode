'use strict';
// What the SQL engine calls in JavaScript: functions, aggregates, virtual tables and the authorizer. The engine
// asks for them through one function of the connection (see src/node_sqlite.blood).
const { isObject, isInt32, invalidType, invalidValue, sqliteError, tooLarge, booleanOption, optionsObject } = require('internal/sqlite');

function lengthOf(fn, name) {
  const { length } = fn;
  if (!isInt32(length)) throw invalidType(`The "${name}.length" property must be an integer.`);
  return length;
}
function readFunction(name, options, fn) {
  let useBigInts = false, varargs = false, deterministic = false, directOnly = false;
  if (options !== undefined) {
    optionsObject(options);
    useBigInts = booleanOption(options, 'useBigIntArguments', false);
    varargs = booleanOption(options, 'varargs', false);
    deterministic = booleanOption(options, 'deterministic', false);
    directOnly = booleanOption(options, 'directOnly', false);
  }
  if (typeof fn !== 'function') throw invalidType('The "function" argument must be a function.');
  return { name, fn, argc: varargs ? -1 : lengthOf(fn, 'function'), useBigInts, deterministic, directOnly };
}
function readAggregate(name, options) {
  const { start } = options;
  if (start === undefined || (typeof start === 'object' && start !== null)) throw invalidType('The "options.start" argument must be a function or a primitive value.');
  const { step } = options;
  if (typeof step !== 'function') throw invalidType('The "options.step" argument must be a function.');
  const { result } = options;
  const useBigInts = booleanOption(options, 'useBigIntArguments', false);
  const varargs = booleanOption(options, 'varargs', false);
  const directOnly = booleanOption(options, 'directOnly', false);
  const { inverse } = options;
  if (inverse !== undefined && typeof inverse !== 'function') throw invalidType('The "options.inverse" argument must be a function.');
  let argc = -1;
  if (!varargs) {
    argc = lengthOf(step, 'options.step') - 1;
    if (inverse !== undefined) argc = Math.max(argc, lengthOf(inverse, 'options.inverse') - 1);
    argc = Math.max(argc, 0);
  }
  return { name, aggregate: true, start, step, result: typeof result === 'function' ? result : undefined, inverse, argc, useBigInts, directOnly };
}
const types = new Set(['INTEGER', 'TEXT', 'REAL', 'BLOB', 'ANY']);
/** Checks the options of createModule(): the columns, which of them are hidden, and what makes the rows. */
function readModule(name, options) {
  const { columns } = options;
  if (!Array.isArray(columns)) throw invalidType('The "options.columns" argument must be an array.');
  const { length } = columns;
  if (length === 0) throw invalidValue('The "options.columns" array must not be empty.');
  const { rows } = options;
  if (typeof rows !== 'function') throw invalidType('The "options.rows" argument must be a function.');
  const directOnly = booleanOption(options, 'directOnly', false);
  const useBigInts = booleanOption(options, 'useBigIntArguments', false);
  const parts = [], hiddenColumns = [];
  for (let i = 0; i < length; i++) {
    const column = columns[i];
    if (!isObject(column)) throw invalidType('Each column in "options.columns" must be an object.');
    const { name: columnName } = column;
    if (typeof columnName !== 'string') throw invalidType('The column "name" property must be a string.');
    const { type } = column;
    if (typeof type !== 'string') throw invalidType('The column "type" property must be a string.');
    if (!types.has(type)) throw invalidValue('The column "type" property must be one of \'INTEGER\', \'TEXT\', \'REAL\', \'BLOB\', or \'ANY\'.');
    const { hidden } = column;
    if (hidden !== undefined && typeof hidden !== 'boolean') throw invalidType('The column "hidden" property must be a boolean.');
    parts.push(`"${columnName.replaceAll('"', '""')}" ${type}${hidden ? ' HIDDEN' : ''}`);
    if (hidden) hiddenColumns.push(i);
  }
  return { name, rows, useBigInts, directOnly, declaration: `CREATE TABLE x(${parts.join(', ')})`, hiddenColumns };
}

/** Integers beyond those that numbers hold come as BigInts, and are errors unless these were asked for. */
function checked(definition, values) {
  if (!definition.useBigInts) for (let i = 0; i < values.length; i++) if (typeof values[i] === 'bigint') throw tooLarge(values[i]);
  return values;
}
/** What a function returned as a value for the engine. */
function resultOf(value) {
  if (typeof value === 'number' || typeof value === 'string' || value == null) return value;
  if (typeof value === 'bigint') {
    if (value > 9223372036854775807n || value < -9223372036854775808n) throw sqliteError(1, 'BigInt value is too large for SQLite');
    return value;
  }
  const { isAnyArrayBuffer, isPromise } = require('util/types');
  if (ArrayBuffer.isView(value) || isAnyArrayBuffer(value)) {
    if (value.byteLength > 2147483647) throw sqliteError(18);
    return value;
  }
  if (isPromise(value)) throw sqliteError(1, 'Asynchronous user-defined functions are not supported');
  throw sqliteError(1, 'Returned JavaScript value cannot be converted to a SQLite value');
}

const kDeterministic = 0x800, kDirectOnly = 0x80000;
const FUNCTION = 102, STEP = 115, INVERSE = 105, VALUE = 118, END = 101, ROWS = 114, NEXT = 110, COLUMN = 107, CLOSE = 99, AUTHORIZE = 97, QUERY = 113, FILE = 112;
class Host {
  #state; #definitions = []; #groups = new Map(); #cursors = new Map(); #serial = 0;
  constructor(state) { this.#state = state; }
  /** The function that the engine calls. */
  answer = (kind, id, handle, values) => {
    const state = this.#state;
    state.depth++;
    try {
      const definition = this.#definitions[id];
      switch (kind) {
        case FUNCTION: return resultOf(Reflect.apply(definition.fn, undefined, checked(definition, values)));
        case STEP: case INVERSE: {
          if (handle === 0) this.#groups.set(handle = ++this.#serial, this.#start(definition));
          const group = this.#groups.get(handle);
          group.value = Reflect.apply(kind === STEP ? definition.step : definition.inverse, undefined, [group.value, ...checked(definition, values)]);
          return handle;
        }
        case VALUE: case END: {
          const group = handle === 0 ? this.#start(definition) : this.#groups.get(handle);
          if (kind === END) this.#groups.delete(handle);
          return resultOf(definition.result === undefined ? group.value : Reflect.apply(definition.result, undefined, [group.value]));
        }
        case ROWS: {
          if (handle !== 0) this.#close(handle);
          return this.#open(definition, values);
        }
        case NEXT: return this.#next(this.#cursors.get(handle));
        case COLUMN: { const { row } = this.#cursors.get(handle); return isObject(row) ? resultOf(row[values[0]]) : undefined; }
        case CLOSE: this.#close(handle); return undefined;
        case AUTHORIZE: return this.#authorize(values);
        case QUERY: return state.inner(values[0]);
        case FILE: require('internal/sqlite').checkFile(values[0], !state.options.readOnly); return 0;
      }
    } finally { state.depth--; }
  };
  #start({ start }) { return { value: typeof start === 'function' ? Reflect.apply(start, undefined, []) : start }; }
  #open(definition, values) {
    const iterable = Reflect.apply(definition.rows, undefined, checked(definition, values));
    if (!isObject(iterable)) throw sqliteError(1, 'The "options.rows" function must return an iterable object');
    const make = iterable[Symbol.iterator];
    if (typeof make !== 'function') throw sqliteError(1, 'The "options.rows" iterator must have a next() method');
    const iterator = Reflect.apply(make, iterable, []);
    if (!isObject(iterator)) throw sqliteError(1, 'The "options.rows" iterable\'s Symbol.iterator method must return an object');
    const { next } = iterator;
    if (typeof next !== 'function') throw sqliteError(1, 'The "options.rows" iterator must have a next() method');
    const cursor = { iterator, next, row: undefined, done: false }, handle = ++this.#serial;
    this.#cursors.set(handle, cursor);
    try { return handle * 2 + (this.#next(cursor) ? 1 : 0); } catch (err) { this.#cursors.delete(handle); throw err; }
  }
  #next(cursor) {
    cursor.done = true;
    const result = Reflect.apply(cursor.next, cursor.iterator, []);
    if (!isObject(result)) throw sqliteError(1, 'The "options.rows" iterator\'s next() method must return an object');
    if (result.done) { cursor.row = undefined; return false; }
    cursor.row = result.value;
    cursor.done = false;
    return true;
  }
  #close(handle) {
    const cursor = this.#cursors.get(handle);
    this.#cursors.delete(handle);
    if (cursor === undefined || cursor.done) return;
    const { iterator } = cursor, end = iterator.return;
    if (typeof end === 'function') Reflect.apply(end, iterator, []);
  }
  #authorize(values) {
    const state = this.#state;
    state.asking++;
    try {
      const answer = Reflect.apply(state.authorizer, undefined, values);
      if (!isInt32(answer)) throw new TypeError('Authorizer callback must return an integer authorization code');
      if (answer < 0 || answer > 2) throw new RangeError('Authorizer callback returned a invalid authorization code');
      return answer;
    } finally { state.asking--; }
  }

  add(definition) {
    this.#definitions.push(definition);
    this.#tell(definition, this.#definitions.length - 1);
  }
  #tell(d, i) {
    const { id } = this.#state.connection, number = i * 2 + (d.useBigInts ? 1 : 0);
    if (d.rows !== undefined) { sys.sqliteModule(id, d.name, d.declaration, d.hiddenColumns, d.directOnly, number); return; }
    const kind = !d.aggregate ? STEP : d.inverse === undefined ? AUTHORIZE : 119; // s, a, w
    if (sys.sqliteFunction(id, d.name, d.argc, kind, (d.deterministic ? kDeterministic : 0) | (d.directOnly ? kDirectOnly : 0), number) < 0) throw this.#state.failure();
  }
  /** Drops what statements that failed left behind, once none runs: also those that a callback or an open iterator interrupts need theirs. */
  idle() { if (this.#groups.size > 0 && !sys.sqliteState(this.#state.connection.id, 3)) this.#groups.clear(); }
}

module.exports = { Host, readFunction, readAggregate, readModule };
