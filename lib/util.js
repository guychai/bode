'use strict';
const { codes: { ERR_FALSY_VALUE_REJECTION, ERR_INVALID_ARG_TYPE, ERR_OUT_OF_RANGE }, ErrnoException, exceptionWithHostPort, errnoName, errnoMap, errnoTable } = require('internal/errors');
const { inspect, format, formatWithOptions, stripVTControlCharacters } = require('internal/inspect');
const { validateFunction, validateNumber, validateString, validateOneOf, validateObject, validateBoolean, validateInteger, validateArray } = require('internal/validators');
const { deprecate, promisify, toUSVString, defineLazyProperties, convertToValidSignal } = require('internal/util');
const types = require('util/types');

// ---- debuglog

const debugs = { __proto__: null };
let debugEnv;
function isDebugEnabled(set) {
  if (debugEnv === undefined) {
    const text = process.env.NODE_DEBUG ?? '';
    debugEnv = text === '' ? null : new RegExp(`^(${text.replace(/[|\\{}()[\]^$+?.]/g, '\\$&').replace(/\*/g, '.*').replace(/,/g, '|')})$`, 'i');
  }
  return debugEnv !== null && debugEnv.test(set);
}
function debuglog(set, cb) {
  set = set.toUpperCase();
  let impl;
  const emit = (...args) => {
    if (impl === undefined) {
      if (isDebugEnabled(set)) {
        if (/^HTTP2?$/.test(set)) process.emitWarning(`Setting the NODE_DEBUG environment variable to '${set.toLowerCase()}' can expose sensitive data (such as passwords, tokens and authentication headers) in the resulting log.`);
        impl = (...a) => process.stderr.write(`${set} ${process.pid}: ${formatWithOptions({ colors: process.stderr.isTTY === true }, ...a)}\n`);
      } else impl = () => {};
      if (typeof cb === 'function') cb(logger);
    }
    impl(...args);
  };
  const logger = function debuglogImpl(...args) { emit(...args); };
  Object.defineProperty(logger, 'enabled', { __proto__: null, configurable: true, enumerable: true, get: () => isDebugEnabled(set) });
  debugs[set] = logger;
  return logger;
}

// ---- styles

const kStyles = inspect.colors;
function styleText(formats, text, { validateStream = true, stream = process.stdout } = {}) {
  validateString(text, 'text');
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
    if (codes == null && typeof key === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(key)) {
      const h = key.length === 4 ? key.slice(1).replace(/./g, '$&$&') : key.slice(1);
      codes = [`38;2;${parseInt(h.slice(0, 2), 16)};${parseInt(h.slice(2, 4), 16)};${parseInt(h.slice(4), 16)}`, 39];
    }
    if (codes == null) validateOneOf(key, 'format', Object.keys(kStyles));
    if (skip) continue;
    left += `\u001b[${codes[0]}m`;
    right = `\u001b[${codes[1]}m${right}`;
    text = text.replaceAll(`\u001b[${codes[1]}m`, `\u001b[${codes[0]}m`);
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
      if (!rej) { const e = new ERR_FALSY_VALUE_REJECTION(rej); e.reason = rej; rej = e; }
      process.nextTick(done, rej);
    });
  }
  const descriptors = Object.getOwnPropertyDescriptors(original);
  if (typeof descriptors.length.value === 'number') descriptors.length.value++;
  if (typeof descriptors.name.value === 'string') descriptors.name.value += 'Callbackified';
  for (const k of Reflect.ownKeys(descriptors)) Object.defineProperty(callbackified, k, { __proto__: null, ...descriptors[k] });
  return callbackified;
}

function checkErrno(err) {
  validateNumber(err, 'err');
  if (err >= 0 || !Number.isSafeInteger(err)) throw new ERR_OUT_OF_RANGE('err', 'a negative integer', err);
}

function parseEnv(content) {
  validateString(content, 'content');
  const out = {};
  const src = content.replace(/\r\n?/g, '\n');
  let i = 0;
  while (i < src.length) {
    let nl = src.indexOf('\n', i);
    if (nl === -1) nl = src.length;
    const line = src.slice(i, nl);
    const eq = line.indexOf('=');
    if (/^\s*(#|$)/.test(line) || eq === -1) { i = nl + 1; continue; }
    let key = line.slice(0, eq).trim();
    if (key.startsWith('export ')) key = key.slice(7).trim();
    let p = i + eq + 1;
    while (p < nl && /[ \t]/.test(src[p])) p++;
    const q = src[p];
    if (key === '') { i = nl + 1; continue; }
    if (q === '"' || q === "'" || q === '`') {
      const close = src.indexOf(q, p + 1);
      if (close !== -1) {
        let v = src.slice(p + 1, close);
        if (q === '"') v = v.replaceAll('\\n', '\n');
        out[key] = v;
        const next = src.indexOf('\n', close);
        i = next === -1 ? src.length : next + 1;
        continue;
      }
    }
    let v = src.slice(p, nl);
    const hash = v.indexOf('#');
    if (hash !== -1) v = v.slice(0, hash);
    out[key] = v.trim();
    i = nl + 1;
  }
  return out;
}

/** Where a call site is in the source its source map names. */
function originalCallSite(site) {
  const entry = require('internal/source_map').findSourceMap(site.scriptName)?.findEntry(site.lineNumber - 1, site.column - 1);
  if (!entry?.originalSource) return site;
  const column = entry.originalColumn + 1;
  return { ...site, functionName: entry.name ?? site.functionName, scriptName: entry.originalSource, lineNumber: entry.originalLine + 1, columnNumber: column, column };
}
function getCallSites(frameCount = 8, options) {
  if (options === undefined) { if (typeof frameCount === 'object') { options = frameCount; validateObject(options, 'options'); frameCount = 8; } else options = {}; } else validateObject(options, 'options');
  if (options.sourceMap !== undefined) validateBoolean(options.sourceMap, 'options.sourceMap');
  validateInteger(frameCount, 'frameCount', 1, 200);
  const raw = sys.callSites(frameCount, getCallSites);
  const out = [];
  for (let i = 0; i < raw.length; i += 8) out.push({ functionName: raw[i + 2] ?? '', scriptId: '0', scriptName: raw[i + 3] ?? '', lineNumber: raw[i + 4], columnNumber: raw[i + 5], column: raw[i + 5] });
  return options.sourceMap ?? require('internal/options').getOption('--enable-source-maps') ? out.map(originalCallSite) : out;
}

function diff(actual, expected) {
  if (actual === expected) return [];
  const isStr = typeof actual === 'string';
  if (!isStr) validateArray(actual, 'actual');
  if (typeof expected !== 'string') validateArray(expected, 'expected');
  if (!isStr) { actual.forEach((v, i) => validateString(v, `actual[${i}]`)); }
  if (Array.isArray(expected)) expected.forEach((v, i) => validateString(v, `expected[${i}]`));
  return require('internal/diff').myersDiff(actual, expected).reverse();
}

function throttleOrDebounce(name, immediate) {
  return { [name](fn, wait, options = {}) {
    validateFunction(fn, 'fn'); validateInteger(wait, 'wait', 0); validateObject(options, 'options');
    let timer, last, args, self;
    const flush = () => { timer = undefined; if (args) { const a = args; args = undefined; last = Date.now(); fn.apply(self, a); if (immediate) timer = setTimeout(flush, wait); } };
    const out = function(...a) { args = a; self = this; if (immediate) { if (timer === undefined) flush(); } else { clearTimeout(timer); timer = setTimeout(flush, wait); } };
    out.cancel = () => { clearTimeout(timer); timer = undefined; args = undefined; };
    void last;
    return out;
  } }[name];
}

module.exports = {
  _errnoException: (err, syscall, original) => new ErrnoException(err, syscall, original),
  _exceptionWithHostPort: (...args) => exceptionWithHostPort(...args),
  _extend: deprecate(_extend, 'The `util._extend` API is deprecated. Please use Object.assign() instead.', 'DEP0060'),
  callbackify,
  convertProcessSignalToExitCode: (signal) => { validateString(signal, 'signalCode'); return 128 + convertToValidSignal(signal); },
  debug: debuglog, debuglog, deprecate, format, styleText, formatWithOptions, getCallSites,
  getSystemErrorMap: () => errnoMap(),
  getSystemErrorName(err) { checkErrno(err); return errnoName(err); },
  getSystemErrorMessage(err) { checkErrno(err); return errnoMap().get(err)?.[1] ?? `Unknown system error ${err}`; },
  inherits, inspect,
  isArray: deprecate(Array.isArray, 'The `util.isArray` API is deprecated. Please use `Array.isArray()` instead.', 'DEP0044'),
  isDeepStrictEqual: (a, b, skipPrototype) => require('internal/comparisons').isDeepStrictEqual(a, b, skipPrototype),
  isPartialDeepStrictEqual: (a, b) => require('internal/comparisons').isPartialStrictEqual(a, b),
  markPromiseAsHandled(p) { p.catch(() => {}); },
  promisify, stripVTControlCharacters,
  toUSVString: (input) => toUSVString(input),
  types, parseEnv, diff, debounce: throttleOrDebounce('debounce', false), throttle: throttleOrDebounce('throttle', true), setTraceSigInt() {},
};
void errnoTable;
for (const n of ['getSystemErrorMap', 'toUSVString', 'markPromiseAsHandled']) Object.defineProperty(module.exports[n], 'name', { value: n });
defineLazyProperties(module.exports, 'internal/parse_args', ['parseArgs']);
defineLazyProperties(module.exports, 'internal/encoding', ['TextDecoder', 'TextEncoder']);
defineLazyProperties(module.exports, 'internal/mime', ['MIMEType', 'MIMEParams']);
defineLazyProperties(module.exports, 'internal/abort_controller', ['aborted']);
module.exports.transferableAbortSignal = (signal) => { require('internal/validators').validateAbortSignal(signal, 'signal'); if (signal === undefined) throw new ERR_INVALID_ARG_TYPE('signal', 'AbortSignal', signal); return signal; };
module.exports.transferableAbortController = () => new AbortController();
