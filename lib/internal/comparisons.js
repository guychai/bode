'use strict';
// Deep equality: loose, partial, strict, and strict without prototypes. The order in which members of
// sets and maps are matched can be observed through getters and proxies, and is Node's.
const LOOSE = 0, PARTIAL = 1, STRICT = 2, NO_PROTO = 3;
const PLAIN = 0, ARRAY = 1, SET = 2, MAP = 3; // what there is besides properties
const tag = Symbol.toStringTag;
const isEnumerable = Function.prototype.call.bind(Object.prototype.propertyIsEnumerable);
const describe = Function.prototype.call.bind(Object.prototype.toString);
const viewTag = Function.prototype.call.bind(Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array).prototype, tag).get);
const isObject = (v) => typeof v === 'object' && v !== null;
const kindOf = (v) => (isObject(v) ? sys.kindOf(v) : undefined);
const isBuffer = (kind) => kind === 'ArrayBuffer' || kind === 'SharedArrayBuffer';
const boxes = { __proto__: null, Number, String, Boolean, BigInt, Symbol };
const known = new Set([Array, ArrayBuffer, Buffer, Float16Array, BigInt, BigInt64Array, BigUint64Array, Boolean, DataView, Date, Error, Float32Array, Float64Array, Function, Int8Array, Int16Array, Int32Array, Map, Number, Object, Promise, RegExp, Set, String, Symbol, Uint8Array, Uint16Array, Uint32Array, Uint8ClampedArray, WeakMap, WeakSet]);
const bytesOf = (v) => (ArrayBuffer.isView(v) ? new Uint8Array(v.buffer, v.byteOffset, v.byteLength) : new Uint8Array(v));
const sameBytes = (a, b) => a.byteLength === b.byteLength && sys.compare(bytesOf(a), bytesOf(b)) === 0;
const symbolsOf = (o) => { const all = Object.getOwnPropertySymbols(o); return all.length === 0 ? all : all.filter((s) => isEnumerable(o, s)); };

/** Whether the bytes of `b` are found in `a`, in order. */
function partBytes(a, b) {
  let at = 0;
  for (let i = 0; i < b.length; i++) {
    while (a[at] !== b[i]) if (++at > a.length - b.length + i) return false;
    at++;
  }
  return a.length >= b.length;
}
function sameBox(kind, a, b) {
  const value = Function.prototype.call.bind(boxes[kind].prototype.valueOf);
  return kindOf(b) === kind && Object.is(value(a), value(b));
}

function same(a, b, mode, memo) {
  if (a === b) return a !== 0 || mode === LOOSE || Object.is(a, b);
  if (mode === LOOSE) {
    // eslint-disable-next-line eqeqeq
    if (!isObject(a)) return !isObject(b) && (a == b || (a !== a && b !== b));
    if (!isObject(b)) return false;
  } else if (typeof a === 'number') return a !== a && b !== b;
  else if (!isObject(a) || !isObject(b)) return false;
  return sameObjects(a, b, mode, memo);
}
const otherTag = (a, b) => a[tag] !== b[tag];
const otherKind = (text, a, b) => (a[tag] !== undefined && b[tag] !== undefined ? a[tag] !== b[tag] : text !== describe(b));

function sameObjects(a, b, mode, memo) {
  if (mode === STRICT) {
    if (known.has(a.constructor) || (a.constructor !== undefined && !Object.hasOwn(a, 'constructor'))) { if (a.constructor !== b.constructor) return false; } else if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  }
  // sizes that cannot match
  const off = (x, y) => (mode === PARTIAL ? x < y : x !== y);
  const extra = (o) => { const keys = sys.ownNonIndex(o, false) ?? Object.keys(o).filter((k) => !/^(?:0|[1-9]\d*)$/.test(k)).concat(symbolsOf(o)); return mode === LOOSE ? keys.filter((k) => typeof k !== 'symbol') : keys; };
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || off(a.length, b.length) || otherTag(a, b)) return false;
    const keys = extra(b);
    return (mode === PARTIAL || keys.length === extra(a).length) && sameKeys(a, b, mode, memo, ARRAY, keys);
  }
  let text;
  if (a[tag] === undefined && (text = describe(a)) === '[object Object]') return !otherKind(text, a, b) && sameKeys(a, b, mode, memo, PLAIN);
  const kind = kindOf(a), other = kindOf(b);
  if (kind === 'Set' || kind === 'Map') return other === kind && !off(a.size, b.size) && !otherTag(a, b) && sameKeys(a, b, mode, memo, kind === 'Set' ? SET : MAP);
  if (ArrayBuffer.isView(a)) {
    const type = viewTag(a);
    if (type !== viewTag(b)) return false;
    if (mode === PARTIAL && a.byteLength !== b.byteLength) { if (!partBytes(bytesOf(a), bytesOf(b))) return false; } else if (mode === LOOSE && type?.startsWith('Float')) {
      // by value: 0 and -0 are the same
      if (a.length !== b.length) return false;
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    } else if (!sameBytes(a, b)) return false;
    const keys = extra(b);
    return (mode === PARTIAL || keys.length === extra(a).length) && sameKeys(a, b, mode, memo, PLAIN, keys);
  }
  if (kind === 'Date') {
    if (other !== 'Date' || otherTag(a, b) || !Object.is(Date.prototype.getTime.call(a) + 0, Date.prototype.getTime.call(b) + 0)) return false;
  } else if (kind === 'RegExp') {
    if (other !== 'RegExp' || a.source !== b.source || a.flags !== b.flags || a.lastIndex !== b.lastIndex || otherTag(a, b)) return false;
  } else if (isBuffer(kind)) {
    if (!isBuffer(other) || otherTag(a, b)) return false;
    if (mode !== PARTIAL || a.byteLength === b.byteLength ? !sameBytes(a, b) : !partBytes(bytesOf(a), bytesOf(b))) return false;
  } else if (otherKind(text ?? describe(a), a, b) || Array.isArray(b) || ArrayBuffer.isView(b) || ['Set', 'Map', 'Date', 'RegExp'].includes(other) || isBuffer(other)) return false;
  else if (kind === 'Error' || a instanceof Error) {
    // not the stack, which may differ between errors that are otherwise the same
    if (!(other === 'Error' || b instanceof Error)) return false;
    for (const name of ['message', 'name', 'cause', 'errors']) {
      if (isEnumerable(b, name) || (mode === PARTIAL && (b[name] === undefined || (name === 'message' && b[name] === '')))) continue;
      if (!same(a[name], b[name], mode, memo)) return false;
    }
    const caused = Object.hasOwn(b, 'cause');
    if (caused !== Object.hasOwn(a, 'cause') && (mode !== PARTIAL || caused)) return false;
  } else if (kind in boxes) { if (!sameBox(kind, a, b)) return false; } else if (keys.equal?.(a, b, (x, y) => same(x, y, mode, memo)) === false) return false;
  else if (isURL(a)) { if (!isURL(b) || a.href !== b.href) return false; } else if (other in boxes || other === 'Error' || b instanceof Error || kind === 'WeakMap' || kind === 'WeakSet' || kind === 'Promise') return false;
  return sameKeys(a, b, mode, memo, PLAIN);
}
/** internal/crypto/keys puts its own comparison here when it is loaded: before that there are no keys, and nobody else can tell what is one. Their tag says nothing, as anybody can change it. */
const keys = { equal: undefined };
const isURL = (v) => typeof v.href === 'string' && require('internal/url').isURL(v);

/** Own enumerable properties, then the content. `keys` are those of `b` when the caller has compared their number. */
function sameKeys(a, b, mode, memo, content, keys) {
  let keysA;
  if (keys === undefined) {
    keys = Object.keys(b);
    if (mode === PARTIAL) keys.push(...symbolsOf(b));
    else {
      keysA = Object.keys(a);
      if (keysA.length !== keys.length) return false;
      if (mode !== LOOSE) {
        keysA.push(...symbolsOf(a));
        keys.push(...symbolsOf(b));
        if (keysA.length !== keys.length) return false;
      }
    }
  }
  if (keys.length === 0 && (content === PLAIN || (content === ARRAY && b.length === 0) || b.size === 0)) return true;
  if (memo === null) return sameContent(a, b, mode, keysA, keys, memo, content);
  // the pairs being compared, to notice cycles; few need more than two
  if (memo === undefined) return sameContent(a, b, mode, keysA, keys, { a, b, c: undefined, d: undefined, deep: false, set: undefined }, content);
  if (memo.set === undefined) {
    if (!memo.deep) {
      if (memo.a === a) return memo.b === b;
      if (memo.b === b) return false;
      memo.c = a;
      memo.d = b;
      memo.deep = true;
      const result = sameContent(a, b, mode, keysA, keys, memo, content);
      memo.deep = false;
      if (memo.set !== undefined) { memo.set.delete(memo.c); memo.set.delete(memo.d); }
      return result;
    }
    memo.set = new Set([memo.a, memo.b, memo.c, memo.d]);
  }
  const { set } = memo, size = set.size;
  set.add(a).add(b);
  if (set.size !== size + 2) return set.size === size;
  const result = sameContent(a, b, mode, keysA, keys, memo, content);
  set.delete(a);
  set.delete(b);
  return result;
}

function sameContent(a, b, mode, keysA, keys, memo, content) {
  let i = 0;
  if (keysA !== undefined) for (; i < keys.length && keysA[i] === keys[i]; i++) if (!same(a[keys[i]], b[keys[i]], mode, memo)) return false;
  for (; i < keys.length; i++) {
    const found = Object.getOwnPropertyDescriptor(a, keys[i]);
    if (found === undefined || !found.enumerable) return false;
    if (!same(found.writable !== undefined ? found.value : a[keys[i]], b[keys[i]], mode, memo)) return false;
  }
  if (content === ARRAY) return mode === PARTIAL ? partArray(a, b, mode, memo) : sameArray(a, b, mode, memo);
  if (content === SET) return sameSets(a, b, mode, memo);
  return content !== MAP || sameMaps(a, b, mode, memo);
}

// ---- arrays

const isHole = (list, i) => list[i] === undefined && !Object.hasOwn(list, i);
function sameArray(a, b, mode, memo) {
  for (let i = 0; i < a.length; i++) {
    if (b[i] === undefined) {
      if (!Object.hasOwn(b, i)) return sameSparse(a, b, mode, memo, i);
      if ((a[i] !== undefined || !Object.hasOwn(a, i)) && (mode !== LOOSE || a[i] !== null)) return false;
    } else if ((a[i] === undefined || !same(a[i], b[i], mode, memo)) && (mode !== LOOSE || b[i] !== null)) return false;
  }
  return true;
}
function sameSparse(a, b, mode, memo, i) {
  const keysA = Object.keys(a), keys = Object.keys(b);
  if (keysA.length !== keys.length) return false;
  for (; i < keys.length; i++) if (isHole(a, keys[i]) || !same(a[keys[i]], b[keys[i]], mode, memo)) return false;
  return true;
}
/** Whether the elements of `b` are found in `a`, in order. */
function partArray(a, b, mode, memo) {
  let at = 0;
  for (let i = 0; i < b.length; i++, at++) {
    if (isHole(b, i)) return partSparse(a, b, mode, memo, at, i);
    while (!isHole(a, at) && !same(a[at], b[i], mode, memo)) if (++at > a.length - b.length + i) return false;
    if (isHole(a, at)) return partSparse(a, b, mode, memo, at, i);
  }
  return true;
}
function partSparse(a, b, mode, memo, at, from) {
  const keysA = Object.keys(a), keys = Object.keys(b), n = keys.length - from;
  if (keysA.length - at < n) return false;
  for (let i = 0; i < n; i++, at++) while (!same(a[keysA[at]], b[keys[from + i]], mode, memo)) if (++at > keysA.length - n + i) return false;
  return true;
}

// ---- sets and maps

/** For a primitive that loose equality may match with another one: true or false when that is known, else what else to look for. */
function looseMatch(value) {
  if (value === undefined) return null;
  if (value === null) return undefined;
  if (typeof value === 'symbol') return false;
  return !((typeof value === 'string' || typeof value === 'number') && Number.isNaN(+value));
}
/**
 * Matches the members of `a` with those in `left`, taking turns from both ends, as sets in the same or in the
 * opposite order are frequent. `match(member of a, member of b)`; `decided(member of a)` is true when it is
 * matched already, false when it cannot be.
 */
function matchAll(a, left, match, decided) {
  let start = 0, end = left.length - 1, forward = true;
  for (const x of a) {
    const known = decided(x);
    if (known === false) return false;
    if (known) continue;
    let from = start;
    if (forward) {
      if (match(x, left[start])) { start++; continue; }
      if (start === end) return false;
      forward = false;
      from++;
    }
    if (!match(x, left[end])) {
      forward = true;
      if (!takeFrom(left, x, match, from, end)) return false;
    }
    end--;
  }
  return true;
}
/** The same when `a` may have members of its own. */
function matchPart(a, size, left, match, skip) {
  let start = 0, end = left.length - 1, forward = true, seen = 0;
  for (const x of a) {
    seen++;
    if (!skip(x)) {
      let from = start;
      if (forward) {
        if (match(x, left[start])) {
          if (start++ === end) return true;
          continue;
        }
        if (start === end) continue;
        forward = false;
        from++;
      }
      let matched = true;
      if (!match(x, left[end])) {
        forward = true;
        matched = takeFrom(left, x, match, from, end);
      }
      if (matched && start === end--) return true;
    }
    if (size - seen <= end - start) return false;
  }
  return false;
}
function takeFrom(left, x, match, from, end) {
  for (let i = end - 1; i >= from; i--) if (match(x, left[i])) { left[i] = left[end]; return true; }
  return false;
}

function sameSets(a, b, mode, memo) {
  let left;
  const rest = b.values();
  for (const value of rest) {
    if (a.has(value)) continue;
    if (!isObject(value)) {
      if (mode !== LOOSE) return false;
      const other = looseMatch(value);
      if (!(other ?? (!b.has(other) && a.has(other)))) return false;
    }
    if (left === undefined) {
      if (a.size < 3) return sameSmallSets(a, b, value, rest, mode, memo);
      left = [];
    }
    left.push(value);
  }
  if (left === undefined) return true;
  if (mode === PARTIAL) return matchPart(a, a.size, left, (x, y) => same(x, y, mode, memo), (x) => b.has(x));
  const check = mode === LOOSE || left.length !== a.size;
  return matchAll(a, left, mode === LOOSE ? (x, y) => same(x, y, mode, memo) : (x, y) => sameObjects(x, y, mode, memo), (x) => {
    if (!isObject(x)) return b.has(x) || (mode === LOOSE ? undefined : false);
    return (check && b.has(x)) || undefined;
  });
}
function sameSmallSets(a, b, value, rest, mode, memo) {
  const [x, y] = a;
  if (same(x, value, mode, memo)) return b.size === 1 || b.has(y) || same(y, rest.next().value, mode, memo);
  return a.size !== 1 && same(y, value, mode, memo) && (b.size === 1 || b.has(x) || same(x, rest.next().value, mode, memo));
}

function sameMaps(a, b, mode, memo) {
  let left;
  for (const [key, value] of b) {
    if (isObject(key)) {
      if (left === undefined) {
        if (a.size === 1) { const [[k, v]] = a; return same(k, key, mode, memo) && same(v, value, mode, memo); }
        left = [];
      }
      left.push(key);
      continue;
    }
    const found = a.get(key);
    if ((found !== undefined || a.has(key)) && same(found, value, mode, memo)) continue;
    if (mode !== LOOSE) return false;
    const other = looseMatch(key);
    if (other === false) return false;
    if (other !== true) {
      const v = a.get(other);
      if ((v === undefined && !a.has(other)) || !same(v, value, LOOSE, memo) || b.has(other)) return false;
    }
    (left ??= []).push(key);
  }
  if (left === undefined) return true;
  if (mode === PARTIAL) return matchPart(a, a.size, left, ([k, v], key) => sameObjects(k, key, mode, memo) && same(v, b.get(key), mode, memo), ([k]) => !isObject(k));
  const keys = mode === LOOSE ? same : sameObjects;
  return matchAll(a, left, ([k, v], key) => keys(k, key, mode, memo) && same(v, b.get(key), mode, memo), ([k, v]) => {
    if (isObject(k)) return undefined;
    if (b.has(k)) return mode !== LOOSE || same(v, b.get(k), mode, memo) || undefined;
    return mode === LOOSE ? undefined : false;
  });
}

// Cycles are rare: they are only watched for once a comparison has run out of stack.
let watching = false;
function compare(a, b, mode) {
  // Plain data at once. (What is not the same for strict equality may be for the others.)
  const plain = sys.samePlain(a, b);
  if (plain === true || (plain === false && mode >= STRICT)) return plain;
  if (!watching) try { return same(a, b, mode, null); } catch { watching = true; }
  return same(a, b, mode, undefined);
}
module.exports = {
  isDeepEqual: (a, b) => compare(a, b, LOOSE),
  isDeepStrictEqual: (a, b, skipPrototype) => compare(a, b, skipPrototype ? NO_PROTO : STRICT),
  isPartialStrictEqual: (a, b) => compare(a, b, PARTIAL),
  keys,
};
