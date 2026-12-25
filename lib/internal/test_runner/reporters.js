'use strict';
// The stream of test events and the built-in reporters: spec, tap, dot, junit, lcov.
const { Readable, Transform } = require('stream');
const { inspect, stripVTControlCharacters } = require('internal/inspect');
const path = require('path');
const coverageReport = (...args) => require('internal/test_runner/coverage_report')(...args);

class TestsStream extends Readable {
  #buffer = []; #canPush = true;
  constructor() { super({ __proto__: null, objectMode: true, highWaterMark: Number.MAX_SAFE_INTEGER }); }
  _read() { this.#canPush = true; while (this.#buffer.length > 0 && this.#canPush) this.#canPush = this.push(this.#buffer.shift()); }
  #push(event) { if (this.#canPush) this.#canPush = this.push(event); else this.#buffer.push(event); }
  /** Emits an event, and passes it on to who reads the stream. */
  send(type, data) { this.emit(type, data); this.#push({ type, data }); }
  end() { this.#push(null); }
  result(test, details, directive) {
    const { name, nesting, testNumber, testId, loc, tags, parent } = test, { classname } = details;
    this.send(test.passed ? 'test:pass' : 'test:fail', { __proto__: null, name, nesting, testNumber, testId, parentId: parent?.testId, details, tags: [...tags], ...(classname && { classname }), ...loc, ...directive });
  }
  complete({ name, nesting, testNumber, testId, loc, tags, parent }, details, directive) { this.send('test:complete', { __proto__: null, name, nesting, testNumber, testId, parentId: parent?.testId, details, tags: [...tags], ...loc, ...directive }); }
  plan(nesting, loc, count) { this.send('test:plan', { __proto__: null, nesting, count, ...loc }); }
  enqueue({ name, nesting, reportedType, testId, loc, tags, parent }) { this.send('test:enqueue', { __proto__: null, nesting, name, type: reportedType, testId, parentId: parent?.testId, tags: [...tags], ...loc }); }
  dequeue({ name, nesting, reportedType, testId, loc, tags, parent }) { this.send('test:dequeue', { __proto__: null, nesting, name, type: reportedType, testId, parentId: parent?.testId, tags: [...tags], ...loc }); }
  start({ name, nesting, testId, loc, tags, parent }) { this.send('test:start', { __proto__: null, nesting, name, testId, parentId: parent?.testId, tags: [...tags], ...loc }); }
  log({ name, nesting, testId, loc, parent }, message, data) { this.send('test:log', { __proto__: null, name, nesting, testId, parentId: parent?.testId, message, data, ...loc }); }
  diagnostic(nesting, loc, message, level = 'info') { this.send('test:diagnostic', { __proto__: null, nesting, message, level, ...loc }); }
  coverage(nesting, loc, summary) { this.send('test:coverage', { __proto__: null, nesting, summary, ...loc }); }
  summary(nesting, file, success, counts, duration) { this.send('test:summary', { __proto__: null, success, counts, duration_ms: duration, file }); }
  interrupted(tests) { this.send('test:interrupted', { __proto__: null, tests }); }
}

// ---- shared

const colorsOf = (stream) => {
  const on = require('internal/tty').shouldColorize(stream);
  const c = (n) => (on ? `\u001b[${n}m` : '');
  return { on, green: c(32), red: c(31), blue: c(34), yellow: c(33), gray: c(90), white: c(39), clear: on ? '\u001bc' : '', reset: c(0) };
};

// ---- tap

const tapEscape = (s) => {
  let out = '';
  for (const ch of `${s}`) out += ({ '\b': '\\\\b', '\f': '\\\\f', '\t': '\\\\t', '\n': '\\\\n', '\r': '\\\\r', '\v': '\\\\v', '\\': '\\\\', '#': '\\#' })[ch] ?? ch;
  return out;
};
/** inspect(), without custom inspection when that throws. */
const show = (value, options) => { try { return inspect(value, options); } catch { return inspect(value, { ...options, customInspect: false }); } };
const plainText = { __proto__: null, colors: false, breakLength: Infinity };
const unwrapped = new Set(['testCodeFailure', 'hookFailed', 'uncaughtException', 'unhandledRejection']);
const isAssertion = (v) => v && typeof v === 'object' && 'expected' in v && 'actual' in v;
/** A value as YAML under `name`; without a name, its properties at this level. `seen` finds cycles. */
function yaml(indent, name, value, seen) {
  if (value === undefined) return '';
  const start = `${indent}  ${name}:`;
  if (value === null) return `${start} ~\n`;
  if (typeof value !== 'object') {
    const lines = typeof value === 'string' ? value.split(/\n|\r\n/) : [];
    return lines.length < 2 ? `${start} ${show(value, plainText)}\n` : `${start} |-\n${lines.map((l) => `${indent}    ${l}\n`).join('')}`;
  }
  seen.add(value);
  const isError = sys.kindOf(value) === 'Error' || value instanceof Error;
  let out = '', inner = indent;
  if (name !== null) { out = `${start}${sys.kindOf(value) === 'Date' ? ` ${Date.prototype.toISOString.call(value)}` : ''}\n`; inner += '  '; }
  for (const [k, v] of Object.entries(value)) {
    if (isError && (k === 'cause' || k === 'code')) continue;
    out += seen.has(v) ? `${inner}  ${k}: <Circular>\n` : yaml(inner, k, v, seen);
  }
  return isError ? out + yamlError(indent, value, seen) : out;
}
function yamlError(indent, error, seen) {
  const { cause, failureType } = error;
  let { code, message = '<unknown error>', expected, actual, operator, stack, name } = error, assertion = isAssertion(error);
  if (code === 'ERR_TEST_FAILURE' && unwrapped.has(failureType)) {
    // show what the user's code threw
    stack = cause?.stack ?? stack;
    code = cause?.code ?? code;
    name = cause?.name ?? name;
    message = cause?.message ?? message;
    if (isAssertion(cause)) { ({ expected, actual } = cause); operator = cause.operator ?? operator; assertion = true; }
  }
  let out = yaml(indent, 'error', message, seen);
  if (code) out += yaml(indent, 'code', code, seen);
  if (name && name !== 'Error') out += yaml(indent, 'name', name, seen);
  if (assertion) {
    out += yaml(indent, 'expected', expected, new Set(seen)) + yaml(indent, 'actual', actual, new Set(seen));
    if (operator) out += yaml(indent, 'operator', operator, seen);
  }
  if (typeof stack === 'string') {
    const frames = stack.split(/\n|\r\n/).filter((l) => /^ {4}at ./.test(l)).map((l) => `${indent}    ${l.slice(7)}\n`);
    if (frames.length > 0) out += `${indent}  stack: |-\n${frames.join('')}`;
  }
  return out;
}
function tapDetails({ nesting, details: { error, duration_ms: duration, type } }, location) {
  const indent = '    '.repeat(nesting);
  let out = `${indent}  ---\n${yaml(indent, 'duration_ms', duration)}${yaml(indent, 'type', type)}`;
  if (location) out += yaml(indent, 'location', location);
  return `${out}${yaml(indent, null, error, new Set())}${indent}  ...\n`;
}
function tapTest(data, status) {
  let line = `${'    '.repeat(data.nesting)}${status} ${data.testNumber}${data.name ? ` ${tapEscape(`- ${data.name}`)}` : ''}`;
  const directive = (word, v) => { line += ` # ${word}${typeof v === 'string' && v.length > 0 ? ` ${tapEscape(v)}` : ''}`; };
  if (data.skip !== undefined) directive('SKIP', data.skip);
  else if (data.todo !== undefined) directive('TODO', data.todo);
  else if (data.expectFailure !== undefined) directive('EXPECTED FAILURE', data.expectFailure);
  return `${line}\n`;
}
async function* tap(source) {
  yield 'TAP version 13\n';
  for await (const { type, data } of source) {
    switch (type) {
      case 'test:fail': yield tapTest(data, 'not ok'); yield tapDetails(data, data.file && `${data.file}:${data.line}:${data.column}`); break;
      case 'test:pass': yield tapTest(data, 'ok'); yield tapDetails(data); break;
      case 'test:plan': yield `${'    '.repeat(data.nesting)}1..${data.count}\n`; break;
      case 'test:start': yield `${'    '.repeat(data.nesting)}# Subtest: ${tapEscape(data.name)}\n`; break;
      case 'test:stderr': case 'test:stdout': for (const line of data.message.split(/\r?\n/)) if (line !== '') yield `# ${tapEscape(line)}\n`; break;
      case 'test:diagnostic': case 'test:log': yield `${'    '.repeat(data.nesting)}# ${tapEscape(data.message)}\n`; break;
      case 'test:coverage': yield coverageReport('    '.repeat(data.nesting), data.summary, '# ', ''); break;
      case 'test:interrupted': for (const t of data.tests) yield `# ${tapEscape(`Interrupted while running: ${t.name}${t.file ? ` at ${t.file}:${t.line}:${t.column}` : ''}`)}\n`; break;
    }
  }
}

// ---- spec

const symbols = { '__proto__': null, 'test:fail': '\u2716 ', 'test:pass': '\u2714 ', 'test:diagnostic': '\u2139 ', 'arrow:right': '\u25B6 ', 'hyphen:minus': '\uFE63 ', 'warning:alert': '\u26A0 ' };
function formatError(error, indent, colors) {
  if (!error) return '';
  const err = error.code === 'ERR_TEST_FAILURE' ? error.cause : error;
  const text = show(err, { __proto__: null, colors: colors.on, breakLength: Infinity });
  return `\n${indent}  ${text.split(/\r?\n/).join(`\n${indent}  `)}\n`;
}
function formatTest(type, data, colors, prefix = '', indent = '', showError = true) {
  let color = type === 'test:fail' ? colors.red : colors.green, symbol = symbols[type];
  const { skip, todo, expectFailure, details } = data;
  let title = data.name;
  if (details?.duration_ms) title += ` ${colors.gray}(${details.duration_ms}ms)${colors.white}`;
  if (details?.passed_on_attempt !== undefined) title += ` ${colors.gray}(passed on attempt ${details.passed_on_attempt})${colors.white}`;
  const note = (v, word) => ` # ${typeof v === 'string' && v.length > 0 ? v : word}`;
  if (skip !== undefined) { color = colors.gray; symbol = symbols['hyphen:minus']; title += note(skip, 'SKIP'); } else if (todo !== undefined) {
    if (type === 'test:fail') { color = colors.yellow; symbol = symbols['warning:alert']; }
    title += note(todo, 'TODO');
  } else if (expectFailure !== undefined) title += ' # EXPECTED FAILURE';
  return `${prefix}${indent}${color}${symbol}${title}${colors.white}${showError ? formatError(details?.error, indent, colors) : ''}`;
}
class SpecReporter extends Transform {
  #stack = []; #failed = []; #colors = colorsOf(process.stdout); #cwd = process.cwd();
  constructor() { super({ __proto__: null, writableObjectMode: true }); }
  #handle({ type, data }) {
    const colors = this.#colors, indent = '  '.repeat(data?.nesting ?? 0);
    switch (type) {
      case 'test:fail':
        if (data.details?.error?.failureType !== 'subtestsFailed') this.#failed.push(data);
        return this.#test(type, data, indent, colors);
      case 'test:pass': return this.#test(type, data, indent, colors);
      case 'test:start': this.#stack.unshift(data); return undefined;
      case 'test:stderr': case 'test:stdout': return data.message;
      case 'test:diagnostic': case 'test:log': return `${{ warn: colors.yellow, error: colors.red }[data.level] ?? colors.blue}${indent}${symbols['test:diagnostic']}${data.message}${colors.white}\n`;
      case 'test:coverage': return coverageReport(indent, data.summary, symbols['test:diagnostic'], colors.blue);
      case 'test:summary': return data.file === undefined ? this.#failures(colors) : undefined;
      case 'test:watch:restarted': return `\nRestarted at ${new Date().toLocaleString()}\n`;
      case 'test:interrupted': {
        if (data.tests.length === 0) return '';
        const lines = data.tests.map((t) => `${'  '.repeat(t.nesting)}${symbols['warning:alert']}${t.name}${t.file ? ` ${colors.gray}(${path.relative(this.#cwd, t.file)}:${t.line}:${t.column})${colors.white}` : ''}`);
        return `${[`\n${colors.yellow}Interrupted while running:${colors.white}\n`, ...lines].join('\n')}\n`;
      }
      default: return undefined;
    }
  }
  /** One result, after the names of the suites around it that have not been shown. */
  #test(type, data, indent, colors) {
    this.#stack.shift();
    let prefix = '';
    for (const parent of this.#stack.splice(0).reverse()) prefix += `${'  '.repeat(parent.nesting)}${symbols['arrow:right']}${parent.name}\n`;
    return `${formatTest(type, data, colors, prefix, indent, false)}\n`;
  }
  #failures(colors) {
    if (this.#failed.length === 0) return '';
    const out = [`\n${colors.red}${symbols['test:fail']}failing tests:${colors.white}\n`];
    for (const t of this.#failed.splice(0)) {
      if (t.file) out.push(`test at ${path.relative(this.#cwd, t.file)}:${t.line}:${t.column}`);
      out.push(formatTest('test:fail', t, colors));
    }
    return out.join('\n');
  }
  _transform(event, encoding, callback) { callback(null, this.#handle(event)); }
  _flush(callback) { callback(null, this.#failures(this.#colors)); }
}

// ---- dot, junit, lcov

async function* dot(source) {
  const colors = colorsOf(process.stdout), width = () => Math.max(process.stdout.columns ?? 20, 20);
  const failed = [], errors = [];
  let count = 0, columns = width(), coverage;
  for await (const { type, data } of source) {
    if (type === 'test:pass') yield `${colors.green}.${colors.reset}`;
    if (type === 'test:fail') { yield `${colors.red}X${colors.reset}`; failed.push(data); }
    if ((type === 'test:fail' || type === 'test:pass') && ++count === columns) { yield '\n'; columns = width(); count = 0; }
    if (type === 'test:diagnostic' && data.level === 'error') errors.push(data);
    if (type === 'test:coverage') coverage = data;
  }
  yield '\n';
  for (const { message } of errors) yield `${colors.red}${symbols['test:diagnostic']}${message}${colors.white}\n`;
  if (errors.length > 0 && coverage) yield coverageReport('', coverage.summary, symbols['test:diagnostic'], colors.blue);
  if (failed.length > 0) {
    yield `\n${colors.red}Failed tests:${colors.white}\n\n`;
    for (const t of failed) yield formatTest('test:fail', t, colors);
  }
}

// What XML 1.0 has no way to write, not even as a reference, is replaced.
const invalid = /[^\t\n\r\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu;
const xmlClean = (s) => stripVTControlCharacters(`${s}`).replace(invalid, '\uFFFD');
const xmlText = (s) => xmlClean(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const xmlAttr = (s) => xmlText(s).replace(/\n/g, '&#10;').replace(/"/g, '&quot;');
function toXML(tree) {
  if (typeof tree === 'string') return `${xmlText(tree)}\n`;
  const { tag, attrs, nesting, children, comment } = tree, indent = '\t'.repeat(nesting + 1);
  if (comment !== undefined) return `${indent}<!-- ${xmlClean(comment).replace(/--/g, '&#45;&#45;')} -->\n`;
  const at = Object.entries(attrs).map(([k, v]) => `${k}="${xmlAttr(v ?? '')}"`).join(' ');
  if (!children?.length) return `${indent}<${tag} ${at}/>\n`;
  return `${indent}<${tag} ${at}>\n${children.map(toXML).join('')}${indent}</${tag}>\n`;
}
async function* junit(source) {
  yield '<?xml version="1.0" encoding="utf-8"?>\n';
  yield '<testsuites>\n';
  const hostname = require('os').hostname(), roots = [];
  let current = null;
  const child = (nesting, tag, attrs, children) => ({ __proto__: null, nesting, tag, attrs: { __proto__: null, ...attrs }, children });
  const has = (node, tag, count) => node.children?.some((c) => c.tag === tag) || node.attrs?.[count];
  const asSuite = (node, tests) => {
    node.tag = 'testsuite';
    Object.assign(node.attrs, { disabled: 0, errors: 0, tests, failures: node.children.filter((c) => has(c, 'failure', 'failures')).length, skipped: node.children.filter((c) => has(c, 'skipped', 'skipped')).length });
  };
  const testsIn = (node) => node.children.filter((c) => c.comment === undefined).length;
  /** Closes what is open at `nesting` or deeper: its result was lost, such as when a process died. */
  const closeUnfinished = (nesting) => {
    for (; current !== null && current.nesting >= nesting; current = current.parent) {
      const tests = testsIn(current);
      if (tests > 0) { asSuite(current, tests); current.attrs.hostname = hostname; continue; }
      const message = 'test did not report a result';
      current.tag = 'testcase';
      Object.assign(current.attrs, { classname: 'test', failure: message });
      current.children.push(child(current.nesting + 1, 'failure', { type: 'incomplete', message }));
    }
  };
  const open = ({ name, nesting }) => {
    closeUnfinished(nesting);
    const parent = current;
    current = { ...child(nesting, undefined, { name }, []), __proto__: null, parent };
    (parent === null ? roots : parent.children).push(current);
  };
  for await (const { type, data } of source) {
    switch (type) {
      case 'test:start': open(data); break;
      case 'test:pass': case 'test:fail': {
        const { nesting, details: { duration_ms: ms, error } } = data;
        closeUnfinished(nesting + 1);
        if (current === null || current.attrs.name !== data.name || current.nesting !== nesting) open(data);
        const t = current;
        current = t.parent;
        t.attrs.time = (ms / 1000).toFixed(6);
        const tests = testsIn(t);
        if (tests > 0) {
          asSuite(t, tests);
          t.attrs.timestamp = new Date(Date.now() - ms).toISOString(); // it is told of its start only with its first result
          t.attrs.hostname = hostname;
          break;
        }
        t.tag = 'testcase';
        t.attrs.classname = data.classname ?? 'test';
        if (data.file) t.attrs.file = data.file;
        if (data.skip) t.children.push(child(nesting + 1, 'skipped', { type: 'skipped', message: data.skip }));
        if (data.todo) t.children.push(child(nesting + 1, 'skipped', { type: 'todo', message: data.todo }));
        if (type === 'test:fail') t.children.push(child(nesting + 1, 'failure', { type: error?.failureType || error?.code, message: error?.message.trim() ?? '' }, [show(error, { __proto__: null, colors: false, breakLength: Infinity })]));
        break;
      }
      case 'test:diagnostic': case 'test:log': (current?.children ?? roots).push({ __proto__: null, nesting: data.nesting, comment: data.message }); break;
    }
  }
  closeUnfinished(0);
  for (const s of roots) yield toXML(s);
  yield '</testsuites>\n';
}
/** https://ltp.sourceforge.net/coverage/lcov/geninfo.1.php */
class LcovReporter extends Transform {
  constructor(options) { super({ ...options, writableObjectMode: true, __proto__: null }); }
  _transform({ type, data }, encoding, callback) {
    if (type !== 'test:coverage') { callback(null); return; }
    let out = 'TN:\n';
    try {
      for (const f of data.summary.files) {
        const names = f.functions.map((fn, i) => fn.name || `anonymous_${i}`);
        out += `SF:${path.relative(data.summary.workingDirectory, f.path)}\n`;
        f.functions.forEach((fn, i) => { out += `FN:${fn.line},${names[i]}\n`; });
        f.functions.forEach((fn, i) => { out += `FNDA:${fn.count},${names[i]}\n`; });
        out += `FNF:${f.totalFunctionCount}\nFNH:${f.coveredFunctionCount}\n`;
        f.branches.forEach((b, i) => { out += `BRDA:${b.line},${i},0,${b.count}\n`; });
        out += `BRF:${f.totalBranchCount}\nBRH:${f.coveredBranchCount}\n`;
        for (const l of f.lines.toSorted((a, b) => a.line - b.line)) out += `DA:${l.line},${l.count}\n`;
        out += `LH:${f.coveredLineCount}\nLF:${f.totalLineCount}\nend_of_record\n`;
      }
    } catch (error) { callback(error); return; }
    callback(null, out);
  }
}

/** Sends the events of a root test to the reporters of a configuration. Runs in the scope of reporters. */
async function connect(stream, { reporters, destinations }) {
  const { compose } = require('stream');
  const builtin = { __proto__: null, spec: () => new SpecReporter(), tap: () => tap, dot: () => dot, junit: () => junit, lcov: () => new LcovReporter(), 'v8-serializer': () => require('internal/test_runner/reporter/v8-serializer') };
  const connected = await Promise.all(reporters.map(async (name, i) => {
    const to = destinations[i];
    const destination = to === 'stdout' ? process.stdout : to === 'stderr' ? process.stderr : require('fs').createWriteStream(to, { __proto__: null, flush: true });
    let reporter;
    if (name in builtin && (name !== 'v8-serializer' || process.env.NODE_TEST_CONTEXT === 'child-v8')) reporter = builtin[name]();
    else {
      // one of the user: a path, URL or package name
      let base = 'file:///';
      try { base = require('internal/url').pathToFileURL(`${process.cwd()}/`).href; } catch { /* the directory is gone */ }
      reporter = await require('internal/modules/esm/loader').importNamespace(name, base);
      if (reporter?.default) reporter = reporter.default;
      if (reporter?.prototype && Object.getOwnPropertyDescriptor(reporter.prototype, 'constructor')) reporter = new reporter();
      if (!reporter) throw new (require('internal/errors').codes.ERR_INVALID_ARG_VALUE)('Reporter', name, 'is not a valid reporter');
    }
    return { reporter, destination };
  }));
  for (const { reporter, destination } of connected) compose(stream, reporter).pipe(destination);
  require('internal/test_runner/utils').reporterScope.reporters = connected;
}

module.exports = { TestsStream, SpecReporter, LcovReporter, tap, dot, junit, connect, colorsOf };
