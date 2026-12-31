'use strict';
// What a client sees of values: remote objects, their previews and properties, in V8's words. Nothing here
// runs code of the program, apart from toString() of dates and what an error's `stack` and `name` may do.
const { ProtocolError } = require('internal/inspector/protocol');

const { getOwnPropertyDescriptor, getPrototypeOf } = Object, { ownKeys } = Reflect;
const functionText = Function.prototype.toString, dateText = Date.prototype.toString, { toString: symbolText } = Symbol.prototype;
const getter = (proto, name) => getOwnPropertyDescriptor(proto, name).get;
const TypedArray = getPrototypeOf(Uint8Array);
const sizes = {
  __proto__: null, Map: getter(Map.prototype, 'size'), Set: getter(Set.prototype, 'size'), ArrayBuffer: getter(ArrayBuffer.prototype, 'byteLength'), SharedArrayBuffer: getter(SharedArrayBuffer.prototype, 'byteLength'),
  DataView: getter(DataView.prototype, 'byteLength'), typed: getter(TypedArray.prototype, 'length'),
};
const subtypes = { __proto__: null, Date: 'date', RegExp: 'regexp', Map: 'map', Set: 'set', WeakMap: 'weakmap', WeakSet: 'weakset', 'Map Iterator': 'iterator', 'Set Iterator': 'iterator', Error: 'error', Promise: 'promise', Generator: 'generator',
  ArrayBuffer: 'arraybuffer', SharedArrayBuffer: 'arraybuffer', DataView: 'dataview', Array: 'array', Arguments: 'array', Proxy: 'proxy' };
/** Accessors of built-in prototypes that previews show as if they were properties. */
const natives = {
  __proto__: null, map: ['size'], set: ['size'], arraybuffer: ['byteLength', 'maxByteLength', 'resizable', 'detached'], dataview: ['buffer', 'byteLength', 'byteOffset'], typedarray: ['buffer', 'byteLength', 'byteOffset', 'length', Symbol.toStringTag],
  regexp: ['dotAll', 'flags', 'global', 'hasIndices', 'ignoreCase', 'multiline', 'source', 'sticky', 'unicode', 'unicodeSets'],
};

const sharedNatives = ['byteLength', 'maxByteLength', 'growable'];

/** Objects made here that stand for something in the engine: object -> { subtype, description }. */
const internals = new WeakMap();
const markInternal = (o, subtype, description) => { internals.set(o, { subtype: `internal#${subtype}`, description }); return o; };

/** Variables before their declaration, in the objects that show scopes: object -> names. */
const unset = new WeakMap();
const withoutValue = (o, name) => { if (!unset.has(o)) unset.set(o, new Set()); unset.get(o).add(name); };

/** process.env is a Proxy only here. */
const proxyDetails = (v) => (v === process.env ? undefined : sys.proxyDetails(v));
const kindOf = (v) => (v === process.env ? 'Object' : sys.kindOf(v));
/** The own keys, in V8's order: names that can be enumerated come first. */
function keysOf(o) {
  const all = ownKeys(o), first = [], rest = [];
  for (const key of all) (typeof key === 'string' && getOwnPropertyDescriptor(o, key)?.enumerable ? first : rest).push(key);
  return rest.length === 0 ? all : [...first, ...rest];
}

const isObject = (v) => (typeof v === 'object' && v !== null) || typeof v === 'function';
const middle = (text, max = 100) => (text.length <= max ? text : `${text.slice(0, max >> 1)}…${text.slice(text.length - max + (max >> 1) + 1)}`);
const typedNames = /^(?:Big)?(?:Int|Uint|Float)\d+(?:Clamped)?Array$/;

/** The function that has `v` as its prototype. */
function makerOf(v) {
  const own = getOwnPropertyDescriptor(v, 'constructor')?.value;
  return typeof own === 'function' && proxyDetails(own) === undefined && getOwnPropertyDescriptor(own, 'prototype')?.value === v ? own : undefined;
}
/** V8 names an object after its constructor, a prototype object after that of its own prototype. */
function constructorOf(v) {
  const kind = kindOf(v);
  if (makerOf(v) === undefined) return sys.constructorName(v) || 'Object';
  if (!['Object', 'Error'].includes(kind)) return kind;
  const above = getPrototypeOf(v);
  if (above === null || proxyDetails(above) !== undefined) return 'Object';
  const maker = makerOf(above), name = maker === undefined ? sys.constructorName(above) : getOwnPropertyDescriptor(maker, 'name')?.value;
  return (typeof name === 'string' && name) || 'Object';
}
function classOf(v) {
  if (proxyDetails(v) !== undefined) return typeof v === 'function' ? 'Function' : 'Object';
  if (typeof v === 'function') return ['Function', 'AsyncFunction', 'GeneratorFunction', 'AsyncGeneratorFunction'][sys.functionInfo(v) & 3];
  const kind = kindOf(v);
  if (kind === 'Map Iterator' || kind === 'Set Iterator') return kind.replace(' ', '');
  if (kind === 'Arguments') return kind;
  if (kind === 'Generator') return sys.debugPlace(v)?.[0]?.name || 'Generator';
  if (kind === 'Error' && isDOMException(v)) return kind;
  const name = constructorOf(v);
  if (kind === 'Error' && name === 'Object') return kind;
  return name === 'Object' ? tagOf(v) ?? name : name;
}
/** The Symbol.toStringTag of an object, if that is plain data. */
function tagOf(v) {
  for (let o = v; o !== null && proxyDetails(o) === undefined; o = getPrototypeOf(o)) {
    const d = getOwnPropertyDescriptor(o, Symbol.toStringTag);
    if (d !== undefined) return typeof d.value === 'string' && d.value !== '' ? d.value : undefined;
  }
  return undefined;
}
/** What typeof says, but a Proxy is always an object. */
const typeOf = (v) => (typeof v === 'function' && proxyDetails(v) !== undefined ? 'object' : typeof v);
function subtypeOf(v) {
  if (v === null) return 'null';
  if (typeof v === 'function' && proxyDetails(v) !== undefined) return 'proxy';
  if (typeof v !== 'object') return undefined;
  const mark = internals.get(v);
  if (mark !== undefined) return mark.subtype;
  const kind = kindOf(v);
  return subtypes[kind] ?? (typedNames.test(kind) ? 'typedarray' : undefined);
}
/** The value of a getter that is the engine's own, so that calling it runs no code of the program: [value], or undefined where that is of no use. */
function valueOfNative(get, receiver) {
  let bare = get;
  for (let bound; typeof bare === 'function' && proxyDetails(bare) === undefined && sys.debugFunction(bare) === undefined && (bound = sys.debugPlace(bare)) !== undefined;) bare = bound[0];
  if (typeof bare !== 'function' || proxyDetails(bare) !== undefined || !Reflect.apply(functionText, bare, []).endsWith('{ [native code] }')) return undefined;
  try {
    const value = Reflect.apply(get, receiver, []);
    if (typeof value !== 'object' || value === null || sys.promiseDetails(value)?.[0] !== 2) return [value];
    Reflect.apply(Promise.prototype.then, value, [undefined, () => {}]);
  } catch { /* it wants another receiver */ }
  return undefined;
}
const proxyText = (v) => { const target = proxyTarget(v); return target === null ? 'Proxy' : `Proxy(${classOf(target)})`; };
const DOMException = require('internal/domexception');
/** For V8 a DOMException is an Error like others, with nothing private. */
const isDOMException = (v) => DOMException.prototype.isPrototypeOf(v);
function describeError(e, name) {
  const read = (key) => { try { const v = e[key]; return typeof v === 'string' ? v : ''; } catch { return ''; } };
  const stack = read('stack'), given = read('name'), from = stack.indexOf('\n    at '), own = getOwnPropertyDescriptor(e, 'message');
  const message = own === undefined && isDOMException(e) ? e.message : own?.value;
  if (given !== '' && given !== 'Error') name = given;
  return `${name}${typeof message === 'string' && message !== '' ? `: ${message}` : ''}${from < 0 ? '' : stack.slice(from)}`;
}
function describe(v) {
  switch (typeof v) {
    case 'string': return v;
    case 'symbol': return Reflect.apply(symbolText, v, []);
    case 'bigint': return `${v}n`;
    case 'number': return Object.is(v, -0) ? '-0' : `${v}`;
    case 'function': if (proxyDetails(v) !== undefined) return proxyText(v); return Reflect.apply(functionText, v, []);
    case 'object': break;
    default: return `${v}`;
  }
  if (v === null) return 'null';
  const mark = internals.get(v);
  if (mark !== undefined) return mark.description;
  const kind = kindOf(v), name = classOf(v), size = typedNames.test(kind) ? sizes.typed : sizes[kind];
  if (size !== undefined) return `${name}(${Reflect.apply(size, v, [])})`;
  switch (kind) {
    case 'Array': case 'Arguments': return `${name}(${getOwnPropertyDescriptor(v, 'length')?.value ?? 0})`;
    case 'RegExp': return `/${getter(RegExp.prototype, 'source').call(v)}/${getter(RegExp.prototype, 'flags').call(v)}`;
    case 'Date': return Reflect.apply(dateText, v, []);
    case 'Error': return describeError(v, name);
    case 'Proxy': return proxyText(v);
    default: return name;
  }
}

/** Properties that are not JavaScript's: [name, value]. */
function internalEntries(v) {
  if (typeof v !== 'object' || v === null) return [];
  const kind = kindOf(v);
  switch (kind) {
    case 'Promise': { const [state, result] = sys.promiseDetails(v); return [['[[PromiseState]]', ['pending', 'fulfilled', 'rejected'][state]], ['[[PromiseResult]]', state === 0 ? undefined : result]]; }
    case 'Generator': return [['[[GeneratorState]]', ['suspended', 'suspended', 'running', 'running', 'closed'][sys.debugPlace(v)[2]]]];
    case 'Number': case 'String': case 'Boolean': case 'Symbol': case 'BigInt': return [['[[PrimitiveValue]]', globalThis[kind].prototype.valueOf.call(v)]];
    case 'WeakRef': return [['[[WeakRefTarget]]', WeakRef.prototype.deref.call(v)]];
    default: return [];
  }
}
/** [isMap, entries] of collections and their iterators. */
const entriesOf = (v) => (typeof v === 'object' && v !== null && /^(?:Weak)?(?:Map|Set)(?: Iterator)?$/.test(kindOf(v)) ? pairsOf(v) : undefined);
function pairsOf(v) { const r = sys.previewEntries(v); if (r !== undefined && !/Map|Iterator/.test(kindOf(v))) r[0] = false; return r; }

const privatesOf = (v) => (isDOMException(v) ? [] : sys.debugPrivates(v) ?? []);
const nameOf = (key) => (typeof key === 'symbol' ? Reflect.apply(symbolText, key, []) : key);
const isIndex = (key) => typeof key === 'string' && /^(?:0|[1-9]\d{0,9})$/.test(key) && Number(key) < 4294967295;

function propertyPreview(name, value) {
  const p = { name, type: typeOf(value) };
  if (p.type === 'function') p.value = '';
  else p.value = value === undefined ? 'undefined' : middle(isObject(value) && kindOf(value) === 'Error' ? describe(value) : describe(value));
  const subtype = subtypeOf(value);
  if (subtype !== undefined) p.subtype = subtype;
  return p;
}
/** For console.table() a preview is of a thousand properties, and has previews of what they hold. */
function objectPreview(v, isEntry = false, limit = 0, table = false) {
  const type = typeOf(v), subtype = subtypeOf(v), preview = { type };
  if (subtype !== undefined) preview.subtype = subtype;
  preview.description = middle(describe(v), isEntry ? 100 : Infinity);
  preview.overflow = false;
  preview.properties = [];
  if (!isObject(v) || type === 'function') return preview;
  let names = limit || 5, indices = limit || 100;
  const about = (name, value) => {
    const { subtype, ...p } = propertyPreview(name, value);
    if (table && isObject(value) && typeof value !== 'function') p.valuePreview = objectPreview(value, false, limit);
    return subtype === undefined ? p : { ...p, subtype };
  };
  const add = (name, make, index) => {
    if (index ? indices-- === 0 : names-- === 0) { preview.overflow = true; return false; }
    preview.properties.push(make(name));
    return true;
  };
  const target = subtype === 'proxy' ? proxyTarget(v) : v;
  if (!isObject(target)) return preview;
  const list = internalEntries(target).map(([name, value]) => [name, (n) => propertyPreview(n, value), false]);
  const privates = privatesOf(target);
  for (let i = 0; i < privates.length; i += 5) if (privates[i] !== undefined && !privates[i + 4]) list.push([privates[i], (n) => (privates[i + 2] ? { name: n, type: 'accessor' } : propertyPreview(n, privates[i + 1])), false]);
  const inside = subtypeOf(target), isArray = inside === 'array' || inside === 'typedarray', isString = kindOf(target) === 'String';
  for (const [name, make, index] of list) if (!add(name, make, index)) break;
  if (!preview.overflow) {
    for (const key of keysOf(target)) {
      const index = isIndex(key);
      if (key === 'constructor' || (key === 'length' && (isArray || isString)) || (index && isString)) continue;
      const d = getOwnPropertyDescriptor(target, key);
      if (d === undefined || (d.get === undefined && !('value' in d))) continue;
      const isStack = key === 'stack' && kindOf(target) === 'Error', known = d.get === undefined || isStack ? undefined : valueOfNative(d.get, target);
      if (!add(nameOf(key), (n) => (isStack ? propertyPreview(n, target.stack) : known !== undefined ? propertyPreview(n, known[0]) : d.get !== undefined ? { name: n, type: 'accessor' } : about(n, d.value)), index)) break;
    }
  }
  const shown = kindOf(target) === 'SharedArrayBuffer' ? sharedNatives : natives[inside];
  if (!preview.overflow && shown !== undefined) {
    for (const key of shown) if (!add(nameOf(key), (n) => propertyPreview(n, nativeValue(target, inside, key)), false)) break;
  }
  if (!preview.overflow && kindOf(target) === 'Symbol' && !add('description', (n) => propertyPreview(n, Symbol.prototype.valueOf.call(target).description), false)) preview.overflow = true;
  const inner = entriesOf(target);
  if (inner !== undefined && inner[1].length > 0 && isEntry) preview.overflow = true;
  else if (inner !== undefined && inner[1].length > 0) {
    const [isMap, all] = inner;
    preview.entries = [];
    for (let i = 0; i < all.length; i += isMap ? 2 : 1) {
      if (preview.entries.length === 5) { preview.overflow = true; break; }
      preview.entries.push(isMap ? { key: objectPreview(all[i], true), value: objectPreview(all[i + 1], true) } : { value: objectPreview(all[i], true) });
    }
  }
  return preview;
}
/** The preview for console.table(), of `columns` alone if there are any. */
function tablePreview(v, columns) {
  const preview = objectPreview(v, false, 1000, true);
  const wanted = Array.isArray(columns) ? [...new Set(columns.filter((c) => typeof c === 'string'))] : [];
  if (wanted.length > 0) for (const { valuePreview: row } of preview.properties) if (row !== undefined) row.properties = wanted.map((c) => row.properties.find((p) => p.name === c)).filter(Boolean);
  return preview;
}
const protos = { __proto__: null, map: Map.prototype, set: Set.prototype, dataview: DataView.prototype, typedarray: TypedArray.prototype, regexp: RegExp.prototype };
function nativeValue(v, subtype, key) {
  const proto = protos[subtype] ?? (kindOf(v) === 'SharedArrayBuffer' ? SharedArrayBuffer.prototype : ArrayBuffer.prototype);
  try { return Reflect.apply(getter(proto, key), v, []); } catch { return undefined; }
}
function proxyTarget(v) { for (let d; (d = proxyDetails(v)) !== undefined;) v = d[0]; return v; }

/** A copy that JSON can carry, as returnByValue has it. */
function toProtocolValue(v, depth = 1000) {
  if (depth === 0) throw new ProtocolError(-32000, 'Object reference chain is too long');
  if (v === null || v === undefined || typeof v === 'boolean' || typeof v === 'string') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? v + 0 : null;
  if (typeof v === 'symbol' || typeof v === 'bigint') throw new ProtocolError(-32000, 'Object couldn\'t be returned by value');
  if (typeof v === 'function' || proxyDetails(v) !== undefined) return {};
  if (kindOf(v) === 'Array') { const out = []; for (let i = 0; i < v.length; i++) out.push(toProtocolValue(v[i], depth - 1) ?? null); return out; }
  const out = {};
  for (const key of Object.keys(v)) { const got = toProtocolValue(v[key], depth - 1); if (got !== undefined) Object.defineProperty(out, key, { __proto__: null, value: got, enumerable: true, writable: true, configurable: true }); }
  return out;
}

const deepNames = { __proto__: null, Array: 'array', RegExp: 'regexp', Date: 'date', Map: 'map', Set: 'set', WeakMap: 'weakmap', WeakSet: 'weakset', Error: 'error', Proxy: 'proxy', Promise: 'promise', ArrayBuffer: 'arraybuffer', Generator: 'generator', DataView: 'dataview' };
/** The value and what is in it, with the types that JSON has no room for. An object that is there twice has a number, and is written out only once. */
function deepValue(v, depth, seen = new Map()) {
  if (typeof v !== 'function' && !isObject(v)) {
    const out = { type: v === null ? 'null' : typeof v };
    if (v === null || v === undefined || typeof v === 'symbol') return out;
    out.value = typeof v === 'bigint' ? `${v}` : typeof v === 'number' && (!Number.isFinite(v) || Object.is(v, -0)) ? describe(v) : v;
    return out;
  }
  const kind = kindOf(v), type = typeof v === 'function' ? 'function' : deepNames[kind] ?? (typedNames.test(kind) ? 'typedarray' : 'object');
  const first = seen.get(v);
  if (first !== undefined) return { type, weakLocalObjectReference: first.weakLocalObjectReference ??= seen.numbers = (seen.numbers ?? 0) + 1 };
  const out = { type }, next = (x) => deepValue(x, depth - 1, seen);
  seen.set(v, out);
  if (type === 'regexp') out.value = { pattern: v.source, flags: v.flags };
  else if (type === 'date') out.value = Number.isNaN(Date.prototype.getTime.call(v)) ? 'Invalid Date' : Date.prototype.toISOString.call(v);
  else if (depth === 0) return out;
  else if (type === 'array') out.value = Array.from(v, next);
  else if (type === 'object') out.value = Object.keys(v).map((k) => [k, next(v[k])]);
  else if (type === 'map' || type === 'set') {
    const [isMap, all] = pairsOf(v);
    out.value = [];
    for (let i = 0; i < all.length; i += isMap ? 2 : 1) out.value.push(isMap ? [typeof all[i] === 'string' ? all[i] : next(all[i]), next(all[i + 1])] : next(all[i]));
  }
  return out;
}

/** The objects that one client has in hand. */
class RemoteObjects {
  #objects = new Map(); // number -> { value, group, context }
  #next = 1;
  constructor(isolate) { this.isolate = isolate; }

  bind(value, group, context) {
    const n = this.#next++;
    this.#objects.set(n, { value, group: group ?? '', context });
    return `${this.isolate}.${context}.${n}`;
  }
  find(id) {
    const m = /^(-?\d+)\.(\d+)\.(\d+)$/.exec(id);
    if (m === null) throw new ProtocolError(-32000, 'Invalid remote object id');
    if (m[1] !== this.isolate || !this.hasContext(Number(m[2]))) throw new ProtocolError(-32000, 'Cannot find context with specified id');
    const found = this.#objects.get(Number(m[3]));
    if (found === undefined || found.context !== Number(m[2])) throw new ProtocolError(-32000, 'Could not find object with given id');
    return found;
  }
  hasContext() { return true; }
  release(id) { try { this.find(id); this.#objects.delete(Number(/\d+$/.exec(id)[0])); } catch (err) { if (err.message.startsWith('Invalid')) throw err; } }
  releaseGroup(group) { for (const [n, o] of this.#objects) if (o.group === group) this.#objects.delete(n); }
  dropContext(context) { for (const [n, o] of this.#objects) if (o.context === context) this.#objects.delete(n); }
  clear() { this.#objects.clear(); }

  /** The RemoteObject for a value. Options: group, preview, byValue, deep. */
  wrap(value, context, { group, preview = false, byValue = false, deep, columns } = {}) {
    const type = typeOf(value), out = { type };
    if (deep !== undefined && type !== 'function' && (type !== 'object' || value === null)) { const { deep: _, ...rest } = arguments[2]; return { ...this.wrap(value, context, rest), deepSerializedValue: deepValue(value, 0) }; }
    if (type === 'undefined') return out;
    if (type === 'string' || type === 'boolean') { out.value = value; return out; }
    if (type === 'number') {
      if (Number.isFinite(value) && !Object.is(value, -0)) out.value = value; else out.unserializableValue = describe(value);
      out.description = describe(value);
      return out;
    }
    if (type === 'bigint') { out.unserializableValue = describe(value); out.description = out.unserializableValue; return out; }
    if (value === null) { out.subtype = 'null'; out.value = null; return out; }
    if (type === 'symbol') {
      if (byValue) throw new ProtocolError(-32000, 'Object couldn\'t be returned by value');
      out.description = describe(value);
      out.objectId = this.bind(value, group, context);
      return out;
    }
    const subtype = subtypeOf(value);
    if (byValue) {
      try { out.value = toProtocolValue(value); } catch (err) { throw err instanceof ProtocolError ? err : new ProtocolError(-32603, 'Internal error'); }
      return out;
    }
    if (subtype !== undefined) out.subtype = subtype;
    if (subtype === 'internal#location') { out.value = { ...value }; out.description = 'Object'; return out; }
    out.className = internals.has(value) ? (Array.isArray(value) ? 'Array' : 'Object') : classOf(value);
    out.description = describe(value);
    if (deep !== undefined) out.deepSerializedValue = deepValue(value, deep.maxDepth ?? 100);
    out.objectId = this.bind(value, group, context);
    if (preview && type === 'object' && (subtype === undefined || !subtype.startsWith('internal#') || subtype === 'internal#entry')) out.preview = columns === undefined ? objectPreview(value) : tablePreview(value, columns);
    return out;
  }

  /** Runtime.getProperties: { result, internalProperties, privateProperties }. `scopesOf` gives the scopes of a function. */
  properties({ value, context, group }, { ownProperties = false, accessorPropertiesOnly = false, generatePreview = false, nonIndexedPropertiesOnly = false }, scopesOf) {
    if (!isObject(value)) throw new ProtocolError(-32000, 'Value with given id is not an object');
    const wrap = (v) => this.wrap(v, context, { group, preview: generatePreview }), plain = (v) => this.wrap(v, context, { group });
    const result = [], proxy = proxyDetails(value);
    if (proxy === undefined) {
      const seen = new Set();
      for (let o = value; o !== null; o = getPrototypeOf(o)) {
        if (proxyDetails(o) !== undefined) break;
        for (const key of keysOf(o)) {
          if (seen.has(key) || (nonIndexedPropertiesOnly && isIndex(key))) continue;
          seen.add(key);
          const d = getOwnPropertyDescriptor(o, key);
          if (d === undefined || (accessorPropertiesOnly && 'value' in d)) continue;
          const p = { name: nameOf(key) };
          if (key === 'stack' && d.get !== undefined && kindOf(o) === 'Error') { p.value = wrap(o.stack); p.writable = false; } else if ('value' in d) { p.value = wrap(d.value); p.writable = d.writable; } else {
            const known = key === '__proto__' ? undefined : valueOfNative(d.get, value);
            if (known !== undefined && accessorPropertiesOnly && o !== value && !known[0]) continue;
            if (known !== undefined) { p.value = wrap(known[0]); p.writable = false; } else { p.get = wrap(d.get); p.set = wrap(d.set); }
          }
          if (unset.get(o)?.has(key)) delete p.value;
          p.configurable = d.configurable; p.enumerable = d.enumerable; p.isOwn = o === value;
          if (typeof key === 'symbol') p.symbol = wrap(key);
          result.push(p);
        }
        if (ownProperties) break;
      }
    }
    const out = { result };
    if (accessorPropertiesOnly) return out;
    const list = internals.has(value) ? [] : internalProperties(value, proxy, scopesOf, context);
    const privates = proxy === undefined ? privatesOf(value) : [], fields = [], accessors = [], methods = [];
    for (let i = 0; i < privates.length; i += 5) {
      const [name, v, get, set, isMethod] = privates.slice(i, i + 5);
      if (name === undefined) continue;
      if (isMethod) methods.push(markInternal({ name, value: v }, 'privateMethod', name)); else if (get || set) accessors.push({ name, ...(get && { get: plain(get) }), ...(set && { set: plain(set) }) }); else fields.push({ name, value: plain(v) });
    }
    if (methods.length > 0) list.push(['[[PrivateMethods]]', markInternal(methods, 'privateMethodList', `PrivateMethods[${methods.length}]`)]);
    if (list.length > 0) out.internalProperties = list.map(([name, v]) => ({ name, value: plain(v) }));
    if (accessors.length + fields.length > 0) out.privateProperties = [...accessors, ...fields];
    return out;
  }
}

const location = ([script, line, column]) => markInternal({ scriptId: `${script}`, lineNumber: line, columnNumber: column }, 'location', 'Object');
function internalProperties(v, proxy, scopesOf, context) {
  if (proxy !== undefined) return [['[[Handler]]', proxy[1]], ['[[Target]]', proxy[0]], ['[[IsRevoked]]', proxy[0] === null]];
  const out = [], kind = kindOf(v), proto = getPrototypeOf(v), isFunction = typeof v === 'function';
  const place = isFunction ? sys.debugFunction(v) : undefined;
  const generator = kind === 'Generator' ? sys.debugPlace(v) : undefined;
  if (place) out.push(['[[FunctionLocation]]', location(place.slice(0, 3))]);
  if (generator) out.push(['[[GeneratorLocation]]', location(generator.slice(3))]);
  if (proto !== null) out.push(['[[Prototype]]', proto]);
  if (isFunction) {
    const bound = place ? undefined : sys.debugPlace(v);
    if (bound) out.push(['[[TargetFunction]]', bound[0]], ['[[BoundThis]]', bound[1]], ['[[BoundArgs]]', bound[2]]);
    else if (place) { const scopes = scopesOf(v, context); out.push(['[[Scopes]]', markInternal(scopes, 'scopeList', `Scopes[${scopes.length}]`)]); }
    return out;
  }
  if (kind === 'ArrayBuffer' || kind === 'SharedArrayBuffer') {
    const size = Reflect.apply(sizes[kind], v, []);
    for (const T of [Int8Array, Uint8Array, Int16Array, Int32Array]) if (size % T.BYTES_PER_ELEMENT === 0) out.push([`[[${T.name}]]`, new T(v)]);
    out.push(['[[ArrayBufferByteLength]]', size]);
  }
  if (/ Iterator$/.test(kind)) {
    const inner = pairsOf(v);
    if (inner) out.push(['[[IteratorHasMore]]', inner[1].length > 0], ['[[IteratorKind]]', inner[0] ? 'entries' : 'values']);
  }
  for (const e of internalEntries(v)) out.push(e);
  if (generator) { out.push(['[[GeneratorFunction]]', generator[0]], ['[[GeneratorReceiver]]', generator[1]]); const scopes = scopesOf(generator[0], context); out.push(['[[Scopes]]', markInternal(scopes, 'scopeList', `Scopes[${scopes.length}]`)]); }
  const inner = entriesOf(v);
  if (inner) {
    const [isMap, all] = inner, list = [];
    for (let i = 0; i < all.length; i += isMap ? 2 : 1) {
      const short = (x) => (typeof x === 'string' ? `"${middle(x)}"` : middle(describe(x)));
      list.push(isMap ? markInternal({ key: all[i], value: all[i + 1] }, 'entry', `{${short(all[i])} => ${short(all[i + 1])}}`) : markInternal({ value: all[i] }, 'entry', short(all[i])));
    }
    out.push(['[[Entries]]', list]);
  }
  return out;
}

module.exports = { RemoteObjects, markInternal, withoutValue, describe, classOf, subtypeOf, isObject };
