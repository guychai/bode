'use strict';
// The WebAssembly object. Modules, instances, memories and so on are objects of the engine, which
// checks and runs the code (src/wasm_*.blood); here are the classes, their conversions and messages.

const refBit = 0x80000000;
/** Types by name, as the engine numbers them. */
const valueTypes = {
  __proto__: null, i32: 1, i64: 2, f32: 3, f64: 4, v128: 5,
  anyfunc: 0xffffff01, externref: 0xffffff02, anyref: 0xffffff03, eqref: 0xffffff04, i31ref: 0xffffff05, structref: 0xffffff06, arrayref: 0xffffff07, exnref: 0xffffff08,
};
const EXTERNREF = valueTypes.externref, EXNREF = valueTypes.exnref;
const TABLE = 1, MEMORY = 2, GLOBAL = 3, TAG = 4, MODULE = 5, INSTANCE = 6, EXCEPTION = 7;
const kindNames = { [TABLE]: 'Table', [MEMORY]: 'Memory', [GLOBAL]: 'Global', [TAG]: 'Tag', [MODULE]: 'Module', [INSTANCE]: 'Instance', [EXCEPTION]: 'Exception' };
const { exportsOf } = require('internal/shared_objects');
const kindOf = sys.wasmKind;
const isObject = (v) => (typeof v === 'object' && v !== null) || typeof v === 'function';
const MAX_PAGES = 65536, MAX_PAGES_64 = 262144, MAX_ELEMENTS = 10000000;

const typeError = (who, message) => new TypeError(`${who}: ${message}`);
const rangeError = (who, message) => new RangeError(`${who}: ${message}`);

/** An unsigned number of at most `max`, as V8's EnforceUint32 converts it. */
function toUint32(who, name, value) {
  const n = +value;
  if (!Number.isFinite(n)) throw typeError(who, `${name} must be convertible to a valid number`);
  if (n < 0) throw typeError(who, `${name} must be non-negative`);
  if (n > 4294967295) throw typeError(who, `${name} must be in the unsigned long range`);
  return Math.trunc(n);
}
/** The same for something with 64-bit addresses, which takes BigInts. */
function toAddress(who, name, value, wide) {
  if (!wide) return toUint32(who, name, value);
  const n = typeof value === 'bigint' ? value : BigInt.asIntN(65, typeof value === 'object' && value !== null ? toBigInt(value) : toBigInt(value));
  if (n < 0n) throw typeError(who, `${name} must be non-negative`);
  if (n > 0xffffffffffffffffn) throw typeError(who, `${name} must be in the unsigned long long range`);
  return Number(n);
}
const oneBigInt = new BigInt64Array(1);
/** ToBigInt: numbers are refused, unlike with BigInt(). */
function toBigInt(value) {
  if (typeof value === 'number') throw new TypeError(`Cannot convert ${value} to a BigInt`);
  if (typeof value === 'string') return BigInt(value);
  oneBigInt[0] = value;
  return typeof value === 'object' ? BigInt(value) : oneBigInt[0];
}

/** A size limit of a memory or table descriptor, or undefined. */
function limit(who, descriptor, name, wide, low, high) {
  const value = descriptor[name];
  if (value === undefined) return undefined;
  const n = toAddress(who, `Property '${name}'`, value, wide);
  if (n < low) throw rangeError(who, `Property '${name}': value ${n} is below the lower bound ${low}`);
  if (n > high) throw rangeError(who, `Property '${name}': value ${n} is above the upper bound ${high}`);
  return n;
}
function addressType(who, descriptor) {
  const { address } = descriptor;
  if (address === undefined) return false;
  const name = `${address}`;
  if (name !== 'i32' && name !== 'i64') throw typeError(who, `Unknown address type '${name}'; pass 'i32' or 'i64'`);
  return name === 'i64';
}

/** What the engine expects of a function-typed or other reference, in V8's words. */
function refHint(type) {
  switch (type) {
    case valueTypes.anyfunc: return 'function-typed object must be null (if nullable) or a Wasm function object';
    case valueTypes.eqref: return 'eqref object must be null (if nullable), or a wasm struct/array, or a Number that fits in i31ref range';
    case valueTypes.i31ref: return 'i31ref object must be null (if nullable) or a Number that fits in i31ref range';
    case valueTypes.structref: return 'structref object must be null (if nullable) or a wasm struct';
    case valueTypes.arrayref: return 'arrayref object must be null (if nullable) or a wasm array';
    case EXNREF: return 'invalid type exnref';
    default: return 'type incompatibility when transforming from/to JS';
  }
}

/** The bytes of a BufferSource, or undefined. */
function bytesOf(source) {
  const kind = sys.kindOf(source);
  if (kind === 'ArrayBuffer' || ArrayBuffer.isView(source)) return source;
  return undefined;
}

/** Compile options: whether string functions are built in, and the module name of string constants. */
function compileOptions(options) {
  if (!isObject(options)) return [false, undefined];
  let strings = false, constants;
  const { builtins } = options;
  if (isObject(builtins) && typeof builtins[Symbol.iterator] === 'function') for (const name of builtins) if (`${name}` === 'js-string') strings = true;
  const { importedStringConstants } = options;
  if (importedStringConstants !== undefined && importedStringConstants !== null) constants = `${importedStringConstants}`;
  return [strings, constants];
}

/** Creates the WebAssembly object for the realm of global object `g`. */
function makeWebAssembly(g, allowed) {
  const objectPrototype = g.Object.prototype;
  const hide = (o, name, value) => Object.defineProperty(o, name, { __proto__: null, value, writable: true, enumerable: false, configurable: true });
  const show = (o, methods) => { for (const name in methods) if (Object.hasOwn(methods, name)) Object.defineProperty(o, name, { __proto__: null, ...Object.getOwnPropertyDescriptor(methods, name), enumerable: true, configurable: true }); };
  const tag = (o, name) => Object.defineProperty(o, Symbol.toStringTag, { __proto__: null, value: name, writable: false, enumerable: false, configurable: true });
  /** Makes `f` a class like V8's: its methods are enumerable. */
  const define = (f, length, methods, statics) => {
    const p = { __proto__: objectPrototype };
    Object.defineProperty(f, 'length', { __proto__: null, value: length });
    Object.defineProperty(f, 'prototype', { __proto__: null, value: p, writable: false, enumerable: false, configurable: false });
    hide(p, 'constructor', f);
    if (methods) show(p, methods);
    tag(p, `WebAssembly.${f.name}`);
    if (statics) show(f, statics);
    hide(WebAssembly, f.name, f);
    return p;
  };
  /** Constructed for a subclass: gets its prototype. */
  const adopt = (object, target, own) => {
    if (target !== own) { const p = target.prototype; if (isObject(p)) Object.setPrototypeOf(object, p); }
    return object;
  };
  const needNew = (target, name) => { if (target === undefined) throw typeError(`WebAssembly.${name}()`, `WebAssembly.${name} must be invoked with 'new'`); };
  const receiver = (v, kind, who) => { if (kindOf(v) !== kind) throw typeError(who, `Receiver is not a WebAssembly.${kindNames[kind]}`); };
  const moduleArgument = (v, who) => { if (kindOf(v) !== MODULE) throw typeError(who, 'Argument 0 must be a WebAssembly.Module'); };

  const WebAssembly = { __proto__: objectPrototype };
  // the properties in V8's order
  for (const name of ['compile', 'validate', 'instantiate', 'Module', 'Instance', 'Table', 'Memory', 'Global', 'Tag', 'JSTag', 'Exception', 'CompileError', 'LinkError', 'RuntimeError', 'compileStreaming', 'instantiateStreaming', 'Suspending', 'promising', 'SuspendError']) hide(WebAssembly, name, undefined);
  tag(WebAssembly, 'WebAssembly');

  const compile = (who, source, options, wanted = 'Argument 0 must be a buffer source') => {
    const bytes = bytesOf(source);
    if (bytes === undefined) throw typeError(who, wanted);
    const [strings, constants] = compileOptions(options);
    if (!allowed) throw new CompileError(`${who}: Wasm code generation disallowed by embedder`);
    return () => sys.wasmCompile(bytes, strings, constants, who);
  };
  const checkEmpty = (who, bytes) => { if (bytes.byteLength === 0) throw new CompileError(`${who}: BufferSource argument is empty`); };

  // ---- modules and instances

  function Module(bytes) {
    needNew(new.target, 'Module');
    const who = 'WebAssembly.Module()', run = compile(who, bytes, arguments[1]);
    checkEmpty(who, bytes);
    return adopt(run(), new.target, Module);
  }
  const listed = (module, what, names) => {
    const flat = sys.wasmModuleInfo(module, what), out = [];
    for (let i = 0; i < flat.length; i += names.length) { const o = {}; for (let k = 0; k < names.length; k++) o[names[k]] = flat[i + k]; out.push(o); }
    return out;
  };
  const AbstractModuleSource = { AbstractModuleSource: function() { throw new TypeError('Illegal invocation'); } }.AbstractModuleSource;
  {
    const p = { __proto__: objectPrototype };
    Object.defineProperty(AbstractModuleSource, 'prototype', { __proto__: null, value: p, writable: false, enumerable: false, configurable: false });
    hide(p, 'constructor', AbstractModuleSource);
    Object.defineProperty(p, Symbol.toStringTag, { __proto__: null, get: Object.getOwnPropertyDescriptor({ get [Symbol.toStringTag]() { return kindOf(this) === MODULE ? 'WebAssembly.Module' : undefined; } }, Symbol.toStringTag).get, enumerable: false, configurable: true });
  }
  const modulePrototype = define(Module, 1, undefined, {
    imports(module) { moduleArgument(module, 'WebAssembly.Module.imports()'); return listed(module, 0, ['module', 'name', 'kind']); },
    exports(module) { moduleArgument(module, 'WebAssembly.Module.exports()'); return listed(module, 1, ['name', 'kind']); },
    customSections(module, name) {
      const who = 'WebAssembly.Module.customSections()';
      moduleArgument(module, who);
      if (name === undefined) throw typeError(who, 'Argument 1 is required');
      const text = `${name}`;
      return text.isWellFormed() ? sys.wasmModuleInfo(module, 2, text) : []; // names of sections are UTF-8
    },
  });

  Object.setPrototypeOf(Module, AbstractModuleSource);
  Object.setPrototypeOf(modulePrototype, AbstractModuleSource.prototype);

  /** The values of a module's imports, in order. */
  const readImports = (who, module, imports) => {
    const flat = sys.wasmModuleInfo(module, 0), values = [];
    if (flat.length > 0 && imports === undefined) throw typeError(who, 'Imports argument must be present and must be an object');
    for (let i = 0; i < flat.length; i += 3) {
      const from = imports[flat[i]];
      if (!isObject(from)) throw typeError(who, `Import #${i / 3} "${flat[i]}": module is not an object or function`);
      values.push(from[flat[i + 1]]);
    }
    return values;
  };
  const instantiate = (who, module, imports) => {
    const instance = sys.wasmInstantiate(module, readImports(who, module, imports), who);
    const values = sys.wasmExports(instance), names = sys.wasmModuleInfo(module, 1), exports = { __proto__: null };
    for (let i = 0; i < values.length; i++) Object.defineProperty(exports, names[i * 2], { __proto__: null, value: values[i], enumerable: true, writable: true, configurable: true });
    exportsOf.set(instance, Object.freeze(exports));
    return instance;
  };
  const checkImports = (who, imports) => { if (imports !== undefined && !isObject(imports)) throw typeError(who, 'Argument 1 must be an object'); };

  function Instance(module) {
    needNew(new.target, 'Instance');
    const who = 'WebAssembly.Instance()';
    moduleArgument(module, who);
    checkImports(who, arguments[1]);
    return adopt(instantiate(who, module, arguments[1]), new.target, Instance);
  }
  const instancePrototype = define(Instance, 1, { get exports() { receiver(this, INSTANCE, 'WebAssembly.Instance.exports'); return exportsOf.get(this); } });

  // ---- memories, tables, globals

  function Memory(descriptor) {
    needNew(new.target, 'Memory');
    const who = 'WebAssembly.Memory()';
    if (!isObject(descriptor)) throw typeError(who, 'Argument 0 must be a memory descriptor');
    const wide = addressType(who, descriptor);
    const initial = limit(who, descriptor, 'initial', wide, 0, wide ? MAX_PAGES_64 : MAX_PAGES);
    if (initial === undefined) throw typeError(who, "Property 'initial' is required");
    const maximum = limit(who, descriptor, 'maximum', wide, initial, wide ? MAX_PAGES_64 : MAX_PAGES);
    const shared = Boolean(descriptor.shared);
    if (shared && maximum === undefined) throw typeError(who, 'If shared is true, maximum property should be defined.');
    const memory = sys.wasmMemory(initial, maximum, shared, wide);
    if (memory === undefined) throw rangeError(who, 'could not allocate memory');
    return adopt(memory, new.target, Memory);
  }
  const memoryPrototype = define(Memory, 1, {
    grow(delta) {
      const who = 'WebAssembly.Memory.grow()';
      receiver(this, MEMORY, who);
      const [, wide, maximum] = sys.wasmInfo(this);
      const pages = toAddress(who, 'Argument 0', delta, wide === 1);
      const old = sys.wasmMemoryGrow(this, pages);
      if (old < 0) throw rangeError(who, maximum >= 0 && sys.wasmMemoryBuffer(this).byteLength / 65536 + pages > maximum ? 'Maximum memory size exceeded' : 'Unable to grow instance memory');
      return wide ? BigInt(old) : old;
    },
    get buffer() { receiver(this, MEMORY, 'WebAssembly.Memory.buffer'); return sys.wasmMemoryBuffer(this); },
    toFixedLengthBuffer() { receiver(this, MEMORY, 'WebAssembly.Memory.toFixedLengthBuffer()'); return sys.wasmMemoryBuffer(this, 1); },
    toResizableBuffer() {
      const who = 'WebAssembly.Memory.toResizableBuffer()';
      receiver(this, MEMORY, who);
      if (sys.wasmInfo(this)[2] < 0) throw typeError(who, 'Memory must have a maximum');
      return sys.wasmMemoryBuffer(this, 2);
    },
  });

  function Table(descriptor) {
    needNew(new.target, 'Table');
    const who = 'WebAssembly.Table()';
    if (!isObject(descriptor)) throw typeError(who, 'Argument 0 must be a table descriptor');
    const type = valueTypes[`${descriptor.element}`];
    if (!(type >= refBit) || type === EXNREF) throw typeError(who, "Descriptor property 'element' must be a WebAssembly reference type");
    const wide = addressType(who, descriptor);
    const initial = limit(who, descriptor, 'initial', wide, 0, MAX_ELEMENTS);
    if (initial === undefined) throw typeError(who, "Property 'initial' is required");
    const maximum = limit(who, descriptor, 'maximum', wide, initial, wide ? Infinity : 4294967295);
    const table = sys.wasmTable(type, initial, maximum, wide);
    const value = arguments[1];
    if (value !== undefined || type === EXTERNREF) {
      if (sys.wasmTableSet(table, 0, value, initial) !== 0) throw typeError(who, `Argument 2 must be undefined or a value of type compatible with the type of the new table: ${refHint(type)}.`);
    }
    return adopt(table, new.target, Table);
  }
  const typeNames = {};
  for (const name in valueTypes) typeNames[valueTypes[name]] = name === 'anyfunc' ? 'funcref' : name;
  const badIndex = (who, table, index) => rangeError(who, `invalid address ${index} in ${typeNames[sys.wasmInfo(table)[0]] ?? 'reference'} table of size ${sys.wasmTableLength(table)}`);
  const tablePrototype = define(Table, 1, {
    get length() { receiver(this, TABLE, 'WebAssembly.Table.length'); const n = sys.wasmTableLength(this); return sys.wasmInfo(this)[1] ? BigInt(n) : n; },
    grow(delta) {
      const who = 'WebAssembly.Table.grow()';
      receiver(this, TABLE, who);
      const [type, wide] = sys.wasmInfo(this);
      const n = toAddress(who, 'Argument 0', delta, wide === 1);
      const given = arguments.length > 1 && arguments[1] !== undefined, value = arguments[1];
      if (given && sys.wasmTableSet(this, 0, value, 0) !== 0) throw typeError(who, `Argument 1 is invalid: ${refHint(type)}`);
      const old = sys.wasmTableGrow(this, n);
      if (old < 0) throw rangeError(who, `failed to grow table by ${n}`);
      if (given || type === EXTERNREF) sys.wasmTableSet(this, old, value, n);
      return wide ? BigInt(old) : old;
    },
    set(index) {
      const who = 'WebAssembly.Table.set()';
      receiver(this, TABLE, who);
      const [type, wide] = sys.wasmInfo(this);
      const i = toAddress(who, 'Argument 0', index, wide === 1);
      const value = arguments.length > 1 ? arguments[1] : type === EXTERNREF ? undefined : null;
      const r = sys.wasmTableSet(this, i, value, 1);
      if (r === 1) throw badIndex(who, this, i);
      if (r === 2) throw typeError(who, `Argument 1 is invalid for table: ${refHint(type)}`);
    },
    get(index) {
      const who = 'WebAssembly.Table.get()';
      receiver(this, TABLE, who);
      const i = toAddress(who, 'Argument 0', index, sys.wasmInfo(this)[1] === 1);
      if (i >= sys.wasmTableLength(this)) throw badIndex(who, this, i);
      return sys.wasmTableGet(this, i);
    },
  });

  function Global(descriptor) {
    needNew(new.target, 'Global');
    const who = 'WebAssembly.Global()';
    if (!isObject(descriptor)) throw typeError(who, 'Argument 0 must be a global descriptor');
    const mutable = Boolean(descriptor.mutable);
    const type = valueTypes[`${descriptor.value}`];
    if (type === undefined) throw typeError(who, "Descriptor property 'value' must be a WebAssembly type");
    if (type === valueTypes.v128) throw typeError(who, "A global of type 'v128' cannot be created in JavaScript");
    const given = arguments.length > 1 && (type >= refBit || arguments[1] !== undefined);
    if (type === EXNREF && given) throw typeError(who, refHint(type));
    let global;
    if (!given) global = type === EXTERNREF ? sys.wasmGlobal(type, mutable, undefined) : sys.wasmGlobal(type, mutable);
    else if (type < refBit) global = sys.wasmGlobal(type, mutable, arguments[1]);
    else try { global = sys.wasmGlobal(type, mutable, arguments[1]); } catch { throw typeError(who, refHint(type)); }
    return adopt(global, new.target, Global);
  }
  const globalValue = (global, who) => { if (sys.wasmInfo(global)[0] === EXNREF) throw typeError(who, refHint(EXNREF)); return sys.wasmGlobalGet(global); };
  const globalPrototype = define(Global, 1, {
    valueOf() { const who = 'WebAssembly.Global.valueOf()'; receiver(this, GLOBAL, who); return globalValue(this, who); },
    get value() { const who = 'get WebAssembly.Global.value)'; receiver(this, GLOBAL, who); return globalValue(this, who); },
    set value(value) {
      const who = 'set WebAssembly.Global.value)';
      receiver(this, GLOBAL, who);
      const [type, mutable] = sys.wasmInfo(this);
      if (!mutable) throw typeError(who, "Can't set the value of an immutable global.");
      if (arguments.length === 0) throw typeError(who, 'Argument 0 is required');
      if (type < refBit) { sys.wasmGlobalSet(this, value); return; }
      try { sys.wasmGlobalSet(this, value); } catch { throw typeError(who, refHint(type)); }
    },
  });

  // ---- exceptions

  function Tag(descriptor) {
    needNew(new.target, 'Tag');
    const who = 'WebAssembly.Tag()';
    if (!isObject(descriptor)) throw typeError(who, 'Argument 0 must be a tag type');
    const { parameters } = descriptor;
    if (!isObject(parameters)) throw typeError(who, "Argument 0 must be a tag type with 'parameters'");
    const n = toUint32(who, "'length' property", parameters.length), types = [];
    if (n > 1000) throw typeError(who, 'Argument 0 contains too many parameters');
    for (let i = 0; i < n; i++) {
      const type = valueTypes[`${parameters[i]}`];
      if (type === undefined) throw typeError(who, `Argument 0 parameter type at index #${i} must be a value type`);
      types.push(type);
    }
    return adopt(sys.wasmTag(types), new.target, Tag);
  }
  const tagPrototype = define(Tag, 1);

  let jsTag;
  const stacks = new WeakMap();
  function Exception(exceptionTag, payload) {
    needNew(new.target, 'Exception');
    const who = 'WebAssembly.Exception()';
    if (kindOf(exceptionTag) !== TAG) throw typeError(who, 'Argument 0 must be a WebAssembly tag');
    if (jsTag !== undefined && exceptionTag === jsTag) throw typeError(who, 'Argument 0 cannot be WebAssembly.JSTag');
    if (!isObject(payload)) throw typeError(who, 'Exception values must be an iterable object');
    const values = [...payload];
    if (values.length !== sys.wasmInfo(exceptionTag)) throw typeError(who, 'Number of exception values does not match signature length');
    const exception = sys.wasmException(exceptionTag, values), options = arguments[2];
    if (isObject(options) && options.traceStack) { const holder = {}; Error.captureStackTrace(holder, new.target); stacks.set(exception, holder); }
    return adopt(exception, new.target, Exception);
  }
  const exceptionPrototype = define(Exception, 2, {
    getArg(exceptionTag, index) {
      const who = 'WebAssembly.Exception.getArg()';
      receiver(this, EXCEPTION, who);
      if (kindOf(exceptionTag) !== TAG) throw typeError(who, 'Argument 0 must be a WebAssembly.Tag');
      const i = toUint32(who, 'Index', index);
      if (!sys.wasmExceptionIs(this, exceptionTag)) throw typeError(who, 'First argument does not match the exception tag');
      if (i >= sys.wasmInfo(exceptionTag)) throw rangeError(who, 'Index out of range');
      return sys.wasmExceptionArg(this, exceptionTag, i);
    },
    is(exceptionTag) {
      const who = 'WebAssembly.Exception.is()';
      receiver(this, EXCEPTION, who);
      if (kindOf(exceptionTag) !== TAG) throw typeError(who, 'Argument 0 must be a WebAssembly.Tag');
      return sys.wasmExceptionIs(this, exceptionTag);
    },
    get stack() { receiver(this, EXCEPTION, 'WebAssembly.Exception.stack'); return stacks.get(this)?.stack; },
  });

  // ---- errors: classes like the built-in ones

  const errorClass = (name) => {
    const f = { [name]: function(message) {
      const e = Reflect.construct(g.Error, arguments, new.target ?? f);
      return e;
    } }[name];
    const p = { __proto__: g.Error.prototype };
    Object.setPrototypeOf(f, g.Error);
    Object.defineProperty(f, 'prototype', { __proto__: null, value: p, writable: false, enumerable: false, configurable: false });
    hide(p, 'constructor', f);
    hide(p, 'name', name);
    hide(p, 'message', '');
    return f;
  };
  const CompileError = errorClass('CompileError'), LinkError = errorClass('LinkError'), RuntimeError = errorClass('RuntimeError'), SuspendError = errorClass('SuspendError');

  sys.wasmInit(g.Object, undefined, tablePrototype, memoryPrototype, globalPrototype, tagPrototype, modulePrototype, instancePrototype, exceptionPrototype, undefined, undefined,
    CompileError.prototype, LinkError.prototype, RuntimeError.prototype, SuspendError.prototype);
  // (all realms have the same one, which keeps the realm that asks first: only once somebody wants it)
  require('internal/util').defineLazy(WebAssembly, 'JSTag', () => (jsTag = sys.wasmJsTag()), false, false);
  hide(WebAssembly, 'Exception', Exception);
  for (const f of [CompileError, LinkError, RuntimeError]) hide(WebAssembly, f.name, f);

  // ---- promise integration

  function Suspending(f) {
    needNew(new.target, 'Suspending');
    if (typeof f !== 'function') throw typeError('WebAssembly.Suspending()', 'Argument 0 must be a function');
    const p = new.target.prototype;
    return Object.setPrototypeOf(sys.wasmSuspending(f), isObject(p) ? p : suspendingPrototype);
  }
  const suspendingPrototype = define(Suspending, 1);
  const promisingFunctions = new WeakSet();
  /** Goes on with a run until it ends; it stops at each promise of a Suspending import. */
  const settle = (outcome, resolve, reject) => {
    if (outcome.length === 1) { resolve(outcome[0]); return; }
    const next = (ok) => (value) => { let o; try { o = sys.wasmResume(outcome[1], ok, value); } catch (e) { reject(e); return; } settle(o, resolve, reject); };
    promiseThen.call(promiseResolve.call(g.Promise, outcome[0]), next(true), next(false));
  };
  const promiseThen = g.Promise.prototype.then, promiseResolve = g.Promise.resolve;
  const promising = (f) => {
    const who = 'WebAssembly.promising()';
    if (typeof f !== 'function') throw typeError(who, 'Argument 0 must be a function');
    if (promisingFunctions.has(f)) return f;
    if (kindOf(f) !== 0) throw typeError(who, 'Argument 0 must be a WebAssembly exported function');
    const wrapper = { call(...args) { return new g.Promise((resolve, reject) => settle(sys.wasmStart(f, args), resolve, reject)); } }.call;
    Object.defineProperties(wrapper, { length: { __proto__: null, value: f.length }, name: { __proto__: null, value: f.name } });
    promisingFunctions.add(wrapper);
    return wrapper;
  };

  // ---- functions

  const later = (work) => new g.Promise((resolve, reject) => { require('timers').setImmediate(() => { try { resolve(work()); } catch (e) { reject(e); } }); });
  const sourceError = 'Argument 0 must be a buffer source or a WebAssembly.Module object';
  /** Bytes to compile later: a copy, as they may change. */
  const copyOf = (source) => (ArrayBuffer.isView(source) ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength).slice() : new Uint8Array(source).slice());
  const compileLater = (who, bytes, options, wanted) => {
    if (bytesOf(bytes) === undefined) throw typeError(who, wanted ?? 'Argument 0 must be a buffer source');
    const run = compile(who, copyOf(bytes), options);
    return later(() => { checkEmpty(who, bytes); return run(); });
  };
  /** Rejects with what `start` throws. */
  const promised = (start) => { try { return start(); } catch (e) { return g.Promise.reject(e); } };
  const both = (who, imports) => (module) => { const instance = instantiate(who, module, imports); return { module, instance }; };

  show(WebAssembly, {
    compile(bytes) { return promised(() => compileLater('WebAssembly.compile()', bytes, arguments[1])); },
    validate(bytes) {
      if (bytesOf(bytes) === undefined) throw typeError('WebAssembly.validate()', 'Argument 0 must be a buffer source');
      return sys.wasmValidate(bytes, ...compileOptions(arguments[1]));
    },
    instantiate(source) {
      const who = 'WebAssembly.instantiate()', imports = arguments[1], options = arguments[2];
      return promised(() => {
        const isModule = kindOf(source) === MODULE;
        if (!isModule && bytesOf(source) === undefined) throw typeError(who, sourceError);
        checkImports(who, imports);
        if (isModule) { const instance = instantiate(who, source, imports); return later(() => instance); }
        return compileLater(who, source, options, sourceError).then(both(who, imports));
      });
    },
  });
  for (const name of ['compile', 'validate', 'instantiate']) Object.defineProperty(WebAssembly[name], 'length', { __proto__: null, value: 1 });

  const { codes: { ERR_INVALID_ARG_TYPE, ERR_WEBASSEMBLY_RESPONSE } } = require('internal/errors');
  /** The bytes of a Response, or of a promise for one, and its address. */
  const streamed = async (source) => {
    const response = await source;
    const { Response } = require('internal/fetch/response'), { Buffer } = require('buffer');
    if (!(response instanceof Response)) throw new ERR_INVALID_ARG_TYPE('source', ['Response', 'Promise resolving to Response'], response);
    const type = response.headers.get('Content-Type');
    if (type !== 'application/wasm') throw new ERR_WEBASSEMBLY_RESPONSE(`has unsupported MIME type '${type}'`);
    if (!response.ok) throw new ERR_WEBASSEMBLY_RESPONSE(`has status code ${response.status}`);
    if (response.bodyUsed) throw new ERR_WEBASSEMBLY_RESPONSE('body has already been used');
    const chunks = [];
    if (response.body) for await (const chunk of response.body) chunks.push(bytesOf(chunk) === undefined ? Buffer.from(chunk) : Buffer.from(copyOf(chunk)));
    return [Buffer.concat(chunks), response.url];
  };
  const compiled = (who, options) => ([bytes, url]) => { checkEmpty(who, bytes); return sys.wasmModuleURL(compile(who, bytes, options)(), url); };
  show(WebAssembly, {
    compileStreaming(source) {
      const who = 'WebAssembly.compileStreaming()', options = arguments[1];
      return streamed(source).then(compiled(who, options));
    },
    instantiateStreaming(source) {
      const who = 'WebAssembly.instantiateStreaming()', imports = arguments[1], options = arguments[2];
      return promised(() => {
        checkImports(who, imports);
        return streamed(source).then(compiled(who, options)).then(both(who, imports));
      });
    },
  });
  for (const name of ['compileStreaming', 'instantiateStreaming']) Object.defineProperty(WebAssembly[name], 'length', { __proto__: null, value: 1 });
  show(WebAssembly, { promising(f) { return promising(f); } });
  hide(WebAssembly, 'SuspendError', SuspendError);
  return WebAssembly;
}

/** For the main realm, or a ShadowRealm. */
function install(g) {
  if (require('internal/options').getOption('--jitless')) return; // V8 has no WebAssembly then
  let made; // the library may ask after the program, or before it
  require('internal/util').defineLazy(g, 'WebAssembly', () => (made ??= makeWebAssembly(g, true)), false);
}

// ---- in messages between threads: modules travel as bytes, shared memories stay the same memory

const isModule = (v) => kindOf(v) === MODULE;
const isCloneable = (v) => { const kind = kindOf(v); return kind === MODULE || (kind === MEMORY && sys.wasmInfo(v)[0] === 1); };
const describeModule = (module) => [sys.wasmModuleBytes(module), ...sys.wasmModuleOptions(module)];
const describeMemory = (memory) => { const [, wide, maximum] = sys.wasmInfo(memory); return [maximum, wide === 1]; };
/** The module or the memory again; the prototypes of WebAssembly must exist by then. */
const rebuildModule = ([bytes, strings, constants]) => { void globalThis.WebAssembly; return sys.wasmCompile(bytes, strings, constants, 'WebAssembly.Module()'); };
const rebuildMemory = (buffer, maximum, wide) => { void globalThis.WebAssembly; return sys.wasmMemoryOver(buffer, maximum, wide); };

module.exports = { install, makeWebAssembly, isModule, isCloneable, describeModule, describeMemory, rebuildModule, rebuildMemory };
