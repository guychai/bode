'use strict';
// Functions and aggregates written in JavaScript.
//
// The engine cannot call back. So a statement that names such a function is run in parts: the
// arguments are asked for with a query, the function is called here, and the results go into the
// statement as further parameters. That covers calls whose arguments need no table, calls that are
// a column of a plain SELECT, and calls for the rows of one table, as in WHERE and in UPDATE.
// Aggregates work in a SELECT without GROUP BY. Anything else is an error that says so.
const { tokenize, analyze, closing, list, isWord, isOp, isName, parameterNumbers, quoted, lower, isColumnAt, literal } = require('internal/sqlite_sql');
const { isObject, isInt32, invalidType, invalidValue, outOfRange, sqliteError, tooLarge, booleanOption, optionsObject, string, notSupported, BIGINTS, ARRAYS } = require('internal/sqlite');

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
  }
  return { name, aggregate: true, start, step, result: typeof result === 'function' ? result : undefined, inverse, argc, useBigInts, directOnly };
}
/** Checks the options of createModule(). */
function readModule(name, options) {
  const { columns } = options;
  if (!Array.isArray(columns)) throw invalidType('The "options.columns" argument must be an array.');
  if (columns.length === 0) throw invalidValue('The "options.columns" array must not be empty.');
  if (typeof options.rows !== 'function') throw invalidType('The "options.rows" argument must be a function.');
  booleanOption(options, 'directOnly', false);
  booleanOption(options, 'useBigIntArguments', false);
  for (const column of columns) {
    if (!isObject(column)) throw invalidType('Each column in "options.columns" must be an object.');
    const { name: columnName, type, hidden } = column;
    if (typeof columnName !== 'string') throw invalidType('The column "name" property must be a string.');
    if (type !== undefined && typeof type !== 'string') throw invalidType('The column "type" property must be a string.');
    if (type !== undefined && !['INTEGER', 'TEXT', 'REAL', 'BLOB', 'ANY'].includes(type.toUpperCase())) throw invalidValue('The column "type" property must be one of \'INTEGER\', \'TEXT\', \'REAL\', \'BLOB\', or \'ANY\'.');
    if (hidden !== undefined && typeof hidden !== 'boolean') throw invalidType('The column "hidden" property must be a boolean.');
  }
}

/** Values of the engine (integers as BigInt) as arguments of a function. */
function argumentsOf(definition, values) {
  return values.map((v) => {
    if (typeof v !== 'bigint' || definition.useBigInts) return v;
    if (v > 9007199254740991n || v < -9007199254740991n) throw tooLarge(v);
    return Number(v);
  });
}
/** What a function returned as a value for the engine. */
function resultOf(value) {
  if (value == null) return null;
  if (typeof value === 'number' || typeof value === 'string') return value;
  if (typeof value === 'bigint') {
    if (value > 9223372036854775807n || value < -9223372036854775808n) throw outOfRange('BigInt value is too large for SQLite');
    return value;
  }
  const types = require('util/types');
  if (ArrayBuffer.isView(value) || types.isAnyArrayBuffer(value)) {
    if (value.byteLength > 2147483647) throw sqliteError(18);
    return ArrayBuffer.isView(value) ? value : new Uint8Array(value);
  }
  if (types.isPromise(value)) throw sqliteError(1, 'Asynchronous user-defined functions are not supported');
  throw sqliteError(1, 'Returned JavaScript value cannot be converted to a SQLite value');
}
const call = (definition, values) => resultOf(Reflect.apply(definition.fn, undefined, argumentsOf(definition, values)));
/** Such a value as a column of a row. */
function columnValue(value, bigints) {
  if (typeof value === 'number') return Number.isNaN(value) ? null : value;
  if (typeof value === 'bigint' && !bigints) { if (value > 9007199254740991n || value < -9007199254740991n) throw tooLarge(value); return Number(value); }
  if (typeof value === 'object' && value !== null) return new Uint8Array(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
  return value;
}

class Functions {
  #byName = new Map(); #pattern;
  has(name) { return this.#byName.has(name); }
  add(definition) {
    const key = lower(definition.name);
    const own = (this.#byName.get(key) ?? []).filter((d) => d.argc !== definition.argc);
    own.push(definition);
    this.#byName.set(key, own);
    this.#pattern = undefined;
  }
  mentioned(sql) {
    this.#pattern ??= new RegExp(`(?:${[...this.#byName.keys()].map((n) => n.replace(/[^\w]/g, '\\$&')).join('|')})["\`\\]]?\\s*\\(`, 'i');
    return this.#pattern.test(sql);
  }
  find(name, count) {
    const own = this.#byName.get(lower(name));
    if (own === undefined) return undefined;
    return own.find((d) => d.argc === count) ?? own.find((d) => d.argc < 0) ?? null;
  }
  /** `a REGEXP b` as regexp(b, a), where both are simple. */
  regexp(sql) {
    if (!this.has('regexp') || !/\bregexp\b/i.test(sql)) return sql;
    const tokens = tokenize(sql);
    let out = '', at = 0;
    for (let i = 1; i < tokens.length - 1; i++) {
      if (!isWord(tokens[i], 'REGEXP')) continue;
      const not = isWord(tokens[i - 1], 'NOT');
      let from = i - (not ? 2 : 1), to = i + 1;
      if (isOp(tokens[from], ')')) for (let depth = 0; from > 0; from--) { if (isOp(tokens[from], ')')) depth++; else if (isOp(tokens[from], '(') && --depth === 0) break; }
      if (tokens[from - 1]?.k === 'id' && isOp(tokens[from], '(') && isName(tokens[from - 1])) from--;
      while (isOp(tokens[from - 1], '.')) from -= 2;
      if (isOp(tokens[to], '(')) to = closing(tokens, to);
      else { while (isOp(tokens[to + 1], '.')) to += 2; if (isOp(tokens[to + 1], '(')) to = closing(tokens, to + 1); }
      const left = sql.slice(tokens[from].s, tokens[i - (not ? 2 : 1)].e), right = sql.slice(tokens[i + 1].s, tokens[to].e);
      out += `${sql.slice(at, tokens[from].s)}${not ? 'NOT ' : ''}regexp(${right}, ${left})`;
      at = tokens[to].e;
      i = to;
    }
    return out + sql.slice(at);
  }
  directOnly(name) { return this.#byName.get(lower(name)).values().some((d) => d.directOnly); }
  /** How to run a statement with calls of these functions; undefined if it has none. */
  plan(state, sql, tokens) {
    const calls = [];
    for (let i = 0; i < tokens.length; i++) {
      if (!isOp(tokens[i + 1], '(') || !(tokens[i].k === 'id' || tokens[i].k === 'qid') || !this.#byName.has(lower(tokens[i].v))) continue;
      if (['INTO', 'TABLE', 'JOIN', 'FROM', 'REFERENCES', 'ON'].includes(tokens[i - 1]?.u)) continue;
      const end = closing(tokens, i + 1);
      const args = list(tokens, i + 2, end);
      const definition = this.find(tokens[i].v, args.length);
      if (definition === null) throw sqliteError(1, `wrong number of arguments to function ${tokens[i].v}()`);
      calls.push({ at: i, end: end + 1, args, definition });
    }
    if (calls.length === 0) return undefined;
    calls.sort((x, y) => x.end - y.end);
    if (tokens[0].u === 'CREATE') {
      // SQLite looks at the functions of views and triggers when these are used
      if (tokens.slice(1, 4).some((t) => t.u === 'VIEW' || t.u === 'TRIGGER')) return undefined;
      const place = tokens.slice(1, 3).some((t) => t.u === 'INDEX') ? 'index expressions' : tokens.some((t, i) => t.u === 'AS' && isOp(tokens[i + 1], '(')) ? 'generated columns' : undefined;
      for (const { definition } of calls) {
        if (definition.directOnly) throw sqliteError(1, `unsafe use of ${definition.name}()`);
        if (!definition.deterministic && !definition.aggregate && place !== undefined) throw sqliteError(1, `non-deterministic functions prohibited in ${place}`);
      }
      throw notSupported('functions in JavaScript inside of tables and indexes');
    }
    return new Plan(state, sql, tokens, calls);
  }
}

const clauses = ['FROM', 'WHERE', 'GROUP', 'HAVING', 'WINDOW', 'ORDER', 'LIMIT', 'UNION', 'EXCEPT', 'INTERSECT', 'RETURNING'];
/** The clauses of the SELECT, UPDATE or DELETE that starts at `at`: {name: [from, to]} without the keyword. */
function clausesOf(tokens, at, end) {
  const out = { __proto__: null, HEAD: [at + 1, end] };
  let last = 'HEAD';
  for (let i = at + 1; i < end; i++) {
    if (isOp(tokens[i], '(')) { i = closing(tokens, i); continue; }
    if (tokens[i].k !== 'id' || !clauses.includes(tokens[i].u) || (last === 'HEAD' && tokens[i].u === 'FROM' && isWord(tokens[i - 1], 'DISTINCT') && isWord(tokens[i - 2], 'IS'))) continue;
    out[last][1] = i;
    last = tokens[i].u;
    out[last] = [i + 1, end];
  }
  return out;
}

class Plan {
  #state; #sql; #tokens; #calls; #numbers; #count;
  constructor(state, sql, tokens, calls) {
    this.#state = state; this.#sql = sql; this.#tokens = tokens; this.#calls = calls;
    const { numbers, count } = parameterNumbers(tokens);
    this.#numbers = numbers; this.#count = count;
    this.names = new Array(count).fill(null);
    for (const [t, n] of numbers) if (t.v !== '?') this.names[n - 1] = t.v;
    this.verb = analyze(tokens).verb;
    this.readOnly = this.verb === 'SELECT';
    for (const c of calls) this.#classify(c);
  }
  /** Finds out how a call can be made. */
  #classify(c) {
    const tokens = this.#tokens;
    c.columns = false;
    for (let i = c.at + 2; i < c.end - 1; i++) if (isColumnAt(tokens, i) || isOp(tokens[i], '.') || isOp(tokens[i], '*') && isOp(tokens[i - 1], '(')) c.columns = true;
    if (isWord(tokens[c.end], 'OVER') || isWord(tokens[c.end], 'FILTER')) {
      if (isWord(tokens[c.end], 'OVER') && (!c.definition.aggregate || c.definition.inverse === undefined)) throw sqliteError(1, `${c.definition.name}() may not be used as a window function`);
      throw notSupported('functions in JavaScript over windows');
    }
    // the query around it
    let at = c.at, depth = 0;
    for (; at >= 0; at--) {
      if (isOp(tokens[at], ')')) depth++;
      else if (isOp(tokens[at], '(')) depth = Math.max(0, depth - 1);
      else if (depth === 0 && (isWord(tokens[at], 'SELECT') || (['UPDATE', 'DELETE', 'INSERT', 'REPLACE'].includes(tokens[at].u) && !isWord(tokens[at - 1], 'DO') && !isWord(tokens[at - 1], 'OR')))) break;
    }
    c.query = Math.max(at, 0);
    let end = c.query;
    for (depth = 0; end < tokens.length; end++) { if (isOp(tokens[end], '(')) depth++; else if (isOp(tokens[end], ')') && --depth < 0) break; }
    c.clauses = clausesOf(tokens, c.query, end);
    c.rows = tokens[c.query].u === 'SELECT' ? c.clauses.FROM !== undefined : tokens[c.query].u === 'UPDATE' || tokens[c.query].u === 'DELETE';
    if (this.verb === 'SELECT' && c.query === 0 && !['UNION', 'EXCEPT', 'INTERSECT', 'WINDOW'].some((name) => c.clauses[name]) && (c.definition.aggregate || c.clauses.GROUP === undefined) && !isWord(tokens[1], 'DISTINCT')) {
      const [from, to] = c.clauses.HEAD;
      const items = list(tokens, isWord(tokens[from], 'ALL') ? from + 1 : from, to);
      const item = items.findIndex(([s, e]) => s === c.at && (e === c.end || (isWord(tokens[c.end], 'AS') && e === c.end + 2) || (e === c.end + 1 && isName(tokens[c.end]))));
      if (item !== -1) {
        const [, e] = items[item];
        c.item = item;
        c.name = e === c.end ? this.#sql.slice(tokens[c.at].s, tokens[c.end - 1].e) : tokens[e - 1].v;
        c.items = items;
        const order = c.clauses.ORDER;
        if (order !== undefined && !c.definition.aggregate) for (let i = order[0]; i < order[1]; i++) if (lower(tokens[i].v) === lower(c.name) || tokens[i].k === 'num') c.item = undefined;
      }
    }
    if (c.definition.aggregate && c.item === undefined) throw notSupported('aggregates in JavaScript in subqueries or in expressions');
  }
  /** The text of some tokens with numbers for parameters and the replacements made so far. */
  #text(from, to, replaced, named = false) {
    const tokens = this.#tokens;
    if (from >= to) return '';
    let out = '', at = tokens[from].s;
    for (let i = from; i < to; i++) {
      const t = tokens[i], other = replaced.get(i);
      if (other !== undefined) { out += this.#sql.slice(at, t.s) + other.text; i = other.end - 1; at = tokens[i].e; continue; }
      if (t.k === 'var') { out += `${this.#sql.slice(at, t.s)}?${this.#numbers.get(t)}`; at = t.e; }
    }
    return out + this.#sql.slice(at, tokens[to - 1].e);
  }
  #rows(sql, values, how = BIGINTS | ARRAYS, names = undefined) {
    const { id } = this.#state.opened();
    const p = sys.sqlitePrepare(id, sql);
    if (typeof p === 'number') throw this.#state.error(sql, sys.sqliteError(id, false));
    names?.push(...sys.sqliteColumns(p[0]).filter((_, i) => i % 2 === 0));
    const count = sys.sqliteStatementInfo(p[0])[3];
    const rows = sys.sqliteAll(p[0], how, values.slice(0, count));
    if (typeof rows === 'number') { const info = sys.sqliteError(p[0], true); sys.sqliteFinalize(p[0]); throw this.#state.error(sql, info); }
    sys.sqliteFinalize(p[0]);
    if (typeof rows === 'bigint') throw tooLarge(rows);
    return rows;
  }
  /** Calls the functions that have to be called before; gives the text to run, its values and what is left to do per row. */
  #prepare(st) {
    const values = [...st.values], replaced = new Map(), tokens = this.#tokens, items = [];
    const parameter = (value) => { values.push(value); return `?${values.length}`; };
    for (const c of this.#calls) {
      const { definition } = c;
      if (this.#calls.some((o) => o !== c && o.at < c.at && o.end >= c.end && o.item !== undefined && o.args.some(([s, e]) => s === c.at && e === c.end)) && (c.columns || c.rows)) { c.nested = true; continue; }
      if (c.item !== undefined && (c.rows || definition.aggregate)) { items.push(c); continue; }
      const args = c.args.map(([s, e]) => this.#text(s, e, replaced));
      if (!c.columns && (!c.rows || definition.deterministic)) {
        const [row] = args.length === 0 ? [[]] : this.#rows(`SELECT ${args.join(', ')}`, values);
        replaced.set(c.at, { end: c.end, text: parameter(call(definition, row)) });
        continue;
      }
      if (!c.rows) throw notSupported('a function in JavaScript in this place');
      // once for each row of its table
      const { clauses: { FROM, WHERE }, query } = c;
      const verb = tokens[query].u;
      let source, where = '';
      const inside = ([from, to]) => c.at >= from && c.at < to;
      if (verb === 'UPDATE') {
        const a = analyze(tokens.slice(query));
        source = quoted(a.table.v);
      } else source = this.#text(FROM[0], FROM[1], replaced);
      const [first] = verb === 'UPDATE' ? [source] : [tokens[isOp(tokens[FROM[0] + 1], '.') ? FROM[0] + 2 : FROM[0]]];
      const single = verb === 'UPDATE' || (isName(first) && !isOp(first, '(') && FROM[1] - FROM[0] <= 5 && !this.#tokens.slice(...FROM).some((t) => isOp(t, ',') || isWord(t, 'JOIN')));
      if (!single) throw notSupported('a function in JavaScript over several tables');
      if (WHERE !== undefined && !inside(WHERE) && !this.#calls.some((o) => o.at >= WHERE[0] && o.at < WHERE[1] && !replaced.has(o.at))) where = ` WHERE ${this.#text(...WHERE, replaced)}`;
      const groups = new Map();
      for (const [rowid, ...row] of this.#rows(`SELECT rowid${args.map((a) => `, ${a}`).join('')} FROM ${source}${where}`, values)) {
        const value = call(definition, row);
        const key = `${typeof value}${literal(value)}`;
        if (!groups.has(key)) groups.set(key, { value, ids: [] });
        groups.get(key).ids.push(rowid);
      }
      if (groups.size > 5000) throw notSupported('a function in JavaScript with that many results');
      let text = 'CASE';
      for (const { value, ids } of groups.values()) text += ` WHEN rowid IN (${ids.join(',')}) THEN ${parameter(value)}`;
      replaced.set(c.at, { end: c.end, text: groups.size === 0 ? 'NULL' : `(${text} END)` });
    }
    return { values, replaced, items };
  }
  /** The SELECT without the calls that are its columns, which leave their arguments at the end: {sql, values, width, columns}. */
  #selection(st) {
    const { values, replaced, items } = this.#prepare(st);
    const tokens = this.#tokens;
    const head = this.verb === 'SELECT' && this.#calls[0].query === 0 && clausesOf(tokens, 0, tokens.length).HEAD;
    if (items.length === 0) {
      if (head) { // columns keep their names
        const from = isWord(tokens[1], 'DISTINCT') || isWord(tokens[1], 'ALL') ? 2 : 1;
        for (const [s, e] of list(tokens, from, head[1])) {
          const changed = [...replaced.keys()].some((at) => at >= s && at < e);
          if (changed && !isWord(tokens[e - 2], 'AS') && !(isName(tokens[e - 1]) && isOp(tokens[e - 2], ')'))) {
            const text = `${this.#text(s, e, replaced)} AS ${quoted(this.#sql.slice(tokens[s].s, tokens[e - 1].e))}`;
            for (const at of [...replaced.keys()]) if (at >= s && at < e) replaced.delete(at);
            replaced.set(s, { end: e, text });
          }
        }
      }
      return { sql: this.#text(0, tokens.length, replaced), values, items };
    }
    const all = items[0].items;
    const plain = all.filter((_, i) => !items.some((c) => c.item === i)).map(([s, e]) => this.#text(s, e, replaced));
    const extra = [];
    /** Where the arguments of a call are among the columns at the end. */
    const place = (c) => c.args.map(([s, e]) => {
      const inner = this.#calls.find((o) => o.at === s && o.end === e && o.nested);
      if (inner !== undefined) return { call: inner.definition, args: place(inner) };
      return extra.push(this.#text(s, e, replaced)) - 1;
    });
    const columns = all.map((_, i) => { const c = items.find((x) => x.item === i); return c === undefined ? undefined : { call: c.definition, args: place(c), name: c.name }; });
    const rest = head[1] < tokens.length ? ` ${this.#text(head[1], tokens.length, replaced)}` : '';
    return { values, replaced, items, columns, plain, extra, rest };
  }
  /**
   * The rows of a SELECT with aggregates: one query gives the arguments of every row, which are put
   * together here by group; another gives the other columns, and with them the order of the groups.
   */
  * #aggregate(st, { values, columns, plain, extra, rest, replaced }) {
    const { clauses: { FROM, WHERE, GROUP } } = this.#calls.find((c) => c.item !== undefined);
    const by = GROUP === undefined ? [] : list(this.#tokens, isWord(this.#tokens[GROUP[0]], 'BY') ? GROUP[0] + 1 : GROUP[0], GROUP[1]).map(([s, e]) => this.#text(s, e, replaced));
    const source = `${FROM === undefined ? '' : ` FROM ${this.#text(...FROM, replaced)}`}${WHERE === undefined ? '' : ` WHERE ${this.#text(...WHERE, replaced)}`}`;
    const begin = () => columns.map((c) => (c?.call.aggregate ? { value: typeof c.call.start === 'function' ? c.call.start() : c.call.start } : undefined));
    const groups = new Map(), keyOf = (row) => row.slice(0, by.length).map((v) => `${typeof v}${literal(v)}`).join();
    if (GROUP === undefined) groups.set('', begin());
    for (const row of this.#rows(`SELECT ${[...by, '1', ...extra].join(', ')}${source}`, values)) {
      const key = keyOf(row);
      let states = groups.get(key);
      if (states === undefined) groups.set(key, states = begin());
      columns.forEach((c, i) => {
        if (states[i] !== undefined) states[i].value = Reflect.apply(c.call.step, undefined, [states[i].value, ...argumentsOf(c.call, c.args.map((a) => this.#argument(a, row, by.length + 1)))]);
      });
    }
    const names = [];
    const others = GROUP === undefined && plain.length === 0 ? [[]] : this.#rows(`SELECT ${[...by, ...plain].join(', ')}${rest}`, values, BIGINTS | ARRAYS, names);
    for (const row of others) {
      const states = groups.get(keyOf(row));
      let next = by.length;
      yield this.#row(st, columns.map((c, i) => {
        if (c === undefined) return [names[next], columnValue(row[next++], st.how & BIGINTS)];
        const { value } = states[i];
        return [c.name, columnValue(resultOf(c.call.result === undefined ? value : c.call.result(value)), st.how & BIGINTS)];
      }));
    }
  }
  #argument(a, row, offset) { return typeof a === 'number' ? row[offset + a] : call(a.call, a.args.map((x) => this.#argument(x, row, offset))); }
  #row(st, entries) {
    if (st.how & ARRAYS) return entries.map(([, v]) => v);
    const row = { __proto__: null };
    for (const [name, value] of entries) row[name] = value;
    return row;
  }
  * iterate(st) {
    const selection = this.#selection(st), { values, items, columns, plain, extra, rest } = selection;
    if (items.some((c) => c.definition.aggregate)) { yield* this.#aggregate(st, selection); return; }
    const state = this.#state, { id } = state.opened();
    const sql = selection.sql ?? `SELECT ${[...plain, ...extra].join(', ') || '1'}${rest}`;
    const p = sys.sqlitePrepare(id, sql);
    if (typeof p === 'number') throw state.error(sql, sys.sqliteError(id, false));
    const record = { id: p[0], connection: state.connection };
    state.connection.records.add(record);
    const total = sys.sqliteStatementInfo(p[0])[2];
    const how = columns === undefined ? st.how : BIGINTS | ARRAYS;
    try {
      const names = columns === undefined ? undefined : sys.sqliteColumns(p[0]).filter((_, i) => i % 2 === 0);
      const plainWidth = total - (extra?.length ?? 0);
      for (let first = true; ; first = false) {
        const row = first ? sys.sqliteStep(p[0], how, values) : sys.sqliteStep(p[0], how);
        if (row === undefined) return;
        if (typeof row === 'bigint') throw tooLarge(row);
        if (typeof row !== 'object') throw state.error(sql, sys.sqliteError(p[0], true));
        if (columns === undefined) { yield row; continue; }
        const out = [];
        let at = 0;
        columns.forEach((c, i) => {
          if (c !== undefined) { out.push([c.name, columnValue(call(c.call, c.args.map((a) => this.#argument(a, row, plainWidth))), st.how & BIGINTS)]); return; }
          // a * stands for as many columns as are left over
          const width = plain[at === 0 && i === 0 ? 0 : columns.slice(0, i).filter((x) => x === undefined).length].endsWith('*') ? plainWidth - (plain.length - 1) : 1;
          for (let j = 0; j < width; j++, at++) out.push([names[at], columnValue(row[at], st.how & BIGINTS)]);
        });
        yield this.#row(st, out);
      }
    } finally {
      if (record.id >= 0) sys.sqliteFinalize(record.id);
      record.id = -1;
      record.connection.records.delete(record);
    }
  }
  all(st) { return [...this.iterate(st)]; }
  run(st) {
    for (const _ of this.iterate(st)); // eslint-disable-line no-unused-vars
    const { id } = this.#state.opened();
    const p = sys.sqlitePrepare(id, 'SELECT 1');
    const result = sys.sqliteRun(p[0], [], id, (st.how & BIGINTS) !== 0);
    sys.sqliteFinalize(p[0]);
    return result;
  }
  /** Names of the columns: those of a statement in which calls are NULL. */
  columns(st) {
    const replaced = new Map(this.#calls.filter((c) => !this.#calls.some((o) => o !== c && o.at < c.at && o.end >= c.end)).map((c) => [c.at, { end: c.end, text: 'NULL' }]));
    const p = sys.sqlitePrepare(this.#state.opened().id, this.#text(0, this.#tokens.length, replaced));
    if (typeof p === 'number') return [];
    const out = sys.sqliteColumns(p[0]);
    sys.sqliteFinalize(p[0]);
    for (const c of this.#calls) if (c.item !== undefined && c.items.every(([s]) => !isOp(this.#tokens[s], '*'))) out[c.item * 2] = c.name;
    void st;
    return out;
  }
}

module.exports = { Functions, readFunction, readAggregate, readModule, tokenize, string };
