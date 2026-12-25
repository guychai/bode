'use strict';
// SQL as text: tokens, what a statement is about, and SQLite's messages for the engine's codes.
//
// bsqlite says which kind of error happened and at times where; it does not name the table or the
// column as SQLite does. The names are found here, by looking at the statement and at the schema.

const pattern = new RegExp([
  /(?<space>\s+|--[^\n]*|\/\*[^]*?(?:\*\/|$))/, /(?<str>'(?:[^']|'')*')/, /(?<qid>"(?:[^"]|"")*"|`(?:[^`]|``)*`|\[[^\]]*\])/,
  /(?<blob>[xX]'(?:[0-9a-fA-F]{2})*')/, /(?<num>0[xX][0-9a-fA-F]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d+)?)/,
  /(?<var>\?\d*|[:@$#][\w$\x80-\uffff]+(?:::[\w$\x80-\uffff]*)*(?:\([^)\s]*\))?)/, /(?<id>[A-Za-z_\x80-\uffff][\w$\x80-\uffff]*)/,
  /(?<op>\|\||->>|->|<<|>>|<=|>=|<>|!=|==|[-+*/%&|~<>=(),.;])/, /(?<bad>[^])/,
].map((r) => r.source).join('|'), 'y');
const kinds = ['str', 'qid', 'blob', 'num', 'var', 'id', 'op', 'bad'];

/** The tokens of an SQL text: {k: kind, v: value, u: in capitals, s: start, e: end}. */
function tokenize(sql) {
  const out = [];
  pattern.lastIndex = 0;
  while (pattern.lastIndex < sql.length) {
    const s = pattern.lastIndex;
    const { groups } = pattern.exec(sql);
    if (groups.space !== undefined) continue;
    const k = kinds.find((kind) => groups[kind] !== undefined);
    let v = groups[k];
    if (k === 'qid') { const q = v[0]; v = v.slice(1, -1); if (q !== '[') v = v.replaceAll(q + q, q); }
    out.push({ k, v, u: k === 'id' ? v.toUpperCase() : k === 'op' ? v : '', s, e: pattern.lastIndex });
  }
  return out;
}

const words = (s) => new Set(s.trim().split(/\s+/));
// Those that cannot be the name of a column without quotes, and those that end an expression.
const reserved = words(`ADD ALL ALTER AND AS AUTOINCREMENT BETWEEN CASE CHECK COLLATE COMMIT CONSTRAINT CREATE CROSS DEFAULT DEFERRABLE DELETE DISTINCT DROP ELSE END ESCAPE EXCEPT EXISTS FOREIGN FROM FULL GLOB
  GROUP HAVING IN INDEX INNER INSERT INTERSECT INTO IS ISNULL JOIN LEFT LIKE LIMIT MATCH NATURAL NOT NOTHING NOTNULL NULL ON OR ORDER OUTER PRIMARY REFERENCES REGEXP RETURNING RIGHT SELECT SET TABLE THEN TO
  TRANSACTION UNION UNIQUE UPDATE USING VALUES WHEN WHERE WINDOW WITH CURRENT_DATE CURRENT_TIME CURRENT_TIMESTAMP TRUE FALSE`);
const soft = words(`ASC DESC NULLS FIRST LAST OFFSET OVER PARTITION BY ROWS RANGE GROUPS PRECEDING FOLLOWING UNBOUNDED CURRENT ROW FILTER RECURSIVE MATERIALIZED BEGIN CAST DO CONFLICT RAISE ABORT ROLLBACK FAIL
  IGNORE REPLACE INDEXED EXCLUDE TIES OTHERS NO`);
// The functions of SQLite as Node builds it.
const functions = words(`abs acos acosh asin asinh atan atan2 atanh avg bm25 ceil ceiling changes char coalesce concat concat_ws cos cosh count cume_dist current_date current_time current_timestamp date datetime
  degrees dense_rank exp first_value floor format fts5 geopoly_area geopoly_bbox geopoly_blob geopoly_ccw geopoly_contains_point geopoly_debug geopoly_group_bbox geopoly_json geopoly_overlap geopoly_regular
  geopoly_svg geopoly_within geopoly_xform glob group_concat hex highlight if ifnull iif instr json json_array json_array_insert json_array_length json_error_position json_extract json_group_array json_group_object
  json_insert json_object json_patch json_pretty json_quote json_remove json_replace json_set json_type json_valid jsonb jsonb_array jsonb_array_insert jsonb_extract jsonb_group_array jsonb_group_object jsonb_insert
  jsonb_object jsonb_patch jsonb_remove jsonb_replace jsonb_set julianday lag last_insert_rowid last_value lead length like likelihood likely ln load_extension log log10 log2 lower ltrim match max median min mod
  nth_value ntile nullif octet_length offsets optimize percent_rank percentile percentile_cont percentile_disc pi pow power printf quote radians random randomblob rank replace round row_number rtreecheck rtreedepth
  rtreenode rtrim sign sin sinh snippet soundex sqlite_compileoption_get sqlite_compileoption_used sqlite_log sqlite_offset sqlite_source_id sqlite_version sqrt strftime string_agg substr substring subtype sum tan
  tanh time timediff total total_changes trim trunc typeof unhex unicode unistr unistr_quote unixepoch unlikely upper zeroblob`);

// Those that bsqlite lacks.
const missingFunctions = /^(json_group_|json_pretty|json_array_insert|jsonb|percentile|median|geopoly|rtree|sqlite_|load_extension|soundex|timediff|unistr|subtype)/i;

const isName = (t) => t !== undefined && (t.k === 'qid' || t.k === 'str' || (t.k === 'id' && !reserved.has(t.u)));
const isWord = (t, word) => t !== undefined && t.k === 'id' && t.u === word;
const isOp = (t, op) => t !== undefined && t.k === 'op' && t.v === op;
/** The place of the parenthesis that closes the one at `i`, or the end. */
function closing(tokens, i) {
  for (let depth = 0; i < tokens.length; i++) {
    if (isOp(tokens[i], '(')) depth++;
    else if (isOp(tokens[i], ')') && --depth === 0) return i;
  }
  return tokens.length;
}
/** Splits tokens[from, to) at the commas that are in no parentheses, into [from, to] pairs. */
function list(tokens, from, to) {
  const out = [];
  let start = from;
  for (let i = from, depth = 0; i < to; i++) {
    if (isOp(tokens[i], '(')) depth++;
    else if (isOp(tokens[i], ')')) depth--;
    else if (depth === 0 && isOp(tokens[i], ',')) { out.push([start, i]); start = i + 1; }
  }
  if (start < to || out.length > 0) out.push([start, to]);
  return out;
}
/** Where the first statement ends: the place of its semicolon among the tokens, or their number. */
function statementEnd(tokens, from = 0) {
  const trigger = isWord(tokens[from], 'CREATE') && tokens.slice(from, from + 4).some((t) => isWord(t, 'TRIGGER'));
  let body = false, cases = 0;
  for (let i = from; i < tokens.length; i++) {
    const t = tokens[i];
    if (trigger && t.k === 'id') {
      if (t.u === 'BEGIN' && !body) body = true;
      else if (t.u === 'CASE') cases++;
      else if (t.u === 'END') { if (cases > 0) cases--; else body = false; }
    }
    if (isOp(t, ';') && !body) return i;
  }
  return tokens.length;
}

/** What a statement does and to which table. */
function analyze(tokens) {
  let i = 0;
  if (isWord(tokens[0], 'WITH')) {
    for (let depth = 0; i < tokens.length; i++) {
      if (isOp(tokens[i], '(')) depth++;
      else if (isOp(tokens[i], ')')) depth--;
      else if (depth === 0 && i > 0 && tokens[i].k === 'id' && ['INSERT', 'REPLACE', 'UPDATE', 'DELETE', 'SELECT'].includes(tokens[i].u)) break;
    }
  }
  const out = { verb: tokens[i]?.u ?? '', at: i, schema: undefined, table: undefined, columns: undefined, values: undefined, select: undefined, sets: undefined, where: undefined };
  const name = (from) => {
    if (isOp(tokens[from + 1], '.')) { out.schema = tokens[from]?.v; out.table = tokens[from + 2]; return from + 3; }
    out.table = tokens[from];
    return from + 1;
  };
  if (out.verb === 'REPLACE') out.verb = 'INSERT';
  if (out.verb === 'INSERT') {
    while (i < tokens.length && !isWord(tokens[i], 'INTO')) i++;
    i = name(i + 1);
    if (isWord(tokens[i], 'AS')) i += 2;
    if (isOp(tokens[i], '(')) {
      const end = closing(tokens, i);
      out.columns = list(tokens, i + 1, end).map(([s]) => tokens[s]).filter(Boolean);
      i = end + 1;
    }
    if (isWord(tokens[i], 'VALUES')) {
      out.values = [];
      do {
        const end = closing(tokens, ++i);
        out.values.push(list(tokens, i + 1, end));
        i = end + 1;
      } while (isOp(tokens[i], ','));
    } else if (!isWord(tokens[i], 'DEFAULT')) {
      let end = i;
      for (let depth = 0; end < tokens.length && !(depth === 0 && (isWord(tokens[end], 'RETURNING') || (isWord(tokens[end], 'ON') && isWord(tokens[end + 1], 'CONFLICT')))); end++) {
        depth += isOp(tokens[end], '(') ? 1 : isOp(tokens[end], ')') ? -1 : 0;
      }
      out.select = [i, end];
    }
  } else if (out.verb === 'UPDATE') {
    i++;
    if (isWord(tokens[i], 'OR')) i += 2;
    i = name(i);
    while (i < tokens.length && !isWord(tokens[i], 'SET')) i++;
    const from = ++i;
    for (let depth = 0; i < tokens.length; i++) {
      if (isOp(tokens[i], '(')) depth++;
      else if (isOp(tokens[i], ')')) depth--;
      else if (depth === 0 && ['WHERE', 'FROM', 'RETURNING', 'ORDER', 'LIMIT'].includes(tokens[i].u)) break;
    }
    out.sets = list(tokens, from, i);
    if (isWord(tokens[i], 'WHERE')) {
      let end = i + 1;
      while (end < tokens.length && !isWord(tokens[end], 'RETURNING')) end++;
      out.where = [i + 1, end];
    }
  } else if (out.verb === 'DELETE') i = name(i + 2);
  else if (out.verb === 'CREATE' || out.verb === 'DROP' || out.verb === 'ALTER') {
    i++;
    while (['TEMP', 'TEMPORARY', 'UNIQUE', 'VIRTUAL'].includes(tokens[i]?.u)) i++;
    out.what = tokens[i]?.u;
    i++;
    if (isWord(tokens[i], 'IF')) i += isWord(tokens[i + 1], 'NOT') ? 3 : 2;
    i = name(i);
  }
  out.next = i;
  return out;
}

/** The number of the parameter that each `var` token stands for, by SQLite's rules. */
function parameterNumbers(tokens) {
  const numbers = new Map(), named = new Map();
  let last = 0;
  for (const t of tokens) {
    if (t.k !== 'var') continue;
    let n;
    if (t.v === '?') n = last + 1;
    else if (t.v[0] === '?') n = +t.v.slice(1);
    else if ((n = named.get(t.v)) === undefined) named.set(t.v, n = last + 1);
    if (n > last) last = n;
    numbers.set(t, n);
  }
  return { numbers, count: last };
}

/** A value as SQLite writes it into an expanded statement. */
function literal(value) {
  if (value == null) return 'NULL';
  if (typeof value === 'string') { const nul = value.indexOf('\0'); return `'${(nul === -1 ? value : value.slice(0, nul)).replaceAll("'", "''")}'`; }
  if (typeof value === 'bigint') return String(value);
  if (typeof value === 'number') return real(value);
  return `x'${require('buffer').Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('hex')}'`;
}
/** A float as by SQLite's "%!.15g". */
function real(n) {
  if (Number.isNaN(n)) return 'NULL';
  if (!Number.isFinite(n)) return n > 0 ? 'Inf' : '-Inf';
  let s = String(Number(n.toPrecision(15)));
  const exponent = n === 0 ? 0 : Math.floor(Math.log10(Math.abs(n)));
  if (exponent >= 15 || exponent < -4) {
    s = Number(n.toPrecision(15)).toExponential();
    let [mantissa, e] = s.split('e');
    if (!mantissa.includes('.')) mantissa += '.0';
    e = +e;
    return `${mantissa}e${e < 0 ? '-' : '+'}${String(Math.abs(e)).padStart(2, '0')}`;
  }
  return s.includes('.') ? s : `${s}.0`;
}
/** The text with its parameters replaced by their values. */
function expand(sql, values) {
  const tokens = tokenize(sql);
  const { numbers } = parameterNumbers(tokens);
  let out = '', at = 0;
  for (const [t, n] of numbers) { out += sql.slice(at, t.s) + literal(values?.[n - 1]); at = t.e; }
  return out + sql.slice(at);
}

const quoted = (name) => `"${name.replaceAll('"', '""')}"`;
const lower = (s) => s.toLowerCase();

/** What messages need of the schema. `query(sql)` gives rows as arrays, and [] if it cannot. */
class Schema {
  constructor(query) { this.query = query; }
  objects() {
    if (this.all !== undefined) return this.all;
    this.all = this.query('SELECT type, name, tbl_name, sql FROM sqlite_master').map(([type, name, table, sql]) => ({ type, name, table, sql }));
    return this.all;
  }
  find(name, ...types) { name = lower(name); return this.objects().find((o) => types.includes(o.type) && lower(o.name) === name); }
  relation(name) {
    if (/^sqlite_(temp_)?(master|schema)$/i.test(name)) return { type: 'table', name, sql: '' };
    return this.find(name, 'table', 'view');
  }
  /** [{name, type, notnull, dflt, pk, hidden}] of a table. */
  columns(table) {
    if (/^sqlite_(temp_)?(master|schema)$/i.test(table)) return ['type', 'name', 'tbl_name', 'rootpage', 'sql'].map((name) => ({ name, type: name === 'rootpage' ? 'INT' : 'TEXT', hidden: 0 }));
    let rows = this.query(`PRAGMA table_xinfo(${quoted(table)})`);
    if (rows.length === 0) rows = this.query(`PRAGMA table_info(${quoted(table)})`);
    return rows.map(([, name, type, notnull, dflt, pk, hidden]) => ({ name, type: typeName(type), notnull, dflt, pk, hidden: hidden ?? 0 }));
  }
}

/** The tables a statement reads or writes: {name, alias} for each, and the names of its CTEs. */
function references(tokens) {
  const tables = [], ctes = new Set(), names = new Set();
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.k !== 'id') continue;
    if (t.u === 'AS' && isName(tokens[i + 1])) names.add(lower(tokens[i + 1].v));
    if (t.u === 'AS' && isOp(tokens[i + 1], '(') && i > 0) { // name [(columns)] AS ( select )
      let j = i - 1;
      if (isOp(tokens[j], ')')) { while (j > 0 && !isOp(tokens[j], '(')) { if (isName(tokens[j])) names.add(lower(tokens[j].v)); j--; } j--; }
      if (isName(tokens[j])) ctes.add(lower(tokens[j].v));
    }
    const target = t.u === 'JOIN' || t.u === 'INTO' || t.u === 'FROM' || (t.u === 'UPDATE' && !isWord(tokens[i - 1], 'DO') && !isWord(tokens[i - 1], 'ON'));
    if (!target) continue;
    let j = i + 1;
    if (t.u === 'UPDATE' && isWord(tokens[j], 'OR')) j += 2;
    for (;;) {
      let entry;
      if (isOp(tokens[j], '(')) j = closing(tokens, j) + 1;
      else if (isName(tokens[j])) {
        const schema = isOp(tokens[j + 1], '.') ? tokens[j].v : undefined;
        if (schema !== undefined) j += 2;
        if (tokens[j] === undefined) break;
        entry = { name: tokens[j].v, schema, alias: undefined, call: isOp(tokens[j + 1], '(') };
        tables.push(entry);
        j++;
        if (entry.call) j = closing(tokens, j) + 1;
      } else break;
      if (isWord(tokens[j], 'AS')) j++;
      if (isName(tokens[j]) && !soft.has(tokens[j].u)) { if (entry !== undefined) entry.alias = tokens[j].v; names.add(lower(tokens[j].v)); j++; }
      if (t.u !== 'FROM' || !isOp(tokens[j], ',')) break;
      j++;
    }
  }
  return { tables, ctes, names };
}

/** Whether the token at `i` is a column in an expression: not a keyword, a function, an alias or a table. */
function isColumnAt(tokens, i) {
  const t = tokens[i], before = tokens[i - 1], after = tokens[i + 1];
  if (!(t.k === 'qid' || (t.k === 'id' && !reserved.has(t.u) && !soft.has(t.u)))) return false;
  if (isOp(after, '(') || isOp(after, '.')) return false;
  if (before === undefined) return false;
  if (before.k === 'id') return !['AS', 'FROM', 'JOIN', 'INTO', 'UPDATE', 'TABLE', 'COLLATE', 'WINDOW', 'OVER'].includes(before.u) && (reserved.has(before.u) || soft.has(before.u));
  return before.k === 'op' && before.v !== ')';
}

const noTable = (r) => `no such table: ${r.schema === undefined ? '' : `${r.schema}.`}${r.name}`;
function missing(schema, sql, tokens) {
  const a = analyze(tokens);
  if (a.verb === 'DROP' && a.table !== undefined) return `no such ${lower(a.what)}: ${a.schema === undefined ? '' : `${a.schema}.`}${a.table.v}`;
  if (a.verb === 'ALTER' && a.table !== undefined && !schema.relation(a.table.v)) return `no such table: ${a.table.v}`;
  if (a.verb === 'ALTER') {
    const from = tokens.findIndex((t, i) => i >= a.next && (t.u === 'DROP' || t.u === 'RENAME'));
    const column = tokens[isWord(tokens[from + 1], 'COLUMN') ? from + 2 : from + 1];
    if (column !== undefined) return `no such column: "${column.v}"`;
  }
  if (a.verb === 'CREATE' && (a.what === 'INDEX' || a.what === 'TRIGGER')) {
    const on = tokens.findIndex((t, i) => i >= a.next && t.u === 'ON');
    const table = tokens[isOp(tokens[on + 2], '.') ? on + 3 : on + 1];
    if (table !== undefined && !schema.relation(table.v)) return `no such table: main.${table.v}`;
    if (a.what === 'INDEX') {
      const known = new Set(schema.columns(table.v).map((c) => lower(c.name)));
      const bad = tokens.slice(on + 2).find((t) => isName(t) && !soft.has(t.u) && !known.has(lower(t.v)));
      if (bad !== undefined) return `no such column: ${bad.v}`;
    }
  }
  const { tables, ctes, names } = references(tokens);
  for (const r of tables) if (!r.call && !ctes.has(lower(r.name)) && !schema.relation(r.name)) return noTable(r);
  if (a.columns !== undefined && a.table !== undefined) {
    const known = new Set(schema.columns(a.table.v).map((c) => lower(c.name)));
    const bad = a.columns.find((c) => !known.has(lower(c.v)) && !/^(rowid|oid|_rowid_)$/i.test(c.v));
    if (bad !== undefined) return `table ${a.table.v} has no column named ${bad.v}`;
  }
  const byAlias = new Map(), known = new Set(names);
  for (const r of tables) {
    const own = ctes.has(lower(r.name)) || r.call ? undefined : new Set(schema.columns(r.name).map((c) => lower(c.name)));
    byAlias.set(lower(r.alias ?? r.name), own);
    if (own !== undefined) for (const c of own) known.add(c);
  }
  for (const name of ['rowid', 'oid', '_rowid_']) if (tables.length > 0) known.add(name);
  const start = a.verb === 'INSERT' ? a.next : 1;
  for (let i = Math.max(start, 1); i < tokens.length; i++) {
    if (isOp(tokens[i], '.') && isName(tokens[i - 1]) && isName(tokens[i + 1])) {
      const own = byAlias.get(lower(tokens[i - 1].v)), column = lower(tokens[i + 1].v);
      if (names.has(lower(tokens[i - 1].v)) && own === undefined) continue;
      if (isOp(tokens[i - 2], '.') || ['excluded', 'new', 'old'].includes(lower(tokens[i - 1].v))) continue;
      if (own === undefined ? !byAlias.has(lower(tokens[i - 1].v)) : !own.has(column) && !/^(rowid|oid|_rowid_)$/.test(column)) return `no such column: ${tokens[i - 1].v}.${tokens[i + 1].v}`;
      continue;
    }
    if (isOp(tokens[i - 1], '.') || !isColumnAt(tokens, i) || known.has(lower(tokens[i].v))) continue;
    const t = tokens[i];
    return sql[t.s] === '"' ? `no such column: "${t.v}" - should this be a string literal in single-quotes?` : `no such column: ${t.v}`;
  }
  return undefined;
}

/** The message of a syntax error at a place, or of what the engine takes for one. */
function syntax(schema, sql, tokens, at) {
  const a = analyze(tokens);
  if (a.verb === 'INSERT' && a.values !== undefined && a.table !== undefined) {
    const counts = new Set(a.values.map((row) => row.length));
    if (counts.size > 1) return 'all VALUES must have the same number of terms';
    const [given] = counts;
    if (a.columns !== undefined && given !== a.columns.length) return `${given} values for ${a.columns.length} columns`;
    const all = a.columns ?? schema.columns(a.table.v).filter((c) => c.hidden === 0);
    if (given !== all.length && all.length > 0) return `table ${a.table.v} has ${all.length} columns but ${given} values were supplied`;
  }
  const i = tokens.findIndex((t) => t.e > at);
  if (i === -1) return 'incomplete input';
  const t = tokens[i];
  let open = i;
  if (!isOp(t, '(')) for (let depth = 0; open >= 0; open--) { if (isOp(tokens[open], ')') && open !== i) depth++; else if (isOp(tokens[open], '(') && depth-- === 0) break; }
  const callee = tokens[open - 1];
  if (open > 0 && closing(tokens, open) < tokens.length && callee.k === 'id' && !reserved.has(callee.u)) {
    if (!functions.has(lower(callee.v)) && (a.verb === 'SELECT' || a.verb === 'UPDATE' || a.verb === 'DELETE')) return `no such function: ${callee.v}`;
    if (missingFunctions.test(callee.v)) return unsupported(schema, tokens).message;
    if (functions.has(lower(callee.v)) && (isOp(t, '(') || isOp(t, ')') || isOp(t, ',')) && !isOp(tokens[i - 1], ',')) return `wrong number of arguments to function ${callee.v}()`;
  }
  if (a.verb === 'CREATE' && a.what === 'INDEX') { const m = missing(schema, sql, tokens); if (m !== undefined) return m; }
  if (t.k === 'bad') return `unrecognized token: "${sql.slice(t.s).match(/^\S+/)?.[0] ?? t.v}"`;
  return `near "${sql.slice(t.s, t.e)}": syntax error`;
}

/** The calls in a statement of functions that are not SQLite's. */
const foreignCalls = (tokens) => tokens.filter((t, i) => t.k === 'id' && isOp(tokens[i + 1], '(') && !reserved.has(t.u) && !soft.has(t.u) && !functions.has(lower(t.v)) &&
  !['INTO', 'TABLE', 'EXISTS', 'USING', 'ON', 'JOIN', 'FROM', 'WITH', 'AS', 'INDEX', 'REFERENCES', 'VIEW'].includes(tokens[i - 1]?.u) && !isOp(tokens[i - 1], ','));
const pragmaColumns = {
  __proto__: null, table_info: 'cid name type notnull dflt_value pk', table_xinfo: 'cid name type notnull dflt_value pk hidden', index_list: 'seq name unique origin partial', index_info: 'seqno cid name',
  index_xinfo: 'seqno cid name desc coll key', foreign_key_list: 'id seq table from to on_update on_delete match', database_list: 'seq name file', user_version: 'user_version', application_id: 'application_id',
};
/**
 * A statement with the answers of pragmas in the place of table-valued functions such as
 * pragma_table_info('t'); undefined if there is none with a constant argument.
 */
function inlinePragmas(sql, tokens, query) {
  let out = '', from = tokens[0].s;
  for (let i = 1; i < tokens.length; i++) {
    const name = lower(tokens[i].v).replace(/^pragma_/, ''), columns = pragmaColumns[name];
    if (columns === undefined || name.length === tokens[i].v.length || !isName(tokens[i]) || !(isWord(tokens[i - 1], 'FROM') || isWord(tokens[i - 1], 'JOIN') || isOp(tokens[i - 1], ','))) continue;
    let end = i, argument = '';
    if (isOp(tokens[i + 1], '(')) {
      end = closing(tokens, i + 1);
      const inside = tokens.slice(i + 2, end);
      if (inside.length > 1 || (inside.length === 1 && inside[0].k !== 'str')) return undefined;
      if (inside.length === 1) argument = `(${quoted(sql.slice(inside[0].s + 1, inside[0].e - 1).replaceAll("''", "'"))})`;
    }
    const names = columns.split(' '), rows = query(`PRAGMA ${name}${argument}`);
    const lines = (rows.length === 0 ? [names.map(() => null)] : rows).map((row) => names.map((n, j) => `${literal(n === 'type' ? typeName(row[j]) : row[j])} AS ${quoted(n)}`).join(', '));
    const next = tokens[end + 1], named = isWord(next, 'AS') || (isName(next) && !soft.has(next.u) && !reserved.has(next.u));
    out += `${sql.slice(from, tokens[i].s)}(SELECT ${lines.join(' UNION ALL SELECT ')}${rows.length === 0 ? ' WHERE 0' : ''})${named ? '' : ` AS ${quoted(tokens[i].v)}`}`;
    from = tokens[end].e;
    i = end;
  }
  return out === '' ? undefined : out + sql.slice(from, tokens.at(-1).e);
}
/** The name of a type as SQLite gives it back. */
const typeName = (type) => (/^(any|blob|int|integer|real|text)$/i.test(type) ? type.toUpperCase() : type);
/** What is wrong with a call in a view or trigger that a statement uses, if it has one of such a function. */
function hiddenCall(schema, tokens, own) {
  const names = references(tokens).tables.map((r) => lower(r.name)), writes = tokens.some((t) => ['INSERT', 'REPLACE', 'UPDATE', 'DELETE'].includes(t.u));
  for (let i = 0; i < names.length; i++) {
    const seen = names[i];
    if (names.indexOf(seen) !== i) continue;
    for (const o of schema.objects()) {
      if (!(o.type === 'view' && lower(o.name) === seen) && !(writes && o.type === 'trigger' && lower(o.table) === seen)) continue;
      const inside = tokenize(o.sql);
      const [call] = foreignCalls(inside);
      if (call !== undefined) {
        if (!own?.has(lower(call.v))) return { message: `no such function: ${call.v}` };
        if (own.directOnly(call.v)) return { message: `unsafe use of ${call.v}()` };
        return { what: `functions in JavaScript inside of ${o.type}s` };
      }
      for (const { name } of references(inside).tables) names.push(lower(name));
    }
  }
  return undefined;
}

/** What in a statement the engine has no support for. */
function unsupported(schema, tokens, own) {
  if (!['CREATE', 'PRAGMA', 'WITH'].includes(tokens[0]?.u)) {
    const call = foreignCalls(tokens).find((t) => !own?.has(lower(t.v)));
    if (call !== undefined) return { message: `no such function: ${call.v}` };
  }
  const has = (...sequence) => tokens.some((_, i) => sequence.every((word, j) => isWord(tokens[i + j], word)));
  let what;
  if (tokens[0]?.u === 'ATTACH' || tokens[0]?.u === 'DETACH') what = 'ATTACH and DETACH';
  else if (['ANALYZE', 'EXPLAIN', 'REINDEX'].includes(tokens[0]?.u)) what = tokens[0].u;
  else if (tokens[0]?.u === 'VACUUM') what = 'VACUUM INTO';
  else if (tokens[0]?.u === 'PRAGMA') what = `PRAGMA ${isOp(tokens[2], '.') ? tokens[3]?.v : tokens[1]?.v} in this form`;
  else if (has('CREATE', 'VIRTUAL')) what = `the module ${tokens[tokens.findIndex((t) => t.u === 'USING') + 1]?.v}`;
  else if (has('WITH', 'RECURSIVE')) what = 'WITH RECURSIVE';
  else if (has('RIGHT') || has('FULL') || has('NATURAL')) what = `${tokens.find((t) => ['RIGHT', 'FULL', 'NATURAL'].includes(t.u)).u} JOIN`;
  else if (has('REGEXP')) return { message: 'no such function: regexp' };
  else if (has('MATCH')) return { message: 'unable to use function MATCH in the requested context' };
  else if (tokens.slice(0, 3).some((t) => t.u === 'TEMP' || t.u === 'TEMPORARY') || tokens.some((t, i) => isOp(tokens[i + 1], '.') && lower(t.v) === 'temp')) what = 'temporary tables, views and triggers';
  else {
    const call = tokens.find((t, i) => t.k === 'id' && isOp(tokens[i + 1], '(') && missingFunctions.test(t.v));
    const table = tokens.find((t, i) => t.k === 'id' && (isWord(tokens[i - 1], 'FROM') || isWord(tokens[i - 1], 'JOIN') || isOp(tokens[i - 1], ',')) && (/^(pragma_|dbstat|json_)/i.test(t.v)));
    if (call !== undefined) what = `the function ${call.v}()`;
    else if (table !== undefined) what = `the table ${table.v}`;
    else if (has('OVER')) what = 'this window function';
    else if (has('COLLATE')) what = 'this collation';
  }
  if (what === undefined && tokens[0]?.u !== 'CREATE') {
    const found = hiddenCall(schema, tokens, own);
    if (found?.message !== undefined) return found;
    what = found?.what;
  }
  return { message: `not supported by the SQLite engine of this runtime (bsqlite): ${what ?? 'this statement'}` };
}

/** The name or the text of each CHECK of a table: {name, expr}. */
function checks(sql) {
  const tokens = tokenize(sql), out = [];
  for (let i = 0; i < tokens.length; i++) {
    if (!isWord(tokens[i], 'CHECK') || !isOp(tokens[i + 1], '(')) continue;
    const end = closing(tokens, i + 1);
    const expr = sql.slice(tokens[i + 1].e, tokens[end]?.s).trim();
    out.push({ name: isWord(tokens[i - 2], 'CONSTRAINT') ? tokens[i - 1].v : expr, expr });
    i = end;
  }
  return out;
}

/** A query for the rows an INSERT or UPDATE would have written, with the names of the columns. */
function newRows(sql, tokens, a, columns) {
  const text = ([from, to]) => sql.slice(tokens[from].s, tokens[to - 1].e);
  const given = (a.columns?.map((c) => lower(c.v)) ?? columns.filter((c) => c.hidden === 0).map((c) => lower(c.name)));
  const missingValue = (c) => (c.dflt == null ? 'NULL' : `(${c.dflt})`);
  if (a.values !== undefined) {
    return a.values.map((row) => `SELECT ${columns.map((c) => {
      const at = given.indexOf(lower(c.name));
      return `${at === -1 ? missingValue(c) : `(${text(row[at])})`} AS ${quoted(c.name)}`;
    }).join(', ')}`).join(' UNION ALL ');
  }
  if (a.sets !== undefined) {
    const set = new Map(a.sets.filter(([from]) => isOp(tokens[from + 1], '=')).map(([from, to]) => [lower(tokens[from].v), text([from + 2, to])]));
    return `SELECT ${columns.map((c) => (set.has(lower(c.name)) ? `(${set.get(lower(c.name))}) AS ${quoted(c.name)}` : quoted(c.name))).join(', ')} FROM ${quoted(a.table.v)}${a.where === undefined ? '' : ` WHERE ${text(a.where)}`}`;
  }
  if (a.select !== undefined) {
    return `SELECT ${columns.map((c) => (given.includes(lower(c.name)) ? quoted(c.name) : `${missingValue(c)} AS ${quoted(c.name)}`)).join(', ')} FROM (WITH new_rows(${given.map(quoted).join(', ')}) AS (${text(a.select)}) SELECT * FROM new_rows)`;
  }
  return undefined;
}

const constraintNames = { 275: 'CHECK', 787: 'FOREIGN KEY', 1299: 'NOT NULL', 1555: 'UNIQUE', 2067: 'UNIQUE', 2579: 'UNIQUE', 3091: 'STRICT' };
/** The message of a failed constraint: looks for the one that the rows of the statement break. */
function constraint(schema, sql, tokens, extended) {
  if (extended === 787) return 'FOREIGN KEY constraint failed';
  const a = analyze(tokens);
  if (a.verb === 'CREATE' && a.table !== undefined) {
    const old = schema.find(a.table.v, 'table', 'view', 'index', 'trigger');
    if (old === undefined) return 'constraint failed';
    if (a.what === 'INDEX' && old.type !== 'index') return `there is already a table named ${a.table.v}`;
    return a.what === 'TRIGGER' || a.what === 'INDEX' ? `${lower(a.what)} ${a.table.v} already exists` : `${old.type} ${a.table.v} already exists`;
  }
  const table = a.table === undefined ? undefined : schema.relation(a.table.v);
  if (extended === 1811) {
    const own = schema.objects().filter((o) => o.type === 'trigger' && (table === undefined || lower(o.table) === lower(table.name)));
    for (const { sql: text } of own) {
      const t = tokenize(text);
      const at = t.findIndex((x, i) => x.u === 'RAISE' && isOp(t[i + 1], '(') && t[i + 4]?.k === 'str');
      if (at !== -1) return t[at + 4].v.slice(1, -1).replaceAll("''", "'");
    }
    return 'constraint failed';
  }
  if (table === undefined) return 'constraint failed';
  const columns = schema.columns(table.name);
  const rows = newRows(sql, tokens, a, columns);
  const breaks = (condition) => rows !== undefined && schema.query(`SELECT 1 FROM (${rows}) AS n WHERE ${condition} LIMIT 1`).length > 0;
  const pick = (all, condition) => (all.length < 2 ? all[0] : all.find((c) => breaks(condition(c))) ?? all[0]);
  const label = (names) => names.map((c) => `${table.name}.${c}`).join(', ');
  if (extended === 275) {
    const found = pick(checks(table.sql), (c) => `NOT (${c.expr})`);
    if (found !== undefined) return `CHECK constraint failed: ${found.name}`;
  } else if (extended === 1299) {
    const withoutRowid = /\bwithout\s+rowid\b/i.test(table.sql);
    const found = pick(columns.filter((c) => c.notnull || (withoutRowid && c.pk > 0)), (c) => `n.${quoted(c.name)} IS NULL`);
    if (found !== undefined) return `NOT NULL constraint failed: ${label([found.name])}`;
  } else if (extended === 3091) {
    const types = { integer: "'integer'", int: "'integer'", real: "'real','integer'", text: "'text'", blob: "'blob'" };
    const found = pick(columns.filter((c) => types[lower(c.type)] !== undefined), (c) => `typeof(n.${quoted(c.name)}) NOT IN (${types[lower(c.type)]},'null')`);
    if (found !== undefined) {
      const [[type] = []] = schema.query(`SELECT typeof(n.${quoted(found.name)}) FROM (${rows}) AS n WHERE typeof(n.${quoted(found.name)}) NOT IN (${types[lower(found.type)]},'null') LIMIT 1`);
      return `cannot store ${(type ?? 'text').toUpperCase()} value in ${found.type} column ${label([found.name])}`;
    }
  } else {
    const key = columns.filter((c) => c.pk > 0).sort((x, y) => x.pk - y.pk).map((c) => c.name);
    if (extended === 1555 && key.length > 0) return `UNIQUE constraint failed: ${label(key)}`;
    const all = [];
    for (const [, name, unique] of schema.query(`PRAGMA index_list(${quoted(table.name)})`)) {
      if (unique) all.push({ name, columns: schema.query(`PRAGMA index_info(${quoted(name)})`).map((r) => r[2]) });
    }
    const set = a.sets && new Set(a.sets.map(([from]) => lower(tokens[from]?.v ?? '')));
    const candidates = set === undefined ? all.reverse() : all.reverse().filter((u) => u.columns.some((c) => c === null || set.has(lower(c))));
    const found = pick(candidates, (u) => (u.columns.includes(null) ? '0' : `EXISTS (SELECT 1 FROM ${quoted(table.name)} AS o WHERE ${u.columns.map((c) => `o.${quoted(c)} = n.${quoted(c)}`).join(' AND ')})`));
    if (found !== undefined) return found.columns.includes(null) ? `UNIQUE constraint failed: index '${found.name}'` : `UNIQUE constraint failed: ${label(found.columns)}`;
  }
  return `${constraintNames[extended] ?? ''} constraint failed`.trim();
}

/**
 * json_group_array(x) and json_group_object(k, v), which the engine lacks, by means of group_concat();
 * undefined if the statement has none of them in a form that this covers.
 */
function groupJson(sql, tokens) {
  const edit = (from, to) => {
    let out = '', at = tokens[from]?.s;
    for (let i = from; i < to; i++) {
      if (!/^json_group_(array|object)$/i.test(tokens[i].v) || !isOp(tokens[i + 1], '(')) continue;
      const end = closing(tokens, i + 1), args = list(tokens, i + 2, end).map(([s, e]) => edit(s, e));
      const object = lower(tokens[i].v) === 'json_group_object';
      if (args.length !== (object ? 2 : 1) || tokens.slice(i, end).some((t) => t.u === 'ORDER') || isWord(tokens[i + 2], 'DISTINCT') || isWord(tokens[end + 1], 'OVER')) continue;
      let last = end, filter = '';
      if (isWord(tokens[end + 1], 'FILTER')) { last = closing(tokens, end + 2); filter = ` ${sql.slice(tokens[end + 1].s, tokens[last]?.e)}`; }
      const items = object ? `json_quote(CAST(${args[0]} AS TEXT)) || ':' || json_quote(${args[1]})` : `json_quote(${args[0]})`;
      out += `${sql.slice(at, tokens[i].s)}json('${object ? '{' : '['}' || coalesce(group_concat(${items})${filter}, '') || '${object ? '}' : ']'}')`;
      at = tokens[last].e;
      i = last;
      changed = true;
    }
    return out + sql.slice(at, tokens[to - 1]?.e);
  };
  let changed = false, text = '', from = 0;
  // a column whose text changes keeps its name
  if (isWord(tokens[0], 'SELECT')) {
    let end = 1;
    while (end < tokens.length && !isWord(tokens[end], 'FROM')) end = isOp(tokens[end], '(') ? closing(tokens, end) + 1 : end + 1;
    const first = isWord(tokens[1], 'DISTINCT') || isWord(tokens[1], 'ALL') ? 2 : 1;
    text = sql.slice(tokens[0].s, tokens[first - 1].e) + list(tokens, first, end).map(([s, e]) => {
      const old = sql.slice(tokens[s].s, tokens[e - 1].e), item = edit(s, e);
      return ` ${item === old || isWord(tokens[e - 2], 'AS') || (isName(tokens[e - 1]) && e - s > 1 && isOp(tokens[e - 2], ')')) ? item : `${item} AS ${quoted(old)}`}`;
    }).join(',');
    from = end;
  }
  if (from < tokens.length) text += ` ${edit(from, tokens.length)}`;
  return changed ? text : undefined;
}

const strings = {
  __proto__: null, 1: 'SQL logic error', 5: 'database is locked', 6: 'database table is locked', 7: 'out of memory', 8: 'attempt to write a readonly database', 10: 'disk I/O error', 11: 'database disk image is malformed',
  13: 'database or disk is full', 14: 'unable to open database file', 18: 'string or blob too big', 19: 'constraint failed', 20: 'datatype mismatch', 21: 'bad parameter or other API misuse', 23: 'authorization denied',
  25: 'column index out of range', 26: 'file is not a database',
};
/** sqlite3_errstr() */
const errstr = (code) => strings[code & 0xff] ?? 'unknown error';
const plain = { __proto__: null, '-5': 6, '-6': 5, '-8': 8, '-10': 10, '-11': 11, '-13': 13, '-14': 14, '-18': 18, '-20': 20, '-21': 21, '-25': 25, '-26': 26 };

/** SQLite's code and message for an error of the engine: [code, extended code, place, text]. */
function describe(schema, sql, [code, extended, at], own) {
  if (plain[code] !== undefined) return [plain[code], errstr(plain[code])];
  const tokens = tokenize(sql);
  tokens.length = statementEnd(tokens);
  switch (code) {
    case -1: return [1, syntax(schema, sql, tokens, at)];
    case -12: return [1, missing(schema, sql, tokens) ?? 'no such column'];
    case -19: { const message = constraint(schema, sql, tokens, extended); return [message.endsWith('already exists') ? 1 : extended || 19, message]; }
    case -1001: return [1, unsupported(schema, tokens, own).message];
    case -1002: {
      const verb = tokens[0]?.u;
      if (verb === 'BEGIN') return [1, 'cannot start a transaction within a transaction'];
      if (verb === 'ROLLBACK' && !tokens.some((t) => t.u === 'TO')) return [1, 'cannot rollback - no transaction is active'];
      if (verb === 'COMMIT' || verb === 'END') return [1, 'cannot commit - no transaction is active'];
      if (verb === 'RELEASE' || verb === 'ROLLBACK') return [1, `no such savepoint: ${tokens.at(-1).v}`];
      return [1, verb === 'VACUUM' ? 'cannot VACUUM from within a transaction' : verb === 'PRAGMA' ? 'Safety level may not be changed inside a transaction' : 'SQL logic error'];
    }
    case -1003: {
      const { tables } = references(tokens);
      const all = tables.map((r) => new Set(schema.columns(r.name).map((c) => lower(c.name))));
      const t = tokens.find((x, i) => i > 0 && !isOp(tokens[i - 1], '.') && isColumnAt(tokens, i) && all.filter((own) => own.has(lower(x.v))).length > 1);
      return [1, `ambiguous column name: ${t?.v ?? ''}`];
    }
    case -1004: return [1, 'integer overflow'];
    default: return [1, errstr(1)];
  }
}

module.exports = { tokenize, statementEnd, analyze, references, closing, list, isName, isWord, isOp, parameterNumbers, literal, expand, quoted, lower, Schema, describe, groupJson, inlinePragmas, errstr, functions, reserved, soft, isColumnAt };
