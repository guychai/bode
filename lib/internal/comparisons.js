'use strict';
// Deep equality: loose, strict, strict without prototypes, and partial.
const LOOSE = 0, STRICT = 1, NO_PROTO = 2, PARTIAL = 3;
const kindOf = (o) => sys.kindOf(o);
const kKeyTags = ['[object KeyObject]', '[object CryptoKey]'];
const hasEnumerable = Object.prototype.propertyIsEnumerable;
const ownEnumSymbols = (o) => Object.getOwnPropertySymbols(o).filter((s) => hasEnumerable.call(o, s));
const isIndex = (k) => /^(0|[1-9]\d{0,9})$/.test(k) && +k < 4294967295;
const viewBytes = (v) => (ArrayBuffer.isView(v) ? new Uint8Array(v.buffer, v.byteOffset, v.byteLength) : new Uint8Array(v));
const bytesEqual = (a, b) => a.byteLength === b.byteLength && sys.compare(viewBytes(a), viewBytes(b)) === 0;
const getUnboxed = (k, v) => ({ Number: Number.prototype.valueOf, String: String.prototype.valueOf, Boolean: Boolean.prototype.valueOf, BigInt: BigInt.prototype.valueOf, Symbol: Symbol.prototype.valueOf })[k].call(v);

function inner(a, b, mode, memo) {
  if (a === b) return a !== 0 || Object.is(a, b) || mode === LOOSE;
  if (mode !== LOOSE) {
    if (typeof a !== 'object') return typeof a === 'number' && Number.isNaN(a) && Number.isNaN(b);
    if (typeof b !== 'object' || a === null || b === null) return false;
  } else {
    if (a === null || typeof a !== 'object') return (b === null || typeof b !== 'object') && (a == b || (Number.isNaN(a) && Number.isNaN(b))); // eslint-disable-line eqeqeq
    if (b === null || typeof b !== 'object') return false;
  }
  return objects(a, b, mode, memo);
}
function objects(a, b, mode, memo) {
  if (mode === STRICT || mode === PARTIAL) {
    if (mode === STRICT || a.constructor !== b.constructor) if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  }
  const ka = kindOf(a), kb = kindOf(b);
  const ta = Object.prototype.toString.call(a), tb = Object.prototype.toString.call(b);
  if (ta !== tb && !(ArrayBuffer.isView(a) && ArrayBuffer.isView(b))) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b)) return false;
    if (mode === PARTIAL) { if (a.length < b.length) return false; return partialArray(a, b, memo); }
    if (a.length !== b.length) return false;
    const x = extraKeys(a, mode), y = extraKeys(b, mode);
    if (x.length !== y.length) return false;
    return keyCheck(a, b, mode, memo, 'array', x, y);
  }
  if (Array.isArray(b)) return false;
  if (ka === 'Date' || kb === 'Date') {
    if (ka !== kb) return false;
    const x = Date.prototype.getTime.call(a), y = Date.prototype.getTime.call(b);
    if (x !== y && !(Number.isNaN(x) && Number.isNaN(y))) return false;
  } else if (ka === 'RegExp' || kb === 'RegExp') { if (ka !== kb || a.source !== b.source || a.flags !== b.flags || a.lastIndex !== b.lastIndex) return false; } else if (ArrayBuffer.isView(a)) {
    if (!ArrayBuffer.isView(b) || (mode !== LOOSE && ka !== kb)) return false;
    if (ka === 'DataView' || kb === 'DataView') { if (ka !== kb || !bytesEqual(a, b)) return false; } else {
      if (mode === PARTIAL) { if (a.length < b.length) return false; if (!partialTyped(a, b)) return false; return keyCheck(a, b, mode, memo, 'none', extraKeys(a, mode), extraKeys(b, mode)); }
      if (a.length !== b.length) return false;
      if (ka === kb && !/^Float/.test(ka)) { if (!bytesEqual(a, b)) return false; } else for (let i = 0; i < a.length; i++) if (mode === LOOSE ? !(a[i] == b[i] || (a[i] !== a[i] && b[i] !== b[i])) : !Object.is(a[i], b[i])) return false; // eslint-disable-line eqeqeq, no-self-compare
    }
    return keyCheck(a, b, mode, memo, 'none', extraKeys(a, mode), extraKeys(b, mode));
  } else if (ka === 'Set' || kb === 'Set') { if (ka !== kb || (mode === PARTIAL ? a.size < b.size : a.size !== b.size)) return false; return keyCheck(a, b, mode, memo, 'set'); } else if (ka === 'Map' || kb === 'Map') { if (ka !== kb || (mode === PARTIAL ? a.size < b.size : a.size !== b.size)) return false; return keyCheck(a, b, mode, memo, 'map'); } else if (ka === 'ArrayBuffer' || ka === 'SharedArrayBuffer') {
    if (kb !== ka) return false;
    if (mode === PARTIAL ? !partialTyped(viewBytes(a), viewBytes(b)) : !bytesEqual(a, b)) return false;
  } else if (ka === 'Number' || ka === 'String' || ka === 'Boolean' || ka === 'BigInt' || ka === 'Symbol') { if (ka !== kb || !Object.is(getUnboxed(ka, a), getUnboxed(kb, b))) return false; } else if (ka === 'Error' || kb === 'Error' || a instanceof Error) {
    if (!(b instanceof Error || kb === 'Error')) return false;
    if (!errorsEqual(a, b, mode, memo)) return false;
  } else if (ka === 'WeakMap' || ka === 'WeakSet' || ka === 'Promise' || ka === 'WeakRef') return false;
  else if (kb === 'ArrayBuffer' || ArrayBuffer.isView(b) || kb === 'Number' || kb === 'String' || kb === 'Boolean' || kb === 'BigInt' || kb === 'Symbol' || kb === 'WeakMap' || kb === 'WeakSet' || kb === 'Promise') return false;
  else if (kKeyTags.includes(ta) || kKeyTags.includes(tb)) { if (!require('internal/crypto/keys').equalKeys(a, b, (x, y) => inner(x, y, mode, memo))) return false; } else {
    const { isURL } = require('internal/url');
    if (typeof a.href === 'string' && isURL(a) && isURL(b) && a.href !== b.href) return false;
  }
  return keyCheck(a, b, mode, memo, 'none');
}
function errorsEqual(a, b, mode, memo) {
  const hidden = (name) => {
    const h = Object.hasOwn(b, name);
    if (hasEnumerable.call(a, name) || hasEnumerable.call(b, name)) return true;
    if (mode === PARTIAL) return !h || inner(a[name], b[name], mode, memo);
    return Object.hasOwn(a, name) === h && (!h || inner(a[name], b[name], mode, memo));
  };
  if (a.message !== b.message && !(hasEnumerable.call(a, 'message') || hasEnumerable.call(b, 'message'))) return false;
  if (a.name !== b.name && !(hasEnumerable.call(a, 'name') || hasEnumerable.call(b, 'name'))) return false;
  return hidden('cause') && hidden('errors');
}
function extraKeys(o, mode) {
  let keys;
  if (ArrayBuffer.isView(o)) keys = sys.namedKeys(o, false);
  else {
    // Indices come first, so look from the end.
    const all = Object.keys(o);
    let at = all.length;
    while (at > 0 && !isIndex(all[at - 1])) at--;
    keys = all.slice(at);
  }
  if (mode !== LOOSE) keys.push(...ownEnumSymbols(o));
  return keys;
}
function partialTyped(a, b) { let i = 0; for (let j = 0; j < b.length; j++, i++) { while (i < a.length && !Object.is(a[i], b[j])) i++; if (i >= a.length) return false; } return true; }
function partialArray(a, b, memo) {
  let i = 0;
  for (let j = 0; j < b.length; j++) {
    while (i < a.length && !inner(a[i], b[j], PARTIAL, memo)) i++;
    if (i++ >= a.length) return false;
  }
  return keyCheck(a, b, PARTIAL, memo, 'none', extraKeys(a, PARTIAL), extraKeys(b, PARTIAL));
}
function keyCheck(a, b, mode, memo, shape, aKeys, bKeys) {
  if (bKeys === undefined) {
    aKeys = Object.keys(a); bKeys = Object.keys(b);
    if (mode !== LOOSE) { aKeys.push(...ownEnumSymbols(a)); bKeys.push(...ownEnumSymbols(b)); }
  }
  if (mode === PARTIAL ? aKeys.length < bKeys.length : aKeys.length !== bKeys.length) return false;
  for (const k of bKeys) if (!hasEnumerable.call(a, k)) return false;
  // cycles: a pair already being compared is assumed equal
  memo ??= { a: new Map(), b: new Map(), n: 0 };
  const seenA = memo.a.get(a), seenB = memo.b.get(b);
  if (seenA !== undefined && seenB !== undefined) return seenA === seenB;
  if (seenA !== undefined || seenB !== undefined) { if (mode !== PARTIAL) return seenA === seenB; }
  memo.n++;
  memo.a.set(a, memo.n); memo.b.set(b, memo.n);
  const result = contents(a, b, mode, memo, shape, bKeys);
  memo.a.delete(a); memo.b.delete(b);
  return result;
}
function contents(a, b, mode, memo, shape, keys) {
  if (shape === 'set' && !setsEqual(a, b, mode, memo)) return false;
  if (shape === 'map' && !mapsEqual(a, b, mode, memo)) return false;
  if (shape === 'array') {
    for (let i = 0; i < a.length; i++) {
      const ha = Object.hasOwn(a, i), hb = Object.hasOwn(b, i);
      if (ha !== hb && mode !== LOOSE) return false;
      if ((ha || hb) && !inner(a[i], b[i], mode, memo)) return false;
    }
  }
  for (const k of keys) if (!inner(a[k], b[k], mode, memo)) return false;
  return true;
}
const isPrim = (v) => v === null || (typeof v !== 'object');
function setsEqual(a, b, mode, memo) {
  let left = null;
  for (const v of b) {
    if (a.has(v)) continue;
    if (isPrim(v) && mode !== LOOSE) return false;
    (left ??= []).push(v);
  }
  if (left === null) return true;
  const pool = [...a].filter((v) => !b.has(v) && (mode !== LOOSE ? !isPrim(v) : true));
  return left.every((v) => { const i = pool.findIndex((x) => inner(x, v, mode, memo)); if (i === -1) return false; pool.splice(i, 1); return true; });
}
function mapsEqual(a, b, mode, memo) {
  let left = null;
  for (const [k, v] of b) {
    if (a.has(k)) { if (inner(a.get(k), v, mode, memo)) continue; if (isPrim(k) && mode !== LOOSE) return false; if (!isPrim(k)) { (left ??= []).push([k, v]); continue; } return false; }
    if (isPrim(k) && mode !== LOOSE) return false;
    (left ??= []).push([k, v]);
  }
  if (left === null) return true;
  const pool = [...a].filter(([k]) => !b.has(k) || !isPrim(k));
  return left.every(([k, v]) => { const i = pool.findIndex(([x, y]) => inner(x, k, mode, memo) && inner(y, v, mode, memo)); if (i === -1) return false; pool.splice(i, 1); return true; });
}
module.exports = {
  isDeepEqual: (a, b) => inner(a, b, LOOSE),
  isDeepStrictEqual: (a, b, skipPrototype) => inner(a, b, skipPrototype ? NO_PROTO : STRICT),
  isPartialStrictEqual: (a, b) => inner(a, b, PARTIAL),
};
