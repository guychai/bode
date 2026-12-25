'use strict';
// The stream of test events and the built-in reporters: spec, tap, dot, junit, lcov.
const { Readable, Transform } = require('stream');
const { inspect } = require('internal/inspect');
const path = require('path');

class TestsStream extends Readable {
  #buffer = []; #canPush = true;
  constructor() { super({ __proto__: null, objectMode: true, highWaterMark: Number.MAX_SAFE_INTEGER }); }
  _read() { this.#canPush = true; while (this.#buffer.length > 0 && this.#canPush) this.#canPush = this.push(this.#buffer.shift()); }
  send(type, data) {
    this.emit(type, data);
    if (!this.#canPush || this.#buffer.length > 0) this.#buffer.push({ type, data });
    else this.#canPush = this.push({ __proto__: null, type, data });
  }
  end() { if (this.#buffer.length > 0) { this.#buffer.push(null); } else this.push(null); }
  #at(loc) { return loc ? { line: loc.line, column: loc.column, file: loc.file } : {}; }
  #tags(tags) { return tags?.length > 0 ? { tags: [...tags] } : { tags: [] }; }
  fail(nesting, loc, testNumber, name, details, directive, tags) { this.send('test:fail', { __proto__: null, name, nesting, testNumber, details, ...this.#at(loc), ...directive, ...this.#tags(tags) }); }
  ok(nesting, loc, testNumber, name, details, directive, tags) { this.send('test:pass', { __proto__: null, name, nesting, testNumber, details, ...this.#at(loc), ...directive, ...this.#tags(tags) }); }
  complete(nesting, loc, testNumber, name, details, directive, tags) { this.send('test:complete', { __proto__: null, name, nesting, testNumber, details, ...this.#at(loc), ...directive, ...this.#tags(tags) }); }
  plan(nesting, loc, count) { this.send('test:plan', { __proto__: null, nesting, count, ...this.#at(loc) }); }
  enqueue(nesting, loc, name, type, filtered, tags) { if (!filtered) this.send('test:enqueue', { __proto__: null, nesting, name, type, ...this.#at(loc), ...this.#tags(tags) }); }
  dequeue(nesting, loc, name, type, filtered, tags) { if (!filtered) this.send('test:dequeue', { __proto__: null, nesting, name, type, ...this.#at(loc), ...this.#tags(tags) }); }
  start(nesting, loc, name, tags) { this.send('test:start', { __proto__: null, nesting, name, ...this.#at(loc), ...this.#tags(tags) }); }
  diagnostic(nesting, loc, message, level = 'info') { this.send('test:diagnostic', { __proto__: null, nesting, message, level, ...this.#at(loc) }); }
  log(nesting, loc, message) { this.send('test:log', { __proto__: null, nesting, message, ...this.#at(loc) }); }
  summary(nesting, file, success, counts, duration) { this.send('test:summary', { __proto__: null, success, counts, duration_ms: duration, file }); }
  stdout(loc, message) { this.send('test:stdout', { __proto__: null, message, ...this.#at(loc) }); }
  stderr(loc, message) { this.send('test:stderr', { __proto__: null, message, ...this.#at(loc) }); }
}

// ---- shared

const cwd = (() => { let c; return () => (c ??= process.cwd()); })();
/** Stack lines of an error without the frames of the runner itself. */
const isTestError = (err) => err?.code === 'ERR_TEST_FAILURE';
const colorsOf = (stream) => {
  const on = require('internal/tty').shouldColorize?.(stream) ?? false;
  const c = (n) => (on ? `\u001b[${n}m` : '');
  return { on, green: c(32), red: c(31), blue: c(34), yellow: c(33), gray: c(90), white: c(39), bold: c(1), clear: c(39), reset: c(0) };
};

// ---- tap

const tapEscape = (s) => {
  let out = '';
  for (const ch of `${s}`) out += ({ '\b': '\\\\b', '\f': '\\\\f', '\t': '\\\\t', '\n': '\\\\n', '\r': '\\\\r', '\v': '\\\\v', '\\': '\\\\', '#': '\\#' })[ch] ?? ch;
  return out;
};
/** inspect(), without custom inspection when that throws. */
const show = (value, options) => { try { return inspect(value, options); } catch { return inspect(value, { ...options, customInspect: false }); } };
const yamlLine = (indent, name, value) => {
  if (typeof value !== 'string') return `${indent}  ${name}: ${show(value, { breakLength: Infinity })}\n`;
  if (!value.includes('\n')) return `${indent}  ${name}: ${inspect(value)}\n`;
  return `${indent}  ${name}: |-\n${value.split('\n').map((l) => `${indent}    ${l}\n`).join('')}`;
};
function yamlValue(indent, name, value, seen = new Set()) {
  if (value === undefined) return '';
  if (value === null) return `${indent}  ${name}: ~\n`;
  if (typeof value === 'string' || typeof value !== 'object') return yamlLine(indent, name, value);
  seen.add(value);
  let out = `${indent}  ${name}:${value instanceof Date ? ` ${value.toISOString()}` : ''}\n`;
  for (const [k, v] of Object.entries(value)) out += seen.has(v) ? `${indent}    ${k}: <Circular>\n` : yamlValue(`${indent}  `, k, v, seen);
  return out;
}
function yamlError(indent, error) {
  let out = '', { cause, code, failureType, message, expected, actual, operator, stack, name } = error;
  let show = typeof message === 'string' ? message : show(message);
  const unwrap = isTestError(error) && cause !== undefined && (failureType === 'testCodeFailure' || failureType === 'hookFailed' || failureType === 'uncaughtException' || failureType === 'unhandledRejection');
  if (unwrap) {
    if (typeof cause === 'object' && cause !== null && typeof cause.message === 'string') {
      ({ stack } = cause);
      show = cause.message || show;
      if (cause.code !== undefined) code = cause.code;
      name = cause.name;
      if (cause.code === 'ERR_ASSERTION') ({ expected, actual, operator } = cause);
    } else stack = cause?.stack;
  }
  if (failureType) out += yamlLine(indent, 'failureType', failureType);
  out += yamlValue(indent, 'error', show);
  if (code) out += yamlLine(indent, 'code', code);
  if (name && name !== 'Error') out += yamlLine(indent, 'name', name);
  if (code === 'ERR_ASSERTION') { out += yamlValue(indent, 'expected', expected) + yamlValue(indent, 'actual', actual); if (operator) out += yamlLine(indent, 'operator', operator); }
  if (typeof stack === 'string') {
    const frames = [];
    for (const l of stack.split('\n')) { const m = /^\s+at\s+(.*)$/.exec(l); if (m) frames.push(m[1]); }
    if (frames.length > 0) out += `${indent}  stack: |-\n${frames.map((f) => `${indent}    ${f}\n`).join('')}`;
  }
  return out;
}
function tapDetails(nesting, data, location) {
  const indent = '    '.repeat(nesting), { error, duration_ms: duration, type } = data.details;
  let out = `${indent}  ---\n${yamlLine(indent, 'duration_ms', duration)}`;
  if (type) out += yamlLine(indent, 'type', type);
  if (location && error) out += yamlLine(indent, 'location', location);
  if (error !== null && error !== undefined) out += typeof error === 'object' ? yamlError(indent, error) : yamlValue(indent, 'error', error);
  return `${out}${indent}  ...\n`;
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
    const location = data.file ? `${data.file}:${data.line}:${data.column}` : null;
    switch (type) {
      case 'test:fail': yield tapTest(data, 'not ok'); yield tapDetails(data.nesting, data, location); break;
      case 'test:pass': yield tapTest(data, 'ok'); yield tapDetails(data.nesting, data, null); break;
      case 'test:plan': yield `${'    '.repeat(data.nesting)}1..${data.count}\n`; break;
      case 'test:start': yield `${'    '.repeat(data.nesting)}# Subtest: ${tapEscape(data.name)}\n`; break;
      case 'test:stderr': case 'test:stdout': yield* data.message.split(/\r?\n/).filter((l, i, a) => i < a.length - 1 || l !== '').map((l) => `# ${tapEscape(l)}\n`); break;
      case 'test:diagnostic': yield `${'    '.repeat(data.nesting)}# ${tapEscape(data.message)}\n`; break;
      case 'test:log': yield `${'    '.repeat(data.nesting)}# ${tapEscape(typeof data.message === 'string' ? data.message : inspect(data.message))}\n`; break;
    }
  }
}

// ---- spec

const symbols = { '__proto__': null, 'test:fail': '\u2716 ', 'test:pass': '\u2714 ', 'test:diagnostic': '\u2139 ', 'arrow:right': '\u25B6 ', 'hyphen:minus': '\uFE63 ', 'warning:alert': '\u26A0 ' };
function formatError(error, indent, colors) {
  if (!error) return '';
  const err = isTestError(error) && error.cause !== undefined && error.cause !== null ? error.cause : error;
  const text = show(err, { __proto__: null, colors: colors.on, breakLength: Infinity });
  return `\n${indent}  ${text.split(/\r?\n/).join(`\n${indent}  `)}\n`;
}
function formatTest(type, data, colors, prefix = '', indent = '', hasChildren = false, showError = true) {
  let color = type === 'test:fail' ? colors.red : colors.green, symbol = symbols[type];
  const { skip, todo, expectFailure } = data, ms = data.details?.duration_ms;
  const duration = ms ? ` ${colors.gray}(${ms}ms)${colors.clear}` : '';
  let title = `${data.name}${duration}`;
  const note = (v, word) => ` # ${typeof v === 'string' && v.length > 0 ? v : word}`;
  if (skip !== undefined) { color = colors.gray; symbol = symbols['hyphen:minus']; title += note(skip, 'SKIP'); } else if (todo !== undefined) { if (type === 'test:fail') { color = colors.yellow; symbol = symbols['warning:alert']; } title += note(todo, 'TODO'); } else if (expectFailure !== undefined) title += note(expectFailure, 'EXPECTED FAILURE');
  void hasChildren;
  const error = showError && data.details?.error ? formatError(data.details.error, indent, colors) : '';
  return `${prefix}${indent}${color}${symbol}${title}${colors.clear}${error}`;
}
class SpecReporter extends Transform {
  #stack = []; #reported = []; #failed = []; #colors;
  constructor() { super({ __proto__: null, writableObjectMode: true }); }
  #handle({ type, data }) {
    const colors = (this.#colors ??= colorsOf(process.stdout));
    const indent = '  '.repeat(data.nesting ?? 0);
    switch (type) {
      case 'test:fail':
        if (data.details?.error?.failureType !== 'subtestsFailed') this.#failed.push(data);
        return this.#test(type, data, indent, colors);
      case 'test:pass': return this.#test(type, data, indent, colors);
      case 'test:start': this.#stack.unshift({ data, type }); return '';
      case 'test:stderr': case 'test:stdout': return data.message;
      case 'test:diagnostic': { const c = { warn: colors.yellow, error: colors.red }[data.level] ?? colors.blue; return `${c}${indent}${symbols[type]}${data.message}${colors.clear}\n`; }
      case 'test:log': return `${colors.blue}${indent}${symbols['test:diagnostic']}${typeof data.message === 'string' ? data.message : inspect(data.message)}${colors.clear}\n`;
      case 'test:summary': return data.file === undefined ? this.#failures(colors) : '';
      default: return '';
    }
  }
  #test(type, data, indent, colors) {
    this.#stack.shift();
    let prefix = '';
    while (this.#stack.length) {
      const parent = this.#stack.pop();
      this.#reported.unshift(parent.data);
      prefix += `${'  '.repeat(parent.data.nesting)}${symbols['arrow:right']}${parent.data.name}\n`;
    }
    if (this.#reported[0]?.nesting === data.nesting && this.#reported[0]?.name === data.name) this.#reported.shift();
    return `${formatTest(type, data, colors, prefix, indent, false, false)}\n`;
  }
  #failures(colors) {
    if (this.#failed.length === 0) return '';
    const out = [`\n${colors.red}${symbols['test:fail']}failing tests:${colors.white}\n`];
    for (const t of this.#failed) {
      const text = formatTest('test:fail', t, colors);
      out.push(t.file ? `test at ${path.relative(cwd(), t.file)}:${t.line}:${t.column}\n${text}` : text);
    }
    this.#failed = [];
    return out.join('\n');
  }
  _transform(event, encoding, callback) { callback(null, this.#handle(event)); }
  _flush(callback) { callback(null, this.#failures(this.#colors ??= colorsOf(process.stdout))); }
}

// ---- dot, junit, lcov

async function* dot(source) {
  const colors = colorsOf(process.stdout);
  let count = 0;
  const columns = () => Math.max(process.stdout.columns ?? 20, 20);
  let width = columns();
  const failed = [];
  for await (const { type, data } of source) {
    if (type === 'test:pass') yield `${colors.green}.${colors.reset}`;
    if (type === 'test:fail') { yield `${colors.red}X${colors.reset}`; failed.push(data); }
    if ((type === 'test:fail' || type === 'test:pass') && ++count === width) { yield '\n'; width = columns(); count = 0; }
  }
  yield '\n';
  if (failed.length > 0) {
    yield `\n${colors.red}Failed tests:${colors.white}\n\n`;
    for (const t of failed) yield formatTest('test:fail', t, colors).replace(/\n?$/, '\n');
  }
}

const xmlText = (s) => `${s}`.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const xmlAttr = (s) => xmlText(`${s}`.replace(/[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '')).replace(/"/g, '&quot;').replace(/\n/g, '&#10;').replace(/\r/g, '&#13;').replace(/\t/g, '&#9;');
function toXML(tree) {
  if (typeof tree === 'string') return `${xmlText(tree)}\n`;
  const { tag, attrs, nesting, children, comment } = tree, indent = '\t'.repeat(nesting + 1);
  if (comment !== undefined) return `${indent}<!-- ${comment.replace(/--/g, '&#45;&#45;')} -->\n`;
  const at = Object.entries(attrs).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}="${xmlAttr(v)}"`).join(' ');
  if (!children?.length) return `${indent}<${tag} ${at}/>\n`;
  return `${indent}<${tag} ${at}>\n${children.map(toXML).join('')}${indent}</${tag}>\n`;
}
async function* junit(source) {
  yield '<?xml version="1.0" encoding="utf-8"?>\n<testsuites>\n';
  let current = null;
  const roots = [];
  const startTest = (event) => {
    const { data } = event, original = current;
    current = { __proto__: null, attrs: { __proto__: null, name: data.name }, nesting: data.nesting, parent: current, children: [] };
    if (original?.children) original.children.push(current);
    if (!current.parent) roots.push(current);
  };
  for await (const event of source) {
    const { type, data } = event;
    switch (type) {
      case 'test:start': startTest(event); break;
      case 'test:pass': case 'test:fail': {
        if (!current) startTest({ data: { name: 'root', nesting: 0 } });
        if (current.attrs.name !== data.name || current.nesting !== data.nesting) startTest(event);
        const t = current;
        if (t.nesting === data.nesting) current = t.parent;
        t.attrs.time = (data.details.duration_ms / 1000).toFixed(6);
        const kids = t.children.filter((c) => c.comment === undefined);
        if (kids.length > 0) {
          t.tag = 'testsuite';
          t.attrs.disabled = 0;
          t.attrs.errors = 0;
          t.attrs.tests = kids.length;
          t.attrs.failures = kids.filter((c) => c.failed || c.attrs.failures > 0).length;
          t.attrs.skipped = kids.filter((c) => c.skipped).length;
          t.attrs.timestamp = new Date(Date.now() - data.details.duration_ms).toISOString();
          t.attrs.hostname = require('os').hostname();
        } else {
          t.tag = 'testcase';
          const names = [];
          for (let p = t.parent; p; p = p.parent) names.unshift(p.attrs.name);
          t.attrs.classname = names.length > 0 ? names.join('.') : data.details.type ?? 'test';
          if (data.file) t.attrs.file = data.file;
          if (data.skip !== undefined || data.todo !== undefined) {
            if (data.skip !== undefined) t.skipped = true;
            t.children.push({ __proto__: null, nesting: data.nesting + 1, tag: 'skipped', attrs: { __proto__: null, type: data.skip !== undefined ? 'skipped' : 'todo', message: data.skip ?? data.todo } });
          }
          if (type === 'test:fail') {
            const error = data.details?.error;
            t.failed = true;
            t.children.push({ __proto__: null, nesting: data.nesting + 1, tag: 'failure', attrs: { __proto__: null, type: error?.failureType || error?.code, message: error?.message?.trim() ?? '' }, children: [show(error, { __proto__: null, colors: false, breakLength: Infinity })] });
            t.attrs.failure = undefined;
          }
        }
        break;
      }
      case 'test:diagnostic': (current?.children ?? roots).push({ __proto__: null, nesting: data.nesting, comment: data.message }); break;
    }
  }
  for (const s of roots) yield toXML(s);
  yield '</testsuites>\n';
}
class LcovReporter extends Transform {
  constructor(options) { super({ __proto__: null, ...options, writableObjectMode: true }); }
  _transform(event, encoding, callback) {
    if (event.type !== 'test:coverage') { callback(null); return; }
    let out = '';
    for (const f of event.data.summary.files) out += `TN:\nSF:${path.relative(event.data.summary.workingDirectory, f.path)}\nend_of_record\n`;
    callback(null, out);
  }
}
const builtin = { __proto__: null, spec: () => new SpecReporter(), tap: () => tap, dot: () => dot, junit: () => junit, lcov: () => new LcovReporter() };

/** Sends the events of a root test to the reporters named on the command line. */
function attachReporters(root) {
  const { getOption } = require('internal/options');
  const { compose, finished } = require('stream');
  const { codes: { ERR_INVALID_ARG_VALUE } } = require('internal/errors');
  if (process.env.NODE_TEST_CONTEXT === 'child-v8') { require('internal/test_runner/runner').reportToParent(root.reporter); return; }
  root.reporter.on('test:summary', (data) => { if (!data.success) process.exitCode = 1; });
  const names = getOption('--test-reporter') ?? [], destinations = getOption('--test-reporter-destination') ?? [];
  if (names.length === 0 && destinations.length === 0) names.push('spec');
  if (names.length === 1 && destinations.length === 0) destinations.push('stdout');
  if (names.length !== destinations.length) throw new ERR_INVALID_ARG_VALUE('--test-reporter', names, 'must match the number of specified \'--test-reporter-destination\'');
  const connect = (reporter, i) => {
    const d = destinations[i];
    const destination = d === 'stdout' ? process.stdout : d === 'stderr' ? process.stderr : require('fs').createWriteStream(d);
    const out = compose(root.reporter, reporter);
    out.pipe(destination, { end: destination !== process.stdout && destination !== process.stderr });
    finished(out, () => {});
  };
  names.forEach((name, i) => {
    // After the script itself, as in Node: tests start before the reporter's output begins to flow.
    if (name in builtin) { queueMicrotask(() => { connect(builtin[name](), i); }); return; }
    // a reporter of the user: a path, URL or package name
    const { pathToFileURL } = require('internal/url');
    const base = pathToFileURL(`${process.cwd()}/`).href;
    const queue = new TestsStream();
    void queue;
    root.reporter.pause();
    require('internal/esm').importNamespace(name, base).then((ns) => {
      let r = ns.default;
      if (r?.prototype && Object.getOwnPropertyDescriptor(r.prototype, 'constructor')) r = new r();
      if (!r) throw new (require('internal/errors').codes.ERR_INVALID_ARG_TYPE)('Reporter', ['function', 'stream.Transform'], r);
      connect(r, i);
    }).catch((err) => require('internal/task_queues').triggerUncaughtException(err, true));
  });
}

module.exports = { TestsStream, SpecReporter, LcovReporter, tap, dot, junit, attachReporters, formatTest };
