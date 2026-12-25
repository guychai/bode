'use strict';
// How failed assertions are reported.
const AssertionError = require('internal/assertion_error');
const { codes: { ERR_AMBIGUOUS_ARGUMENT, ERR_INVALID_ARG_TYPE } } = require('internal/errors');
const { format } = require('internal/inspect');

const isError = (e) => e instanceof Error || sys.kindOf(Object(e)) === 'Error';
const alone = (what, args) => { if (args.length > 1) throw new ERR_AMBIGUOUS_ARGUMENT('message', `The error message ${what} has trailing arguments that would be ignored.`); };

/** The text of a message given as an Error (thrown itself), a function, or a string with values to put in. */
function messageOf(args, actual, expected) {
  const [first] = args;
  if (args.length === 0) return undefined;
  if (typeof first === 'string') return args.length > 1 ? format(...args) : first;
  if (isError(first)) { alone(`was passed as error object "${Error.prototype.toString.call(first)}"`, args); throw first; }
  if (typeof first !== 'function') throw new ERR_INVALID_ARG_TYPE('message', ['string', 'function'], first);
  alone(`with function "${first.name || 'anonymous'}"`, args);
  try { const text = first(actual, expected); return typeof text === 'string' ? text : undefined; } catch { return undefined; }
}

function innerFail(obj) {
  const error = new AssertionError({ ...obj, message: messageOf(obj.message, obj.actual, obj.expected) });
  if (obj.generatedMessage !== undefined) error.generatedMessage = obj.generatedMessage;
  throw error;
}

function innerOk(fn, ...args) {
  if (args[0]) return;
  const own = args.length > 1 && args[1] != null;
  innerFail({
    actual: args[0], expected: true, operator: '==', stackStartFn: fn, generatedMessage: !own,
    message: own ? args.slice(1) : [args.length === 0 ? 'No value argument passed to `assert.ok()`' : callText(fn)],
  });
}
const controls = { 8: '\\b', 12: '\\f' };
const escape = (c) => controls[c.charCodeAt(0)] ?? `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`;
/** "The expression evaluated to a falsy value", quoting the call from its line of source. */
function callText(fn) {
  let [file, line, text, column] = sys.throwLine(undefined, fn) ?? []; // eslint-disable-line prefer-const
  if (file && require('internal/options').getOption('--enable-source-maps')) {
    const entry = require('internal/source_map').findSourceMap?.(file)?.findEntry(line - 1, column - 1);
    const original = entry?.originalSource && require('internal/source_map').originalText(entry.originalSource);
    if (typeof original === 'string') { text = original.split('\n')[entry.originalLine]; column = entry.originalColumn + 1; }
  }
  if (!text) return undefined;
  // eslint-disable-next-line no-control-regex
  return `The expression evaluated to a falsy value:\n\n  ${callIn(text, column - 1).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, escape)}\n`;
}

const token = /\s+|\/\/.*|\/\*.*?(?:\*\/|$)|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`|[\p{ID_Start}$_#][\p{ID_Continue}$]*|\d[\w.]*|\?\.|./uy;
const regexp = /\/(?:\\.|\[(?:\\.|[^\]\\])*\]|[^/[\\])+\/\w*/uy;
/** The call whose callee's last name is at `column`: from the object the name belongs to, to the closing parenthesis or the end of the line. */
function callIn(line, column) {
  let start = -1, last = '', depth = 0;
  for (let i = 0; i < line.length;) {
    const rule = line[i] === '/' && (last === '' || /^[^\w$)\]'"`]/.test(last)) && !/^\/[/*]/.test(line.slice(i, i + 2)) ? regexp : token;
    rule.lastIndex = i;
    const text = rule.exec(line)?.[0] ?? line[i];
    const from = i;
    i += text.length;
    if (/^(?:\s|\/\/|\/\*)/.test(text)) continue;
    if (from < column) {
      const access = /^(?:\?\.|[.[\]])$/.test(text), isName = /^[\p{ID_Start}$_]/u.test(text);
      if (access && start === -1 && last.name) start = last.from;
      else if (!access && !isName && !/^['"`\d]/.test(text)) start = -1;
      last = Object.assign(Object(text), { name: isName, from });
      continue;
    }
    last = text;
    if (text === '(') depth++;
    else if (text === ')' && --depth === 0) return line.slice(start === -1 ? column : start, i);
  }
  return line.slice(start === -1 ? column : start);
}

module.exports = { innerFail, innerOk };
