'use strict';
const { codes: { ERR_MISSING_ARGS, ERR_INVALID_ARG_TYPE } } = require('internal/errors');
// kClone: a method that copies an instance of one of our classes; kTransfer: one that moves it;
// kUncloneable: a property that forbids both.
module.exports = { structuredClone, clone, kClone: Symbol('messaging_clone_symbol'), kTransfer: Symbol('messaging_transfer_symbol'), kUncloneable: Symbol('untransferable_object') };
function fail(v) {
  let shown;
  try { shown = typeof v === 'symbol' ? v.toString() : typeof v === 'function' ? Function.prototype.toString.call(v) : `#<${v?.constructor?.name || 'Object'}>`; } catch { shown = '#<Object>'; }
  throw new DOMException(`${shown} could not be cloned.`, 'DataCloneError');
}
const errorTypes = { Error, EvalError, RangeError, ReferenceError, SyntaxError, TypeError, URIError };
function clone(value, memo, transfer) {
  if (typeof value === 'symbol' || typeof value === 'function') fail(value);
  if (value === null || typeof value !== 'object') return value;
  const known = memo.get(value);
  if (known !== undefined) return known;
  const kind = sys.kindOf(value);
  const keep = (o) => { memo.set(value, o); return o; };
  if (typeof value[module.exports.kTransfer] === 'function') { if (!transfer.has(value)) throw new DOMException('Object that needs transfer was found in message but not listed in transferList', 'DataCloneError'); return keep(value[module.exports.kTransfer]()); }
  if (value[module.exports.kUncloneable]) fail(value);
  const custom = value[module.exports.kClone];
  if (typeof custom === 'function') return keep(custom.call(value));
  switch (kind) {
    case 'Boolean': case 'Number': case 'String': case 'BigInt': return keep(Object(Object.getPrototypeOf(Object(value.valueOf())).valueOf.call(value)));
    case 'Symbol': return fail(value);
    case 'Date': return keep(new Date(Date.prototype.getTime.call(value)));
    case 'RegExp': return keep(new RegExp(value.source, value.flags));
    case 'ArrayBuffer': { if (value.detached) throw new DOMException('An ArrayBuffer is detached and could not be cloned.', 'DataCloneError'); return keep(transfer.has(value) ? value.transfer() : value.resizable ? copyResizable(value) : value.slice(0)); }
    case 'Map': { const out = keep(new Map()); const list = [...Map.prototype.entries.call(value)]; for (const [k, v] of list) out.set(clone(k, memo, transfer), clone(v, memo, transfer)); return out; }
    case 'Set': { const out = keep(new Set()); const list = [...Set.prototype.values.call(value)]; for (const v of list) out.add(clone(v, memo, transfer)); return out; }
    case 'Error': {
      const name = Object.hasOwn(errorTypes, value.name) ? value.name : 'Error';
      const out = keep(Object.create(errorTypes[name].prototype === undefined ? Error.prototype : errorTypes[name].prototype));
      const e = new errorTypes[name]();
      memo.set(value, e);
      const msg = Object.getOwnPropertyDescriptor(value, 'message');
      if (msg && 'value' in msg) Object.defineProperty(e, 'message', { value: `${msg.value}`, writable: true, configurable: true, enumerable: false });
      const { stack } = value;
      Object.defineProperty(e, 'stack', { value: typeof stack === 'string' ? stack : undefined, writable: true, configurable: true, enumerable: false });
      if (Object.hasOwn(value, 'cause')) Object.defineProperty(e, 'cause', { value: clone(value.cause, memo, transfer), writable: true, configurable: true, enumerable: false });
      void out;
      return e;
    }
    case 'Array': case 'Object': case 'Arguments': break;
    default:
      if (ArrayBuffer.isView(value)) {
        const buffer = clone(value.buffer, memo, transfer);
        const C = globalThis[kind];
        return keep(kind === 'DataView' ? new DataView(buffer, value.byteOffset, value.byteLength) : new C(buffer, value.byteOffset, value.length));
      }
      return fail(value);
  }
  const out = keep(kind === 'Array' ? new Array(value.length) : {});
  for (const k of Object.keys(value)) if (Object.hasOwn(value, k)) Object.defineProperty(out, k, { value: clone(value[k], memo, transfer), writable: true, enumerable: true, configurable: true });
  return out;
}
function copyResizable(b) { const n = new ArrayBuffer(b.byteLength, { maxByteLength: b.maxByteLength }); new Uint8Array(n).set(new Uint8Array(b)); return n; }
function structuredClone(value, options = undefined) {
  if (arguments.length === 0) throw new ERR_MISSING_ARGS('The value argument must be specified');
  if (options != null && typeof options !== 'object') throw new ERR_INVALID_ARG_TYPE('options', 'Object', options);
  const list = [...(options?.transfer ?? [])];
  const transfer = new Set(list);
  if (transfer.size !== list.length) throw new DOMException('Transfer list contains duplicate ArrayBuffer', 'DataCloneError');
  for (const t of transfer) { const k = t !== null && typeof t === 'object' ? sys.kindOf(t) : ''; if (k !== 'ArrayBuffer' && !t?.[module.exports.kTransfer]) throw new DOMException('Found invalid object in transferList', 'DataCloneError'); if (k === 'ArrayBuffer' && t.detached) throw new DOMException('ArrayBuffer is detached and could not be cloned.', 'DataCloneError'); }
  const memo = new Map();
  const out = clone(value, memo, transfer);
  for (const t of transfer) if (!memo.has(t)) { if (sys.kindOf(t) === 'ArrayBuffer') t.transfer(); }
  return out;
}
