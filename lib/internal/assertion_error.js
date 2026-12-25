'use strict';
const { inspect } = require('internal/inspect');
const { validateObject } = require('internal/validators');
const { myersDiff } = require('internal/diff');
const colors = () => { const { stderr } = process; const on = stderr.isTTY && (typeof stderr.getColorDepth !== 'function' || stderr.getColorDepth() !== 1) && !process.env.NODE_DISABLE_COLORS; return on ? { blue: '\u001b[34m', green: '\u001b[32m', white: '\u001b[39m', red: '\u001b[31m', gray: '\u001b[90m' } : { blue: '', green: '', white: '', red: '', gray: '' }; };
const messages = {
  deepStrictEqual: 'Expected values to be strictly deep-equal:', partialDeepStrictEqual: 'Expected values to be partially and strictly deep-equal:', strictEqual: 'Expected values to be strictly equal:', strictEqualObject: 'Expected "actual" to be reference-equal to "expected":',
  deepEqual: 'Expected values to be loosely deep-equal:', notDeepStrictEqual: 'Expected "actual" not to be strictly deep-equal to:', notStrictEqual: 'Expected "actual" to be strictly unequal to:', notStrictEqualObject: 'Expected "actual" not to be reference-equal to "expected":',
  notDeepEqual: 'Expected "actual" not to be loosely deep-equal to:', notIdentical: 'Values have same structure but are not reference-equal:', notDeepEqualUnequal: 'Expected values not to be loosely deep-equal:',
};
const withDiff = ['deepStrictEqual', 'strictEqual', 'partialDeepStrictEqual'];
const inspectValue = (v) => inspect(v, { compact: false, customInspect: false, depth: 1000, maxArrayLength: Infinity, showHidden: false, showProxy: false, sorted: true, getters: true });
const isErr = (e) => e !== null && typeof e === 'object' && (sys.kindOf(e) === 'Error' || e instanceof Error);

const isPrimitive = (v) => typeof v !== 'object' || v === null;
const last = (n, diff, i) => diff.slice(i + 1, i + 1 + n).reverse();
/** The edits as lines; of more than eight equal lines in a row, the first five and the last remain. */
function printDiff(diff, operator, color) {
  let message = '', skipped = false, run = 0;
  const equal = (value) => { message += `${color.white}  ${value}\n`; };
  for (let i = diff.length - 1; i >= 0; i--) {
    const [op, value] = diff[i];
    if (op !== 0 && run > 0) {
      if (run === 6 || run === 7) for (const [, v] of last(run - 5, diff, i)) equal(v);
      else if (run > 7) { message += `${color.blue}...${color.white}\n`; equal(diff[i + 1][1]); skipped = true; }
      run = 0;
    }
    if (op === 0) { if (run++ < 5) equal(value); } else if (op === -1) message += `${color.red}-${color.white} ${value}\n`;
    else if (operator === 'partialDeepStrictEqual') message += `${color.gray}${color.white === '' ? '+' : ' '} ${value}${color.white}\n`;
    else message += `${color.green}+${color.white} ${value}\n`;
  }
  return { message: `\n${message.trimEnd()}`, skipped };
}
/** Two values of one line each. */
function printPair(actual, expected, a, e, color) {
  const strings = typeof actual === 'string' && typeof expected === 'string';
  const length = a.length + e.length;
  if (length - (typeof actual === 'string' ? 2 : 0) - (typeof expected === 'string' ? 2 : 0) <= 12 && (actual !== 0 || expected !== 0)) return { message: `${a} !== ${e}`, header: '' };
  if (strings && color.white !== '') {
    const paint = { 1: color.green, 0: color.white, '-1': color.red };
    const text = myersDiff(a.split(''), e.split('')).reverse().map(([op, c]) => `${paint[op]}${c}${color.white}`).join('');
    return { message: `\n${text}`, header: `${color.green}actual${color.white} ${color.red}expected${color.white}` };
  }
  let message = `\n${color.green}+${color.white} ${a}\n${color.red}- ${color.white}${e}`;
  if (length <= (process.stderr.isTTY ? process.stderr.columns : 80)) {
    let i = 0;
    while (i < a.length && a[i] === e[i]) i++;
    if (i >= 3 && i < a.length) message += `\n${' '.repeat(i + 2)}^`;
  }
  return { message };
}
function createErrDiff(actual, expected, operator, customMessage, diffType) {
  const color = colors();
  operator = checkOperator(actual, expected, operator);
  const a = inspectValue(actual), e = inspectValue(expected), as = a.split('\n'), es = e.split('\n');
  let skipped = false, message = '', header = `${color.green}+ actual${color.white} ${color.red}- expected${color.white}`;
  if (as.length === 1 && es.length === 1 && (isPrimitive(actual) || isPrimitive(expected))) {
    ({ message, header = header } = printPair(actual, expected, a, e, color));
  } else if (a === e) {
    // alike, but not the same object
    operator = 'notIdentical';
    if (as.length > 50 && diffType !== 'full') { message = `${as.slice(0, 50).join('\n')}\n...}`; skipped = true; } else message = a;
    header = '';
  } else {
    ({ message, skipped } = printDiff(myersDiff(as, es, actual != null && typeof actual === 'object'), operator, color));
    if (operator === 'partialDeepStrictEqual') header = `${color.gray}${color.white === '' ? '+ ' : ''}actual${color.white} ${color.red}- expected${color.white}`;
  }
  return `${customMessage || messages[operator]}\n${header}${skipped ? '\n... Skipped lines' : ''}\n${message}\n`;
}
function checkOperator(actual, expected, operator) {
  const both = (type) => typeof actual === type && typeof expected === type;
  return operator === 'strictEqual' && ((both('object') && actual !== null && expected !== null) || both('function')) ? 'strictEqualObject' : operator;
}
const addEllipsis = (s) => { const lines = s.split('\n', 11); if (lines.length > 10) { lines.length = 10; return `${lines.join('\n')}\n...`; } return s.length > 512 ? `${s.slice(512)}...` : s; };

class AssertionError extends Error {
  constructor(options) {
    validateObject(options, 'options');
    const { message, operator, stackStartFn, details, stackStartFunction, diff = 'simple' } = options;
    let { actual, expected } = options;
    const limit = Error.stackTraceLimit;
    Error.stackTraceLimit = 0;
    try {
      if (message != null) {
        if (withDiff.includes(operator)) super(createErrDiff(actual, expected, operator, message, diff)); else super(String(message));
      } else {
        // enumerable own 'stack' would otherwise recurse through both errors
        if (isErr(actual) && isErr(expected) && 'stack' in actual && 'stack' in expected) { actual = copyError(actual); expected = copyError(expected); }
        if (withDiff.includes(operator)) super(createErrDiff(actual, expected, operator, null, diff));
        else if (operator === 'notDeepStrictEqual' || operator === 'notStrictEqual') {
          let base = messages[operator];
          const lines = inspectValue(actual).split('\n');
          if (operator === 'notStrictEqual' && ((typeof actual === 'object' && actual !== null) || typeof actual === 'function')) base = messages.notStrictEqualObject;
          if (lines.length > 50 && diff !== 'full') { lines[46] = `${colors().blue}...${colors().white}`; while (lines.length > 47) lines.pop(); }
          if (lines.length === 1) super(`${base}${lines[0].length > 5 ? '\n\n' : ' '}${lines[0]}`); else super(`${base}\n\n${lines.join('\n')}\n`);
        } else {
          let res = inspectValue(actual), other = inspectValue(expected);
          const known = messages[operator];
          if (operator === 'notDeepEqual' && res === other) {
            res = `${known}\n\n${res}`;
            if (res.length > 1024 && diff !== 'full') res = `${res.slice(0, 1021)}...`;
            super(res);
          } else {
            if (res.length > 512 && diff !== 'full') res = `${res.slice(0, 509)}...`;
            if (other.length > 512 && diff !== 'full') other = `${other.slice(0, 509)}...`;
            if (operator === 'deepEqual') res = `${known}\n\n${res}\n\nshould loosely deep-equal\n\n`;
            else if (other) { const n = operator === 'notDeepEqual' ? messages.notDeepEqualUnequal : undefined; if (n) { res = `${n}\n\n${res}\n\nshould not loosely deep-equal\n\n`; } else other = ` ${operator} ${other}`; }
            super(`${res}${other}`);
          }
        }
      }
    } finally { Error.stackTraceLimit = limit; }
    this.generatedMessage = !message;
    Object.defineProperty(this, 'name', { __proto__: null, value: 'AssertionError [ERR_ASSERTION]', enumerable: false, writable: true, configurable: true });
    this.code = 'ERR_ASSERTION';
    if (details) { this.actual = undefined; this.expected = undefined; this.operator = undefined; for (let i = 0; i < details.length; i++) { this[`message ${i}`] = details[i].message; this[`actual ${i}`] = details[i].actual; this[`expected ${i}`] = details[i].expected; this[`operator ${i}`] = details[i].operator; this[`stack trace ${i}`] = details[i].stack; } } else { this.actual = options.actual; this.expected = options.expected; this.operator = operator; }
    Error.captureStackTrace(this, stackStartFn || stackStartFunction);
    this.stack; // eslint-disable-line no-unused-expressions
    this.name = 'AssertionError';
    this.diff = diff;
  }
  toString() { return `${this.name} [${this.code}]: ${this.message}`; }
  [inspect.custom](recurseTimes, ctx) {
    const { actual, expected } = this;
    if (typeof this.actual === 'string') this.actual = addEllipsis(this.actual);
    if (typeof this.expected === 'string') this.expected = addEllipsis(this.expected);
    const result = inspect(this, { ...ctx, customInspect: false, depth: 0 });
    this.actual = actual; this.expected = expected;
    return result;
  }
}
function copyError(source) {
  const target = Object.assign({ __proto__: Object.getPrototypeOf(source) }, source);
  Object.defineProperty(target, 'message', { __proto__: null, value: source.message });
  if (Object.hasOwn(source, 'cause')) { let { cause } = source; if (isErr(cause)) cause = copyError(cause); Object.defineProperty(target, 'cause', { __proto__: null, value: cause }); }
  return target;
}
module.exports = AssertionError;
