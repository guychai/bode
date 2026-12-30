'use strict';
const { codes: { ERR_FALSY_VALUE_REJECTION, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_OUT_OF_RANGE }, ErrnoException, exceptionWithHostPort, errnoName, errnoMap, errnoTable, hideStackFrames } = require('internal/errors');
const { inspect, format, formatWithOptions, stripVTControlCharacters } = require('internal/inspect');
const { validateFunction, validateNumber, validateString, validateOneOf, validateObject, validateBoolean, validateInteger, validateArray } = require('internal/validators');
const { deprecate, promisify, toUSVString, defineLazyProperties, defineLazyGetter, convertToValidSignal } = require('internal/util');
const types = require('util/types');

// ---- debuglog

const warned = new Set(); // sets whose lines may hold secrets, and of which that was said
let debugEnv;
let era = 0; // counts the processes a snapshot went through: each has a NODE_DEBUG of its own
require('internal/moment').holds({ renew() { debugEnv = undefined; era++; warned.clear(); } });
function isDebugEnabled(set) {
  if (debugEnv === undefined) {
    const text = process.env.NODE_DEBUG ?? '';
    debugEnv = text === '' ? null : new RegExp(`^(${text.replace(/[|\\{}()[\]^$+?.]/g, '\\$&').replace(/\*/g, '.*').replace(/,/g, '|')})$`, 'i');
  }
  return debugEnv !== null && debugEnv.test(set);
}
/** Whether output to the stream should have colors. */
function withColors(stream) {
  const { env } = process;
  if (env.FORCE_COLOR !== undefined) return require('internal/tty').getColorDepth() > 2;
  return stream?.isTTY === true && (typeof stream.getColorDepth === 'function' ? stream.getColorDepth() > 2 : true);
}
function debuglog(set, cb) {
  const name = () => String.prototype.toUpperCase.call(set); // (what is no name fails when it is asked for, not here)
  let impl, from;
  const nothing = () => {};
  const emit = (...args) => {
    if (from !== era) {
      from = era;
      const section = name();
      if (isDebugEnabled(section)) {
        if (/^HTTP2?$/.test(section) && !warned.has(section)) { warned.add(section); process.emitWarning(`Setting the NODE_DEBUG environment variable to '${section.toLowerCase()}' can expose sensitive data (such as passwords, tokens and authentication headers) in the resulting log.`); }
        impl = (...a) => process.stderr.write(`${section} ${inspect(process.pid, { colors: withColors(process.stderr) })}: ${formatWithOptions({ colors: withColors(process.stderr) }, ...a)}\n`);
      } else impl = nothing;
      // Who takes it calls a function that does nothing from then on, unless a snapshot takes this one to a process of its own.
      if (typeof cb === 'function') cb(impl === nothing && !require('internal/snapshot').isBuilding() ? nothing : logger);
    }
    impl(...args);
  };
  const logger = function debuglogImpl(...args) { emit(...args); };
  for (const fn of [logger, nothing]) Object.defineProperty(fn, 'enabled', { __proto__: null, configurable: true, enumerable: true, get: () => isDebugEnabled(name()) });
  return logger;
}

// ---- styles

const kStyles = inspect.colors;
/** Lets a style go on after one inside it that ends with the same code. */
function reopen(text, close, open, keepClose) {
  const parts = text.split(close), last = parts.pop();
  if (last !== '') return parts.map((p) => p + (keepClose ? close + open : open)).join('') + last;
  // one at the very end stays
  const before = parts.pop();
  return before === undefined ? text : `${parts.map((p) => p + (keepClose ? close + open : open)).join('')}${before}${close}`;
}
function styleText(formats, text, options) {
  validateString(text, 'text');
  if (options !== undefined) validateObject(options, 'options');
  const { validateStream = true, stream = process.stdout } = options ?? {};
  validateBoolean(validateStream, 'options.validateStream');
  let skip = false;
  if (validateStream) {
    if (stream === null || typeof stream !== 'object' || (typeof stream.write !== 'function' && typeof stream.read !== 'function' && typeof stream.pipe !== 'function' && typeof stream.pipeTo !== 'function' && typeof stream.getWriter !== 'function')) throw new ERR_INVALID_ARG_TYPE('stream', ['ReadableStream', 'WritableStream', 'Stream'], stream);
    const { env } = process;
    if (env.FORCE_COLOR !== undefined) skip = env.FORCE_COLOR === '0' || env.FORCE_COLOR === 'false';
    else skip = !stream?.isTTY || !!env.NO_COLOR || !!env.NODE_DISABLE_COLORS || env.TERM === 'dumb';
  }
  let left = '', right = '';
  for (const key of Array.isArray(formats) ? formats : [formats]) {
    if (key === 'none') continue;
    let codes = kStyles[key];
    if (codes == null && typeof key === 'string' && key[0] === '#') {
      if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(key)) throw new ERR_INVALID_ARG_VALUE('format', key, 'must be a valid hex color (#RGB or #RRGGBB)');
      const h = key.length === 4 ? key.slice(1).replace(/./g, '$&$&') : key.slice(1);
      codes = [`38;2;${parseInt(h.slice(0, 2), 16)};${parseInt(h.slice(2, 4), 16)};${parseInt(h.slice(4), 16)}`, 39];
    }
    if (codes == null) validateOneOf(key, 'format', Object.getOwnPropertyNames(kStyles));
    if (skip) continue;
    left += `\u001b[${codes[0]}m`;
    right = `\u001b[${codes[1]}m${right}`;
    text = reopen(text, `\u001b[${codes[1]}m`, `\u001b[${codes[0]}m`, codes[0] === 1 || codes[0] === 2);
  }
  return skip ? text : `${left}${text}${right}`;
}

function inherits(ctor, superCtor) {
  if (ctor === undefined || ctor === null) throw new ERR_INVALID_ARG_TYPE('ctor', 'Function', ctor);
  if (superCtor === undefined || superCtor === null) throw new ERR_INVALID_ARG_TYPE('superCtor', 'Function', superCtor);
  if (superCtor.prototype === undefined) throw new ERR_INVALID_ARG_TYPE('superCtor.prototype', 'Object', superCtor.prototype);
  Object.defineProperty(ctor, 'super_', { __proto__: null, value: superCtor, writable: true, configurable: true });
  Object.setPrototypeOf(ctor.prototype, superCtor.prototype);
}
function _extend(target, source) {
  if (source === null || typeof source !== 'object') return target;
  for (const k of Object.keys(source)) target[k] = source[k];
  return target;
}

function callbackify(original) {
  validateFunction(original, 'original');
  function callbackified(...args) {
    const cb = args.pop();
    validateFunction(cb, 'last argument');
    const done = cb.bind(this);
    Reflect.apply(original, this, args).then((ret) => process.nextTick(done, null, ret), (rej) => {
      process.nextTick(function callbackifyOnRejected() {
        if (!rej) { const e = new ERR_FALSY_VALUE_REJECTION(rej); Error.captureStackTrace(e, callbackifyOnRejected); e.reason = rej; rej = e; }
        done(rej);
      });
    });
  }
  const descriptors = Object.getOwnPropertyDescriptors(original);
  if (typeof descriptors.length.value === 'number') descriptors.length.value++;
  if (typeof descriptors.name.value === 'string') descriptors.name.value += 'Callbackified';
  for (const k of Reflect.ownKeys(descriptors)) Object.defineProperty(callbackified, k, { __proto__: null, ...descriptors[k] });
  return callbackified;
}

hideStackFrames(checkErrno);
function checkErrno(err) {
  validateNumber(err, 'err');
  if (err >= 0 || !Number.isSafeInteger(err)) throw new ERR_OUT_OF_RANGE('err', 'a negative integer', err);
}

function parseEnv(content) {
  validateString(content, 'content');
  return { __proto__: null, ...require('internal/dotenv').parse(content) };
}

/** Where a call site is in the source its source map names. */
function originalCallSite(site) {
  const entry = require('internal/source_map').findSourceMap(site.scriptName)?.findEntry(site.lineNumber - 1, site.column - 1);
  if (!entry?.originalSource) return site;
  const column = entry.originalColumn + 1;
  return { __proto__: null, ...site, functionName: entry.name ?? site.functionName, scriptName: entry.originalSource, lineNumber: entry.originalLine + 1, columnNumber: column, column };
}
function getCallSites(frameCount = 10, options) {
  if (options === undefined) { if (typeof frameCount === 'object') { options = frameCount; validateObject(options, 'options'); frameCount = 10; } else options = {}; } else validateObject(options, 'options');
  if (options.sourceMap !== undefined) validateBoolean(options.sourceMap, 'options.sourceMap');
  validateInteger(frameCount, 'frameCount', 1, 200);
  const raw = sys.callSites(frameCount, getCallSites);
  const out = [];
  for (let i = 0; i < raw.length; i += 10) out.push({ __proto__: null, functionName: raw[i + 2] ?? '', scriptId: '0', scriptName: raw[i + 3] ?? '', lineNumber: raw[i + 4], columnNumber: raw[i + 5], column: raw[i + 5] });
  return options.sourceMap ?? require('internal/options').getOption('--enable-source-maps') ? out.map(originalCallSite) : out;
}

function diff(actual, expected) {
  if (actual === expected) return [];
  for (const [value, name] of [[actual, 'actual'], [expected, 'expected']]) {
    if (Array.isArray(value)) value.forEach((v, i) => validateString(v, `${name}[${i}]`)); else validateString(value, name);
  }
  return require('internal/diff').myersDiff(actual, expected).reverse();
}

module.exports = {
  _errnoException(...args) { checkErrno(args[0]); return new ErrnoException(...args); },
  _exceptionWithHostPort(...args) { const e = exceptionWithHostPort(...args); Error.captureStackTrace(e, module.exports._exceptionWithHostPort); return e; },
  _extend: deprecate(_extend, 'The `util._extend` API is deprecated. Please use Object.assign() instead.', 'DEP0060'),
  callbackify,
  convertProcessSignalToExitCode: (signal) => { const { signals } = require('internal/constants').os; validateOneOf(signal, 'signalCode', Object.keys(signals)); return 128 + signals[signal]; },
  debug: debuglog, debuglog, deprecate, format, styleText, formatWithOptions, getCallSites,
  getSystemErrorMap: () => errnoMap,
  getSystemErrorName(err) { checkErrno(err); return errnoName(err); },
  getSystemErrorMessage(err) { checkErrno(err); return errnoMap.get(err)?.[1] ?? `Unknown system error ${err}`; },
  inherits, inspect,
  isArray: deprecate(Array.isArray, 'The `util.isArray` API is deprecated. Please use `Array.isArray()` instead.', 'DEP0044'),
  isDeepStrictEqual: (a, b, skipPrototype) => require('internal/comparisons').isDeepStrictEqual(a, b, skipPrototype),
  isPartialDeepStrictEqual: (a, b) => require('internal/comparisons').isPartialStrictEqual(a, b),
  markPromiseAsHandled(promise) { if (!types.isPromise(promise)) throw new ERR_INVALID_ARG_TYPE('promise', 'Promise', promise); Reflect.apply(Promise.prototype.then, promise, [undefined, () => {}]); },
  promisify, stripVTControlCharacters,
  toUSVString: (input) => toUSVString(input),
  transferableAbortSignal: undefined, transferableAbortController: undefined, aborted: undefined, types, parseEnv,
  parseArgs: undefined, TextDecoder: undefined, TextEncoder: undefined, MIMEType: undefined, MIMEParams: undefined, diff,
};
void errnoTable;
for (const n of ['getSystemErrorMap', 'toUSVString', 'markPromiseAsHandled']) Object.defineProperty(module.exports[n], 'name', { value: n });
defineLazyProperties(module.exports, 'internal/parse_args', ['parseArgs']);
for (const name of ['debounce', 'throttle']) defineLazyGetter(module.exports, name, () => require('internal/call_rate')[name], 'get');
defineLazyProperties(module.exports, 'internal/trace_sigint', ['setTraceSigInt']);
defineLazyProperties(module.exports, 'internal/encoding', ['TextDecoder', 'TextEncoder']);
defineLazyProperties(module.exports, 'internal/mime', ['MIMEType', 'MIMEParams']);
for (const name of ['aborted', 'transferableAbortSignal', 'transferableAbortController']) defineLazyGetter(module.exports, name, () => require('internal/abort_controller')[name]);
