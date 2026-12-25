'use strict';
const { codes: { ERR_AMBIGUOUS_ARGUMENT, ERR_CONSTRUCT_CALL_REQUIRED, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_INVALID_RETURN_VALUE, ERR_MISSING_ARGS } } = require('internal/errors');
const AssertionError = require('internal/assertion_error');
const { inspect, format } = require('internal/inspect');
const { isDeepEqual, isDeepStrictEqual, isPartialStrictEqual } = require('internal/comparisons');
const { validateFunction, validateOneOf } = require('internal/validators');
const { isPromise, isRegExp } = require('util/types');
const NO_EXCEPTION = {};
const kOptions = Symbol('options');

function Assert(options) {
  if (!new.target) throw new ERR_CONSTRUCT_CALL_REQUIRED('Assert');
  options = { __proto__: null, strict: true, skipPrototype: false, ...options };
  if (options.diff !== undefined) validateOneOf(options.diff, 'options.diff', ['simple', 'full']);
  this.AssertionError = AssertionError;
  Object.defineProperty(this, kOptions, { __proto__: null, value: options, enumerable: false });
  if (options.strict) { this.equal = this.strictEqual; this.deepEqual = this.deepStrictEqual; this.notEqual = this.notStrictEqual; this.notDeepEqual = this.notDeepStrictEqual; }
}
const optionsOf = (self) => self?.[kOptions];
const diffOf = (self) => optionsOf(self)?.diff;

function innerThrows_(obj, fn) {
  if (typeof obj.message === 'function') { const m = obj.message(obj.actual, obj.expected); obj.message = typeof m === 'string' ? m : undefined; }
  void fn;
  if (obj.message instanceof Error) throw obj.message;
  throw new AssertionError(obj);
}
/** Message arguments: an Error, a string with format arguments, or nothing. */
function messageOf(args) {
  if (args.length === 0) return undefined;
  if (args.length === 1) {
    const m = args[0];
    if (m !== undefined && typeof m !== 'string' && typeof m !== 'function' && !(m instanceof Error)) throw new ERR_INVALID_ARG_TYPE('message', ['string', 'Error', 'function', 'undefined'], m);
    return m;
  }
  if (args[0] === undefined) return undefined;
  return typeof args[0] === 'string' ? format(...args) : args[0];
}
const failWith = (self, actual, expected, args, operator, stackStartFn) => innerThrows_({ actual, expected, message: messageOf(args), operator, stackStartFn, diff: diffOf(self) });

function innerOk(fn, argLen, value, args) {
  if (value) return;
  let generatedMessage = false, message = args[0];
  if (argLen === 0) { generatedMessage = true; message = 'No value argument passed to `assert.ok()`'; } else if (message == null) { generatedMessage = true; message = callText(fn); } else if (args.length > 1) message = messageOf(args);
  else if (typeof message === 'function') { const m = message(value, true); message = typeof m === 'string' ? m : callText(fn); }
  if (message instanceof Error) throw message;
  const err = new AssertionError({ actual: value, expected: true, message, operator: '==', stackStartFn: fn });
  err.generatedMessage = generatedMessage;
  throw err;
}
/** "The expression evaluated to a falsy value", quoting the call from its source. */
function callText(fn) {
  const sites = sys.callSites(6, fn);
  let at = 0;
  // t.assert.ok() calls assert.ok() from the library
  while (at + 8 < sites.length && String(sites[at + 3]).startsWith('node:')) at += 8;
  const site = sites.slice(at, at + 8);
  const file = site[3];
  const fallback = 'The expression evaluated to a falsy value:\n\n  assert.ok(false)\n';
  if (!file) return fallback;
  const src = sys.readFileText(file.startsWith('file:') ? require('internal/url').fileURLToPath(file) : file);
  if (typeof src !== 'string') return 'false == true';
  const lines = src.split('\n');
  const col = site[5] - 1;
  let text = lines.slice(site[4] - 1).join('\n');
  // back up over the callee: the column of a method call is that of its name
  let start = col;
  while (start > 0 && /[\w$.\]['"]/.test(lines[site[4] - 1][start - 1])) start--;
  text = text.slice(start);
  const end = callEnd(text);
  if (end === -1) return fallback;
  const code = text.slice(0, end).split('\n').map((l, i) => (i === 0 ? l : l.slice(Math.min(start, l.search(/\S|$/))))).join('\n  ');
  return `The expression evaluated to a falsy value:\n\n  ${code}\n`;
}
function callEnd(s) {
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"' || c === "'" || c === '`') { for (i++; i < s.length && s[i] !== c; i++) if (s[i] === '\\') i++; } else if (c === '/' && s[i + 1] === '/') { while (i < s.length && s[i] !== '\n') i++; } else if (c === '/' && s[i + 1] === '*') i = s.indexOf('*/', i) + 1;
    else if (c === '/' && /[(,=:[!&|?{};]\s*$/.test(s.slice(0, i))) { let cls = false; for (i++; i < s.length && (s[i] !== '/' || cls); i++) { if (s[i] === '\\') i++; else if (s[i] === '[') cls = true; else if (s[i] === ']') cls = false; } } else if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c) && --depth === 0) return i + 1;
  }
  return -1;
}

const need2 = (args) => { if (args.length < 2) throw new ERR_MISSING_ARGS('actual', 'expected'); };
const P = Assert.prototype;
const def = (name, fn) => { P[name] = fn; };
def('ok', function ok(...args) { innerOk(ok, args.length, args[0], args.slice(1)); });
def('fail', function fail(message) {
  if (message instanceof Error) throw message;
  let internal = false;
  if (message === undefined) { message = 'Failed'; internal = true; }
  const err = new AssertionError({ message, operator: 'fail', stackStartFn: fail, diff: diffOf(this) });
  err.generatedMessage = internal;
  throw err;
});
def('equal', function equal(actual, expected, ...message) { need2(arguments); if (actual != expected && (!Number.isNaN(actual) || !Number.isNaN(expected))) failWith(this, actual, expected, message, '==', equal); }); // eslint-disable-line eqeqeq
def('notEqual', function notEqual(actual, expected, ...message) { need2(arguments); if (actual == expected || (Number.isNaN(actual) && Number.isNaN(expected))) failWith(this, actual, expected, message, '!=', notEqual); }); // eslint-disable-line eqeqeq
def('deepEqual', function deepEqual(actual, expected, ...message) { need2(arguments); if (!isDeepEqual(actual, expected)) failWith(this, actual, expected, message, 'deepEqual', deepEqual); });
def('notDeepEqual', function notDeepEqual(actual, expected, ...message) { need2(arguments); if (isDeepEqual(actual, expected)) failWith(this, actual, expected, message, 'notDeepEqual', notDeepEqual); });
def('deepStrictEqual', function deepStrictEqual(actual, expected, ...message) { need2(arguments); if (!isDeepStrictEqual(actual, expected, optionsOf(this)?.skipPrototype)) failWith(this, actual, expected, message, 'deepStrictEqual', deepStrictEqual); });
def('notDeepStrictEqual', function notDeepStrictEqual(actual, expected, ...message) { need2(arguments); if (isDeepStrictEqual(actual, expected, optionsOf(this)?.skipPrototype)) failWith(this, actual, expected, message, 'notDeepStrictEqual', notDeepStrictEqual); });
def('strictEqual', function strictEqual(actual, expected, ...message) { need2(arguments); if (!Object.is(actual, expected)) failWith(this, actual, expected, message, 'strictEqual', strictEqual); });
def('notStrictEqual', function notStrictEqual(actual, expected, ...message) { need2(arguments); if (Object.is(actual, expected)) failWith(this, actual, expected, message, 'notStrictEqual', notStrictEqual); });
def('partialDeepStrictEqual', function partialDeepStrictEqual(actual, expected, ...message) { need2(arguments); if (!isPartialStrictEqual(actual, expected)) failWith(this, actual, expected, message, 'partialDeepStrictEqual', partialDeepStrictEqual); });

class Comparison {
  constructor(obj, keys, actual) { for (const key of keys) if (key in obj) { if (actual !== undefined && typeof actual[key] === 'string' && isRegExp(obj[key]) && obj[key].exec(actual[key]) !== null) this[key] = actual[key]; else this[key] = obj[key]; } }
}
function compareExceptionKey(self, actual, expected, key, message, keys, fn) {
  if (key in actual && isDeepStrictEqual(actual[key], expected[key])) return;
  if (!message) {
    const a = new Comparison(actual, keys), b = new Comparison(expected, keys, actual);
    const err = new AssertionError({ actual: a, expected: b, operator: 'deepStrictEqual', stackStartFn: fn, diff: diffOf(self) });
    err.actual = actual; err.expected = expected; err.operator = fn.name;
    throw err;
  }
  innerThrows_({ actual, expected, message, operator: fn.name, stackStartFn: fn, diff: diffOf(self) });
}
function expectedException(self, actual, expected, message, fn) {
  let generated = false, throwError = false;
  if (typeof expected !== 'function') {
    if (isRegExp(expected)) {
      const s = String(actual);
      if (expected.exec(s) !== null) return;
      if (!message) { generated = true; message = `The input did not match the regular expression ${inspect(expected)}. Input:\n\n${inspect(s)}\n`; }
      throwError = true;
    } else if (typeof actual !== 'object' || actual === null) {
      const err = new AssertionError({ actual, expected, message, operator: 'deepStrictEqual', stackStartFn: fn, diff: diffOf(self) });
      err.operator = fn.name;
      throw err;
    } else {
      const keys = Object.keys(expected);
      if (expected instanceof Error) keys.push('name', 'message'); else if (keys.length === 0) throw new ERR_INVALID_ARG_VALUE('error', expected, 'may not be an empty object');
      for (const key of keys) {
        if (typeof actual[key] === 'string' && isRegExp(expected[key]) && expected[key].exec(actual[key]) !== null) continue;
        compareExceptionKey(self, actual, expected, key, message, keys, fn);
      }
      return;
    }
  } else if (expected.prototype !== undefined && actual instanceof expected) return;
  else if (Error.isPrototypeOf(expected)) {
    if (!message) {
      generated = true;
      message = `The error is expected to be an instance of "${expected.name}". Received `;
      if (actual instanceof Error || sys.kindOf(Object(actual)) === 'Error') message += `"${actual.name}"`; else message += `"${inspect(actual, { depth: -1 })}"`;
    }
    throwError = true;
  } else {
    const res = Reflect.apply(expected, {}, [actual]);
    if (res === true) return;
    if (!message) {
      generated = true;
      const name = expected.name ? `"${expected.name}" ` : '';
      message = `The ${name}validation function is expected to return "true". Received ${inspect(res)}`;
      if (actual instanceof Error || sys.kindOf(Object(actual)) === 'Error') message += `\n\nCaught error:\n\n${actual}`;
    }
    throwError = true;
  }
  if (throwError) {
    if (message instanceof Error) throw message;
    const err = new AssertionError({ actual, expected, message, operator: fn.name, stackStartFn: fn, diff: diffOf(self) });
    err.generatedMessage = generated;
    throw err;
  }
}
function getActual(fn) { validateFunction(fn, 'fn'); try { fn(); } catch (e) { return e; } return NO_EXCEPTION; }
const isPromiseLike = (o) => isPromise(o) || (o !== null && typeof o === 'object' && typeof o.then === 'function' && typeof o.catch === 'function');
async function waitForActual(promiseFn) {
  let p;
  if (typeof promiseFn === 'function') { p = promiseFn(); if (!isPromiseLike(p)) throw new ERR_INVALID_RETURN_VALUE('instance of Promise', 'promiseFn', p); } else if (isPromiseLike(promiseFn)) p = promiseFn;
  else throw new ERR_INVALID_ARG_TYPE('promiseFn', ['Function', 'Promise'], promiseFn);
  try { await p; } catch (e) { return e; }
  return NO_EXCEPTION;
}
function expectsError(self, stackStartFn, actual, error, message) {
  if (typeof error === 'string') {
    if (arguments.length === 5 && message !== undefined) throw new ERR_INVALID_ARG_TYPE('error', ['Object', 'Error', 'Function', 'RegExp'], error);
    if (typeof actual === 'object' && actual !== null) { if (actual.message === error) throw new ERR_AMBIGUOUS_ARGUMENT('error/message', `The error message "${actual.message}" is identical to the message.`); } else if (actual === error) throw new ERR_AMBIGUOUS_ARGUMENT('error/message', `The error "${actual}" is identical to the message.`);
    message = error;
    error = undefined;
  } else if (error != null && typeof error !== 'object' && typeof error !== 'function') throw new ERR_INVALID_ARG_TYPE('error', ['Object', 'Error', 'Function', 'RegExp'], error);
  if (actual === NO_EXCEPTION) {
    let details = '';
    if (error?.name) details += ` (${error.name})`;
    details += message ? `: ${message}` : '.';
    innerThrows_({ actual: undefined, expected: error, operator: stackStartFn.name, message: `Missing expected ${stackStartFn === P.rejects ? 'rejection' : 'exception'}${details}`, stackStartFn, diff: diffOf(self) });
  }
  if (!error) return;
  expectedException(self, actual, error, message, stackStartFn);
}
function hasMatchingError(actual, expected) {
  if (typeof expected !== 'function') { if (isRegExp(expected)) return expected.exec(String(actual)) !== null; throw new ERR_INVALID_ARG_TYPE('expected', ['Function', 'RegExp'], expected); }
  if (expected.prototype !== undefined && actual instanceof expected) return true;
  if (Error.isPrototypeOf(expected)) return false;
  return Reflect.apply(expected, {}, [actual]) === true;
}
function expectsNoError(self, stackStartFn, actual, error, message) {
  if (actual === NO_EXCEPTION) return;
  if (typeof error === 'string') { message = error; error = undefined; }
  if (!error || hasMatchingError(actual, error)) {
    innerThrows_({ actual, expected: error, operator: stackStartFn.name, message: `Got unwanted ${stackStartFn === P.doesNotReject ? 'rejection' : 'exception'}${message ? `: ${message}` : '.'}\nActual message: "${actual?.message}"`, stackStartFn, diff: diffOf(self) });
  }
  throw actual;
}
def('throws', function throws(fn, ...args) { expectsError(this, throws, getActual(fn), ...args); });
def('rejects', async function rejects(promiseFn, ...args) { expectsError(this, rejects, await waitForActual(promiseFn), ...args); });
def('doesNotThrow', function doesNotThrow(fn, ...args) { expectsNoError(this, doesNotThrow, getActual(fn), ...args); });
def('doesNotReject', async function doesNotReject(fn, ...args) { expectsNoError(this, doesNotReject, await waitForActual(fn), ...args); });
def('ifError', function ifError(err) {
  if (err === null || err === undefined) return;
  let message = 'ifError got unwanted exception: ';
  if (typeof err === 'object' && typeof err.message === 'string') message += err.message.length === 0 && err.constructor ? err.constructor.name : err.message; else message += inspect(err);
  const newErr = new AssertionError({ actual: err, expected: null, operator: 'ifError', message, stackStartFn: ifError, diff: diffOf(this) });
  newErr.generatedMessage = true;
  const orig = err.stack;
  if (typeof orig === 'string') {
    const at = orig.indexOf('\n    at');
    if (at !== -1) {
      const a = orig.slice(at + 1).split('\n');
      let b = newErr.stack.split('\n');
      for (const frame of a) { const pos = b.indexOf(frame); if (pos !== -1) { b = b.slice(0, pos); break; } }
      newErr.stack = `${b.join('\n')}\n${a.join('\n')}`;
    }
  }
  throw newErr;
});
function internalMatch(self, string, regexp, args, fn) {
  if (!isRegExp(regexp)) throw new ERR_INVALID_ARG_TYPE('regexp', 'RegExp', regexp);
  const match = fn === P.match;
  if (typeof string === 'string' && (regexp.exec(string) !== null) === match) return;
  let message = messageOf(args);
  if (message instanceof Error) throw message;
  if (typeof message === 'function') message = message(string, regexp);
  const generated = !message;
  message ||= typeof string !== 'string' ? `The "string" argument must be of type string. Received type ${typeof string} (${inspect(string)})` : `${match ? 'The input did not match the regular expression ' : 'The input was expected to not match the regular expression '}${inspect(regexp)}. Input:\n\n${inspect(string)}\n`;
  const err = new AssertionError({ actual: string, expected: regexp, message, operator: fn.name, stackStartFn: fn, diff: diffOf(self) });
  err.generatedMessage = generated;
  throw err;
}
def('match', function match(string, regexp, ...message) { internalMatch(this, string, regexp, message, match); });
def('doesNotMatch', function doesNotMatch(string, regexp, ...message) { internalMatch(this, string, regexp, message, doesNotMatch); });

const assert = module.exports = function assert(...args) { innerOk(assert, args.length, args[0], args.slice(1)); };
assert.AssertionError = AssertionError;
for (const n of ['ok', 'fail', 'equal', 'notEqual', 'deepEqual', 'notDeepEqual', 'deepStrictEqual', 'notDeepStrictEqual', 'strictEqual', 'notStrictEqual', 'partialDeepStrictEqual', 'match', 'doesNotMatch', 'throws', 'rejects', 'doesNotThrow', 'doesNotReject', 'ifError']) assert[n] = P[n];
function strict(...args) { innerOk(strict, args.length, args[0], args.slice(1)); }
assert.strict = Object.assign(strict, assert, { equal: assert.strictEqual, deepEqual: assert.deepStrictEqual, notEqual: assert.notStrictEqual, notDeepEqual: assert.notDeepStrictEqual });
assert.strict.strict = assert.strict;
assert.Assert = Assert;
assert.strict.Assert = Assert;
Object.defineProperty(module.exports, '_innerOk', { __proto__: null, enumerable: false, value: innerOk });
