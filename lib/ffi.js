'use strict';
// node:ffi: libraries, signatures and memory. Calls and callbacks themselves are in src/node_ffi.blood.
const { Buffer, kMaxLength } = require('buffer');
const { emitExperimentalWarning } = require('internal/util');
const { isArrayBuffer, isDataView, isArrayBufferView, isSharedArrayBuffer } = require('util/types');
const { codes: { ERR_INVALID_ARG_TYPE, ERR_OUT_OF_RANGE } } = require('internal/errors');
const { validateInteger, validateString } = require('internal/validators');
const permission = require('internal/process/permission');
const { isBuilding } = require('internal/snapshot');
const vfs = require('internal/vfs/state');
const addons = require('internal/addons');

emitExperimentalWarning('FFI');

const checked = () => { if (permission.enabled) permission.check('ffi'); };
function fail(Class, code, message) {
  const err = new Class(message);
  Error.captureStackTrace(err, fail);
  err.code = code;
  throw err;
}
const badType = (message) => fail(TypeError, 'ERR_INVALID_ARG_TYPE', message);
const badValue = (message) => fail(TypeError, 'ERR_INVALID_ARG_VALUE', message);
const isObject = (v) => v !== null && (typeof v === 'object' || typeof v === 'function') && !Array.isArray(v);
function checkText(text, label) { if (text.includes('\0')) badValue(`${label} must not contain null bytes`); }

// ---- signatures

// the numbers are those of src/node_ffi.blood
const codes = { __proto__: null };
['void', 'char int8 i8', 'uint8 u8 bool', 'int16 i16', 'uint16 u16', 'int32 i32', 'uint32 u32', 'int64 i64', 'uint64 u64', 'float float32 f32', 'double float64 f64',
  'pointer ptr string str buffer arraybuffer function'].forEach((names, code) => { for (const name of names.split(' ')) codes[name] = code; });
// as C has it there
if (process.arch === 'arm64') codes.char = codes.uint8;

const codeOf = (name) => codes[name] ?? badValue(`Unsupported FFI type: ${name}`);

/** { result, args }, each type by its number. */
function parse(name, signature) {
  const hasReturn = 'return' in signature, hasArguments = 'arguments' in signature;
  let result = 0;
  const args = [];
  if (hasReturn) {
    const type = signature.return, label = `Return value type of function ${name}`;
    if (typeof type !== 'string') badType(`${label} must be a string`);
    checkText(type, label);
    result = codeOf(type);
  }
  if (hasArguments) {
    const list = signature.arguments;
    if (!Array.isArray(list)) badType(`Arguments list of function ${name} must be an array`);
    for (let i = 0, n = list.length; i < n; i++) {
      const type = list[i], label = `Argument ${i} of function ${name}`;
      if (typeof type !== 'string') badType(`${label} must be a string`);
      checkText(type, label);
      const code = codeOf(type);
      if (code === 0) badValue(`${label} must not be 'void'; use an empty array for no-argument functions`);
      args.push(code);
    }
  }
  return { result, args };
}
const same = (a, b) => a.result === b.result && a.args.length === b.args.length && a.args.every((code, i) => code === b.args[i]);

// ---- libraries

/** DynamicLibrary -> { path, handle, symbols, functions, callbacks }; `handle` is undefined once it is closed. */
const states = new WeakMap();
function stateOf(library) {
  const state = states.get(library);
  if (state === undefined) throw new TypeError('Illegal invocation');
  return state;
}
function open(state) {
  if (state.handle === undefined) fail(Error, 'ERR_FFI_LIBRARY_CLOSED', 'Library is closed');
  return state;
}
// The loader counts how often a library was opened: one that nobody can use any more is closed.
const abandoned = new FinalizationRegistry((handle) => sys.ffiClose(handle));

function resolveSymbol(state, name) {
  open(state);
  const known = state.symbols.get(name);
  if (known !== undefined) return known;
  const address = sys.ffiSymbol(state.handle, name);
  if (typeof address === 'string') fail(Error, 'ERR_FFI_CALL_FAILED', `dlsym failed: ${address}`);
  return address;
}

const conflict = (name) => badValue(`Function ${name} was already requested with a different signature`);
/** What is known of a function, or would be once it is remembered. Reading the signature may run code that closes the library. */
function prepare(state, name, signature) {
  const { result, args } = parse(name, signature);
  const known = state.functions.get(name);
  if (known === undefined) return { address: resolveSymbol(state, name), result, args, ref: undefined };
  if (!same(known, { result, args })) conflict(name);
  return known;
}
function remember(state, name, entry) {
  if (!state.symbols.has(name)) state.symbols.set(name, entry.address);
  if (!state.functions.has(name)) state.functions.set(name, entry);
}
/** The function of a library by a name: always the same one, as long as somebody has it. */
function functionOf(library, state, name) {
  const entry = state.functions.get(name);
  let fn = entry.ref?.deref();
  if (fn === undefined) {
    fn = sys.ffiFunction(state.handle, library, entry.address, name, entry.args.length, entry.result, entry.args);
    entry.ref = new WeakRef(fn);
  }
  return fn;
}

function functionsOf(library, definitions) {
  const state = open(stateOf(library)), out = { __proto__: null };
  if (definitions === undefined) {
    for (const name of state.functions.keys()) out[name] = functionOf(library, state, name);
    return out;
  }
  if (!isObject(definitions)) badType('Functions signatures must be an object');
  const pending = [];
  for (const name of Object.keys(definitions)) {
    checkText(name, 'Function name');
    const signature = definitions[name];
    if (!isObject(signature)) badType(`Signature of function ${name} must be an object`);
    pending.push([name, prepare(state, name, signature)]);
  }
  // Getters above may have asked for one of these functions; nothing is remembered if that does not fit.
  for (const [name, entry] of pending) {
    const known = state.functions.get(name);
    if (known !== undefined && !same(known, entry)) conflict(name);
  }
  open(state);
  for (const [name, entry] of pending) remember(state, name, entry);
  for (const [name] of pending) out[name] = functionOf(library, state, name);
  return out;
}

// Callbacks that C may call, by address: { library, fn, ref }. They keep their library alive; `fn` is undefined after
// unrefCallback(), when only `ref`, a WeakRef, is left.
const callbacks = new Map();

function callbackOf(library, args) {
  const state = open(stateOf(library));
  if (typeof args[0] !== 'bigint') badType('The first argument must be a bigint');
  const address = addressOf(args[0], 'first argument');
  const entry = state.callbacks.has(address) ? callbacks.get(address) : undefined;
  if (entry === undefined) badValue('Callback not found');
  return entry;
}
function release(address) {
  callbacks.delete(address);
  sys.ffiRelease(address);
}

function DynamicLibrary(path) {
  if (new.target === undefined) fail(TypeError, 'ERR_CONSTRUCT_CALL_REQUIRED', "Class constructor DynamicLibrary cannot be invoked without 'new'");
  // The loader cannot open what is in a virtual file system: it gets the bytes.
  const image = typeof path === 'string' && vfs.hooks?.find(path) ? require('fs').readFileSync(path) : undefined;
  checked();
  if (typeof path !== 'string' && path !== null) badType('Library path must be a string or null');
  if (path !== null) checkText(path, 'Library path');
  if (image !== undefined) permission.check('fs.write', require('os').tmpdir());
  addons.prepare();
  const handle = sys.ffiOpen(path, image);
  if (typeof handle === 'string') fail(Error, 'ERR_FFI_CALL_FAILED', `dlopen failed: ${handle}`);
  states.set(this, { path: path ?? '', handle, symbols: new Map(), functions: new Map(), callbacks: new Set() });
  abandoned.register(this, handle, this);
  Object.defineProperties(this, own);
}
const own = {
  __proto__: null,
  path: { __proto__: null, enumerable: true, get: { path() { return stateOf(this).path; } }.path },
  symbols: { __proto__: null, enumerable: true, get: { symbols() { return symbolsOf(this); } }.symbols },
};
function symbolsOf(library) {
  const out = { __proto__: null };
  for (const [name, address] of open(stateOf(library)).symbols) out[name] = address;
  return out;
}

const methods = {
  close() {
    const state = stateOf(this);
    if (state.handle === undefined) return;
    const { handle } = state;
    state.handle = undefined;
    abandoned.unregister(this);
    for (const address of state.callbacks) release(address);
    state.symbols.clear(); state.functions.clear(); state.callbacks.clear();
    sys.ffiClose(handle);
  },
  getFunction(name, signature) {
    if (typeof name !== 'string') badType('Function name must be a string');
    if (!isObject(signature)) badType('Function signature must be an object');
    const state = stateOf(this);
    checkText(name, 'Function name');
    remember(state, name, prepare(state, name, signature));
    return functionOf(this, state, name);
  },
  /** A function at an address that something else gave. */
  toFunction(pointer, signature) {
    checked();
    if (typeof pointer !== 'bigint') badType('Function pointer must be a bigint');
    if (pointer <= 0n || BigInt.asUintN(64, pointer) !== pointer) badValue('Invalid function pointer');
    if (!isObject(signature)) badType('Function signature must be an object');
    const state = open(stateOf(this)), { result, args } = parse('<pointer>', signature);
    checked(); // the signature may have run code
    return sys.ffiFunction(open(state).handle, this, pointer, '<pointer>', 0, result, args);
  },
  getFunctions(definitions) { return functionsOf(this, definitions); },
  getSymbol(...args) {
    const [name] = args;
    if (typeof name !== 'string') badType('Symbol name must be a string');
    const state = stateOf(this);
    checkText(name, 'Symbol name');
    const address = resolveSymbol(state, name);
    state.symbols.set(name, address);
    return address;
  },
  getSymbols() { return symbolsOf(this); },
  registerCallback(...args) {
    let [signature, fn] = args, result = 0, types = [];
    if (typeof signature === 'function') {
      if (args.length > 1) badType('Callback must be the last argument');
      fn = signature;
    } else {
      if (!isObject(signature)) badType('First argument must be a function or a signature object');
      if (typeof fn !== 'function') badType('Second argument must be a function');
      ({ result, args: types } = parse('<callback>', signature));
    }
    const state = open(stateOf(this)), entry = { library: this, fn, ref: undefined };
    const called = (...values) => {
      const target = entry.fn ?? entry.ref.deref();
      // `called` itself stands for a function that was collected: C gets zero
      return target === undefined ? called : addons.outermost(() => Reflect.apply(target, undefined, values));
    };
    const address = sys.ffiCallback(called, result, types);
    callbacks.set(address, entry);
    state.callbacks.add(address);
    return address;
  },
  unregisterCallback(...args) {
    callbackOf(this, args);
    stateOf(this).callbacks.delete(args[0]);
    release(args[0]);
  },
  refCallback(...args) {
    const entry = callbackOf(this, args);
    entry.fn ??= entry.ref.deref() ?? badValue('Callback not found');
  },
  unrefCallback(...args) {
    const entry = callbackOf(this, args), fn = entry.fn ?? entry.ref.deref() ?? badValue('Callback not found');
    entry.ref = new WeakRef(fn);
    entry.fn = undefined;
  },
};
DynamicLibrary.prototype = Object.assign(
  Object.defineProperty({}, 'functions', { __proto__: null, configurable: true, enumerable: true, get() { return functionsOf(this); } }), methods, { constructor: DynamicLibrary, [Symbol.dispose]: methods.close });
Object.defineProperty(DynamicLibrary.prototype, 'constructor', { __proto__: null, enumerable: false });

function dlopen(path, definitions) {
  checked();
  const lib = new DynamicLibrary(path);
  try {
    const functions = definitions === undefined ? Object.freeze({ __proto__: null }) : lib.getFunctions(definitions);
    return { lib, functions, [Symbol.dispose]() { lib.close(); } };
  } catch (err) {
    lib.close();
    throw err;
  }
}
function dlclose(handle) { handle.close(); }
function dlsym(handle, symbol) { return handle.getSymbol(symbol); }

// ---- memory
//
// Whether an address is valid, and for how long, only the caller can know.

const kMaxAddress = 2n ** 64n - 1n;
function addressOf(v, label) {
  if (typeof v !== 'bigint') badType(`The ${label} must be a bigint`);
  if (v < 0n || v > kMaxAddress) badValue(`The ${label} must be a non-negative bigint`);
  return v;
}
function sizeOf(v, label) {
  if (typeof v !== 'number') badType(`The ${label} must be a number`);
  if (!Number.isInteger(v) || v < 0) badValue(`The ${label} must be a non-negative integer`);
  if (v > Number.MAX_SAFE_INTEGER) fail(RangeError, 'ERR_OUT_OF_RANGE', `The ${label} is too large`);
  return v;
}
function checkSpan(address, length) {
  if (length > 0 && address + BigInt(length) - 1n > kMaxAddress) badValue('The pointer and length exceed the platform address range');
}

/** An ArrayBuffer of `length` bytes at an address, a copy unless `copy` is false. */
function memoryAt([pointer, length, copy], what) {
  checked();
  if (typeof pointer !== 'bigint') badType('The first argument must be a bigint');
  addressOf(pointer, 'first argument');
  sizeOf(length, 'length');
  if (pointer === 0n && length > 0) fail(Error, 'ERR_FFI_INVALID_POINTER', `Cannot create ${what} from a null pointer`);
  checkSpan(pointer, length);
  if (length > kMaxLength) fail(Error, 'ERR_BUFFER_TOO_LARGE', 'Buffer is too large');
  if (copy !== undefined && typeof copy !== 'boolean') badType('The copy argument must be a boolean');
  try { return sys.ffiMemory(pointer, length, copy !== false); } catch { fail(RangeError, 'ERR_MEMORY_ALLOCATION_FAILED', 'Failed to allocate memory'); }
}

const kSource = 'The first argument must be a Buffer, ArrayBuffer, SharedArrayBuffer, or ArrayBufferView';
const bufferOf = (view) => (isDataView(view) ? dataViewBuffer(view) : typedArrayBuffer(view));
const dataViewBuffer = Function.prototype.call.bind(Object.getOwnPropertyDescriptor(DataView.prototype, 'buffer').get);
const typedArrayBuffer = Function.prototype.call.bind(Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array).prototype, 'buffer').get);
const isDetached = Function.prototype.call.bind(Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'detached').get);

const memory = {
  toString(...args) {
    checked();
    if (typeof args[0] !== 'bigint') badType('The first argument must be a bigint');
    return sys.ffiText(args[0]) ?? (args[0] === 0n ? null : fail(Error, 'ERR_STRING_TOO_LONG', 'String is too long'));
  },
  toBuffer(...args) { return Buffer.from(memoryAt(args, 'a buffer')); },
  toArrayBuffer(...args) { return memoryAt(args, 'an ArrayBuffer'); },
  /** The address of the bytes of a buffer or view, which is good as long as they are. */
  getRawPointer(...args) {
    checked();
    const [source] = args, view = isArrayBufferView(source);
    if (!view && !isArrayBuffer(source) && !isSharedArrayBuffer(source)) badType(kSource);
    const buffer = view ? bufferOf(source) : source;
    if (!isSharedArrayBuffer(buffer) && isDetached(buffer)) badValue(view ? 'ArrayBufferView is backed by a detached ArrayBuffer' : 'ArrayBuffer is detached');
    return sys.ffiAddress(source);
  },
  getCurrentEventLoop() {
    checked();
    addons.prepare();
    return BigInt(sys.addonLoop());
  },
};
/** Copies all bytes of `source` to an address where there is room for `length`. */
function exportBytes(source, pointer, length) {
  const buffer = isArrayBufferView(source) ? bufferOf(source) : source;
  if (!isSharedArrayBuffer(buffer) && isDetached(buffer)) badValue('ArrayBuffer is detached');
  addressOf(pointer, 'pointer');
  sizeOf(length, 'length');
  if (length < source.byteLength) fail(RangeError, 'ERR_OUT_OF_RANGE', 'The length must be >= source byte length');
  if (pointer === 0n && source.byteLength > 0) fail(Error, 'ERR_FFI_INVALID_POINTER', 'Cannot create a buffer from a null pointer');
  checkSpan(pointer, length);
  sys.ffiWrite(source, pointer);
}
function checkRoom(length, needed) {
  validateInteger(length, 'len', 0);
  if (length < needed) throw new ERR_OUT_OF_RANGE('len', `>= ${needed}`, length);
}

function exportString(str, data, len, encoding = 'utf8') {
  checked();
  validateString(str, 'string');
  validateString(encoding, 'encoding');
  validateInteger(len, 'len', 0);
  const end = /^(ucs-?2|utf-?16le)$/i.test(encoding) ? 2 : 1;
  const source = Buffer.from(str, encoding);
  checkRoom(len, source.length + end);
  exportBytes(Buffer.concat([source, Buffer.alloc(end)]), data, len);
}
function exportBuffer(source, data, len) {
  checked();
  if (!Buffer.isBuffer(source)) throw new ERR_INVALID_ARG_TYPE('buffer', 'Buffer', source);
  checkRoom(len, source.length);
  exportBytes(source, data, len);
}
function exportArrayBuffer(source, data, len) {
  checked();
  if (!isArrayBuffer(source)) throw new ERR_INVALID_ARG_TYPE('arrayBuffer', 'ArrayBuffer', source);
  checkRoom(len, source.byteLength);
  exportBytes(source, data, len);
}
function exportArrayBufferView(source, data, len) {
  checked();
  if (!isArrayBufferView(source)) throw new ERR_INVALID_ARG_TYPE('arrayBufferView', 'ArrayBufferView', source);
  const buffer = bufferOf(source);
  checkRoom(len, !isSharedArrayBuffer(buffer) && isDetached(buffer) ? 0 : source.byteLength);
  exportBytes(source, data, len);
}

/** getInt8() to setFloat64(), which check their arguments themselves. (A snapshot may be started with the permission model later.) */
function accessors(set, prefix) {
  const out = {};
  ['Int8', 'Uint8', 'Int16', 'Uint16', 'Int32', 'Uint32', 'Int64', 'Uint64', 'Float32', 'Float64'].forEach((type, i) => {
    const name = `${prefix}${type}`, access = sys.ffiAccessor(name, i + 1 + set);
    out[name] = permission.enabled || isBuilding() ? { [name](...args) { checked(); return access(...args); } }[name] : access;
  });
  return out;
}

const types = Object.freeze({
  __proto__: null,
  VOID: 'void', POINTER: 'pointer', BUFFER: 'buffer', ARRAY_BUFFER: 'arraybuffer', FUNCTION: 'function', BOOL: 'bool', CHAR: 'char', STRING: 'string', FLOAT: 'float', DOUBLE: 'double',
  INT_8: 'int8', UINT_8: 'uint8', INT_16: 'int16', UINT_16: 'uint16', INT_32: 'int32', UINT_32: 'uint32', INT_64: 'int64', UINT_64: 'uint64', FLOAT_32: 'float32', FLOAT_64: 'float64',
});

module.exports = {
  DynamicLibrary, dlopen, dlclose, dlsym,
  exportArrayBuffer, exportArrayBufferView, exportString, exportBuffer,
  ...accessors(0, 'get'), getCurrentEventLoop: memory.getCurrentEventLoop, getRawPointer: memory.getRawPointer, ...accessors(16, 'set'),
  suffix: 'so', toString: memory.toString, toArrayBuffer: memory.toArrayBuffer, toBuffer: memory.toBuffer, types,
};
