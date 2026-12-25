'use strict';
// Web IDL: turning JavaScript values into the types an interface declares. Every converter takes (value, { prefix, context, code, ... }).

const none = Object.freeze({ __proto__: null });
const { isView } = ArrayBuffer;
const { apply } = Reflect;
const getter = (proto, name) => Object.getOwnPropertyDescriptor(proto, name).get;
const TypedArrayPrototype = Object.getPrototypeOf(Uint8Array.prototype);
const brandOf = getter(TypedArrayPrototype, Symbol.toStringTag), bufferOfArray = getter(TypedArrayPrototype, 'buffer'), bufferOfView = getter(DataView.prototype, 'buffer');
const isResizable = getter(ArrayBuffer.prototype, 'resizable'), isGrowable = getter(SharedArrayBuffer.prototype, 'growable');
const noArgs = [];

/** A TypeError that says what was wrong with which argument. */
function makeException(message, options = none) {
  const prefix = options.prefix ? `${options.prefix}: ` : '', context = options.context?.length === 0 ? '' : `${options.context ?? 'Value'} `;
  const e = new TypeError(`${prefix}${context}${message}`);
  Object.defineProperty(e, 'code', { __proto__: null, value: options.code || 'ERR_INVALID_ARG_TYPE', writable: true, enumerable: true, configurable: true });
  return e;
}
const within = (options, context = options.context, code = options.code) => ({
  prefix: options.prefix, context, code, enforceRange: options.enforceRange, clamp: options.clamp, allowShared: options.allowShared, allowResizable: options.allowResizable,
});

const kTypes = { __proto__: null, undefined: 'Undefined', boolean: 'Boolean', string: 'String', symbol: 'Symbol', number: 'Number', bigint: 'BigInt' };
const type = (V) => (V === null ? 'Null' : kTypes[typeof V] ?? 'Object');

// ---- numbers

function toNumber(V, options) {
  if (typeof V === 'bigint') throw makeException('is a BigInt and cannot be converted to a number.', options);
  if (typeof V === 'symbol') throw makeException('is a Symbol and cannot be converted to a number.', options);
  return +V;
}
/** The nearest integer; the even one of two that are equally near. */
function evenRound(x) {
  const i = Math.trunc(x), rest = Math.abs(x % 1);
  return (rest < 0.5 || (rest === 0.5 && i % 2 === 0) ? i : i + Math.sign(x)) + 0;
}
function convertToInt(V, bitLength, signedness = 'unsigned', options = none) {
  const signed = signedness === 'signed';
  let upper, lower;
  if (bitLength === 64) { upper = Number.MAX_SAFE_INTEGER; lower = signed ? Number.MIN_SAFE_INTEGER : 0; } else if (signed) { lower = -(2 ** (bitLength - 1)); upper = 2 ** (bitLength - 1) - 1; } else { lower = 0; upper = 2 ** bitLength - 1; }
  // most values need no look at the options
  if (typeof V === 'number' && Number.isInteger(V) && V >= lower && V <= upper) return V + 0;
  let x = toNumber(V, options);
  if (options.enforceRange) {
    if (!Number.isFinite(x)) throw makeException('is not a finite number.', options);
    x = Math.trunc(x) + 0;
    if (x < lower || x > upper) throw makeException(`is outside the expected range of ${lower} to ${upper}.`, within(options, options.context, 'ERR_OUT_OF_RANGE'));
    return x;
  }
  if (options.clamp && !Number.isNaN(x)) return evenRound(Math.min(Math.max(x, lower), upper));
  if (!Number.isFinite(x)) return 0;
  x = Math.trunc(x) + 0;
  if (x >= lower && x <= upper) return x;
  const wrapped = signed ? BigInt.asIntN(bitLength, BigInt(x)) : BigInt.asUintN(bitLength, BigInt(x));
  return Number(wrapped);
}
const integer = (bitLength, signedness) => (V, options = none) => convertToInt(V, bitLength, signedness, options);

// ---- composed types

const toString = (V, options) => { if (typeof V === 'symbol') throw makeException('is a Symbol and cannot be converted to a string.', options); return String(V); };

function requiredArguments(length, required, options = none) {
  if (length < required) throw makeException(`${required} argument${required === 1 ? '' : 's'} required, but only ${length} present.`, within(options, '', 'ERR_MISSING_ARGS'));
}
function createEnumConverter(name, values) {
  const all = new Set(values);
  return (V, options = none) => {
    const S = toString(V, options);
    if (!all.has(S)) throw makeException(`'${S}' is not a valid enum value of type ${name}.`, within(options, options.context, 'ERR_INVALID_ARG_VALUE'));
    return S;
  };
}
/** push() that no setter on Array.prototype hears of. */
const put = (a, value) => { Object.defineProperty(a, a.length, { __proto__: null, value, writable: true, enumerable: true, configurable: true }); };
const own = (o, k) => (Object.hasOwn(o, k) ? o[k] : undefined);
/** members: { key, converter, defaultValue, required, validator }, or an array of those for each dictionary, the base first. They are read in that order, sorted by key. */
function createDictionaryConverter(dictionaryName, members) {
  const all = [];
  let strict = false;
  for (const dictionary of Array.isArray(members[0]) ? members : [members]) {
    for (const m of dictionary.toSorted((a, b) => (a.key === b.key ? 0 : a.key < b.key ? -1 : 1))) {
      const member = { __proto__: null };
      for (const k of ['key', 'converter', 'defaultValue', 'required', 'validator']) member[k] = own(m, k);
      if (typeof member.defaultValue === 'function' || member.required) strict = true;
      put(all, member);
    }
  }
  return (V, options = none) => {
    if (V != null && type(V) !== 'Object') throw makeException('cannot be converted to a dictionary', options);
    const out = { __proto__: null };
    if (V == null && !strict) return out;
    for (let i = 0; i < all.length; i++) {
      const { key, converter, defaultValue, required, validator } = all[i], value = V == null ? undefined : V[key];
      if (value !== undefined) {
        const converted = converter(value, within(options, options.context ? `${key} in ${options.context}` : key));
        validator?.(converted, V);
        out[key] = converted;
      } else if (typeof defaultValue === 'function') out[key] = defaultValue();
      else if (required) throw makeException(`cannot be converted to '${dictionaryName}' because '${key}' is required in '${dictionaryName}'.`, within(options, options.context, 'ERR_MISSING_OPTION'));
    }
    return out;
  };
}
function createSequenceConverter(converter) {
  return (V, options = none, method = undefined) => {
    const bad = () => makeException('cannot be converted to sequence.', options);
    if (type(V) !== 'Object') throw bad();
    method ??= V[Symbol.iterator];
    if (typeof method !== 'function') throw bad();
    const iterator = apply(method, V, noArgs);
    if (type(iterator) !== 'Object') throw bad();
    const { next } = iterator, out = [];
    if (typeof next !== 'function') throw bad();
    for (;;) {
      const step = apply(next, iterator, noArgs);
      if (type(step) !== 'Object') throw bad();
      if (step.done) return out;
      put(out, converter(step.value, within(options, `${options.context ?? 'Value'}[${out.length}]`)));
    }
  };
}
const createInterfaceConverter = (name, brandCheck) => (V, options = none) => { if (brandCheck(V)) return V; throw makeException(`is not of type ${name}.`, options); };

// ---- bytes

const kResizable = 'is backed by a resizable ArrayBuffer, which is not allowed.', kGrowable = 'is backed by a growable SharedArrayBuffer, which is not allowed.', kShared = 'is a view on a SharedArrayBuffer, which is not allowed.';
const bufferOf = (V) => apply(apply(brandOf, V, noArgs) === undefined ? bufferOfView : bufferOfArray, V, noArgs);
/** Whether an ArrayBuffer can be resized; undefined for anything else. */
const resizable = (B) => { try { return apply(isResizable, B, noArgs); } catch { return undefined; } };
const growable = (B) => { try { return apply(isGrowable, B, noArgs); } catch { return undefined; } };
/** Checks a buffer behind a view; `shared` is the text for a SharedArrayBuffer where it is not allowed. */
function checkBacking(buffer, options, allowShared) {
  const r = resizable(buffer);
  if (r === undefined) {
    if (!allowShared) throw makeException(kShared, options);
    if (!options.allowResizable && growable(buffer)) throw makeException(kGrowable, options);
  } else if (r && !options.allowResizable) throw makeException(kResizable, options);
}
/** BufferSource and [AllowShared] BufferSource. */
const bufferSource = (shared, kinds) => (V, options = none) => {
  if (isView(V)) { checkBacking(bufferOf(V), options, shared); return V; }
  if (resizable(V) === undefined && !(shared && growable(V) !== undefined)) throw makeException(`is not instance of ${kinds}, or DataView.`, options);
  checkBacking(V, options, shared);
  return V;
};

const DOMString = (V, options = none) => toString(V, options);
const object = (V, options = none) => { if (type(V) !== 'Object') throw makeException('is not an object.', options); return V; };
const signals = () => createInterfaceConverter('AbortSignal', require('internal/abort_controller').isAbortSignal);
const converters = {
  '__proto__': null,
  'boolean': (V) => !!V,
  object,
  'octet': integer(8), 'unsigned short': integer(16), 'unsigned long': integer(32), 'long long': integer(64, 'signed'),
  DOMString,
  'USVString': (V, options = none) => toString(V, options).toWellFormed(),
  'ArrayBufferView': (V, options = none) => {
    if (!isView(V)) throw makeException('is not an ArrayBufferView.', options);
    checkBacking(bufferOf(V), options, options.allowShared);
    return V;
  },
  'Uint8Array': (V, options = none) => {
    if (!isView(V) || apply(brandOf, V, noArgs) !== 'Uint8Array') throw makeException('is not an Uint8Array object.', options);
    checkBacking(bufferOf(V), options, options.allowShared);
    return V;
  },
  'BufferSource': bufferSource(false, 'ArrayBuffer, Buffer, TypedArray'),
  'AllowSharedBufferSource': bufferSource(true, 'ArrayBuffer, SharedArrayBuffer, Buffer, TypedArray'),
  'sequence<DOMString>': createSequenceConverter(DOMString),
  'sequence<object>': createSequenceConverter(object),
  'AbortSignal': (V, options = none) => signals()(V, options),
};
converters.StructuredSerializeOptions = createDictionaryConverter('StructuredSerializeOptions', [{ key: 'transfer', converter: converters['sequence<object>'], defaultValue: () => [] }]);

module.exports = { converters, convertToInt, createDictionaryConverter, createEnumConverter, createInterfaceConverter, createSequenceConverter, makeException, requiredArguments, type };
