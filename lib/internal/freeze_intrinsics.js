'use strict';
// --frozen-intrinsics: the objects of the language, and the console, cannot be changed any more. Follows Node's
// lib/internal/freeze_intrinsics.js, which comes from Caja and SES.

/**
 * Assigning to an object must still be able to hide what it inherits, so `toString = …` keeps working. A frozen data
 * property would forbid it; an accessor that defines the property where it is assigned does not.
 */
function allowOverrides(proto) {
  for (const key of Reflect.ownKeys(proto)) {
    const desc = Object.getOwnPropertyDescriptor(proto, key);
    if (!('value' in desc) || !desc.configurable) continue;
    const { value } = desc;
    const get = () => value;
    get.value = value; // for deepFreeze() to find
    Object.defineProperty(proto, key, {
      __proto__: null, enumerable: desc.enumerable, configurable: true, get,
      set(next) {
        if (this === proto) throw new TypeError(`Cannot assign to read only property '${String(key)}' of object '${proto}'`);
        if (Object.hasOwn(this, key)) this[key] = next;
        else Object.defineProperty(this, key, { __proto__: null, value: next, writable: true, enumerable: true, configurable: true });
      },
    });
  }
}

/** Freezes `roots` and everything that can be reached from them through properties and prototypes. */
function deepFreeze(roots) {
  const found = new Set(roots);
  const add = (v) => { if (Object(v) === v) found.add(v); };
  for (const object of found) { // sees those added meanwhile
    Object.freeze(object);
    add(Object.getPrototypeOf(object));
    for (const key of Reflect.ownKeys(object)) {
      const { value, get, set } = Object.getOwnPropertyDescriptor(object, key);
      add(value); add(get); add(set);
    }
  }
}

module.exports = function freezeIntrinsics() {
  const names = ['Object', 'Function', 'Boolean', 'Symbol', 'Error', 'AggregateError', 'EvalError', 'RangeError', 'ReferenceError', 'SyntaxError', 'TypeError', 'URIError',
    'Number', 'BigInt', 'Date', 'String', 'RegExp', 'Array', 'Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array',
    'Float16Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array', 'Map', 'Set', 'WeakMap', 'WeakSet', 'ArrayBuffer', 'SharedArrayBuffer', 'DataView',
    'WeakRef', 'FinalizationRegistry', 'Iterator', 'Promise'];
  const others = ['Proxy', 'eval', 'isFinite', 'isNaN', 'parseFloat', 'parseInt', 'decodeURI', 'decodeURIComponent', 'encodeURI', 'encodeURIComponent', 'escape', 'unescape',
    'Math', 'Atomics', 'JSON', 'Reflect', 'clearImmediate', 'clearInterval', 'clearTimeout', 'setImmediate', 'setInterval', 'setTimeout', 'console', 'WebAssembly', 'Intl', 'Temporal'];
  const { getPrototypeOf } = Object;
  const classes = names.map((name) => globalThis[name]);
  const roots = [...classes, ...others.map((name) => globalThis[name])].filter((v) => v !== undefined);
  const generator = getPrototypeOf(function* () { /* nothing */ }), asyncGenerator = getPrototypeOf(async function* () { /* nothing */ });
  const inherited = [
    ...classes.map((C) => C.prototype), getPrototypeOf(Int8Array.prototype),
    getPrototypeOf(''[Symbol.iterator]()), getPrototypeOf(/a/[Symbol.matchAll]('')), getPrototypeOf([][Symbol.iterator]()), getPrototypeOf(new Map().keys()), getPrototypeOf(new Set().keys()),
    getPrototypeOf(Iterator.from({ next() { /* nothing */ } })), getPrototypeOf([].values().map((v) => v)),
    generator, generator.prototype, asyncGenerator, asyncGenerator.prototype, getPrototypeOf(asyncGenerator.prototype), getPrototypeOf(async () => { /* nothing */ }),
    console.Console.prototype,
    ...(typeof WebAssembly === 'undefined' ? [] : ['Module', 'Instance', 'Table', 'Memory', 'CompileError', 'LinkError', 'RuntimeError'].map((n) => WebAssembly[n].prototype)),
    ...['Collator', 'DateTimeFormat', 'ListFormat', 'NumberFormat', 'PluralRules', 'RelativeTimeFormat'].map((n) => Intl[n].prototype),
    ...['Duration', 'Instant', 'PlainDate', 'PlainDateTime', 'PlainMonthDay', 'PlainTime', 'PlainYearMonth', 'ZonedDateTime'].map((n) => Temporal[n].prototype),
  ];
  // Buffer may be loaded after this, and has a from() and an of() of its own
  for (const object of new Set([...inherited, getPrototypeOf(Int8Array)])) allowOverrides(object);
  deepFreeze([...inherited, ...roots, getPrototypeOf(Int8Array), generator.constructor, asyncGenerator.constructor, getPrototypeOf(async () => { /* nothing */ }).constructor]);
  Object.defineProperty(globalThis, 'globalThis', { __proto__: null, value: globalThis, writable: false, configurable: false });
};
