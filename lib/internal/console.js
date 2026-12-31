'use strict';
const { codes: { ERR_CONSOLE_WRITABLE_STREAM, ERR_INCOMPATIBLE_OPTION_PAIR, ERR_INVALID_ARG_VALUE } } = require('internal/errors');
const { tracing, trace, kAsyncBegin, kAsyncEnd, kTraceCount, kTraceInstant } = require('internal/trace_events');
const kTraceCategory = 'node,node.console';
const { validateArray, validateInteger, validateObject, validateOneOf } = require('internal/validators');
const { inspect, formatWithOptions, getStringWidth } = require('internal/inspect');
const { quickStream } = require('internal/stdio');

const kStdout = Symbol('stdout'), kStderr = Symbol('stderr');
const kState = Symbol('kState');
const kGroupIndent = 'groupIndentation';
const optionsMap = new WeakMap();
/** While an inspector is there, `report(method, arguments, function)` hears of calls to the global console. */
const inspector = { report: undefined };

function Console(options, ...more) {
  if (!new.target) return Reflect.construct(Console, arguments);
  if (!options || typeof options.write === 'function') options = { stdout: options, stderr: more[0], ignoreErrors: more[1] };
  const { stdout, stderr: err = stdout, ignoreErrors: ignore = true, colorMode = 'auto', inspectOptions, groupIndentation } = options;
  if (!stdout || typeof stdout.write !== 'function') throw new ERR_CONSOLE_WRITABLE_STREAM('stdout');
  if (!err || typeof err.write !== 'function') throw new ERR_CONSOLE_WRITABLE_STREAM('stderr');
  validateOneOf(colorMode, 'colorMode', ['auto', true, false]);
  if (groupIndentation !== undefined) validateInteger(groupIndentation, 'groupIndentation', 0, 1000);
  if (inspectOptions !== undefined) {
    validateObject(inspectOptions, 'options.inspectOptions');
    const each = inspectOptions instanceof Map ? [...inspectOptions.values()] : [inspectOptions];
    for (const o of each) if (o.colors !== undefined && options.colorMode !== undefined) throw new ERR_INCOMPATIBLE_OPTION_PAIR('options.inspectOptions.color', 'colorMode');
    optionsMap.set(this, inspectOptions);
  }
  for (const key of Reflect.ownKeys(Console.prototype)) {
    if (key === 'constructor' || typeof Console.prototype[key] !== 'function') continue;
    const fn = this[key].bind(this);
    Object.defineProperty(fn, 'name', { value: key });
    this[key] = fn;
  }
  hide(this, '_stdout', { value: stdout, writable: true });
  hide(this, '_stderr', { value: err, writable: true });
  init(this, ignore, colorMode, groupIndentation);
}
/** A Map that goes on working when a program changes Map.prototype. */
class SafeMap extends Map {}
for (const [from, to] of [[Map.prototype, SafeMap.prototype], [Map, SafeMap]]) {
  // (what is defined as it stays costs less than what is frozen afterwards)
  for (const key of Reflect.ownKeys(from)) {
    if (/^getOrInsert/.test(String(key))) continue;
    const d = Object.getOwnPropertyDescriptor(Object.hasOwn(to, key) ? to : from, key);
    if (d.writable) d.writable = false;
    d.configurable = false;
    Object.defineProperty(to, key, d);
  }
  if (from === Map.prototype) Object.setPrototypeOf(to, null);
  Object.preventExtensions(to);
}
const hide = (c, k, d) => Object.defineProperty(c, k, { __proto__: null, enumerable: false, configurable: true, ...d });
function init(c, ignoreErrors, colorMode, groupIndentation = 2) {
  // an error reported after a write is emitted when the listener of that write is gone, so it gets one of its own; the same
  // function each time lets writes that end in the same turn share a tick
  const errorHandler = (which) => (err) => {
    const target = which === 0 ? c._stdout : c._stderr;
    if (err != null && !target._writableState?.errorEmitted && target.listenerCount?.('error') === 0) target.once('error', noop);
  };
  hide(c, '_stdoutErrorHandler', { value: errorHandler(0), writable: true });
  hide(c, '_stderrErrorHandler', { value: errorHandler(1), writable: true });
  hide(c, '_ignoreErrors', { value: Boolean(ignoreErrors), writable: true });
  hide(c, '_times', { value: new SafeMap(), writable: true });
  const state = { counts: new SafeMap(), indent: '', colorMode, width: groupIndentation };
  hide(c, kState, { value: () => state, writable: true }); // out of reach of --frozen-intrinsics
  Object.defineProperty(c, Symbol.toStringTag, { __proto__: null, writable: false, enumerable: false, configurable: true, value: 'console' });
}
Object.defineProperty(Console, Symbol.hasInstance, { __proto__: null, value: { [Symbol.hasInstance](instance) { return instance?.[kState] !== undefined && typeof instance === 'object'; } }[Symbol.hasInstance] });
void kStdout; void kStderr; void kGroupIndent;

const noop = () => {};
function streamOf(c, which) {
  const { quick } = c[kState]();
  return (quick === undefined ? undefined : quick(which)) ?? (which === 0 ? c._stdout : c._stderr);
}
function writeTo(c, which, string, stream = streamOf(c, which)) {
  const state = c[kState]();
  if (state.indent.length !== 0) {
    if (string.includes('\n')) string = string.replace(/\n/g, `\n${state.indent}`);
    string = state.indent + string;
  }
  string += '\n';
  if (!c._ignoreErrors) { stream.write(string); return; }
  // errors from a console write are dropped, sync or async
  if (stream.listenerCount?.('error') > 0) {
    if (stream.write(string) || stream.stands !== true) return;
    stream = streamOf(c, which);
  }
  try {
    stream.once?.('error', noop);
    stream.write(string, which === 0 ? c._stdoutErrorHandler : c._stderrErrorHandler);
  } catch (e) {
    if (e instanceof RangeError && /call stack/.test(e.message)) throw e;
  } finally { stream.removeListener?.('error', noop); }
}
function inspectOptionsFor(c, stream) {
  const { colorMode } = c[kState]();
  let color = colorMode;
  if (color === 'auto') color = require('internal/tty').shouldColorize(stream);
  const o = optionsMap.get(c);
  if (o) {
    const own = o instanceof Map ? o.get(stream) : o;
    if (own) return own.colors === undefined ? { ...own, colors: color } : own;
  }
  return color ? { colors: true, customInspect: true } : {};
}
const fmt = (c, which, args) => formatWithOptions(inspectOptionsFor(c, streamOf(c, which)), ...args);
function print(c, which, args) {
  const stream = streamOf(c, which);
  const text = formatWithOptions(inspectOptionsFor(c, stream), ...args);
  // printing an object may call functions of the program, which may put another stream there
  for (let i = 0; i < args.length; i++) if (typeof args[i] === 'object' || typeof args[i] === 'function') return writeTo(c, which, text);
  writeTo(c, which, text, stream);
}

function formatTime(ms) {
  let hours = 0, minutes = 0, seconds = 0;
  if (ms >= 1000) {
    if (ms >= 60000) { if (ms >= 3600000) { hours = Math.floor(ms / 3600000); ms %= 3600000; } minutes = Math.floor(ms / 60000); ms %= 60000; }
    seconds = ms / 1000;
  }
  const pad = (v) => `${v}`.padStart(2, '0');
  if (hours !== 0 || minutes !== 0) {
    const [s, f] = seconds.toFixed(3).split('.');
    const res = hours !== 0 ? `${hours}:${pad(minutes)}` : minutes;
    return `${res}:${pad(s)}.${f} (${hours !== 0 ? 'h:m' : ''}m:ss.mmm)`;
  }
  if (seconds !== 0) return `${seconds.toFixed(3)}s`;
  return `${Number(ms.toFixed(3))}ms`;
}
function timeLog(c, name, label, data) {
  label = `${label}`;
  const start = c._times.get(label);
  if (start === undefined) { process.emitWarning(`No such label '${label}' for console.${name}()`); return false; }
  const [seconds, nanoseconds] = process.hrtime(start), formatted = formatTime(seconds * 1000 + nanoseconds / 1e6);
  if (tracing.on) trace(name === 'timeEnd' ? kAsyncEnd : kTraceInstant, kTraceCategory, `time::${label}`, 0);
  if (data === undefined) c.log('%s: %s', label, formatted); else c.log('%s: %s', label, formatted, ...data);
  return true;
}

const methods = {
  dir(object, options) { writeTo(this, 0, inspect(object, { customInspect: false, ...inspectOptionsFor(this, streamOf(this, 0)), ...options })); },
  time(label = 'default') {
    label = `${label}`;
    if (this._times.has(label)) { process.emitWarning(`Label '${label}' already exists for console.time()`); return; }
    this._times.set(label, process.hrtime());
    if (tracing.on) trace(kAsyncBegin, kTraceCategory, `time::${label}`, 0);
  },
  timeEnd(label = 'default') { if (timeLog(this, 'timeEnd', label)) this._times.delete(`${label}`); },
  timeLog(label = 'default', ...data) { timeLog(this, 'timeLog', label, data); },
  trace: function trace(...args) {
    if (inspector.report !== undefined && this === globalConsole) inspector.report('trace', args, Console.prototype.trace);
    const err = { name: 'Trace', message: fmt(this, 1, args) };
    Error.captureStackTrace(err, trace);
    this.error(err.stack.replace(/^[^\n]*/, () => (err.message ? `Trace: ${err.message}` : 'Trace')).replace(/^(Trace: [^]*?)(?=\n    at )[^]*$/, (whole) => whole));
  },
  assert(expression, ...args) {
    if (expression) return;
    if (typeof args[0] === 'string') args[0] = `Assertion failed: ${args[0]}`; else args.unshift('Assertion failed');
    Reflect.apply(this.warn, this, args);
  },
  clear() { if (this._stdout.isTTY && process.env.TERM !== 'dumb') this._stdout.write('\u001b[1;1H\u001b[0J'); },
  count(label = 'default') {
    label = `${label}`;
    const { counts } = this[kState]();
    const n = (counts.get(label) ?? 0) + 1;
    counts.set(label, n);
    if (tracing.on) trace(kTraceCount, kTraceCategory, `count::${label}`, 0, n);
    this.log(`${label}: ${n}`);
  },
  countReset(label = 'default') {
    const { counts } = this[kState]();
    if (!counts.has(label)) { // (only a text is found, as in Node)
      process.emitWarning(`Count for '${label}' does not exist`); return; }
    counts.delete(`${label}`);
    if (tracing.on) trace(kTraceCount, kTraceCategory, `count::${label}`, 0, 0);
  },
  group(...data) { if (data.length > 0) Reflect.apply(this.log, this, data); this[kState]().indent += ' '.repeat(this[kState]().width); },
  groupEnd() { this[kState]().indent = this[kState]().indent.slice(0, -this[kState]().width || undefined); if (this[kState]().width === 0) this[kState]().indent = ''; },
  table(tabularData, properties) {
    if (properties !== undefined) validateArray(properties, 'properties');
    if (tabularData === null || typeof tabularData !== 'object') return this.log(tabularData);
    return this.log(makeTable(tabularData, properties, this));
  },
};

function makeTable(data, properties, c) {
  const show = (v) => inspect(v, { ...inspectOptionsFor(c, c._stdout), maxArrayLength: 3, breakLength: Infinity, depth: v !== null && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length > 2 ? -1 : 0 });
  const kind = sys.kindOf(data);
  const indexKey = '(index)', iterKey = '(iteration index)', valueKey = 'Values';
  if (kind === 'Map' || kind === 'Map Iterator') {
    const [isKeyed, entries] = sys.previewEntries(data);
    const keys = [], values = [];
    if (kind === 'Map' || isKeyed) {
      for (let i = 0; i < entries.length; i += 2) { keys.push(show(entries[i])); values.push(show(entries[i + 1])); }
      return render([iterKey, 'Key', valueKey], [keys.map((_, i) => `${i}`), keys, values]);
    }
    return render([iterKey, valueKey], [entries.map((_, i) => `${i}`), entries.map(show)]);
  }
  if (kind === 'Set' || kind === 'Set Iterator') {
    const values = sys.previewEntries(data)[1].map(show);
    return render([iterKey, valueKey], [values.map((_, i) => `${i}`), values]);
  }
  const map = { __proto__: null };
  const values = [];
  let hasPrimitives = false;
  const rows = Object.keys(data);
  rows.forEach((key, i) => {
    const item = data[key];
    const primitive = item === null || (typeof item !== 'function' && typeof item !== 'object');
    if (primitive && properties === undefined) { hasPrimitives = true; values[i] = show(item); return; }
    for (const k of properties || Object.keys(item)) {
      map[k] ??= [];
      if (!primitive && Object.hasOwn(item, k)) map[k][i] = show(item[k]); else map[k][i] = '';
    }
  });
  const keys = Object.keys(map);
  const columns = [rows, ...keys.map((k) => map[k])];
  if (hasPrimitives) { keys.push(valueKey); columns.push(values); }
  return render([indexKey, ...keys], columns);
}
function render(head, columns) {
  const rows = [];
  const widths = head.map((h) => getStringWidth(h));
  const longest = Math.max(...columns.map((a) => a.length));
  for (let i = 0; i < head.length; i++) {
    for (let j = 0; j < longest; j++) {
      rows[j] ??= [];
      const value = rows[j][i] = Object.hasOwn(columns[i], j) ? columns[i][j] : '';
      widths[i] = Math.max(widths[i] || 0, getStringWidth(value));
    }
  }
  const divider = widths.map((w) => '─'.repeat(w + 2));
  const line = (row) => `│ ${row.map((cell, i) => cell + ' '.repeat(widths[i] - getStringWidth(cell))).join(' │ ')} │\n`;
  return `┌${divider.join('┬')}┐\n${line(head)}├${divider.join('┼')}┤\n${rows.map(line).join('')}└${divider.join('┴')}┘`;
}

const { channel } = require('diagnostics_channel');
for (const [name, which] of [['log', 0], ['info', 0], ['debug', 0], ['warn', 1], ['error', 1]]) {
  const ch = channel(`console.${name}`);
  Console.prototype[name] = { [name](...args) { if (inspector.report !== undefined && this === globalConsole) inspector.report(name, args, Console.prototype[name]); if (ch.hasSubscribers) ch.publish(args); print(this, which, args); } }[name];
}
for (const n of Object.keys(methods)) Console.prototype[n] = methods[n];
Console.prototype.dirxml = Console.prototype.log;
Console.prototype.groupCollapsed = Console.prototype.group;

// The global console is a plain object with bound methods; its streams are looked up when used.
const globalConsole = { __proto__: {} };
const logged = channel('console.log');
const dirxml = function(...args) { if (logged.hasSubscribers) logged.publish(args); writeTo(this, 0, fmt(this, 0, args)); };
for (const n of ['log', 'info', 'debug', 'warn', 'error', 'dir', 'time', 'timeEnd', 'timeLog', 'trace', 'assert', 'clear', 'count', 'countReset', 'group', 'groupEnd', 'table', 'dirxml', 'groupCollapsed']) {
  // dirxml is log, but clients hear of it under its own name
  const method = n === 'dirxml' ? dirxml : Console.prototype[n], reportsItself = n === 'trace' || /^(?:log|info|debug|warn|error)$/.test(n);
  const own = reportsItself ? method : { [n](...args) { if (inspector.report !== undefined) inspector.report(n, args, own); return Reflect.apply(method, this, args); } }[n], fn = own.bind(globalConsole);
  Object.defineProperty(fn, 'name', { value: n });
  globalConsole[n] = fn;
}
init(globalConsole, true, 'auto');
globalConsole.Console = Console;
for (const n of ['profile', 'profileEnd', 'timeStamp', 'context', 'createTask']) globalConsole[n] = { [n](...args) { if (inspector.report !== undefined) inspector.report(n, args, globalConsole[n]); } }[n];
Object.assign(globalConsole, {
  context(name) { return globalConsole; },
  createTask(...[name]) { if (typeof name !== 'string' || !name) throw new ERR_INVALID_ARG_VALUE('name', name); return { run: (f) => f() }; },
});
{
  const names = ['_stdout', '_stderr'];
  const real = [
    { get() { return process.stdout; }, set(value) { Object.defineProperty(globalConsole, '_stdout', { value, writable: true }); } },
    { get() { return process.stderr; }, set(value) { Object.defineProperty(globalConsole, '_stderr', { value, writable: true }); } },
  ];
  names.forEach((name, i) => hide(globalConsole, name, real[i]));
  globalConsole[kState]().quick = (which) => (Object.getOwnPropertyDescriptor(globalConsole, names[which])?.get === real[which].get ? quickStream(which + 1) : undefined);
}
Console.prototype.constructor = Console;
const { createTask } = globalConsole;
// tasks belong to a running program: there are none while a snapshot is built
require('internal/moment').holds({ build() { delete globalConsole.createTask; }, renew() { globalConsole.createTask ??= createTask; } });
module.exports = { inspector, formatTime, Console, globalConsole };
