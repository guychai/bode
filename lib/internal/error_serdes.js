'use strict';
// Errors that leave a thread keep their class, properties and causes.
const { withoutStack } = require('internal/errors');
const { Writer, Reader } = require('internal/serdes');
const { keys: keysOf, entries: entriesOf, getOwnPropertyNames, getOwnPropertyDescriptor } = Object;
const kSerialized = 0, kError = 1, kInspected = 2, kSymbol = 3, kCustomInspected = 4, kCircular = 5;
const ctors = { Error, AggregateError, EvalError, RangeError, ReferenceError, SyntaxError, TypeError, URIError };
const custom = Symbol.for('nodejs.util.inspect.custom');
const isError = (e) => e !== null && typeof e === 'object' && sys.kindOf(e) === 'Error';
const plain = (v) => { const w = new Writer({ fail: (m) => { throw new Error(m); } }); w.header(); w.value(v); return w.release(); };

function properties(target, original) {
  const out = { __proto__: null };
  const names = getOwnPropertyNames(target);
  for (const key of names) {
    const d = getOwnPropertyDescriptor(target, key);
    if (d.get) { try { d.value = d.get.call(original); } catch { /* left out */ } }
    delete d.get; delete d.set; delete d.writable;
    if ('value' in d && typeof d.value !== 'function') { try { plain(d.value); } catch { if (!isError(d.value) && key !== 'cause') continue; } out[key] = d; }
  }
  return out;
}
function chain(object) {
  const out = [];
  for (let o = object; o !== null; o = Object.getPrototypeOf(o)) {
    const d = Object.getOwnPropertyDescriptor(o, 'constructor');
    if (typeof d?.value === 'function' && d.value.name !== '') out.push(d.value);
  }
  return out;
}
function serializeError(error, seen = new Set()) {
  if (typeof error === 'symbol') return Buffer.concat([Buffer.from([kSymbol]), Buffer.from(error.description ?? '')]);
  try {
    if (isError(error)) {
      if (seen.has(error)) return Buffer.from([kCircular]);
      seen.add(error);
      try { void error.stack; } catch { /* then it is left out */ }
      for (const C of chain(error)) {
        const { name } = C;
        if (ctors[name] === undefined) continue;
        const props = { __proto__: null }, holders = [];
        // first what the prototypes say, such as the name of a subclass
        for (let o = error; o !== null && o !== Object.prototype; o = Object.getPrototypeOf(o)) holders.unshift(o);
        for (const o of holders) for (const [k, d] of entriesOf(properties(o, error))) if (o === error || k !== 'constructor') props[k] = d;
        for (const k of keysOf(props)) if (isError(props[k].value) || k === 'cause') props[k] = { ...props[k], value: undefined, nested: serializeError(props[k].value, seen) };
        return Buffer.concat([Buffer.from([kError]), plain({ constructor: name, properties: { ...props } })]);
      }
    }
  } catch { /* try the next way */ }
  try { if (error != null && custom in error) return Buffer.concat([Buffer.from([kCustomInspected]), Buffer.from(require('internal/inspect').inspect(error))]); } catch { /* next */ }
  try { return Buffer.concat([Buffer.from([kSerialized]), plain(error)]); } catch { /* next */ }
  return Buffer.concat([Buffer.from([kInspected]), Buffer.from(require('internal/inspect').inspect(error))]);
}
const unplain = (b) => { const r = new Reader(b); r.header(); return r.value(); };
function deserializeError(bytes) {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), rest = b.subarray(1);
  switch (b[0]) {
    case kError: {
      const { constructor, properties: props } = unplain(rest);
      const C = ctors[constructor];
      const e = withoutStack(() => (C === AggregateError ? new C([]) : new C()));
      for (const k of Object.getOwnPropertyNames(e)) delete e[k];
      Object.defineProperty(e, 'stack', { __proto__: null, value: undefined, writable: true, enumerable: false, configurable: true });
      for (const k of keysOf(props)) {
        const { nested, ...d } = props[k];
        if (nested) d.value = deserializeError(nested);
        Object.defineProperty(e, k, { __proto__: null, ...d, writable: true });
      }
      // (Node says with it that this is a copy, which shows as "TypeError [Error]: ")
      Object.defineProperty(e, Symbol.toStringTag, { __proto__: null, value: 'Error', configurable: true });
      return e;
    }
    case kSerialized: return unplain(rest);
    case kSymbol: return Symbol.for(rest.toString());
    case kCustomInspected: { const text = rest.toString(); return { [custom]: () => text }; }
    case kCircular: return { __proto__: null, [custom]: () => '[Circular object]' };
    default: return rest.toString();
  }
}
module.exports = { serializeError, deserializeError };
