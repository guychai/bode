'use strict';
// The built-in objects under the names that Node's own library knows them by, `ArrayPrototypeSlice(list, 1)` for `list.slice(1)`: for tests that
// reach them with --expose-internals. The library here has no use for it. As in Node, what programs change later does not change these.
const p = { __proto__: null };
const { apply, defineProperty, getOwnPropertyDescriptor, ownKeys } = Reflect;
const { bind, call, apply: applyTo } = Function.prototype;
const uncurryThis = apply(bind, bind, [call]), applyBind = apply(bind, bind, [applyTo]);
Object.assign(p, { uncurryThis, applyBind });

const nameOf = (key) => (typeof key === 'symbol' ? `Symbol${key.description[7].toUpperCase()}${key.description.slice(8)}` : `${key[0].toUpperCase()}${key.slice(1)}`);
/** Functions that take any number of arguments are there once more, with a list of them. */
const lists = new Set(['ArrayOf', 'ArrayPrototypePush', 'ArrayPrototypeUnshift', 'MathHypot', 'MathMax', 'MathMin', 'StringFromCharCode', 'StringFromCodePoint', 'StringPrototypeConcat', 'TypedArrayOf']);
/** `how`: whether functions are taken as they are ('plain'), always called on `from` ('bound'), or take what they are called on as their first argument ('uncurried'). */
function copy(from, prefix, how) {
  const own = (f) => (how === 'uncurried' ? uncurryThis(f) : how === 'bound' ? apply(bind, f, [from]) : f);
  for (const key of ownKeys(from)) {
    const { get, set, ...desc } = getOwnPropertyDescriptor(from, key), name = nameOf(key);
    if (get !== undefined) {
      defineProperty(p, `${prefix}Get${name}`, { __proto__: null, value: uncurryThis(get), enumerable: desc.enumerable });
      if (set !== undefined) defineProperty(p, `${prefix}Set${name}`, { __proto__: null, value: uncurryThis(set), enumerable: desc.enumerable });
      continue;
    }
    const { value } = desc, whole = `${prefix}${name}`;
    defineProperty(p, whole, { __proto__: null, ...desc, value: typeof value === 'function' ? own(value) : value });
    if (lists.has(whole)) defineProperty(p, `${whole}Apply`, { __proto__: null, ...desc, value: how === 'uncurried' ? applyBind(value) : applyBind(value, from) });
  }
}

p.Proxy = Proxy;
p.globalThis = globalThis;
for (const f of [decodeURI, decodeURIComponent, encodeURI, encodeURIComponent, escape, eval, unescape]) p[f.name] = f; // eslint-disable-line no-eval
for (const name of ['Atomics', 'JSON', 'Math', 'Proxy', 'Reflect']) copy(globalThis[name], name, 'plain');
for (const name of ['AggregateError', 'Array', 'ArrayBuffer', 'BigInt', 'BigInt64Array', 'BigUint64Array', 'Boolean', 'DataView', 'Date', 'Error', 'EvalError', 'FinalizationRegistry',
  'Float16Array', 'Float32Array', 'Float64Array', 'Function', 'Int16Array', 'Int32Array', 'Int8Array', 'Iterator', 'Map', 'Number', 'Object', 'RangeError', 'ReferenceError', 'RegExp', 'Set', 'String',
  'Symbol', 'SyntaxError', 'TypeError', 'URIError', 'Uint16Array', 'Uint32Array', 'Uint8Array', 'Uint8ClampedArray', 'WeakMap', 'WeakRef', 'WeakSet', 'Promise']) {
  const C = p[name] = globalThis[name];
  copy(C, name, name === 'Promise' ? 'bound' : 'plain');
  copy(C.prototype, `${name}Prototype`, 'uncurried');
}
const protoOf = Reflect.getPrototypeOf;
const asyncGenerator = async function* () {};
p.TypedArray = protoOf(Uint8Array);
copy(p.TypedArray, 'TypedArray', 'uncurried');
for (const [name, prototype] of Object.entries({
  TypedArray: p.TypedArray.prototype, ArrayIterator: protoOf([][Symbol.iterator]()), StringIterator: protoOf(''[Symbol.iterator]()), MapIterator: protoOf(new Map().entries()),
  SetIterator: protoOf(new Set().values()), RegExpStringIterator: protoOf(''.matchAll(/./g)), AsyncFunction: protoOf(async () => {}), AsyncGeneratorFunction: protoOf(asyncGenerator),
  GeneratorFunction: protoOf(function* () {}), AsyncIterator: protoOf(protoOf(protoOf(asyncGenerator()))), IteratorHelper: protoOf(new Set().values().map((x) => x)),
  WrapForValidIterator: protoOf(Iterator.from({ next() {} })),
})) {
  defineProperty(p, `${name}Prototype`, { __proto__: null, value: prototype, enumerable: true });
  copy(prototype, `${name}Prototype`, 'uncurried');
}

// ---- what stays as it is, whatever a program does to the prototypes

const safeIterator = (iterate, next) => class SafeIterator {
  constructor(iterable) { this._iterator = iterate(iterable); }
  next() { return next(this._iterator); }
  [Symbol.iterator]() { return this; }
};
const { ArrayPrototypeSymbolIterator, ArrayIteratorPrototypeNext, StringPrototypeSymbolIterator, StringIteratorPrototypeNext, PromisePrototypeThen, PromiseResolve, RegExpPrototypeExec, ArrayPrototypeSlice, ArrayPrototypePushApply } = p;
const SafeArrayIterator = safeIterator(ArrayPrototypeSymbolIterator, ArrayIteratorPrototypeNext), SafeStringIterator = safeIterator(StringPrototypeSymbolIterator, StringIteratorPrototypeNext);

function copyMissing(from, to, change = (desc) => desc) {
  for (const key of ownKeys(from)) if (getOwnPropertyDescriptor(to, key) === undefined) defineProperty(to, key, { __proto__: null, ...change(getOwnPropertyDescriptor(from, key)) });
}
/** Gives `safe`, a class that extends `unsafe`, all that it would inherit; `next` is that of the iterators that its methods make. */
function makeSafe(unsafe, safe, next) {
  const dummy = next && new unsafe(); // eslint-disable-line new-cap
  copyMissing(unsafe.prototype, safe.prototype, (desc) => {
    const { value } = desc;
    if (!next || typeof value !== 'function' || value.length !== 0 || apply(value, dummy, [])?.next !== next) return desc;
    const Own = safeIterator(uncurryThis(value), uncurryThis(next));
    return { ...desc, value() { return new Own(this); } };
  });
  copyMissing(unsafe, safe);
  Object.setPrototypeOf(safe.prototype, null);
  Object.freeze(safe.prototype);
  return Object.freeze(safe);
}
const safe = (C, S, iterator) => makeSafe(C, S, iterator && protoOf(iterator).next);
const SafePromise = safe(Promise, class SafePromise extends Promise { constructor(executor) { super(executor); } }); // eslint-disable-line no-useless-constructor
const each = (promises, mapFn, i) => (mapFn != null ? mapFn(promises[i], i) : promises[i]);
const safePromises = (promises, mapFn) => {
  const out = [];
  for (let i = 0; i < promises.length; i++) { const promise = PromiseResolve(each(promises, mapFn, i)); out[i] = new SafePromise((a, b) => PromisePrototypeThen(promise, a, b)); }
  return new SafeArrayIterator(out);
};
// (a promise of the program's own kind comes out)
const combined = (name) => (promises, mapFn) => new Promise((a, b) => SafePromise[name](safePromises(promises, mapFn)).then(a, b));
/** Settled when all of them are: `done(i, value)` is called for each. */
const counted = (promises, mapFn, done, end, failed) => {
  let left = promises.length;
  if (left === 0) end();
  const { length } = promises;
  for (let i = 0; i < length; i++) {
    const settled = (value) => { done(i, value); if (--left === 0) end(); };
    PromisePrototypeThen(PromiseResolve(each(promises, mapFn, i)), settled, failed ?? settled);
  }
};
const nothing = () => {};

Object.assign(p, {
  SafeArrayIterator, SafeStringIterator, makeSafe,
  SafeMap: safe(Map, class SafeMap extends Map {}, new Map().entries()), SafeWeakMap: safe(WeakMap, class SafeWeakMap extends WeakMap {}),
  SafeSet: safe(Set, class SafeSet extends Set {}, new Set().values()), SafeWeakSet: safe(WeakSet, class SafeWeakSet extends WeakSet {}),
  SafeFinalizationRegistry: safe(FinalizationRegistry, class SafeFinalizationRegistry extends FinalizationRegistry {}), SafeWeakRef: safe(WeakRef, class SafeWeakRef extends WeakRef {}),
  SafePromiseAll: combined('all'), SafePromiseAllSettled: combined('allSettled'), SafePromiseAny: combined('any'), SafePromiseRace: combined('race'),
  SafePromisePrototypeFinally: (promise, onFinally) => new Promise((a, b) => new SafePromise((c, d) => PromisePrototypeThen(promise, c, d)).finally(onFinally).then(a, b)),
  SafePromiseAllReturnArrayLike: (promises, mapFn) => new Promise((resolve, reject) => {
    const out = Object.setPrototypeOf(new Array(promises.length), null);
    counted(promises, mapFn, (i, value) => { out[i] = value; }, () => resolve(out), reject);
  }),
  SafePromiseAllReturnVoid: (promises, mapFn) => new Promise((resolve, reject) => counted(promises, mapFn, nothing, resolve, reject)),
  SafePromiseAllSettledReturnVoid: (promises, mapFn) => new Promise((resolve) => counted(promises, mapFn, nothing, resolve)),
  /** A pattern that works as it does now, whatever happens to RegExp.prototype. */
  hardenRegExp(pattern) {
    const own = { constructor: { [Symbol.species]: class { constructor(like, flags) { return p.hardenRegExp(new RegExp(like, flags)); } } } };
    for (const key of ownKeys(RegExp.prototype)) {
      const desc = original[key];
      if (Object.hasOwn(own, key) || key === 'compile' || key === 'test' || key === 'toString') continue;
      own[key] = desc.get === undefined ? desc.value : apply(desc.get, pattern, []);
    }
    for (const key of ownKeys(own)) defineProperty(pattern, key, { __proto__: null, configurable: true, value: own[key] });
    return pattern;
  },
  SafeStringPrototypeSearch(str, regexp) { regexp.lastIndex = 0; const match = RegExpPrototypeExec(regexp, str); return match ? match.index : -1; },
  /** A call takes only so many arguments. */
  SafeArrayPrototypePushApply(list, items) {
    let length = 0;
    for (let i = 0; i === 0 || i < items.length; i += 0x10000) length = ArrayPrototypePushApply(list, items.length <= 0x10000 ? items : ArrayPrototypeSlice(items, i, i + 0x10000));
    return length;
  },
});
const original = Object.getOwnPropertyDescriptors(RegExp.prototype);
module.exports = Object.freeze(p);
