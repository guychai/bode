'use strict';
// Built-in functions that code may call when it must not change anything (throwOnSideEffect). What is not named
// here counts as a side effect. The engine watches assignments itself.
const PURE = 1, CHANGES_THIS = 2, CHANGES_FIRST = 3;
const TypedArray = Object.getPrototypeOf(Uint8Array);
const typed = [Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array, BigInt64Array, BigUint64Array];
const errors = [Error, TypeError, RangeError, SyntaxError, ReferenceError, EvalError, URIError, AggregateError];

const changesThis = {
  __proto__: null,
  Array: 'copyWithin fill pop push reverse shift sort splice unshift', Map: 'clear delete set', Set: 'add clear delete', WeakMap: 'delete set', WeakSet: 'add delete', RegExp: 'exec test compile Symbol.match Symbol.matchAll Symbol.replace Symbol.search Symbol.split',
  TypedArray: 'copyWithin fill reverse set sort setFromBase64 setFromHex', DataView: /^set/, Date: /^set/, ArrayBuffer: 'resize transfer transferToFixedLength',
};
const none = { __proto__: null, Object: '__defineGetter__ __defineSetter__', Math: 'random', Symbol: 'for', Promise: /./, Map: 'getOrInsert getOrInsertComputed', WeakMap: 'getOrInsert getOrInsertComputed' };
const changesFirst = { __proto__: null, Object: 'assign defineProperties defineProperty freeze preventExtensions seal setPrototypeOf', Reflect: 'defineProperty deleteProperty preventExtensions set setPrototypeOf' };
const names = (rule, name) => (rule === undefined ? false : rule instanceof RegExp ? rule.test(name) : rule.split(' ').includes(name));

function teach() {
  const lists = [, [], [], []];
  const add = (fn, kind) => { if (typeof fn === 'function') lists[kind].push(fn); };
  const all = (o, pick) => {
    for (const key of Reflect.ownKeys(o)) {
      const d = Object.getOwnPropertyDescriptor(o, key), kind = pick(typeof key === 'symbol' ? key.description : key);
      if (kind === 0) continue;
      if ('value' in d) add(d.value, kind); else add(d.get, PURE);
    }
  };
  const statics = (name, o) => all(o, (key) => (key === 'prototype' || names(none[name], key) ? 0 : names(changesFirst[name], key) ? CHANGES_FIRST : PURE));
  const methods = (name, o) => all(o, (key) => (key === 'constructor' || names(none[name], key) ? 0 : names(changesThis[name], key) ? CHANGES_THIS : PURE));
  for (const [name, C] of Object.entries({ Object, Array, Map, Set, WeakMap, WeakSet, RegExp, TypedArray, DataView, Date, ArrayBuffer, String, Number, Boolean, BigInt, Symbol })) { add(C, PURE); statics(name, C); methods(name, C.prototype); }
  for (const C of [...typed, ...errors]) { add(C, PURE); methods('', C.prototype); }
  statics('Math', Math); statics('Reflect', Reflect); statics('JSON', JSON);
  for (const fn of [parseInt, parseFloat, isNaN, isFinite, decodeURI, decodeURIComponent, encodeURI, encodeURIComponent, escape, unescape, WeakRef, WeakRef.prototype.deref, sys.debugVar]) add(fn, PURE);
  for (const key of ['apply', 'bind', 'call', 'toString', Symbol.hasInstance]) add(Function.prototype[key], PURE);
  // iterators and generators move on
  const advance = (it) => { for (let o = Object.getPrototypeOf(it); o !== null && o !== Object.prototype; o = Object.getPrototypeOf(o)) methodsOfIterator(o); };
  const methodsOfIterator = (o) => all(o, (key) => (key === 'constructor' ? 0 : key === 'Symbol.iterator' ? PURE : CHANGES_THIS));
  for (const it of [[].values(), new Map().keys(), new Set().keys(), ''[Symbol.iterator](), /a/[Symbol.matchAll](''), (function* () {})()]) advance(it); // eslint-disable-line require-yield
  for (const kind of [PURE, CHANGES_THIS, CHANGES_FIRST]) sys.debugPure(lists[kind], kind);
}
module.exports = { teach };
