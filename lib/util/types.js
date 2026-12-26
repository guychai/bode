'use strict';
const kind = (v) => ((typeof v === 'object' && v !== null) || typeof v === 'function' ? sys.kindOf(v) : '');
const typed = new Set(['Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array', 'Float16Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array']);
const flags = (v) => (typeof v === 'function' && sys.kindOf(v) === 'Function' ? sys.functionInfo(v) : 0);
const boxed = new Set(['Number', 'String', 'Boolean', 'BigInt', 'Symbol']);
const is = (k) => (v) => kind(v) === k;
const types = {
  isArgumentsObject: is('Arguments'), isArrayBuffer: is('ArrayBuffer'), isAsyncFunction: (v) => (flags(v) & 1) !== 0,
  isBigIntObject: is('BigInt'), isBooleanObject: is('Boolean'), isDate: is('Date'), isExternal: is('External'),
  isGeneratorFunction: (v) => (flags(v) & 2) !== 0, isGeneratorObject: is('Generator'), isMap: is('Map'), isMapIterator: is('Map Iterator'),
  isModuleNamespaceObject: is('Module'), isNativeError: is('Error'), isNumberObject: is('Number'), isPromise: is('Promise'), isProxy: is('Proxy'), isRegExp: is('RegExp'),
  isSet: is('Set'), isSetIterator: is('Set Iterator'), isSharedArrayBuffer: is('SharedArrayBuffer'), isStringObject: is('String'), isSymbolObject: is('Symbol'),
  isWeakMap: is('WeakMap'), isWeakSet: is('WeakSet'), isAnyArrayBuffer: (v) => { const k = kind(v); return k === 'ArrayBuffer' || k === 'SharedArrayBuffer'; },
  isBoxedPrimitive: (v) => boxed.has(kind(v)), isArrayBufferView: ArrayBuffer.isView, isDataView: is('DataView'), isTypedArray: (v) => typed.has(kind(v)),
};
for (const t of ['Uint8Array', 'Uint8ClampedArray', 'Uint16Array', 'Uint32Array', 'Int8Array', 'Int16Array', 'Int32Array', 'Float16Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array']) types[`is${t}`] = is(t);
types.isKeyObject = (v) => typeof v === 'object' && v !== null && require('internal/crypto/keys').isKeyObject(v);
types.isCryptoKey = (v) => typeof v === 'object' && v !== null && require('internal/crypto/keys').isCryptoKey(v);
for (const k of Object.keys(types)) if (types[k] !== ArrayBuffer.isView) Object.defineProperty(types[k], 'name', { value: k });
module.exports = types;
