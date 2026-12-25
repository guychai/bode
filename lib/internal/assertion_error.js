'use strict';
const { inspect } = require('internal/inspect');
const { validateObject } = require('internal/validators');
const { myersDiff } = require('internal/diff');
const colors = () => { const { stderr } = process; const on = stderr.isTTY && (typeof stderr.getColorDepth !== 'function' || stderr.getColorDepth() !== 1) && !process.env.NODE_DISABLE_COLORS; return on ? { blue: '\u001b[34m', green: '\u001b[32m', white: '\u001b[39m', red: '\u001b[31m', gray: '\u001b[90m' } : { blue: '', green: '', white: '', red: '', gray: '' }; };
const messages = {
  deepStrictEqual: 'Expected values to be strictly deep-equal:', partialDeepStrictEqual: 'Expected values to be partially and strictly deep-equal:', strictEqual: 'Expected values to be strictly equal:', strictEqualObject: 'Expected "actual" to be reference-equal to "expected":',
  deepEqual: 'Expected values to be loosely deep-equal:', notDeepStrictEqual: 'Expected "actual" not to be strictly deep-equal to:', notStrictEqual: 'Expected "actual" to be strictly unequal to:', notStrictEqualObject: 'Expected "actual" not to be reference-equal to "expected":',
  notDeepEqual: 'Expected "actual" not to be loosely deep-equal to:', notIdentical: 'Values identical but not reference-equal:', notDeepEqualUnequal: 'Expected values not to be loosely deep-equal:',
};
const inspectValue = (v) => inspect(v, { compact: false, customInspect: false, depth: 1000, maxArrayLength: Infinity, showHidden: false, showProxy: false, sorted: true, getters: true });
const isErr = (e) => e !== null && typeof e === 'object' && (sys.kindOf(e) === 'Error' || e instanceof Error);

function printSimple({ originalActual: a, originalExpected: e }) { void a; void e; }
void printSimple;
function printMyers(diff, operator, color) {
  const kept = 2;
  let message = '', skipped = false, equalRun = 0;
  const lines = [];
  for (let i = diff.length - 1; i >= 0; i--) lines.push(diff[i]);
  // collapse long runs of equal lines, keeping two on each side
  for (let i = 0; i < lines.length; i++) {
    const [op, value] = lines[i];
    if (op === 0) {
      let j = i;
      while (j < lines.length && lines[j][0] === 0) j++;
      const run = j - i;
      if (run > 2 * kept + 1) {
        for (let k = i; k < i + kept; k++) message += `\n${color.white}  ${lines[k][1]}`;
        message += `\n${color.blue}...${color.white}`;
        for (let k = j - kept; k < j; k++) message += `\n${color.white}  ${lines[k][1]}`;
        skipped = true;
      } else for (let k = i; k < j; k++) message += `\n${color.white}  ${lines[k][1]}`;
      i = j - 1;
    } else if (op === -1) message += operator === 'partialDeepStrictEqual' ? `\n${color.gray}  ${value}${color.white}` : `\n${color.green}+${color.white} ${value}`;
    else message += `\n${color.red}-${color.white} ${value}`;
  }
  void equalRun;
  return { message, skipped };
}
function createErrDiff(actual, expected, operator, customMessage, diffType = 'simple') {
  const color = colors();
  operator = checkOperator(actual, expected, operator);
  let skipped = false, message = '';
  const a = inspectValue(actual), e = inspectValue(expected);
  const as = a.split('\n'), es = e.split('\n');
  const single = as.length === 1 && es.length === 1 && as[0] !== es[0];
  let header = `${color.green}+ actual${color.white} ${color.red}- expected${color.white}`;
  if (single && a.length + e.length <= maxShort(actual, expected)) {
    const out = `${color.green}${as[0]}${color.white} !== ${color.red}${es[0]}${color.white}`;
    return `${customMessage != null ? `${customMessage}\n\n` : `${messages[operator]}\n\n`}${out}\n`;
  }
  if (single && typeof actual === 'string' && typeof expected === 'string') {
    let i = 0;
    while (as[0][i] === es[0][i]) i++;
    message = `\n${color.green}+${color.white} ${as[0]}\n${color.red}-${color.white} ${es[0]}`;
    if (i > 2 && i < (process.stderr.isTTY ? process.stderr.columns : 80)) message += `\n${' '.repeat(i + 2)}^`;
  } else if (a === e) {
    operator = 'notIdentical';
    if (as.length > 50 && diffType !== 'full') { message = `${as.slice(0, 50).join('\n')}\n...}`; skipped = true; } else message = as.join('\n');
    header = '';
    return `${messages[operator]}\n${header}\n${message}\n`;
  } else if (single) message = `\n${color.green}+${color.white} ${as[0]}\n${color.red}-${color.white} ${es[0]}`;
  else {
    const comma = operator === 'partialDeepStrictEqual' || operator === 'deepStrictEqual' || operator === 'deepEqual';
    const strip = (s) => (s.endsWith(',') ? s.slice(0, -1) : s);
    const diff = myersDiff(as, es, (x, y) => x === y || (comma && strip(x) === strip(y)));
    ({ message, skipped } = printMyers(diff, operator, color));
  }
  const note = skipped ? '\n... Skipped lines' : '';
  const top = customMessage != null ? customMessage : operator === 'partialDeepStrictEqual' ? messages[operator] : messages[operator];
  return `${top}\n${header}${note}\n${message}\n`;
}
const maxShort = (a, e) => { const max = process.stderr.isTTY ? process.stderr.columns : 80; const simple = (v) => typeof v !== 'object' || v === null; return simple(a) && simple(e) && (a !== 0 || e !== 0) ? (typeof a === 'string' && typeof e === 'string' ? 12 : 12) : (void max, 0); };
function checkOperator(actual, expected, operator) {
  const isObj = (v) => (typeof v === 'object' && v !== null) || typeof v === 'function';
  if (operator === 'strictEqual' && isObj(actual) && isObj(expected)) return 'strictEqualObject';
  return operator;
}
const addEllipsis = (s) => { const lines = s.split('\n'); if (lines.length > 10) { lines.length = 10; return `${lines.join('\n')}\n...`; } return s.length > 512 ? `${s.slice(0, 512)}...` : s; };

class AssertionError extends Error {
  constructor(options) {
    validateObject(options, 'options');
    const { message, operator, stackStartFn, details, stackStartFunction, diff = 'simple' } = options;
    let { actual, expected } = options;
    const limit = Error.stackTraceLimit;
    Error.stackTraceLimit = 0;
    try {
      if (message != null) {
        if (['deepStrictEqual', 'strictEqual'].includes(operator) && diff === 'full') super(createErrDiff(actual, expected, operator, message, diff)); else super(String(message));
      } else {
        // enumerable own 'stack' would otherwise recurse through both errors
        if (isErr(actual) && isErr(expected) && 'stack' in actual && 'stack' in expected) { actual = copyError(actual); expected = copyError(expected); }
        if (['deepStrictEqual', 'strictEqual', 'partialDeepStrictEqual'].includes(operator)) super(createErrDiff(actual, expected, operator, null, diff));
        else if (operator === 'notDeepStrictEqual' || operator === 'notStrictEqual') {
          let base = messages[operator];
          const lines = inspectValue(actual).split('\n');
          if (operator === 'notStrictEqual' && ((typeof actual === 'object' && actual !== null) || typeof actual === 'function')) base = messages.notStrictEqualObject;
          if (lines.length > 50 && diff !== 'full') { lines[46] = '...'; while (lines.length > 47) lines.pop(); }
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
