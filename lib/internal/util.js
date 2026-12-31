'use strict';
// Small helpers shared by the library.
const { codes: { ERR_INVALID_ARG_TYPE, ERR_NO_LONGER_SUPPORTED, ERR_UNKNOWN_SIGNAL } } = require('internal/errors');
const { validateFunction } = require('internal/validators');

const encodings = {
  __proto__: null,
  utf8: 'utf8', 'utf-8': 'utf8', ucs2: 'utf16le', 'ucs-2': 'utf16le', utf16le: 'utf16le', 'utf-16le': 'utf16le',
  latin1: 'latin1', binary: 'latin1', base64: 'base64', base64url: 'base64url', hex: 'hex', ascii: 'ascii',
};
/** `text` without the characters of `chars` at both ends. A regular expression for the end would start over at each of them inside, which takes long when a stranger sends many. */
function trimOf(text, chars) {
  let from = 0, to = text.length;
  while (from < to && chars.includes(text[from])) from++;
  while (to > from && chars.includes(text[to - 1])) to--;
  return from === 0 && to === text.length ? text : text.slice(from, to);
}
/** Random bytes for what others must not foresee. Without them nothing goes on: zeros would look like a key, too. */
function randomBytes(n) {
  const b = new (Buffer[Symbol.species])(n);
  if (sys.cryptoRandom(b, 0, n) !== 0) throw require('internal/crypto/util').cryptoError('OPERATION_FAILED');
  return b;
}
/** An integer from 0 up to `n`, without it, that nobody can foresee as they could one of Math.random(). `n` is far below 2 ** 48. */
function randomBelow(n) {
  return randomBytes(6).reduce((sum, x) => sum * 256 + x, 0) % n;
}
/** Canonical encoding name, 'utf8' for nullish input, undefined when unknown. */
function normalizeEncoding(enc) {
  if (enc == null || enc === 'utf8' || enc === 'utf-8') return 'utf8';
  if (enc === 'latin1') return enc;
  if (typeof enc !== 'string' && !(enc instanceof String)) return undefined;
  return enc.length === 0 ? 'utf8' : encodings[enc] ?? encodings[enc.toLowerCase()];
}
function assertEncoding(encoding) {
  if (encoding && !Buffer.isEncoding(encoding)) {
    const { codes: { ERR_INVALID_ARG_VALUE } } = require('internal/errors');
    throw new ERR_INVALID_ARG_VALUE('encoding', encoding, 'is invalid encoding');
  }
}

const codesWarned = new Set();
/** What NODE_DEBUG says, as a pattern for the names of libraries. */
const debugPattern = (text) => new RegExp(`^(${text.replace(/[|\\{}()[\]^$+?.]/g, '\\$&').replace(/\*/g, '.*').replace(/,/g, '|')})$`, 'i');
let debugAtStart;
/** Before the program runs: what it makes of process.env.NODE_DEBUG later changes nothing. */
const noteDebug = () => { debugAtStart = process.env.NODE_DEBUG ?? ''; };
const debugNames = () => debugAtStart ?? process.env.NODE_DEBUG ?? '';
/** For libraries where a call that does nothing would cost too much: tells `set` what prints the lines of `name`, or undefined, now and in each process that this heap goes on in. */
function whenDebugged(name, set) {
  const look = () => {
    const text = sys.getenv('NODE_DEBUG');
    set(text && debugPattern(text).test(name) ? (...args) => require('util').debuglog(name)(...args) : undefined);
  };
  require('internal/moment').holds({ renew() { debugAtStart = undefined; look(); } });
  look();
}

function deprecate(fn, msg, code, { emitWarning = true, modifyPrototype = true } = {}) {
  // (whatever `fn` is: what is no function gives one that throws when it is called)
  if (code !== undefined) require('internal/validators').validateString(code, 'code');
  let warned = false;
  function deprecated(...args) {
    if (!process.noDeprecation && emitWarning && !warned) {
      warned = true;
      if (code !== undefined) {
        if (!codesWarned.has(code)) { process.emitWarning(msg, 'DeprecationWarning', code, deprecated); codesWarned.add(code); }
      } else process.emitWarning(msg, 'DeprecationWarning', undefined, deprecated);
    }
    if (new.target) return Reflect.construct(fn, args, new.target);
    return Reflect.apply(fn, this, args);
  }
  if (modifyPrototype) {
    Object.setPrototypeOf(deprecated, fn);
    if (fn.prototype) deprecated.prototype = fn.prototype;
  }
  const length = Object.getOwnPropertyDescriptor(fn, 'length');
  if (length) Object.defineProperty(deprecated, 'length', length);
  return deprecated;
}

/** `deprecate` for what only --pending-deprecation warns about. */
function pendingDeprecate(fn, msg, code) {
  return require('internal/options').getOption('--pending-deprecation') ? deprecate(fn, msg, code, { modifyPrototype: false }) : fn;
}

/** `Class(...args)` without `new`: warns once and makes the instance. */
function deprecateInstantiation(target, code, ...args) {
  if (!process.noDeprecation && !codesWarned.has(code)) {
    codesWarned.add(code);
    process.emitWarning(`Instantiating ${target.name} without the 'new' keyword has been deprecated.`, 'DeprecationWarning', code, target);
  }
  return Reflect.construct(target, args);
}

const kCustomPromisifiedSymbol = Symbol.for('nodejs.util.promisify.custom');
const kCustomPromisifyArgsSymbol = Symbol('customPromisifyArgs');
function promisify(original) {
  validateFunction(original, 'original');
  if (original[kCustomPromisifiedSymbol]) {
    const fn = original[kCustomPromisifiedSymbol];
    validateFunction(fn, 'util.promisify.custom');
    return Object.defineProperty(fn, kCustomPromisifiedSymbol, { value: fn, enumerable: false, writable: false, configurable: true });
  }
  const argumentNames = original[kCustomPromisifyArgsSymbol];
  function fn(...args) {
    return new Promise((resolve, reject) => {
      const returned = Reflect.apply(original, this, [...args, (err, ...values) => {
        if (err) return reject(err);
        if (argumentNames !== undefined && values.length > 1) {
          const obj = {};
          for (let i = 0; i < argumentNames.length; i++) obj[argumentNames[i]] = values[i];
          resolve(obj);
        } else resolve(values[0]);
      }]);
      if (require('util/types').isPromise(returned)) process.emitWarning('Calling promisify on a function that returns a Promise is likely a mistake.', 'DeprecationWarning', 'DEP0174');
    });
  }
  Object.setPrototypeOf(fn, Object.getPrototypeOf(original));
  Object.defineProperty(fn, kCustomPromisifiedSymbol, { value: fn, enumerable: false, writable: false, configurable: true });
  const descriptors = Object.getOwnPropertyDescriptors(original);
  for (const key of Reflect.ownKeys(descriptors)) Object.defineProperty(fn, key, descriptors[key]);
  return fn;
}
promisify.custom = kCustomPromisifiedSymbol;

function once(callback, { preserveReturnValue = false } = {}) {
  let called = false, returnValue;
  return function(...args) {
    if (called) return returnValue;
    called = true;
    const result = Reflect.apply(callback, this, args);
    if (preserveReturnValue) returnValue = result;
    return result;
  };
}

let signalsByNumber;
function getSignalsToNames() {
  if (!signalsByNumber) {
    signalsByNumber = { __proto__: null };
    const { signals } = require('internal/constants').os;
    for (const n of Object.keys(signals)) signalsByNumber[signals[n]] ??= n;
  }
  return signalsByNumber;
}
function convertToValidSignal(signal) {
  const { signals } = require('internal/constants').os;
  if (typeof signal === 'number' && getSignalsToNames()[signal]) return signal;
  if (typeof signal === 'string') {
    const n = signals[signal.toUpperCase()];
    if (n) return n;
  }
  throw new ERR_UNKNOWN_SIGNAL(signal);
}

const experimentalWarnings = new Set();
function emitExperimentalWarning(feature, prefix = '', code, ctor) {
  if (experimentalWarnings.has(feature)) return;
  experimentalWarnings.add(feature);
  process.emitWarning(`${prefix}${feature} is an experimental feature and might change at any time`, 'ExperimentalWarning', code, ctor);
}

/** Whether the innermost caller outside the library is a package's code. */
function isInsideNodeModules() {
  const sites = sys.callSites(30);
  for (let i = 3; i < sites.length; i += 10) if (sites[i] && !String(sites[i]).startsWith('node:')) return /[/\\]node_modules[/\\]/.test(sites[i]);
  return false;
}

const kEnumerableProperty = Object.freeze({ __proto__: null, enumerable: true });
const kEmptyObject = Object.freeze({ __proto__: null });

/** An object with the same values that nobody can change, though one can add others: what `constants` of Node's modules are. */
function fixedValues(values) {
  const out = { __proto__: null };
  for (const key of Object.keys(values)) Object.defineProperty(out, key, { __proto__: null, enumerable: true, value: values[key] });
  return out;
}

const noCount = { __proto__: null, value: 0 };
/** Makes the methods of a class look like those of one in C++: enumerable, and without a count of arguments. */
function likeNative(C) {
  for (const name of Object.getOwnPropertyNames(C.prototype)) {
    if (name === 'constructor') continue;
    Object.defineProperty(C.prototype, name, kEnumerableProperty);
    Object.defineProperty(C.prototype[name], 'length', noCount);
  }
}
/** Gives an object keys, to be in Node's order whenever they get their values. */
function reserve(target, names) { for (const name of names.split(' ')) target[name] = undefined; }
/** Defines a property whose value is computed (by requiring a module) on first use. */
function defineLazyProperties(target, id, keys, enumerable = true) {
  for (const key of keys) defineLazy(target, key, () => require(id)[key], enumerable);
}
/** Lazy properties of the global object: name -> enumerable. */
const lazyGlobals = new Map();
function defineLazy(target, key, load, enumerable = true, writable = true) {
  if (target === globalThis) lazyGlobals.set(key, enumerable);
  if (!writable) {
    const get = () => { const value = load(); Object.defineProperty(target, key, { __proto__: null, value, writable, enumerable }); return value; };
    Object.defineProperty(target, key, { __proto__: null, get, configurable: true, enumerable });
    sys.markLazy(target, key);
    return;
  }
  const data = (value) => ({ __proto__: null, value, writable: true, configurable: true, enumerable });
  const get = () => { const v = load(); if (target === globalThis) lazyGlobals.delete(key); sys.settleLazy(target, key, v); return v; };
  Object.defineProperty(target, key, { __proto__: null, get, set(value) { Object.defineProperty(Object(this) === this ? this : target, key, data(value)); }, configurable: true, enumerable });
  sys.markLazy(target, key);
}
/** Defines a read-only attribute whose value is computed on first use. */
function defineLazyGetter(target, key, load, name = `get ${key}`) {
  let value;
  const get = Object.defineProperty(() => (value ??= load()), 'name', { __proto__: null, value: name });
  Object.defineProperty(target, key, { __proto__: null, get, set: undefined, configurable: true, enumerable: true });
}

class DOMExceptionShim {}
void DOMExceptionShim;

/** Whether the code of the user nearest to this call belongs to a package. */
function isInsideNodeModules() {
  const sites = sys.callSites(16, isInsideNodeModules);
  for (let i = 3; i < sites.length; i += 10) {
    const file = sites[i];
    if (typeof file === 'string' && file !== '' && !file.startsWith('node:')) return /[\\/]node_modules[\\/]/.test(file);
  }
  return false;
}

/** Holds an object weakly while nobody needs it, and strongly between incRef() and decRef(). */
class WeakReference {
  #weak; #strong; #count = 0;
  constructor(object) { this.#weak = new WeakRef(object); }
  incRef() { if (++this.#count === 1) this.#strong = this.#weak.deref(); return this.#count; }
  decRef() { if (--this.#count === 0) this.#strong = undefined; return this.#count; }
  get() { return this.#weak.deref(); }
}

/** Numbers of the encodings, as string_decoder has them. */
const encodingsMap = { __proto__: null, ascii: 0, utf8: 1, base64: 2, utf16le: 3, latin1: 4, hex: 5, buffer: 6, base64url: 7 };
const sizeOf = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array).prototype, 'byteLength').get;
/** The number of bytes of a typed array, also after a program has changed its prototypes: what is written must not get lost by that. */
const byteSize = (bytes) => Reflect.apply(sizeOf, bytes, []);

/** (Most are short, and a look at them takes less than the call.) */
function toUSVString(v) {
  const s = `${v}`;
  if (s.length > 24) return s.toWellFormed();
  for (let i = 0; i < s.length; i++) if ((s.charCodeAt(i) & 0xf800) === 0xd800) return s.toWellFormed();
  return s;
}
module.exports = {
  byteSize,
  encodingsMap, WeakReference, standardStreams: [],
  isInsideNodeModules, kRealpathCache: Symbol('realpathCacheKey'),
  debugPattern, noteDebug, debugNames, whenDebugged, trimOf, randomBytes, randomBelow, normalizeEncoding, assertEncoding, deprecate, pendingDeprecate, deprecateInstantiation, promisify, once, getSignalsToNames, convertToValidSignal, emitExperimentalWarning,
  customInspectSymbol: Symbol.for('nodejs.util.inspect.custom'), customPromisifyArgs: kCustomPromisifyArgsSymbol, kEnumerableProperty, kEmptyObject,
  fixedValues, defineLazyProperties, defineLazy, reserve, likeNative, noCount, lazyGlobals, defineLazyGetter, isWindows: false, isMacOS: false,
  /** Blocks the thread. */
  sleep(msec) {
    require('internal/validators').validateUint32(msec, 'msec');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, msec);
  },
  removeColors: (s) => s.replace(/\u001b\[\d\d?m/g, ''),
  setOwnProperty: (target, key, value) => Object.defineProperty(target, key, { __proto__: null, configurable: true, enumerable: true, value, writable: true }),
  isUnderNodeModules: (file) => /(^|[\\/])node_modules[\\/]/.test(file),
  toUSVString,
  isInsideNodeModules,
  /** What a custom inspection gives for an object that lies too deep to be shown. */
  tooDeep: (object, options) => options.stylize(`[${object.constructor?.name}]`, 'special'),
  noLonger(name) { throw new ERR_NO_LONGER_SUPPORTED(name); },
  bad: (n, t, v) => new ERR_INVALID_ARG_TYPE(n, t, v),
};
